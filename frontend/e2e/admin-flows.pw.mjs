import assert from "node:assert/strict";
import { test } from "node:test";
import { capture, mockBrowser } from "./mock-browser.mjs";

async function signIn(page, path = "/admin") {
  await page.goto(path);
  await page.getByRole("heading", { name: "관리자 로그인" }).waitFor();
  await page.getByLabel("아이디", { exact: true }).fill("admin-demo");
  await page.getByLabel("비밀번호", { exact: true }).fill("tourist-demo");
  await page.getByLabel("비밀번호", { exact: true }).blur();
  await capture(page, "c-login");
  await page.getByRole("button", { name: "로그인", exact: true }).press("Enter");
}

test("busy traffic grows the queue and the monitoring canvas animates its dots", async (t) => {
  const { page } = await mockBrowser(t, { deviceScaleFactor: 2 });
  await signIn(page, "/admin/traffic");
  await page.getByRole("heading", { name: "트래픽 생성" }).waitFor();
  await capture(page, "c-traffic");
  await page.getByRole("radio", { name: /혼잡/ }).press("Space");
  await page.getByRole("button", { name: "실행", exact: true }).press("Enter");
  await page.getByRole("heading", { name: "혼잡 프리셋 실행 중" }).waitFor();
  await capture(page, "c-traffic-running");
  await page.getByRole("link", { name: "대기열 관제로 바로 가기" }).press("Enter");
  const flow = page.getByRole("img", { name: "대기열 입장 흐름" });
  await flow.waitFor();
  await page.waitForFunction(() => Number(document.querySelector('[aria-label="대기 인원"] strong')?.textContent?.replaceAll(",", "")) > 0);
  const leftmost = () => flow.evaluate((canvas) => {
    const { data } = canvas.getContext("2d").getImageData(0, 0, canvas.width, canvas.height);
    let left = canvas.width;
    for (let index = 0; index < data.length; index += 4) {
      if (data[index] === 111 && data[index + 1] === 140 && data[index + 2] === 162) left = Math.min(left, (index / 4) % canvas.width);
    }
    return left / window.devicePixelRatio;
  });
  const start = await leftmost();
  assert.ok(start < 1200);
  await page.waitForFunction(() => Number(document.querySelector('[aria-label="대기 인원"] strong')?.textContent?.replaceAll(",", "")) >= 450, null, { timeout: 18_000 });
  assert.ok(await leftmost() < start - 60, "a busier line must extend left from the gate");
  const pixels = await flow.evaluate((canvas) => canvas.toDataURL());
  await page.waitForFunction((first) => document.querySelector("canvas")?.toDataURL() !== first, pixels);
  await page.getByRole("timer", { name: "트래픽 남은 시간" }).waitFor();
  await page.waitForFunction(() => /결제 완료 [1-9][0-9,]*명/.test(document.querySelector("canvas")?.textContent ?? ""));
  assert.equal(await flow.evaluate((canvas) => canvas.width), Math.round((await flow.boundingBox()).width * 2));
  await capture(page, "c-queue-monitor");
  await page.emulateMedia({ reducedMotion: "reduce" });
  await page.clock.setFixedTime(new Date());
  await page.reload();
  await flow.waitFor();
  await page.getByText("2초마다 갱신", { exact: true }).waitFor();
  const stable = await flow.evaluate(async (canvas) => {
    const frame = () => new Promise((resolve) => requestAnimationFrame(resolve));
    await frame();
    await frame();
    const settled = canvas.toDataURL();
    await frame();
    await frame();
    return canvas.toDataURL() === settled;
  });
  assert.ok(stable, "reduced motion must keep the canvas still between snapshots");
  await page.getByRole("link", { name: "트래픽 생성" }).click();
  await page.getByRole("button", { name: "중지" }).click();
  await page.getByText("중지됨", { exact: true }).waitFor();
  assert.equal(await page.getByRole("button", { name: "실행", exact: true }).isDisabled(), true);
});

