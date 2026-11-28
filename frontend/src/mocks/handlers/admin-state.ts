import { dayMs, shiftDate, today, type Schemas } from "./mock-http";
import { rules, supportStore, listSupportRecords } from "./support-state";

export const publicAdmin = { id: "admin-demo", displayName: "민지", role: "DEMO" } as const;
const durationSeconds = 3600;
const tokenKey = "tourist-mock-admin-tokens";
let memoryTokens: Record<string, number> = {};

function readTokens(): Record<string, number> {
  try {
    if (typeof window !== "undefined") return JSON.parse(sessionStorage.getItem(tokenKey) ?? "{}") ?? {};
  } catch { /* Use memory when mock session storage is unavailable. */ }
  return memoryTokens;
}

function storeTokens(tokens: Record<string, number>) {
  memoryTokens = tokens;
  try {
    if (typeof window !== "undefined") sessionStorage.setItem(tokenKey, JSON.stringify(tokens));
  } catch { /* Keep the token usable in this document. */ }
}

export function createAdminSession(): Schemas["AdminSession"] {
  const accessToken = crypto.randomUUID();
  const now = Date.now();
  const tokens = Object.fromEntries(Object.entries(readTokens()).filter(([, expiry]) => expiry > now));
  tokens[accessToken] = now + durationSeconds * 1000;
  storeTokens(tokens);
  return { accessToken, tokenType: "Bearer", expiresIn: durationSeconds, role: publicAdmin.role, displayName: publicAdmin.displayName };
}

export function mockAdmin(request: Request) {
  const token = /^Bearer (\S+)$/i.exec(request.headers.get("Authorization") ?? "")?.[1];
  if (!token) return;
  const tokens = readTokens();
  if (Object.hasOwn(tokens, token) && tokens[token] > Date.now()) return publicAdmin;
}

export function clearAdminTokens() { storeTokens({}); }

const paymentHold = { id: "payment-checking", article: "규정 5.1 결제 확인 중",
  text: "결제 결과를 확인할 때까지 해당 객실이나 좌석의 홀드를 유지한다." };
const lateCheckIn = { id: "late-check-in", article: "규정 2.4 늦은 체크인",
  text: "자정 이후 도착할 때는 예약한 숙소에 미리 연락한다." };
const lodgingCancellation = { id: "lodging-cancel", article: "규정 2.3 숙소 예약 취소",
  text: "체크인 당일 취소는 환불하지 않는다." };
const transportCancellation = { id: "ordinary-transport-cancel", article: "규정 3.1 일반 교통편 취소",
  text: "출발 당일 출발 전 취소에는 결제 금액의 5%가 부과된다." };
const individualPayment = { id: "individual-payment", article: "규정 5.2 예약별 결제",
  text: "하나의 예약에 하나의 결제가 대응한다." };

const wrongQuestions: Schemas["AdminWrongAnswer"][] = [
  { id: "Q-018", question: "명절 승차권을 출발 이틀 전 밤 11시에 취소하면 수수료가 있나요?",
    expected: "출발 이틀 전 23:59까지 무료", answer: "48시간 미만이므로 10%", citations: [rules.refund] },
  { id: "Q-026", question: "명절 승차권을 다른 날짜로 바꿀 수 있나요?",
    expected: "취소 후 일반 예매", answer: "날짜 변경 가능", citations: [rules.change] },
  { id: "Q-041", question: "숙소를 체크인 당일 정오에 취소하면 환불되나요?",
    expected: "당일 취소는 환불 없음", answer: "당일 정오까지 무료 취소", citations: [lodgingCancellation] },
  { id: "Q-053", question: "결제 확인 중 같은 좌석을 다시 예매해도 되나요?",
    expected: "결제 결과 확인까지 기존 좌석 홀드", answer: "좌석을 다시 선택해 결제", citations: [paymentHold] },
  { id: "Q-061", question: "숙소에 새벽 1시에 도착해도 되나요?",
    expected: "숙소에 사전 연락", answer: "연락 없이 도착 가능", citations: [lateCheckIn] },
  { id: "Q-074", question: "일반 고속버스 출발 당일 취소 수수료는 얼마인가요?",
    expected: "출발 전이면 결제 금액의 5%", answer: "출발 전에 취소하면 수수료 없음", citations: [transportCancellation] },
  { id: "Q-098", question: "장바구니에 담긴 예약을 한꺼번에 결제할 수 있나요?",
    expected: "예약별로 결제", answer: "장바구니 단위로 결제", citations: [individualPayment] },
  { id: "Q-117", question: "결제 확인 중 홀드 시간이 지나면 좌석이 풀리나요?",
    expected: "결제 확인까지 홀드 유지", answer: "홀드 시간이 지나면 즉시 해제", citations: [paymentHold] },
];

