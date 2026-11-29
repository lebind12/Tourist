import type { components } from "../../api/schema";
import { createAuthedClient } from "../../common/auth/client";
import { usesMockSupport } from "../../mocks";
import { requestData } from "../bookings/data";

type Schemas = components["schemas"];
export type Conversation = Schemas["SupportConversation"];
export type Message = Schemas["SupportMessage"];
export type Handoff = Schemas["SupportHandoff"];
export type Reaction = Message["reaction"];
export type ConsentMessages = NonNullable<Schemas["SupportMessages"]["consent"]>;
export type ConsentAction = Schemas["SupportConsentAction"];
export type Snapshot = { conversation: Conversation; messages: Message[]; consent?: ConsentMessages };

export const supportApi = createAuthedClient();
export const statusLabels: Record<Conversation["status"], string> = {
  BOT: "챗봇 응답 중", WAITING_AGENT: "상담원 대기", ASSIGNED: "상담 중", RESOLVED: "해결됨",
};

export async function loadConversations(signal?: AbortSignal) {
  return requestData(await supportApi.GET("/support/conversations", { signal }), "상담 목록을 불러오지 못했어요.").items;
}

export async function loadConversation(conversationId: string, signal: AbortSignal): Promise<Snapshot> {
  const params = { path: { conversationId } };
  const conversation = requestData(await supportApi.GET("/support/conversations/{conversationId}", { params, signal }), "상담 상태를 불러오지 못했어요.");
  const result = requestData(await supportApi.GET("/support/conversations/{conversationId}/messages", { params, signal }), "대화를 불러오지 못했어요.");
  return { conversation, messages: result.items, consent: result.consent };
}

function socketPath(conversationId: string, revision: number): URL {
  const url = new URL(import.meta.env.VITE_SUPPORT_SOCKET_URL || "/api/", window.location.href);
  if (url.protocol === "http:") url.protocol = "ws:";
  if (url.protocol === "https:") url.protocol = "wss:";
  url.pathname = url.pathname.replace(/\/$/, "") + "/support/conversations/" + encodeURIComponent(conversationId) + "/socket";
  url.search = "";
  url.hash = "";
  url.searchParams.set("after", String(revision));
  return url;
}

function eventRevision(data: string, conversationId: string): number | undefined {
  try {
    const event: unknown = JSON.parse(data);
    if (typeof event === "object" && event !== null && "conversationId" in event
      && event.conversationId === conversationId && "type" in event
      && (event.type === "MESSAGE_CREATED" || event.type === "CONVERSATION_UPDATED")
      && "revision" in event && typeof event.revision === "number"
      && Number.isSafeInteger(event.revision) && event.revision >= 0) return event.revision;
  } catch {
    return undefined;
  }
}

export function connectSupport(
  conversationId: string, initialRevision: number, signal: AbortSignal,
  received: () => void, connected: (active: boolean) => void,
) {
  if (usesMockSupport) return;
  let cursor = initialRevision;
  let link: WebSocket | undefined;
  let timer: number | undefined;
  let retryMs = 1000;

  function retry() {
    if (signal.aborted) return;
    connected(false);
    timer = window.setTimeout(() => void open(), retryMs);
    retryMs = Math.min(retryMs * 2, 16_000);
  }

  async function open() {
    if (signal.aborted) return;
    try {
      const { data } = await supportApi.POST("/support/conversations/{conversationId}/socket-ticket", {
        params: { path: { conversationId } }, signal,
      });
      if (signal.aborted) return;
      if (!data) { retry(); return; }
      const socket = new WebSocket(socketPath(conversationId, cursor), ["tourist.support.v1", data.ticket]);
      link = socket;
      socket.addEventListener("open", () => {
        if (signal.aborted) return;
        retryMs = 1000;
        connected(true);
      });
      socket.addEventListener("message", ({ data }) => {
        if (signal.aborted || typeof data !== "string") return;
        const revision = eventRevision(data, conversationId);
        if (revision === undefined || revision <= cursor) return;
        cursor = revision;
        received();
      });
      socket.addEventListener("close", retry, { once: true });
    } catch {
      retry();
    }
  }

  signal.addEventListener("abort", () => {
    window.clearTimeout(timer);
    link?.close();
  }, { once: true });
  void open();
}
