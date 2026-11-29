import assert from "node:assert/strict";
import { test } from "node:test";
import { capture, mockBrowser } from "./mock-browser.mjs";

test("landing defers search for trial login, hides the holiday card and restores focus on dismissal", async (t) => {
  const { page, context } = await mockBrowser(t, { reducedMotion: "reduce" });
  const events = page.waitForResponse((response) => response.url().endsWith("/api/holiday/events") && response.ok());
  await page.goto("/");
  await page.getByRole("heading", { name: "어디로 떠나 볼까요?" }).waitFor();
  assert.equal(await page.locator("video").count(), 0);
  const { items } = await (await events).json();
  const holiday = page.getByRole("complementary", { name: items.find((item) => item.status === "OPEN").name });
  await holiday.waitFor();
  assert.equal(await holiday.locator("time").getAttribute("datetime"), items.find((item) => item.status === "OPEN").opensAt);
  await capture(page, "a6-holiday-card");
  await page.getByRole("searchbox").click();
  const login = page.getByRole("dialog");
  await login.waitFor();
  assert.equal(await page.getByRole("heading", { name: "2027 설 특별 예매" }).count(), 0);
  await capture(page, "a6-login-drop");
  await page.keyboard.press("Escape");
  await login.waitFor({ state: "hidden" });
  await page.waitForFunction(() => document.activeElement?.getAttribute("aria-label") === "관광지 검색");
  await page.getByRole("button", { name: /감천문화마을/ }).click();
  await login.getByRole("button", { name: /체험 계정으로/ }).click();
  await page.waitForURL(/\?q=/);
  await page.waitForFunction(() => document.querySelector('input[aria-label="관광지 검색"]')?.value === "부산 감천문화마을");
  await page.getByRole("link", { name: "Tourist 메인으로" }).click();
  await page.getByRole("button", { name: "3일간 보이지 않기" }).click();
  await page.reload();
  await page.getByRole("searchbox").waitFor();
  assert.equal(await page.getByRole("heading", { name: "2027 설 특별 예매" }).count(), 0);
  const cookie = (await context.cookies()).find(({ name }) => name === "tourist_hide_holiday");
  assert.ok(cookie && cookie.expires - Date.now() / 1000 > 259_190);
  await page.getByRole("button", { name: "체험 계정" }).click();
  assert.equal(await page.getByRole("link", { name: "정식 회원으로 전환" }).count(), 0);
  await page.goto("/signup");
  await page.getByRole("heading", { name: "약관에 동의해 주세요" }).waitFor();
  assert.equal(await page.getByText(/체험 계정 기록은 아직 옮겨지지 않아요/).count(), 0);
});

test("signup requires both consents, presents a conflict and counts down to the landing", async (t) => {
  const { page } = await mockBrowser(t);
  await page.goto("/signup");
  await page.getByRole("button", { name: "개인정보 수집·이용 동의 보기" }).click();
  await page.locator("#term-privacy").getByText("데모 서비스용 가상 약관입니다").waitFor();
  assert.equal(await page.getByRole("button", { name: "다음" }).isDisabled(), true);
  await capture(page, "a6-signup-terms");
  await page.getByRole("checkbox", { name: /서비스 이용약관/ }).check();
  await page.getByRole("checkbox", { name: /개인정보 수집/ }).check();
  await page.getByRole("button", { name: "다음" }).click();
  await page.getByLabel("이메일").fill("demo@tourist.dev");
  await page.getByLabel("비밀번호", { exact: true }).fill("example-password");
  await page.getByLabel("비밀번호 확인").fill("example-password");
  await page.getByLabel("이름").fill("서하");
  await page.getByRole("button", { name: "가입하기" }).click();
  await page.getByText("이미 가입된 이메일이에요.").waitFor();
  await capture(page, "a6-signup-form-error");
  await page.getByLabel("이메일").fill("shell-signup@example.com");
  await page.getByRole("button", { name: "가입하기" }).click();
  await page.getByRole("heading", { name: "서하님, 환영해요" }).waitFor();
  await page.waitForFunction(() => {
    const timer = document.querySelector('[role="progressbar"]');
    return timer?.getAttribute("aria-valuenow") === "9" && document.body.innerText.includes("9초 뒤 메인 화면으로 이동해요");
  });
  await capture(page, "a7-welcome-countdown");
  await page.waitForURL("/", { timeout: 15_000 });
});

test("protected addresses restore the destination, sign-out regates it, and errors have a return action", async (t) => {
  const { page } = await mockBrowser(t);
  await page.goto("/cart");
  await page.getByRole("heading", { name: "로그인이 필요한 페이지예요" }).waitFor();
  await capture(page, "a6-auth-required");
  await page.getByRole("button", { name: /체험 계정으로/ }).click();
  await page.getByRole("heading", { name: "장바구니" }).waitFor();
  await page.reload();
  await page.getByRole("heading", { name: "장바구니" }).waitFor();
  await page.getByRole("button", { name: "체험 계정" }).click();
  await page.getByRole("button", { name: "로그아웃" }).click();
  await page.getByRole("heading", { name: "로그인이 필요한 페이지예요" }).waitFor();
  for (const [path, title, filename] of [
    ["/missing", "길을 잃었어요", "a6-404"], ["/error", "잠시 문제가 생겼어요", "a6-error"],
    ["/expired", "다시 로그인해 주세요", "a6-expired"],
  ]) {
    await page.goto(path);
    await page.getByRole("heading", { name: title }).waitFor();
    await capture(page, filename);
  }
});
