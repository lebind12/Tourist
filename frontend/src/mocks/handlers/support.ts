import { http, HttpResponse, type HttpResponseResolver } from "msw";
import { mockMember, problem, requestObject, textField, type Schemas } from "./mock-http";
import {
  createConversation, listSupportRecords, recordMemberMessage, supportRecord, supportStore, touchConversation,
} from "./support-state";

export { resetSupportMock } from "./support-state";

const path = "*/api/support/conversations";
const thread = path + "/:conversationId";
const messages = thread + "/messages";
type Context = Parameters<HttpResponseResolver>[0];
type Member = Schemas["MemberProfile"];

function memberOnly(run: (context: Context, member: Member) => Response | Promise<Response>): HttpResponseResolver {
  return async (context) => {
    const member = await mockMember(context.request);
    return member ? run(context, member) : problem(401, "INVALID_TOKEN");
  };
}

export const supportHandlers = [
  http.post(thread + "/socket-ticket", memberOnly(() => new HttpResponse(null, { status: 503 }))),
  http.get(path, memberOnly((_, member) => supportStore.read((state) => {
    const items = listSupportRecords(state).filter((row) => row.ownerId === member.id).map((row) => row.conversation);
    return HttpResponse.json({ items } satisfies Schemas["SupportConversations"]);
  }))),
  http.post(path, memberOnly(async ({ request }, member) => {
    const topic = await textField(request, "topic", 100);
    if (!topic) return problem(400, "INVALID_REQUEST");
    return HttpResponse.json(await createConversation(member, topic), { status: 201 });
  })),
  http.get(thread, memberOnly(({ params }, member) => supportStore.read((state) => {
    const row = supportRecord(state, String(params.conversationId));
    return row?.ownerId === member.id ? HttpResponse.json(row.conversation) : problem(404, "CONVERSATION_NOT_FOUND");
  }))),
  http.get(messages, memberOnly(({ params }, member) => supportStore.read((state) => {
    const row = supportRecord(state, String(params.conversationId));
    return row?.ownerId === member.id
      ? HttpResponse.json({ items: row.messages } satisfies Schemas["SupportMessages"]) : problem(404, "CONVERSATION_NOT_FOUND");
  }))),
  http.post(messages, memberOnly(async ({ params, request }, member) => {
    const text = await textField(request, "text", 2000);
    if (!text) return problem(400, "INVALID_REQUEST");
    return supportStore.update((state) => {
      const row = supportRecord(state, String(params.conversationId));
      if (row?.ownerId !== member.id) return problem(404, "CONVERSATION_NOT_FOUND");
      if (row.conversation.status === "RESOLVED") return problem(409, "CONVERSATION_RESOLVED");
      recordMemberMessage(row, member, text);
      return HttpResponse.json({ items: row.messages } satisfies Schemas["SupportMessages"], { status: 201 });
    });
  })),
  http.put(messages + "/:messageId/reaction", memberOnly(async ({ params, request }, member) => {
    const body = await requestObject(request);
    const reaction = body?.reaction;
    if (!body || Object.keys(body).length !== 1 || (reaction !== "LIKE" && reaction !== "DISLIKE" && reaction !== null)) {
      return problem(400, "INVALID_REQUEST");
    }
    return supportStore.update((state) => {
      const row = supportRecord(state, String(params.conversationId));
      const message = row?.ownerId === member.id
        ? row.messages.find((entry) => entry.id === params.messageId && entry.role === "BOT") : undefined;
      if (!row || !message) return problem(404, "MESSAGE_NOT_FOUND");
      message.reaction = reaction;
      touchConversation(row);
      return HttpResponse.json(message);
    });
  })),
];
