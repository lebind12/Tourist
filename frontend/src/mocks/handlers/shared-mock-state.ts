type Snapshot<T> = { revision: number; state: T };

export function sharedMockState<T>(name: string, create: () => T) {
  const key = "tourist-mock-" + name + "-v1";
  const browser = typeof window !== "undefined";
  let snapshot: Snapshot<T> = { revision: 0, state: create() };
  let serialized: string | null = null;
  const channel = browser && typeof BroadcastChannel !== "undefined" ? new BroadcastChannel(key) : undefined;

  if (channel) {
    channel.onmessage = ({ data }: MessageEvent<Snapshot<T>>) => {
      if (data.revision > snapshot.revision) snapshot = data;
    };
  }

  function latest() {
    if (browser) {
      const current = localStorage.getItem(key);
      if (current !== serialized && current !== null) snapshot = JSON.parse(current) as Snapshot<T>;
      serialized = current;
    }
    return snapshot;
  }

  function write(state: T) {
    const next = { revision: latest().revision + 1, state };
    if (browser) {
      serialized = JSON.stringify(next);
      localStorage.setItem(key, serialized);
    }
    snapshot = next;
    channel?.postMessage(next);
  }

  function exclusive<R>(operation: () => R) {
    return browser && navigator.locks ? navigator.locks.request(key, operation) : Promise.resolve(operation());
  }

  return {
    read<R>(operation: (state: Readonly<T>) => R) {
      return operation(latest().state);
    },
    update<R>(operation: (state: T) => R) {
      return exclusive(() => {
        const current = latest().state;
        const next = structuredClone(current);
        const result = operation(next);
        // Keep polling read-only after the first admission claim.
        if (JSON.stringify(current) !== JSON.stringify(next)) write(next);
        return result;
      });
    },
    reset() { return exclusive(() => write(create())); },
  };
}
