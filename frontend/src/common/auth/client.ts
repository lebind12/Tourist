import { createApiClient } from "../../api/client";
import { authSession } from "./session";

async function isInvalidToken(response: Response) {
  if (response.status !== 401) return false;
  const body: unknown = await response.clone().json().catch(() => null);
  return typeof body === "object" && body !== null && "code" in body && body.code === "INVALID_TOKEN";
}

export function createAuthedClient() {
  const client = createApiClient();
  const retryRequests = new WeakMap<Request, { request: Request; memberId?: string }>();
  client.use({
    onRequest({ request }) {
      const token = authSession.getAccessToken();
      if (token) request.headers.set("Authorization", "Bearer " + token);
      retryRequests.set(request, { request: request.clone(), memberId: authSession.getMember()?.id });
      return request;
    },
    async onResponse({ request, response, options }) {
      const retry = retryRequests.get(request);
      if (!retry || !(await isInvalidToken(response))) return;
      const belongsToCurrentMember = () => retry.memberId === undefined || retry.memberId === authSession.getMember()?.id;
      if (!belongsToCurrentMember() || retry.request.signal.aborted) return;

      const current = authSession.getAccessToken();
      const token = current && request.headers.get("Authorization") !== "Bearer " + current
        ? current
        : (await authSession.refresh())?.accessToken;
      if (!token || !belongsToCurrentMember() || retry.request.signal.aborted) return;
      retry.request.headers.set("Authorization", "Bearer " + token);
      const { fetch: fetchFn } = options;
      return fetchFn(retry.request);
    },
  });
  return client;
}
