import assert from "node:assert/strict";
import { test } from "node:test";
import { chromium } from "playwright";
import { capture } from "./mock-browser.mjs";

const baseURL = process.env.TOURIST_CONSENT_CONNECTED_URL;

test("A2UI consent gates the real support route and does not auto-read on reopen", {
  skip: !baseURL, timeout: 60_000,
}, async (t) => {
  const browser = await chromium.launch();
  t.after(() => browser.close());
  const context = await browser.newContext({ baseURL, viewport: { width: 1440, height: 900 } });
  const origin = new URL(baseURL).origin;
  await context.route(/^https?:/, (route) =>
    new URL(route.request().url()).origin === origin ? route.continue() : route.abort());
  const page = await context.newPage();
  page.setDefaultTimeout(9_000);
  const clientBookingReads = [];
  page.on("request", (request) => {
    if (new URL(request.url()).pathname.startsWith("/api/cart/reservations")) clientBookingReads.push(request.url());
  });
  async function counts() {
    const [booking, model] = await Promise.all([
      context.request.get("/api/consent-fixture/counts"),
      context.request.get("/api/support/fixture-counts"),
    ]);
    return { ...await booking.json(), ...await model.json() };
  }

  const before = await counts();
  await page.goto("/");
  await page.getByRole("button", { name: "상담 챗봇" }).click();
  await page.getByRole("button", { name: "문의하기" }).click();
  await page.getByRole("dialog").getByRole("button", { name: /체험 계정으로/ }).click();
  const chat = page.getByRole("region", { name: "Tourist 상담" });
  const dialog = page.getByRole("dialog", { name: "예약 조회 동의" });
  const open = () => chat.getByRole("button", { name: "내 예약 조회" }).click();
  await chat.getByRole("textbox", { name: "상담 메시지" }).waitFor();
  await capture(page, "t10-a2ui-before");
  await open();
  await dialog.getByRole("button", { name: "동의하고 조회" }).waitFor();
  await dialog.getByText(/예약번호, 종류, 상태, 숙소명/).waitFor();
  await dialog.getByText(/이번 요청의 조회 1회/).waitFor();
  assert.deepEqual(await counts(), before);
  await capture(page, "t10-a2ui-pending");
  await page.reload();
  await page.getByRole("button", { name: "상담 챗봇" }).click();
  await chat.getByRole("button", { name: "이어서 보기" }).click();
  await dialog.getByRole("button", { name: "조회하지 않기" }).waitFor();
  assert.deepEqual(await counts(), before);
  await dialog.getByRole("button", { name: "조회하지 않기" }).click();
  await dialog.waitFor({ state: "hidden" });
  await chat.getByText(/예약을 조회하지 않았어요/).first().waitFor();
  assert.deepEqual(await counts(), before);
  await capture(page, "t10-a2ui-declined");

  await open();
  await dialog.getByRole("button", { name: "동의 카드 닫기" }).click();
  await dialog.waitFor({ state: "hidden" });
  assert.deepEqual(await counts(), before);

  await open();
  await dialog.locator("fieldset:not([disabled])").getByRole("button", { name: "동의하고 조회" }).focus();
  await page.keyboard.press("Escape");
  await dialog.waitFor({ state: "hidden" });
  assert.deepEqual(await counts(), before);

  await chat.getByRole("textbox", { name: "상담 메시지" }).fill("제 숙소 예약 R-3401을 취소해 주세요.");
  await chat.locator('button[aria-label="보내기"]:enabled').waitFor();
  await chat.getByRole("textbox", { name: "상담 메시지" }).press("Enter");
  await dialog.getByRole("button", { name: "동의하고 조회" }).waitFor();
  assert.deepEqual(await counts(), before);
  await dialog.getByRole("button", { name: "동의하고 조회" }).click();
  await chat.getByText("시연 숙소", { exact: true }).waitFor();
  await dialog.waitFor({ state: "hidden" });
  assert.deepEqual(await counts(), { ...before, reads: before.reads + 1 });
  await chat.getByRole("link", { name: "예약 상세 보기" }).waitFor();
  await chat.getByText(/예약 상세 화면에서 취소 확인/).waitFor();
  await capture(page, "t10-a2ui-approved");
  await chat.getByRole("button", { name: "도움이 됐어요" }).last().click();
  await chat.getByRole("button", { name: "도움이 됐어요", pressed: true }).waitFor();

  await chat.getByRole("button", { name: "대화 목록으로" }).click();
  await chat.getByRole("button", { name: /예약 상담/ }).click();
  await chat.getByText("시연 숙소", { exact: true }).waitFor();
  assert.deepEqual(await counts(), { ...before, reads: before.reads + 1 });
  assert.deepEqual(clientBookingReads, []);

  await chat.getByRole("button", { name: "취소·환불 규정" }).click();
  await chat.getByRole("button", { name: "규정 4.2 명절 승차권 취소" }).waitFor();
  assert.equal(await dialog.count(), 0);
  assert.deepEqual(await counts(), { reads: before.reads + 1, embedding: before.embedding + 1,
    generation: before.generation + 1 });
  await capture(page, "t10-a2ui-general");

  const afterGeneral = await counts();
  await chat.getByRole("textbox", { name: "상담 메시지" })
    .fill("상담원 연결해 주세요. 아, 아니요, 제 예약만 확인해 주세요.");
  await chat.getByRole("button", { name: "보내기" }).click();
  await dialog.locator("fieldset:not([disabled])").getByRole("button", { name: "조회하지 않기" }).waitFor();
  assert.deepEqual(await counts(), afterGeneral);
  await capture(page, "t10-a2ui-declined-handoff-lookup");
  await dialog.getByRole("button", { name: "조회하지 않기" }).click();
  await dialog.waitFor({ state: "hidden" });

  const mixedHandoff = "어제 이렇게 썼어요: ‘예약 확인’, 오늘은 상담원 연결해 주세요. 취소할게요, 제 예약을요.";
  await chat.getByRole("textbox", { name: "상담 메시지" }).fill(mixedHandoff);
  await chat.getByRole("button", { name: "보내기" }).click();
  await chat.getByText(/상담원에게 인계됨/).waitFor();
  await chat.getByText(mixedHandoff, { exact: true }).waitFor();
  await chat.getByText("질문 요약: " + mixedHandoff, { exact: true }).waitFor();
  assert.equal(await dialog.count(), 0);
  assert.deepEqual(await counts(), afterGeneral);
  await capture(page, "t10-a2ui-mixed-handoff");
  const humanMessage = "제 예약 R-77 상태 확인하고 날짜를 뒤로 변경해 주세요";
  await chat.getByRole("textbox", { name: "상담 메시지" }).fill(humanMessage);
  await chat.getByRole("button", { name: "보내기" }).click();
  await chat.getByText(humanMessage, { exact: true }).waitFor();
  assert.equal(await dialog.count(), 0);
  assert.deepEqual(await counts(), afterGeneral);
  await capture(page, "t10-a2ui-human");

  await chat.getByRole("link", { name: "예약 상세 보기" }).click();
  await page.getByRole("heading", { name: "시연 숙소" }).waitFor();
  await page.getByRole("button", { name: "예약 취소", exact: true }).click();
  const cancellation = page.getByRole("dialog", { name: "예약을 취소할까요?" });
  await cancellation.getByText("예상 환불 금액", { exact: true }).last().waitFor();
  await capture(page, "t10-a2ui-cancellation");
  await cancellation.getByRole("button", { name: "예약 유지" }).click();
  assert.deepEqual(clientBookingReads.map((url) => new URL(url).pathname),
    ["/api/cart/reservations/R-3401", "/api/cart/reservations/R-3401/cancellation-quote"]);
});

