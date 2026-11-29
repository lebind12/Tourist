import assert from "node:assert/strict";
import { test } from "node:test";
import { chromium } from "playwright";
import { capture } from "./mock-browser.mjs";

const baseURL = process.env.TOURIST_SUPPORT_CONNECTED_URL;

test("connected support sends the 1042 conversation through both apps", {
  skip: !baseURL, timeout: 75_000,
}, async (t) => {
  const browser = await chromium.launch();
  t.after(() => browser.close());
  const context = await browser.newContext({ baseURL, viewport: { width: 1440, height: 950 } });
  const member = await context.newPage();
  member.setDefaultTimeout(12_000);
  const frames = [];
  member.on("websocket", (socket) => {
    if (!socket.url().includes("/support/conversations/")) return;
    socket.on("framereceived", ({ payload }) => {
      if (typeof payload === "string") frames.push(JSON.parse(payload));
    });
  });

  await member.goto("/");
  await member.getByRole("button", { name: "상담 챗봇" }).click();
  await member.getByRole("button", { name: "문의하기" }).click();
  await member.getByRole("dialog").getByRole("button", { name: /체험 계정으로/ }).click();
  const chat = member.getByRole("region", { name: "Tourist 상담" });
  const heading = await chat.getByText(/#\d+ ·/).textContent();
  const id = /#(\d+)/.exec(heading)?.[1];
  assert.ok(id);
  await chat.getByRole("button", { name: "취소·환불 규정" }).click();
  const citation = chat.getByRole("button", { name: "규정 4.2 명절 승차권 취소" });
  await citation.waitFor();
  await chat.getByRole("button", { name: "도움이 되지 않았어요" }).click();
  await chat.getByRole("button", { name: "도움이 되지 않았어요", pressed: true }).waitFor();
  await capture(member, "connected-support-answer");
  await chat.getByRole("button", { name: "상담원 연결", exact: true }).click();
  await chat.getByText(/상담원에게 인계됨/).waitFor();

  const admin = await context.newPage();
  admin.setDefaultTimeout(12_000);
  await admin.goto("/admin");
  await admin.getByRole("button", { name: "로그인", exact: true }).click();
  await admin.getByRole("heading", { name: "상담함" }).waitFor();
  assert.equal(await admin.getByRole("link", { name: "질의 실험실" }).count(), 0);
  await admin.getByRole("button", { name: new RegExp(`#${id}`) }).click();
  const thread = admin.getByRole("region", { name: `대화 #${id}` });
  await thread.getByText("비공개 메시지").first().waitFor();
  await thread.getByRole("button", { name: "배정받기" }).click();
  const reply = "상담원 연결 모드 확인 답변이에요.";
  await thread.getByRole("textbox", { name: "고객에게 답장하기" }).fill(reply);
  await member.bringToFront();
  const messagesPath = `**/api/support/conversations/${id}/messages`;
  let droppedRefresh = false;
  let failRefresh = true;
  // In connected mode the service worker passes the request on to the real API.
  await context.route(messagesPath, async (route) => {
    const response = await route.fetch();
    if (failRefresh && (await response.text()).includes(reply)) {
      droppedRefresh = true;
      await route.fulfill({ status: 503 });
    } else {
      await route.fulfill({ response });
    }
  });
  await thread.getByRole("button", { name: "답장 보내기" }).click();
  await chat.getByText(/대화를 갱신하지 못했어요/).waitFor();
  failRefresh = false;
  await chat.getByText(reply, { exact: true }).waitFor();
  assert.ok(droppedRefresh, "a temporary REST failure was retried after the socket notification");
  assert.ok(frames.some((event) => event.message?.text === reply), "the real socket delivered the agent reply");
  await capture(member, "connected-support-agent");
  await thread.getByRole("button", { name: "해결로 표시" }).click();
  await chat.getByText("상담은 어떠셨나요?").waitFor();
  assert.ok(frames.some((event) => event.conversation?.status === "RESOLVED"));

  await admin.getByRole("link", { name: "챗봇 지표" }).click();
  const disliked = admin.getByRole("button", { name: new RegExp(`#${id}.*비공개 상담 질문`) });
  await disliked.click();
  await admin.getByRole("link", { name: "추적 보기" }).click();
  await admin.getByRole("heading", { name: "LLM 추적" }).waitFor();
  await admin.getByRole("list", { name: "추적 단계" }).waitFor();
  await capture(admin, "connected-support-public-trace");
});
