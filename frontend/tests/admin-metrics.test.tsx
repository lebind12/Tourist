// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen, within } from "@testing-library/react";
import createClient from "openapi-fetch";
import { MemoryRouter } from "react-router";
import { expect, it } from "vitest";
import { Metrics } from "../src/admin/Metrics";
import type { components, paths } from "../src/api/schema";

it("opens a public disliked answer and links to its trace using the message ID", async () => {
  const messageId = "b3875a5b-95b1-4983-8af0-ff91bbf28609";
  const data: components["schemas"]["AdminBotMetrics"] = {
    windowDays: 7,
    conversations: 1,
    autoResolutionRate: 1,
    handoffRate: 2,
    reactions: { likes: 0, dislikes: 1, dislikeRate: 1 },
    evaluation: { questionCount: 0, wrongCount: 0, errorRate: 0, wrongQuestions: [] },
    dislikedAnswers: [{ conversationId: "1042", question: "비공개 상담 질문", messageId }],
    trend: [{ date: "2026-11-29", autoResolutionRate: 1, handoffRate: 2, dislikeRate: 1, evaluationErrorRate: 0 }],
  };
  const api = createClient<paths>({
    baseUrl: "http://test/api",
    fetch: () => Promise.resolve(new Response(JSON.stringify(data), { headers: { "Content-Type": "application/json" } })),
  });
  const prototype = HTMLDialogElement.prototype;
  Object.defineProperties(prototype, {
    showModal: { configurable: true, value(this: HTMLDialogElement) { this.open = true; } },
    close: { configurable: true, value(this: HTMLDialogElement) { this.open = false; } },
  });
  try {
    render(<MemoryRouter><Metrics api={api} /></MemoryRouter>);

    fireEvent.click(await screen.findByRole("button", { name: /비공개 상담 질문/ }));
    expect(screen.getByText("평가 결과 없음")).toBeTruthy();
    const dialog = within(screen.getByRole("dialog", { name: "싫어요 받은 답변" }));
    expect(dialog.getByText("비공개 상담 질문")).toBeTruthy();
    expect(dialog.getByRole("link", { name: "추적 보기" }).getAttribute("href"))
      .toBe(`/admin/support-traces?messageId=${messageId}`);
    expect(screen.getByRole("img", { name: "일별 챗봇 지표" }).textContent).toContain("200%");
  } finally {
    cleanup();
    Reflect.deleteProperty(prototype, "showModal");
    Reflect.deleteProperty(prototype, "close");
  }
});
