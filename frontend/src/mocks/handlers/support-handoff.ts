import policy from "../../../../support/src/tourist_support/handoff_policy.json";

const shortRequest = new RegExp(`^${policy.target}\\s*${policy.shortRequest}$`);
const request = new RegExp(`${policy.targetBoundary}${policy.target}\\s*(?:${policy.requestEndings.join("|")})$`);
const clauses = new RegExp(policy.clauseSeparator);
const quoted = new RegExp(policy.quotedSpeech, "g");
const quoteIntro = new RegExp(policy.quoteIntro);
const quoteTail = new RegExp(policy.quoteTail);
const contact = new RegExp(`${policy.target}.{0,25}${policy.contactMention}`, "u");
const withdrawal = new RegExp(`${policy.withdrawal}|${policy.targetBoundary}${policy.target}${policy.targetDecline}`);
const withdrawalCue = new RegExp(policy.withdrawalCue, "i");

export const handoffClarification = policy.clarification;

export function handoffIntent(question: string): "request" | "clarify" | "none" {
  if (shortRequest.test(question.trim())) return "request";

  let requested = false;
  let withdrawn = false;
  const parts = question.replace(quoted, "[인용]").split(clauses).map((part) => part.trim());
  for (const [index, clause] of parts.entries()) {
    if (quoteIntro.test(clause) || quoteTail.test(parts[index + 1] ?? "")) continue;
    if (withdrawal.test(clause) || (requested && withdrawalCue.test(clause))) {
      requested = false;
      withdrawn = true;
    } else if (request.test(clause)) {
      requested = true;
    }
  }
  if (requested) return "request";
  return withdrawn || contact.test(question) ? "clarify" : "none";
}
