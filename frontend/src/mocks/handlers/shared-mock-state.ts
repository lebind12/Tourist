type Snapshot<T> = { version: number; revision: number; state: T };

// Increase the key version whenever the stored state shape changes.
export function sharedMockState<T extends object>(name: string, version: number, create: () => T) {
  const key = "tourist-mock-" + name + "-v" + version;
  const browser = typeof window !== "undefined";
  const initial = () => ({ version, revision: 0, state: create() });
  let snapshot: Snapshot<T> = initial();
  const fields = Object.keys(snapshot.state);
  let serialized: string | null = null;
  const channel = browser && typeof BroadcastChannel !== "undefined" ? new BroadcastChannel(key) : undefined;

  function valid(value: unknown): value is Snapshot<T> {
    if (!value || typeof value !== "object") return false;
    const { version: storedVersion, revision, state } = value as Partial<Snapshot<T>>;
    return storedVersion === version && typeof revision === "number" && Number.isSafeInteger(revision) && revision >= 0
      && !!state && typeof state === "object" && fields.every((key) => Object.hasOwn(state, key));
  }

  if (channel) {
    channel.onmessage = ({ data }: MessageEvent<Snapshot<T>>) => {
      if (valid(data) && data.revision > snapshot.revision) snapshot = data;
    };
  }

  function latest() {
    if (browser) {
      const current = localStorage.getItem(key);
      if (current !== serialized) {
        try {
          const stored: unknown = current === null ? null : JSON.parse(current);
          snapshot = valid(stored) ? stored : initial();
        } catch {
          snapshot = initial();
        }
        serialized = current;
      }
    }
    return snapshot;
  }

  function write(state: T) {
    const next = { version, revision: latest().revision + 1, state };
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
