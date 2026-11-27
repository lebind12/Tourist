import type { components } from "../../api/schema";

type MemberProfile = components["schemas"]["MemberProfile"];

export type RefreshSession = {
  member: MemberProfile;
  startedAt: number;
  expiresAt: number;
  revoked: boolean;
};

export type AuthState = {
  accounts: Map<string, { member: MemberProfile; passwordDigest: string }>;
  accessTokens: Map<string, { member: MemberProfile; expiresAt: number }>;
  refreshTokens: Map<string, { session: RefreshSession; usedAt: number | null }>;
};

const demoEmail = "demo@tourist.dev";
const demoAccount = {
  member: {
    id: "e7d1e2a5-bc83-4558-848e-d4aa256bb266",
    email: demoEmail,
    displayName: "시연 회원",
    kind: "regular",
  } satisfies MemberProfile,
  passwordDigest: "c94cb9d2eef890f244a4bb8d5069712089df461ffe925282f98c9813dbc4d4ba", // tourist-demo
};

function initialState(): AuthState {
  return {
    accounts: new Map([[demoEmail, demoAccount]]),
    accessTokens: new Map(),
    refreshTokens: new Map(),
  };
}

const memory = initialState();
let database: Promise<IDBDatabase> | undefined;

function openDatabase() {
  return new Promise<IDBDatabase>((resolve, reject) => {
    const request = indexedDB.open("tourist-auth-mock", 1);
    request.onupgradeneeded = () => { request.result.createObjectStore("auth"); };
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error);
  });
}

export async function withAuthState<T>(operation: (state: AuthState) => T): Promise<T> {
  if (typeof window === "undefined") return operation(memory);

  // IndexedDB keeps the simulated server state across navigations and serializes updates across tabs.
  const db = await (database ??= openDatabase());
  return new Promise<T>((resolve, reject) => {
    const transaction = db.transaction("auth", "readwrite");
    const store = transaction.objectStore("auth");
    const request = store.get("current");
    let result: T;
    request.onsuccess = () => {
      try {
        const state: AuthState = request.result ?? initialState();
        result = operation(state);
        store.put(state, "current");
      } catch (error) {
        transaction.abort();
        reject(error);
      }
    };
    transaction.oncomplete = () => resolve(result);
    transaction.onabort = () => reject(transaction.error ?? new Error("Mock auth transaction aborted"));
  });
}

export function resetAuthState() {
  return withAuthState((state) => { Object.assign(state, initialState()); });
}

export async function digest(value: string) {
  const bytes = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(value));
  return Array.from(new Uint8Array(bytes), (byte) => byte.toString(16).padStart(2, "0")).join("");
}

export function passwordDigest(email: string, password: string) {
  return digest(email + "\n" + password);
}