test("an agent assigns, replies and resolves conversation 1042 across service and admin tabs", async (t) => {
  const { page, context } = await mockBrowser(t, { reducedMotion: "reduce" });
  const service = await context.newPage();
  await service.goto("/");
  await service.getByRole("button", { name: "로그인", exact: true }).click();
  await service.getByRole("button", { name: /체험 계정으로/ }).click();
  await service.getByRole("button", { name: "체험 계정" }).waitFor();
  await service.getByRole("button", { name: "상담 챗봇" }).click();
  const chat = service.getByRole("region", { name: "Tourist 상담" });
  await chat.getByRole("button", { name: "문의하기" }).click();
  await chat.getByText(/#1042/).waitFor();
  await chat.getByRole("button", { name: "취소·환불 규정" }).click();
  await chat.getByText(/출발 2일 전까지 취소하면/).waitFor();
  await chat.getByRole("textbox", { name: "상담 메시지" }).fill("좌석을 다른 날로 바꿀 수는 없나요?");
  await chat.getByRole("button", { name: "보내기", exact: true }).click();
  await chat.getByText(/날짜를 변경할 수 없어요/).waitFor();
  await chat.getByRole("button", { name: "도움이 되지 않았어요" }).last().click();
  await chat.getByRole("button", { name: "상담원 연결", exact: true }).click();
  await chat.getByText(/상담원 연결을 기다리고 있어요/).waitFor();

  await signIn(page);
  await page.getByRole("button", { name: /#1042/ }).click();
  const thread = page.getByRole("region", { name: "대화 #1042" });
  await thread.getByText(/상담원에게 인계됨/).waitFor();
  await capture(page, "c-inbox");
  await thread.getByRole("button", { name: "배정받기" }).click();
  const reply = "안녕하세요, 상담원 민지예요. 다른 날짜의 좌석을 함께 확인해 드릴까요?";
  await thread.getByRole("textbox", { name: "고객에게 답장하기" }).fill(reply);
  await thread.getByRole("button", { name: "답장 보내기" }).click();
  await chat.getByText(reply, { exact: true }).waitFor();
  const response = "네 확인 부탁드려요";
  await chat.getByRole("textbox", { name: "상담 메시지" }).fill(response);
  await chat.getByRole("button", { name: "보내기", exact: true }).click();
  await thread.getByText(response, { exact: true }).waitFor();
  await capture(page, "c-inbox-assigned");
  await thread.getByRole("button", { name: "해결로 표시" }).click();
  await chat.getByText("상담은 어떠셨나요?").waitFor();

  await page.getByRole("link", { name: "챗봇 지표" }).click();
  await page.getByRole("heading", { name: "평가 세트 오답률", exact: true }).waitFor();
  await page.getByRole("button", { name: /#1042/ }).waitFor();
  await capture(page, "c-bot-metrics");
  await page.getByRole("button", { name: "틀린 문항 보기" }).click();
  await page.getByRole("dialog", { name: "틀린 문항" }).getByText(/이틀 전 밤 11시/).click();
  await page.getByText("출발 이틀 전 23:59까지 무료", { exact: true }).waitFor();
  await capture(page, "c-wrong-answers");
  await page.getByRole("button", { name: "닫기" }).click();
  await page.getByRole("button", { name: /#1042/ }).click();
  await page.getByRole("dialog", { name: "싫어요 받은 답변" }).getByText(/규정 4.5/).waitFor();
  await page.getByRole("button", { name: "닫기" }).click();

  await page.getByRole("link", { name: "숙소 결제·대사" }).click();
  await page.getByRole("img", { name: "결제 상태 흐름" }).waitFor();
  await page.getByText("토스 응답 지연", { exact: true }).waitFor();
  await capture(page, "c-payments");
  await page.getByRole("link", { name: "행사 관리" }).click();
  await page.getByText("2027 설 특별 예매", { exact: true }).waitFor();
  const register = page.getByRole("button", { name: "새 행사 등록" });
  assert.equal(await register.isDisabled(), true);
  await register.hover();
  await page.getByRole("tooltip").waitFor();
  await capture(page, "c-events");
});
