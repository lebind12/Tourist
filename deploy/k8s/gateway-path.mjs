function gatewayPath({ type = 'PathPrefix', value = '/' } = {}) {
  return { type, value };
}

export function httpsRouteMatches(resources) {
  return resources.filter(({ kind, spec }) =>
    kind === 'HTTPRoute' && spec.parentRefs.some(({ sectionName }) => sectionName === 'https'))
    .flatMap(({ spec }) => spec.rules.flatMap(({ matches, backendRefs }) => {
      const alternatives = matches?.length ? matches : [{}];
      return alternatives.map(({ method, path }) => ({
        method,
        path: gatewayPath(path),
        backend: backendRefs[0].name,
      }));
    }));
}

export function matchesGatewayPath(path, pathname) {
  const { type, value } = gatewayPath(path);
  switch (type) {
    case 'Exact':
      return pathname === value;
    case 'PathPrefix': {
      const prefix = value.replace(/\/$/, '');
      return pathname === prefix || pathname.startsWith(prefix + '/');
    }
    case 'RegularExpression':
      return new RegExp(value).test(pathname);
    default:
      return false;
  }
}
