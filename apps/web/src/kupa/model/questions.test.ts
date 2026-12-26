import { describe, expect, it } from "vite-plus/test";

import { resolvePendingUserInputAnswer, type ThreadUserInputQuestion } from "../gateway/upstream";
import { answerState, pickOption, writeAnswer } from "./questions";

const question = {
  id: "migration",
  header: "Database",
  question: "How should the migration run?",
  options: [
    { label: "Online", description: "No downtime" },
    { label: "Offline", description: "Ten minutes of downtime" },
  ],
  multiSelect: false,
  required: true,
} satisfies ThreadUserInputQuestion;

describe("changing an answer before it is submitted", () => {
  it("submits what was chosen last, and keeps the other one to come back to", () => {
    const written = writeAnswer(question, undefined, "One machine first");
    expect(resolvePendingUserInputAnswer(question, written)).toBe("One machine first");

    const picked = pickOption(question, written, "Offline");
    expect(resolvePendingUserInputAnswer(question, picked)).toBe("Offline");
    expect(picked.unusedCustomAnswer).toBe("One machine first");

    const again = writeAnswer(question, picked, picked.unusedCustomAnswer ?? "");
    expect(resolvePendingUserInputAnswer(question, again)).toBe("One machine first");
    expect(resolvePendingUserInputAnswer(question, writeAnswer(question, again, ""))).toBe(
      "Offline",
    );
  });

  it("does not call a question answered before it can be submitted", () => {
    const atLeastTwo = { ...question, multiSelect: true, minSelections: 2 };
    const one = pickOption(atLeastTwo, undefined, "Online");
    expect(answerState(atLeastTwo, one)).toBe("missing");
    expect(answerState(atLeastTwo, pickOption(atLeastTwo, one, "Offline"))).toBe("answered");
    expect(answerState({ ...question, multiSelect: true, required: false }, undefined)).toBe(
      "empty",
    );
  });
});
