import assert from 'node:assert/strict';

function matches(labels, selector) {
  return Object.entries(selector.matchLabels ?? {}).every(([key, value]) => labels[key] === value)
    && (selector.matchExpressions ?? []).every(({ key, operator, values }) => {
      assert.equal(operator, 'In', 'Add support for new selector operators before using them here');
      return values.includes(labels[key]);
    });
}

export function checkNetworkPolicy(resources) {
  const policies = resources.filter(({ kind }) => kind === 'NetworkPolicy');
  const app = (name) => ({ namespace: 'tourist', labels: { app: name } });
  const gatewayLabels = {
    'gateway.envoyproxy.io/owning-gateway-name': 'tourist',
    'gateway.envoyproxy.io/owning-gateway-namespace': 'tourist',
  };
  const dns = { namespace: 'kube-system', labels: { 'k8s-app': 'kube-dns' } };
  const outside = { namespace: 'outside', labels: {} };

  function permits(direction, subject, peer, port, protocol) {
    const selected = policies.filter(({ metadata, spec }) =>
      metadata.namespace === subject.namespace && spec.policyTypes.includes(direction) &&
      matches(subject.labels, spec.podSelector));
    const ingress = direction === 'Ingress';
    return !selected.length || selected.some(({ spec }) => (spec[direction.toLowerCase()] ?? []).some((rule) => {
      const peers = rule[ingress ? 'from' : 'to'];
      return (!rule.ports?.length || rule.ports.some((entry) =>
        (entry.protocol ?? 'TCP') === protocol && entry.port === port)) &&
        (!peers?.length || peers.some(({ namespaceSelector, podSelector, ipBlock }) => {
          assert.equal(ipBlock, undefined, 'Add IP address matching before using ipBlock here');
          return (namespaceSelector ? matches({ 'kubernetes.io/metadata.name': peer.namespace }, namespaceSelector)
            : !podSelector || peer.namespace === subject.namespace) &&
            (!podSelector || matches(peer.labels, podSelector));
        }));
    }));
  }
  function flow(from, to, port, allowed = true, protocol = 'TCP') {
    assert.equal(permits('Egress', from, to, port, protocol) && permits('Ingress', to, from, port, protocol), allowed,
      JSON.stringify({ from, to, port, protocol, allowed }));
  }

  for (const namespace of ['tourist', 'envoy-gateway-system']) {
    const envoy = { namespace, labels: gatewayLabels };
    for (const [name, port] of [['booking-app', 8080], ['queue-app', 8081], ['crowd', 18082], ['support', 8000]]) {
      flow(envoy, app(name), port);
    }
  }
  for (const name of ['queue-app', 'support', 'crowd']) flow(app(name), app('booking-app'), 8080);
  for (const name of ['booking-app', 'crowd']) flow(app(name), app('queue-app'), 8081);
  flow(app('queue-app'), app('queue-redis'), 6379);
  flow(app('crowd'), dns, 53, true, 'TCP');
  flow(app('crowd'), dns, 53, true, 'UDP');
  for (const name of ['booking-app', 'queue-app', 'support', 'collector']) {
    flow(app(name), app('alloy'), 4318);
    flow(app(name), dns, 53, true, 'UDP');
  }
  for (const name of ['booking-app', 'support', 'collector']) flow(app(name), outside, 5432);
  flow(app('support'), outside, 443);
  flow(app('alloy'), outside, 443);
  const kafka = resources.find(({ kind, metadata }) => kind === 'Kafka' && metadata.name === 'tourist');
  const listener = kafka.spec.kafka.listeners.find(({ port }) => port === 9092);
  assert.deepEqual(listener.networkPolicyPeers, ['booking-app', 'queue-app'].map((name) =>
    ({ podSelector: { matchLabels: { app: name } } })));
  for (const name of ['booking-app', 'queue-app']) flow(app(name), app('kafka'), 9092);

  for (const [name, port] of [['booking-app', 8080], ['queue-app', 8081], ['crowd', 18082], ['queue-redis', 6379]]) {
    flow(app('unrelated'), app(name), port, false);
    flow(outside, app(name), port, false);
  }
  flow({ namespace: 'outside', labels: gatewayLabels }, app('booking-app'), 8080, false);
  flow(app('crowd'), outside, 443, false);
}