function demoDislikes(): Schemas["AdminDislikedAnswer"][] {
  const samples = [
    ["1035", "카드 승인은 됐는데 결제 확인 중이에요.", "결제를 확인하는 동안 좌석은 유지돼요.", paymentHold],
    ["1026", "자정이 지나서 체크인해도 되나요?", "자정이 지난다면 숙소에 미리 연락해 주세요.", lateCheckIn],
    ["1023", "다른 날짜 승차권으로 바꿀 수 있나요?", "명절 승차권은 취소 후 일반 예매로 다시 예약해 주세요.", rules.change],
  ] as const;
  return samples.map(([conversationId, question, text, citation], index) => ({
    conversationId, question, message: { id: "demo-dislike-" + conversationId, role: "BOT",
      author: "Tourist 챗봇", text, createdAt: new Date(Date.now() - (index + 1) * dayMs).toISOString(),
      citations: [citation], reaction: "DISLIKE" },
  }));
}

export function adminBotMetrics(): Schemas["AdminBotMetrics"] {
  return supportStore.read((state) => {
    const records = listSupportRecords(state).filter(({ conversation }) => Date.parse(conversation.updatedAt) >= Date.now() - 7 * dayMs);
    const bots = records.flatMap((record) => record.messages).filter((message) => message.role === "BOT");
    const dislikedAnswers = records.flatMap(({ conversation, messages }) => messages.flatMap((message, index) =>
      message.reaction === "DISLIKE" ? [{ conversationId: conversation.id, question: messages[index - 1]?.text ?? "", message }] : []));
    const likes = 149 + bots.filter((message) => message.reaction === "LIKE").length;
    const dislikes = 35 + dislikedAnswers.length;
    const conversations = records.filter((record) => record.ownerId !== null);
    const sentToAgent = conversations.filter(({ conversation }) => conversation.handoff).length;
    const resolvedByBot = conversations.filter(({ conversation }) => conversation.status === "RESOLVED" && !conversation.handoff).length;
    const count = 100 + conversations.length;
    const rates = { autoResolutionRate: (72 + resolvedByBot) / count, handoffRate: (18 + sentToAgent) / count,
      dislikeRate: dislikes / (likes + dislikes), evaluationErrorRate: wrongQuestions.length / 120 };
    const trend = [
      [0.68, 0.22, 0.24, 0.083], [0.70, 0.20, 0.21, 0.075], [0.67, 0.23, 0.23, 0.092],
      [0.73, 0.18, 0.22, 0.075], [0.71, 0.20, 0.18, 0.067], [0.75, 0.16, 0.20, 0.058],
    ].map(([autoResolutionRate, handoffRate, dislikeRate, evaluationErrorRate], index) => ({
      date: shiftDate(today(), index - 6), autoResolutionRate, handoffRate, dislikeRate, evaluationErrorRate,
    }));
    trend.push({ date: today(), ...rates });
    return {
      windowDays: 7, conversations: count, autoResolutionRate: rates.autoResolutionRate, handoffRate: rates.handoffRate,
      reactions: { likes, dislikes, dislikeRate: rates.dislikeRate },
      evaluation: { questionCount: 120, wrongCount: wrongQuestions.length, errorRate: rates.evaluationErrorRate, wrongQuestions },
      dislikedAnswers: [...dislikedAnswers, ...demoDislikes()], trend,
    };
  });
}

export function adminPayments(): Schemas["AdminPayments"] {
  const now = Date.now();
  const timeAgo = (minutes: number) => new Date(now - minutes * 60_000).toISOString();
  return {
    counts: { pending: 12, checking: 3, confirmed: 248, expired: 7, cancelled: 14 },
    unknown: [
      { id: "P-412", reservationId: "R-2293", amount: 119600, checkingSince: timeAgo(3), reason: "토스 응답 지연" },
      { id: "P-418", reservationId: "R-2298", amount: 184000, checkingSince: timeAgo(2), reason: "웹훅 대기" },
      { id: "P-421", reservationId: "R-2301", amount: 39700, checkingSince: timeAgo(1), reason: "승인 결과 불명" },
    ],
    reconciliations: [
      { at: timeAgo(1), checked: 9, confirmed: 5, cancelled: 1, remaining: 3 },
      { at: timeAgo(2), checked: 5, confirmed: 3, cancelled: 1, remaining: 1 },
    ],
    compensations: [
      { at: timeAgo(2), reservationId: "R-2290", action: "HOLD_RELEASED", reason: "승인 실패 확인", amount: 0 },
      { at: timeAgo(5), reservationId: "R-2286", action: "REFUNDED", reason: "취소 후 승인 확인", amount: 59800 },
    ],
  };
}