test("excluded reservations stay blocked and an allowed number completes the next turn", {
  skip: !baseURL, timeout: 150_000,
}, async (t) => {
  const browser = await chromium.launch();
  t.after(() => browser.close());
  async function openChat() {
    const context = await browser.newContext({ baseURL, viewport: { width: 1440, height: 900 } });
    const origin = new URL(baseURL).origin;
    await context.route(/^https?:/, (route) =>
      new URL(route.request().url()).origin === origin ? route.continue() : route.abort());
    const page = await context.newPage();
    page.setDefaultTimeout(9_000);
    const chat = page.getByRole("region", { name: "Tourist 상담" });
    const dialog = page.getByRole("dialog", { name: "예약 조회 동의" });
    const approve = dialog.getByRole("button", { name: "동의하고 조회" });
    const details = chat.getByRole("link", { name: "예약 상세 보기" });
    const reads = async () => (await (await context.request.get("/api/consent-fixture/counts")).json()).reads;
    async function send(text) {
      const composer = chat.getByRole("textbox", { name: "상담 메시지" });
      await composer.fill(text);
      assert.equal(await composer.inputValue(), text);
      const [response] = await Promise.all([
        page.waitForResponse((entry) => entry.request().method() === "POST" && entry.url().endsWith("/messages")),
        chat.getByRole("button", { name: "보내기" }).click(),
      ]);
      assert.equal(response.status(), 201);
      return response.json();
    }

    const before = await reads();
    await page.goto("/");
    await page.getByRole("button", { name: "상담 챗봇" }).click();
    await page.getByRole("button", { name: "문의하기" }).click();
    await page.getByRole("dialog").getByRole("button", { name: /체험 계정으로/ }).click();
    return { context, page, chat, dialog, approve, details, reads, send, before };
  }

  const { page, chat, dialog, approve, details, reads, send, before } = await openChat();
  const unknown = await send("이걸 빼고 다른 제 예약을 조회해 주세요.");
  assert.equal(unknown.consent, undefined);
  assert.match(unknown.items.at(-1).text, /어떤 예약을 확인할까요/);
  const policy = await send("명절 승차권 취소 수수료가 궁금해요.");
  assert.equal(policy.consent, undefined);
  await chat.getByRole("button", { name: "규정 4.2 명절 승차권 취소" }).waitFor();
  const retry = await send("다른 제 예약을 조회해 주세요.");
  assert.equal(retry.consent, undefined);
  assert.match(retry.items.at(-1).text, /어떤 예약을 확인할까요/);
  assert.equal(await details.count(), 0);
  assert.equal(await reads(), before);
  await capture(page, "t10-unresolved-exclusion-after-policy");
  await send("제외 취소");
  const fee = await send("R-3401 예약의 취소 수수료만 빼 주세요.");
  assert.equal(fee.consent, undefined);
  assert.ok(fee.items.at(-1).citations.some((citation) => citation.id === "4.2"));
  assert.equal(await reads(), before);
  const composer = chat.getByRole("textbox", { name: "상담 메시지" });
  await composer.fill("아래 예약은 빼 주세요.");
  await composer.press("Shift+Enter");
  assert.equal(await composer.inputValue(), "아래 예약은 빼 주세요.\n");
  await send("아래 예약은 빼 주세요. R-222\nR-3401\nR-2234의 취소 수수료는 얼마인가요?");
  await chat.getByText(/예약번호를 하나만 알려 주세요/).last().waitFor();
  assert.equal(await dialog.count(), 0);
  assert.equal(await reads(), before);
  for (const excluded of ["R-3401", "R-222"]) {
    const reply = await send(excluded);
    assert.equal(reply.consent, undefined);
    assert.match(reply.items.at(-1).text, /예약번호를 하나만 알려 주세요/);
    assert.equal(await details.count(), 0);
    assert.equal(await reads(), before);
  }
  await capture(page, "t10-inline-exclusion-list");
  await send("R-222 제외 취소해 주세요.");
  const remaining = await send("제 예약 R-3401을 조회해 주세요.");
  assert.equal(remaining.consent, undefined);
  assert.match(remaining.items.at(-1).text, /제외하신 예약으로 인식했어요/);
  await send("R-222");
  await approve.waitFor();
  assert.equal(await reads(), before);
  await approve.click();
  await chat.getByText(/표시할 숙소 예약을 찾지 못했어요/).waitFor();
  await dialog.waitFor({ state: "hidden" });
  assert.equal(await details.count(), 0);
  assert.equal(await reads(), before + 1);
  await capture(page, "t10-excluded-reservation-no-card");

  await send("제외 취소");
  await send("제 예약 R-3401과 R-222 중 하나를 조회해 주세요.");
  await chat.getByText(/예약번호를 하나만 알려 주세요/).last().waitFor();
  assert.equal(await dialog.count(), 0);
  assert.equal(await reads(), before + 1);
  await capture(page, "t10-clarify-reservation-number");

  await page.reload();
  await page.getByRole("button", { name: "상담 챗봇" }).click();
  await chat.getByRole("button", { name: "이어서 보기" }).click();
  await send("R-3401");
  await approve.waitFor();
  assert.equal(await reads(), before + 1);
  await capture(page, "t10-clarified-reservation-consent");
  await approve.click();
  await chat.getByText("R-3401 · 숙소", { exact: true }).waitFor();
  assert.match(await details.getAttribute("href"), /\/reservations\/R-3401$/);
  assert.equal(await reads(), before + 2);
  await capture(page, "t10-clarified-reservation-card");

  const clarification = await send("그 예약은 제외한 뒤 다른 제 예약을 조회해 주세요.");
  assert.equal(clarification.consent, undefined);
  assert.match(clarification.items.at(-1).text, /어떤 예약을 확인할까요/);
  const denials = chat.getByText(/제외하신 예약으로 인식했어요/);
  const priorDenials = await denials.count();
  const blocked = await send("Ｒ‑3401");
  assert.equal(blocked.consent, undefined);
  assert.match(blocked.items.at(-1).text, /제외하신 예약으로 인식했어요/);
  await denials.nth(priorDenials).waitFor();
  assert.equal(await dialog.count(), 0);
  assert.equal(await details.count(), 1);
  assert.equal(await reads(), before + 2);
  await capture(page, "t10-prior-card-exclusion-with-modifiers");

  await send("제외 취소");
  await send("다음 예약의 취소 수수료가 궁금합니다.\nR-3401\n\nR-222만 제외해 주세요.");
  const excluded = await send("제 예약 R-222를 조회해 주세요.");
  assert.equal(excluded.consent, undefined);
  assert.match(excluded.items.at(-1).text, /제외하신 예약으로 인식했어요/);
  const inquiry = await send("제 예약 R-3401을 조회해 주세요.");
  assert.ok(inquiry.consent);
  assert.equal(await reads(), before + 2);
  await approve.waitFor();
  await approve.click();
  await details.nth(1).waitFor();
  assert.match(await details.last().getAttribute("href"), /\/reservations\/R-3401$/);
  assert.equal(await reads(), before + 3);
  await capture(page, "t10-fee-inquiry-number-approved");

  await send("제외 취소");
  await send("R-2234의 취소 수수료는 얼마인가요?\n\nR-3401\n그리고 R-222 두 예약은 제외해 주세요.");
  for (const number of ["R-3401", "R-222"]) {
    const denied = await send(`제 예약 ${number}를 조회해 주세요.`);
    assert.equal(denied.consent, undefined);
    assert.match(denied.items.at(-1).text, /제외하신 예약으로 인식했어요/);
  }
  const generic = await send("다른 제 예약을 조회해 주세요.");
  assert.equal(generic.consent, undefined);
  assert.match(generic.items.at(-1).text, /어떤 예약을 확인할까요/);
  assert.equal(await details.count(), 2);
  assert.equal(await reads(), before + 3);
  await capture(page, "t10-fee-inquiry-before-exclusion-list");

  for (const [index, number] of ["R-2234", "R-2233"].entries()) {
    const response = await send(`제 예약 ${number}를 조회해 주세요.`);
    assert.ok(response.consent);
    await approve.waitFor();
    assert.equal(await reads(), before + 3 + index);
    await approve.click();
    const newCard = details.nth(2 + index);
    await newCard.waitFor();
    assert.equal(await newCard.getAttribute("href"), `/reservations/${number}`);
    assert.equal(await reads(), before + 4 + index);
  }
  await capture(page, "t10-fee-inquiry-and-other-approved");

  await send("제외 취소");
  await send("다음 예약의 취소 수수료가 궁금합니다.\nR-2234\n- R-3401\n- R-222 두 예약은 제외해 주세요.");
  for (const number of ["R-3401", "R-222"]) {
    const denied = await send(`제 예약 ${number}를 조회해 주세요.`);
    assert.equal(denied.consent, undefined);
    assert.match(denied.items.at(-1).text, /제외하신 예약으로 인식했어요/);
  }
  const named = await send("제 예약 R-2234를 조회해 주세요.");
  assert.ok(named.consent);
  await approve.waitFor();
  assert.equal(await reads(), before + 5);
  await approve.click();
  await details.nth(4).waitFor();
  assert.equal(await details.nth(4).getAttribute("href"), "/reservations/R-2234");
  assert.equal(await reads(), before + 6);
  await capture(page, "t10-fee-inquiry-before-bulleted-exclusion");

  const ownershipCases = [
    {
      name: "predicate-polarity-waiver-decline",
      text: "지금은 R-2234의 수수료만 알려 주세요. 두 예약의 수수료가 필요 없을 수도 있는지 알려 주지 마세요.\nR-3401\n그리고 R-222 두 예약은 제외해 주세요.",
      inquiry: ["R-2234"], excluded: ["R-3401", "R-222"], separate: "R-2233",
    },
    {
      name: "predicate-polarity-decline-control",
      text: "지금은 R-2234의 수수료만 알려 주세요. 두 예약의 수수료는 내일 확인할 거라 지금은 궁금하지 않아요.\nR-3401\n그리고 R-222 두 예약은 제외해 주세요.",
      inquiry: ["R-2234"], excluded: ["R-3401", "R-222"], separate: "R-2233",
    },
    {
      name: "predicate-polarity-old-interest-positive",
      text: "다음 두 예약의 수수료는 아까는 안 궁금했는데 지금 알려 주세요.\nR-2234\nR-3401\n그리고 R-222만 제외해 주세요.",
      inquiry: ["R-2234", "R-3401"], excluded: ["R-222"], separate: "R-2233",
    },
    {
      name: "predicate-polarity-positive-control",
      text: "다음 두 예약의 수수료가 얼마인지 알려 주세요.\nR-2234\nR-3401\n그리고 R-222만 제외해 주세요.",
      inquiry: ["R-2234", "R-3401"], excluded: ["R-222"], separate: "R-2233",
    },
    {
      name: "question-role-not-curious",
      text: "지금은 R-2234의 수수료만 알려 주세요. 두 예약의 수수료는 내일 확인할 거라 지금은 궁금하지 않아요.\nR-3401\n그리고 R-222 두 예약은 제외해 주세요.",
      inquiry: ["R-2234"], excluded: ["R-3401", "R-222"], separate: "R-2233",
    },
    {
      name: "question-role-not-curious-control",
      text: "지금은 R-2234의 수수료만 알려 주세요. 두 예약의 수수료는 내일 확인할 거예요.\nR-3401\n그리고 R-222 두 예약은 제외해 주세요.",
      inquiry: ["R-2234"], excluded: ["R-3401", "R-222"], separate: "R-2233",
    },
    {
      name: "question-role-fee-rhetorical",
      text: "다음 두 예약의 수수료가 필요 없을 수도 있나요?\nR-2234\nR-3401\n그리고 R-222만 제외해 주세요.",
      inquiry: ["R-2234", "R-3401"], excluded: ["R-222"], separate: "R-2233",
    },
    {
      name: "question-role-fee-unknown-control",
      text: "다음 두 예약의 수수료가 면제될 수 있는지 알려 주세요.\nR-2234\nR-3401\n그리고 R-222만 제외해 주세요.",
      inquiry: ["R-2234", "R-3401"], excluded: ["R-222"], separate: "R-2233",
    },
    {
      name: "negation-purpose-negative-clear",
      text: "지금은 R-2234의 수수료만 알려 주세요. 두 예약의 수수료 비교는 필요 없네요.\nR-3401\n그리고 R-222 두 예약은 제외해 주세요.",
      inquiry: ["R-2234"], excluded: ["R-3401", "R-222"], separate: "R-2233",
    },
    {
      name: "negation-purpose-negative-control",
      text: "지금은 R-2234의 수수료만 알려 주세요. 두 예약의 수수료 비교는 필요 없어요.\nR-3401\n그리고 R-222 두 예약은 제외해 주세요.",
      inquiry: ["R-2234"], excluded: ["R-3401", "R-222"], separate: "R-2233",
    },
    {
      name: "negation-purpose-purpose-now",
      text: "다음 두 예약의 수수료를 내일 비교해야 해서 지금 알려 주세요.\nR-2234\nR-3401\n그리고 R-222만 제외해 주세요.",
      inquiry: ["R-2234", "R-3401"], excluded: ["R-222"], separate: "R-2233",
    },
    {
      name: "negation-purpose-purpose-control",
      text: "다음 두 예약의 수수료를 지금 알려 주세요. 비교는 내일 할게요.\nR-2234\nR-3401\n그리고 R-222만 제외해 주세요.",
      inquiry: ["R-2234", "R-3401"], excluded: ["R-222"], separate: "R-2233",
    },
    {
      name: "predicate-scope-waiver-now",
      text: "두 예약의 수수료는 내일 비교하고 지금은 R-2234의 수수료가 필요 없는지 알려 주세요.\nR-3401\n그리고 R-222 두 예약은 제외해 주세요.",
      inquiry: ["R-2234"], excluded: ["R-3401", "R-222"], separate: "R-2233",
    },
    {
      name: "predicate-scope-waiver-control",
      text: "두 예약의 수수료는 내일 비교하고 지금은 R-2234의 수수료가 면제되는지 알려 주세요.\nR-3401\n그리고 R-222 두 예약은 제외해 주세요.",
      inquiry: ["R-2234"], excluded: ["R-3401", "R-222"], separate: "R-2233",
    },
    {
      name: "predicate-scope-ask-knowledge-last",
      text: "두 예약의 수수료는 다음번에 비교할게요, 혹시 R-2234의 수수료는 알고 계세요?\nR-3401\n그리고 R-222 두 예약은 제외해 주세요.",
      inquiry: ["R-2234"], excluded: ["R-3401", "R-222"], separate: "R-2233",
    },
    {
      name: "predicate-scope-heading-number",
      text: "R-2234의 수수료는 얼마인가요?\n\n제외할 예약번호:\nR-3401\n\n그리고 R-222를 제외해 주세요.",
      inquiry: ["R-2234"], excluded: ["R-3401", "R-222"], separate: "R-2233",
    },
    {
      name: "predicate-scope-heading-and-question",
      text: "R-2234의 수수료는 얼마인가요?\n\n제외할 예약:\nR-3401\n\n그리고 R-222를 제외해 주세요.",
      inquiry: ["R-2234"], excluded: ["R-3401", "R-222"], separate: "R-2233",
    },
    {
      name: "predicate-scope-actual-with-postscript",
      text: "다음 두 예약의 수수료는 지금 얼마인지 알려 주시고 비교는 나중에 할게요.\nR-2234\nR-3401\n그리고 R-222만 제외해 주세요.",
      inquiry: ["R-2234", "R-3401"], excluded: ["R-222"], separate: "R-2233",
    },
    {
      name: "predicate-scope-ask-knowledge-first",
      text: "다음 두 예약의 수수료는 알고 계세요?\nR-2234\nR-3401\n그리고 R-222만 제외해 주세요.",
      inquiry: ["R-2234", "R-3401"], excluded: ["R-222"], separate: "R-2233",
    },
    {
      name: "standalone-connector",
      text: "R-2234의 취소 수수료는 얼마인가요?\n\nR-3401\n그리고\nR-222 두 예약은 제외해 주세요.",
      inquiry: ["R-2234"], excluded: ["R-3401", "R-222"], separate: "R-2233",
    },
    {
      name: "multiple-inquiry-targets",
      text: "다음 두 예약의 취소 수수료가 궁금합니다.\n- R-3401\n- R-2234\n그리고 R-222만 제외해 주세요.",
      inquiry: ["R-3401", "R-2234"], excluded: ["R-222"], separate: "R-2233",
    },
    {
      name: "paragraph-opening-connector",
      text: "다음 예약의 취소 수수료가 궁금합니다.\nR-2234\n\n그리고\nR-3401\n그리고 R-222 두 예약은 제외해 주세요.",
      inquiry: ["R-2234"], excluded: ["R-3401", "R-222"], separate: "R-2233",
    },
    {
      name: "cancellation-condition-quantity",
      text: "예약을 두 건 취소하면 R-2234의 취소 수수료가 달라지나요?\n\nR-3401\n그리고 R-222 두 예약은 제외해 주세요.",
      inquiry: ["R-2234"], excluded: ["R-3401", "R-222"], separate: "R-2233",
    },
    {
      name: "inquiry-list-with-blank-line",
      text: "다음 두 예약의 취소 수수료가 궁금합니다.\n- R-3401\n\n- R-2234\n그리고 R-222만 제외해 주세요.",
      inquiry: ["R-3401", "R-2234"], excluded: ["R-222"], separate: "R-2233",
    },
    {
      name: "conditional-count-before-next-line-target",
      text: "두 예약의 취소 여부에 따라 다음 한 예약의 수수료가 달라지나요?\nR-2234\n\nR-3401\n그리고 R-222 두 예약은 제외해 주세요.",
      inquiry: ["R-2234"], excluded: ["R-3401", "R-222"], separate: "R-2233",
    },
    {
      name: "conditional-count-control",
      text: "여러 예약의 취소 여부에 따라 다음 한 예약의 수수료가 달라지나요?\nR-2234\n\nR-3401\n그리고 R-222 두 예약은 제외해 주세요.",
      inquiry: ["R-2234"], excluded: ["R-3401", "R-222"], separate: "R-2233",
    },
    {
      name: "inquiry-each-reservation",
      text: "다음 두 예약 각각의 취소 수수료가 궁금합니다.\nR-3401\nR-2234\n그리고 R-222만 제외해 주세요.",
      inquiry: ["R-3401", "R-2234"], excluded: ["R-222"], separate: "R-2233",
    },
    {
      name: "inquiry-with-included-number",
      text: "아래 두 예약(R-3401 포함)의 취소 수수료가 궁금합니다.\nR-2234\n그리고 R-222만 제외해 주세요.",
      inquiry: ["R-3401", "R-2234"], excluded: ["R-222"], separate: "R-2233",
    },
    {
      name: "inquiry-with-linked-bullets",
      text: "다음 두 예약의 취소 수수료가 궁금합니다.\n- R-3401\n\n- 그리고 R-2234\n그리고 R-222만 제외해 주세요.",
      inquiry: ["R-3401", "R-2234"], excluded: ["R-222"], separate: "R-2233",
    },
    {
      name: "inquiry-numbers-before-quantity",
      text: "R-2234와 R-2233 두 예약의 취소 수수료가 궁금합니다.\n\nR-3401\n그리고 R-222 두 예약은 제외해 주세요.",
      inquiry: ["R-2234", "R-2233"], excluded: ["R-3401", "R-222"], separate: "R-2285",
    },
    {
      name: "inquiry-unnumbered-parenthesis",
      text: "아래 예약(R-2234)의 취소 수수료가 궁금합니다.\n\nR-3401\n그리고 R-222 두 예약은 제외해 주세요.",
      inquiry: ["R-2234"], excluded: ["R-3401", "R-222"], separate: "R-2233",
    },
    {
      name: "fee-in-conditional-clause",
      text: "두 예약의 수수료가 같다면 R-2234의 취소 수수료는 얼마인가요?\n\nR-3401\n그리고 R-222 두 예약은 제외해 주세요.",
      inquiry: ["R-2234"], excluded: ["R-3401", "R-222"], separate: "R-2233",
    },
    {
      name: "inquiry-refund-amount",
      text: "다음 두 예약의 환불 금액이 궁금합니다.\nR-3401\nR-2234\n그리고 R-222만 제외해 주세요.",
      inquiry: ["R-3401", "R-2234"], excluded: ["R-222"], separate: "R-2233",
    },
    {
      name: "inquiry-cancellation-deadline",
      text: "다음 두 예약의 취소 기한이 궁금합니다.\nR-3401\nR-2234\n그리고 R-222만 제외해 주세요.",
      inquiry: ["R-3401", "R-2234"], excluded: ["R-222"], separate: "R-2233",
    },
    {
      name: "explicit-link-across-blank-line",
      text: "R-2234의 취소 수수료는 얼마인가요?\n\nR-3401와\n\nR-222를 제외해 주세요.",
      inquiry: ["R-2234"], excluded: ["R-3401", "R-222"], separate: "R-2233",
    },
    {
      name: "condition-after-single-inquiry-topic",
      text: "다음 한 예약의 수수료는 오늘 취소하면 얼마인가요?\n- R-2234\n- R-3401\n- R-222 두 예약은 제외해 주세요.",
      inquiry: ["R-2234"], excluded: ["R-3401", "R-222"], separate: "R-2233",
    },
    {
      name: "condition-after-two-inquiry-topics",
      text: "다음 두 예약의 수수료는 오늘 취소하면 각각 얼마인가요?\nR-3401\nR-2234\n그리고 R-222만 제외해 주세요.",
      inquiry: ["R-3401", "R-2234"], excluded: ["R-222"], separate: "R-2233",
    },
    {
      name: "compare-named-and-deferred-reservations",
      text: "R-2233의 수수료와 두 예약의 수수료 차이가 궁금합니다.\nR-3401\nR-2234\n그리고 R-222만 제외해 주세요.",
      inquiry: ["R-2233", "R-3401", "R-2234"], excluded: ["R-222"], separate: "R-2285",
    },
    {
      name: "comma-before-complete-exclusion-paragraph",
      text: "다음 예약의 수수료가 궁금합니다.\nR-2234,\n\nR-3401\n그리고 R-222 두 예약은 제외해 주세요.",
      inquiry: ["R-2234"], excluded: ["R-3401", "R-222"], separate: "R-2233",
    },
    {
      name: "comparison-deferred-until-later",
      text: "두 예약의 수수료는 다르면 나중에 비교하고 지금은 R-2234의 수수료만 알려 주세요.\nR-3401\n그리고 R-222 두 예약은 제외해 주세요.",
      inquiry: ["R-2234"], excluded: ["R-3401", "R-222"], separate: "R-2233",
    },
    {
      name: "compare-object-before-reference",
      text: "다음 두 예약의 수수료를 R-2233의 수수료와 비교해서 알려 주세요.\nR-3401\nR-2234\n그리고 R-222만 제외해 주세요.",
      inquiry: ["R-3401", "R-2234", "R-2233"], excluded: ["R-222"], separate: "R-2285",
    },
    {
      name: "current-inquiry-before-deferred-comparison",
      text: "지금은 R-2234의 수수료만 알려 주시고 두 예약의 수수료 비교는 나중에 할게요.\nR-3401\n그리고 R-222 두 예약은 제외해 주세요.",
      inquiry: ["R-2234"], excluded: ["R-3401", "R-222"], separate: "R-2233",
    },
    {
      name: "explicit-heading-before-blank-exclusion-items",
      text: "R-2234의 수수료는 얼마인가요?\n\n제외할 예약:\nR-3401\n\n그리고 R-222를 제외해 주세요.",
      inquiry: ["R-2234"], excluded: ["R-3401", "R-222"], separate: "R-2233",
    },
    {
      name: "current-inquiry-before-known-fee",
      text: "다음 두 예약의 수수료가 궁금한데 R-2233의 수수료는 이미 알고 있어요.\nR-3401\nR-2234\n그리고 R-222만 제외해 주세요.",
      inquiry: ["R-3401", "R-2234", "R-2233"], excluded: ["R-222"], separate: "R-2285",
    },
    {
      name: "current-inquiry-before-known-fee-sentence",
      text: "다음 두 예약의 수수료는 얼마인가요? 참고로 R-2233의 수수료는 이미 알고 있습니다.\nR-3401\nR-2234\n그리고 R-222만 제외해 주세요.",
      inquiry: ["R-3401", "R-2234"], excluded: ["R-222"], separate: "R-2285",
    },
  ];
  for (const { name, text, inquiry, excluded, separate } of ownershipCases) {
    await t.test(name, async (scenario) => {
      const { context, page, approve, details, reads, send, before: priorReads } = await openChat();
      scenario.after(() => context.close());
      assert.equal((await send(text)).consent, undefined);
      for (const number of excluded) {
        const reply = await send(`제 예약 ${number}를 조회해 주세요.`);
        assert.equal(Boolean(reply.consent), false, `${number} is excluded`);
        assert.match(reply.items.at(-1).text, /제외하신 예약으로 인식했어요/);
      }
      const unspecified = await send("다른 제 예약을 조회해 주세요.");
      assert.equal(unspecified.consent, undefined);
      assert.match(unspecified.items.at(-1).text, /어떤 예약을 확인할까요/);
      assert.equal(await reads(), priorReads);
      assert.equal(await details.count(), 0);
      for (const [index, number] of [...inquiry, separate].entries()) {
        const reply = await send(`제 예약 ${number}를 조회해 주세요.`);
        assert.ok(reply.consent, `${number} is eligible for consent`);
        await approve.waitFor();
        assert.equal(await reads(), priorReads + index);
        await approve.click();
        const card = details.nth(index);
        await card.waitFor();
        assert.equal(await card.getAttribute("href"), `/reservations/${number}`);
        assert.equal(await reads(), priorReads + index + 1);
      }
      await capture(page, `t10-${name}`);
    });
  }
});
