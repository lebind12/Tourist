import policy from "../../../../support/src/tourist_support/handoff_policy.json";
import { requestsLookup } from "./support-consent";

const shortRequest = new RegExp(`^${policy.target}\\s*${policy.shortRequest}$`);
const politeEnding = policy.politeRequestEnding;
const handoffCommand = `${policy.target}\\s*(?:${policy.handoffDirective}\\s*${politeEnding}|${policy.handoffOtherRequest})`;
const requestPhrase = `${policy.targetBoundary}${handoffCommand}`;
const request = new RegExp(`${requestPhrase}$`);
const sentenceEnd = `[${policy.sentencePunctuation}]`;
const clausePunctuation = policy.quoteClausePunctuation;
const quoteBoundaryMark = `[${policy.sentencePunctuation}${clausePunctuation}]`;
const statementBoundaryMark = `[.!。！${clausePunctuation}]`;
const clauseEnd = `[ \\t]*(?:${quoteBoundaryMark}|[\\r\\n]|$)`;
const pastQuoteLabel = `${policy.pastQuoteContext}${policy.pastQuoteNoun}`;
const attributionEnd = `(?=${clauseEnd}|\\s+${policy.currentQuoteTime}|${policy.clauseSeparator})`;
const currentConfirmation = `${policy.currentQuoteTime}${policy.currentQuoteConfirmation}(?=\\s*(?:${statementBoundaryMark}|$))`;
const followingSeparator = `[\\s${clausePunctuation}]+`;
const followingHandoff = `(?:${policy.currentQuoteTime})?${handoffCommand}(?=${clauseEnd})`;
const connectiveEnd = `(?=[ \\t]*(?:${sentenceEnd}|[\\r\\n]|$)|${followingSeparator}(?:${followingHandoff}|${currentConfirmation}))`;
const pastConnective = `${pastQuoteLabel}\\s*${policy.pastQuoteNominalConnective}`;
const afterPastConnective = new RegExp(
  `(${pastConnective})${followingSeparator}(?=([^${policy.sentencePunctuation}${clausePunctuation}\\r\\n]+))`,
  "g",
);
const lookupInformation = policy.lookupInformationObject;
const lookupRequestAct = new RegExp(
  `(?:(?:${policy.lookupDirective})\\s*${politeEnding}`
    + `|${lookupInformation}(?:을|를)?\\s*알려\\s*${politeEnding}`
    + `|${lookupInformation}(?:이|가|은|는)?\\s*${policy.lookupInformationQuestion}`
    + `|${policy.lookupShortRequest})$`,
);
const pastQuoteAttribution = `${pastQuoteLabel}(?:\\s*(?:${policy.pastQuoteNominalStatement}${attributionEnd}`
  + `|${policy.pastQuoteNominalConnective}${connectiveEnd})|(?=${clauseEnd}))`;
const pastQuoteDenial = `${pastQuoteLabel}${policy.pastQuoteDenial}(?=\\s|${quoteBoundaryMark}|$)`;
const pastQuoteReference = `(?:${pastQuoteAttribution}|${pastQuoteDenial})`;
const speechBoundary = `${sentenceEnd}|${policy.currentTurnBoundary}`;
const clauses = new RegExp(`${speechBoundary}|${policy.clauseSeparator}`);
const delimitedQuote = policy.quotedSpeech;
const quoteBoundary = `${sentenceEnd}|${policy.unmarkedQuoteBoundary}`;
const sentenceContent = `[^${policy.sentencePunctuation}]*`;
const correctionSeparator = `(?:\\s*${statementBoundaryMark}+\\s*|\\s+)`;
const reaffirmedReference = `${pastQuoteReference}${correctionSeparator}${currentConfirmation}`;
const quoteCorrection = `${quoteBoundaryMark}+\\s*${reaffirmedReference}`;
const quotedHandoff = `(?<![^\\s,，:：])(?:(?=${policy.currentQuoteTime})${sentenceContent}${requestPhrase}|${handoffCommand})`;
const correctedQuote = `${sentenceContent}?(?=${quotedHandoff}\\s*${quoteCorrection})`;
const referencedQuote = `${sentenceContent}(?=${quoteBoundaryMark}+\\s*${pastQuoteReference})`;
const unmarkedQuote = `${correctedQuote}|${referencedQuote}|[\\s\\S]*?(?=${quoteBoundary}|$)`;
const introducedQuote = `${policy.quoteIntro}\\s*(?:${delimitedQuote}|${unmarkedQuote})`;
const quoted = new RegExp(`${introducedQuote}|${delimitedQuote}`, "g");
const requestBeforePastContext = new RegExp(
  `(${requestPhrase})\\s*(?:${quoteBoundaryMark}+|[\\r\\n]+)\\s*(?=${policy.pastQuoteContext})`,
  "g",
);
const pastReference = new RegExp(`^${pastQuoteReference}`);
const reaffirmation = new RegExp(`^${reaffirmedReference}`);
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

function separateLookup(match: string, past: string, following: string): string {
  const clause = following.trim();
  return lookupRequestAct.test(clause) && requestsLookup(clause) ? `${past}. ` : match;
}

function scopeRequest(match: string, requestText: string, offset: number, text: string): string {
  const following = text.slice(offset + match.length);
  if (pastReference.test(following) && !reaffirmation.test(following)) return "[인용]. ";
  return `${requestText}. `;
}

export function handoffIntent(question: string): "request" | "clarify" | "none" {
  if (shortRequest.test(question.trim())) return "request";

  let intent: "request" | "clarify" | "none" = "none";
  const speech = question.replace(afterPastConnective, separateLookup);
  const currentSpeech = speech.replace(quoted, "[인용] ").replace(requestBeforePastContext, scopeRequest);
  const parts = currentSpeech.split(clauses).map((part) => part.trim()).filter(Boolean);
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
