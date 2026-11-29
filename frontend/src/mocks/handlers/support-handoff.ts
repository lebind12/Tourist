import policy from "../../../../support/src/tourist_support/handoff_policy.json";

const shortRequest = new RegExp(`^${policy.target}\\s*${policy.shortRequest}$`);
const request = new RegExp(`${policy.targetBoundary}${policy.target}\\s*(?:${policy.requestEndings.join("|")})$`);
const clauses = new RegExp(policy.clauseSeparator);
const contact = new RegExp(`${policy.target}.{0,25}${policy.contactMention}`, "u");
const withdrawal = new RegExp(`${policy.withdrawal}|${policy.targetBoundary}${policy.target}${policy.targetDecline}`);

export const handoffClarification = policy.clarification;

export function handoffIntent(question: string): "request" | "clarify" | "none" {
  const withdrawn = withdrawal.test(question);
  if (!withdrawn) {
    if (shortRequest.test(question.trim())) return "request";
    if (question.split(clauses).some((clause) => request.test(clause.trim()))) return "request";
  }
  return withdrawn || contact.test(question) ? "clarify" : "none";
}
