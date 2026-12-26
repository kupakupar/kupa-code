import {
  isPendingUserInputOptionSelected,
  normalizeSelectedOptionValues,
  type PendingUserInputDraftAnswer,
  resolvePendingUserInputAnswer,
  type ThreadUserInputQuestion,
  togglePendingUserInputOptionSelection,
} from "../gateway/upstream";

type Draft = PendingUserInputDraftAnswer | undefined;

export type AnswerState =
  | "answered"
  /** Left alone, which submits as an answer: none of the options, or no text. */
  | "empty"
  /** Optional, and left without an answer. */
  | "skipped"
  | "missing";

/** A checkbox question that needs a minimum of checks takes no text in their place. */
export const takesOwnAnswer = (question: ThreadUserInputQuestion) =>
  question.allowCustomAnswer !== false &&
  !(question.multiSelect && question.required === true && question.minSelections !== undefined);

/** The user's own text, while it is what would be submitted. */
export const ownAnswer = (question: ThreadUserInputQuestion, draft: Draft) => {
  const text = takesOwnAnswer(question) ? (draft?.customAnswer ?? "") : "";
  return text.trim() === "" ? null : text;
};

/** The labels of what is picked, in the order offered. Empty while the user's own text counts. */
export const pickedLabels = (question: ThreadUserInputQuestion, draft: Draft) =>
  question.options.flatMap((option) =>
    isPendingUserInputOptionSelected(question, draft, option.value ?? option.label)
      ? [option.label]
      : [],
  );

export function answerState(question: ThreadUserInputQuestion, draft: Draft): AnswerState {
  if (resolvePendingUserInputAnswer(question, draft) === null) {
    return question.required === false && !draft?.attachmentsBlocked ? "skipped" : "missing";
  }
  const given =
    ownAnswer(question, draft) !== null ||
    pickedLabels(question, draft).length > 0 ||
    (draft?.attachmentCount ?? 0) > 0;
  return given ? "answered" : "empty";
}

/** Picks or unpicks an option. Text written before stays beside it, unused, to come back to. */
export function pickOption(
  question: ThreadUserInputQuestion,
  draft: Draft,
  value: string,
): PendingUserInputDraftAnswer {
  const written = ownAnswer(question, draft);
  const kept = normalizeSelectedOptionValues(question, draft?.selectedOptionValues);
  // The picks were set aside for the text, so pressing one of them brings it back.
  const base =
    written === null ? draft : { selectedOptionValues: kept.filter((entry) => entry !== value) };
  const unused = written ?? draft?.unusedCustomAnswer;
  return {
    ...togglePendingUserInputOptionSelection(question, base, value),
    ...(unused === undefined ? {} : { unusedCustomAnswer: unused }),
  };
}

/** Writes the user's own answer. The picks stay, and count again once the text is cleared. */
export function writeAnswer(
  question: ThreadUserInputQuestion,
  draft: Draft,
  text: string,
): PendingUserInputDraftAnswer {
  const kept = normalizeSelectedOptionValues(question, draft?.selectedOptionValues);
  return { customAnswer: text, ...(kept.length === 0 ? {} : { selectedOptionValues: kept }) };
}
