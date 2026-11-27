import { createApiClient } from "../../api/client";
import { authSession } from "./session";

async function isInvalidToken(response: Response) {
  if (response.status !== 401) return false;
  const body: unknown = await response.clone().json().catch(() => null);
  return typeof body === "object" && body !== null && "code" in body && body.code === "INVALID_TOKEN";
}

export function createAuthedClient() {
  const client = createApiClient();
  const retryRequests = new WeakMap<Request, Request>();
  client.use({
    onRequest({ request }) {
      const token = authSession.getAccessToken();
      if (token) request.headers.set("Authorization", "Bearer " + token);
      retryRequests.set(request, request.clone());
      return request;
    },
    async onResponse({ request, response, options }) {
      const retry = retryRequests.get(request);
      if (!retry || !(await isInvalidToken(response))) return;

      const current = authSession.getAccessToken();
      const token = current && request.headers.get("Authorization") !== "Bearer " + current
        ? current
        : (await authSession.refresh())?.accessToken;
      if (!token) return;
      retry.headers.set("Authorization", "Bearer " + token);
      const { fetch: fetchFn } = options;
      return fetchFn(retry);
    },
  });
  return client;
}
