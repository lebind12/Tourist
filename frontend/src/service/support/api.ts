import type { components } from "../../api/schema";
import { createAuthedClient } from "../../common/auth/client";
import { requestData } from "../bookings/data";

type Schemas = components["schemas"];
export type Conversation = Schemas["SupportConversation"];
export type Message = Schemas["SupportMessage"];
export type Handoff = Schemas["SupportHandoff"];
export type Reaction = Message["reaction"];
export type Snapshot = { conversation: Conversation; messages: Message[] };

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
  const messages = requestData(await supportApi.GET("/support/conversations/{conversationId}/messages", { params, signal }), "대화를 불러오지 못했어요.").items;
  return { conversation, messages };
}
