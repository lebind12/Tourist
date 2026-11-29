import policy from "../../../../support/src/tourist_support/handoff_policy.json";

const shortRequest = new RegExp(`^${policy.target}\\s*${policy.shortRequest}$`);
const requestPhrase = `${policy.targetBoundary}${policy.target}\\s*(?:${policy.requestEndings.join("|")})`;
const request = new RegExp(`${requestPhrase}$`);
const sentenceEnd = `[${policy.sentencePunctuation}]`;
const clausePunctuation = policy.quoteClausePunctuation;
const quoteBoundaryMark = `[${policy.sentencePunctuation}${clausePunctuation}]`;
const statementBoundaryMark = `[.!。！${clausePunctuation}]`;
const predicateEnd = `(?=\\s|${quoteBoundaryMark}|$)`;
const pastQuoteLabel = policy.pastQuoteLabel;
const pastQuoteAttribution = `${pastQuoteLabel}(?:${policy.pastQuoteNominalPredicate}${predicateEnd}|(?=\\s*(?:${quoteBoundaryMark}|$)))`;
const pastQuoteDenial = `${pastQuoteLabel}${policy.pastQuoteDenial}${predicateEnd}`;
const pastQuoteReference = `(?:${pastQuoteAttribution}|${pastQuoteDenial})`;
const referenceBoundary = `[${clausePunctuation}]+\\s*(?=${pastQuoteReference})`;
const speechBoundary = `${sentenceEnd}|${policy.currentTurnBoundary}|${referenceBoundary}`;
const clauses = new RegExp(`${speechBoundary}|${policy.clauseSeparator}`);
const delimitedQuote = policy.quotedSpeech;
const quoteBoundary = `${sentenceEnd}|${policy.unmarkedQuoteBoundary}`;
const sentenceContent = `[^${policy.sentencePunctuation}]*`;
const currentConfirmation = `${policy.currentQuoteTime}${policy.currentQuoteConfirmation}(?=\\s*(?:${statementBoundaryMark}|$))`;
const correctionSeparator = `(?:\\s*${statementBoundaryMark}+\\s*|\\s+)`;
const quoteCorrection = `${quoteBoundaryMark}+\\s*${pastQuoteDenial}${correctionSeparator}${currentConfirmation}`;
const currentHandoff = `(?<![^\\s,，:：])(?=${policy.currentQuoteTime})${sentenceContent}${requestPhrase}`;
const correctedQuote = `${sentenceContent}?(?=${currentHandoff}\\s*${quoteCorrection})`;
const referencedQuote = `${sentenceContent}(?=${quoteBoundaryMark}+\\s*${pastQuoteReference})`;
const unmarkedQuote = `${correctedQuote}|${referencedQuote}|[\\s\\S]*?(?=${quoteBoundary}|$)`;
const introducedQuote = `${policy.quoteIntro}\\s*(?:${delimitedQuote}|${unmarkedQuote})`;
const quoted = new RegExp(`${introducedQuote}|${delimitedQuote}`, "g");
const quoteTail = new RegExp(policy.quoteTail);
const contact = new RegExp(`${policy.target}.{0,25}${policy.contactMention}`, "u");
const withdrawal = new RegExp(
  `${policy.handoffAction}(?:${policy.withdrawal}|${policy.handoffCancellation})`
    + `|${policy.targetBoundary}${policy.target}${policy.targetDecline}`,
);
const withdrawalCue = new RegExp(policy.withdrawalCue, "i");
const bookingObject = new RegExp(`^${policy.bookingObject}요?$`);
const bookingCancellation = new RegExp(`^${policy.bookingObject}\\s*${policy.bookingCancellation}`);

export const handoffClarification = policy.clarification;

export function handoffIntent(question: string): "request" | "clarify" | "none" {
  if (shortRequest.test(question.trim())) return "request";

  let intent: "request" | "clarify" | "none" = "none";
  const parts = question.replace(quoted, "[인용]").split(clauses).map((part) => part.trim()).filter(Boolean);
  for (const [index, clause] of parts.entries()) {
    const following = parts[index + 1] ?? "";
    if (quoteTail.test(following)) continue;
    if (withdrawal.test(clause)) {
      intent = "clarify";
    } else if (request.test(clause)) {
      intent = "request";
    } else if (intent === "request") {
      const cue = withdrawalCue.exec(clause);
      if (!cue) continue;
      const remainder = clause.slice(cue[0].length);
      if (!bookingObject.test(remainder || following) && !bookingCancellation.test(remainder)) {
        intent = "clarify";
      }
    }
  }
  return intent === "none" && contact.test(question) ? "clarify" : intent;
}
