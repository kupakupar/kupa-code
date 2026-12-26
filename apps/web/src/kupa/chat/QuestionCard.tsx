import { Link } from "@tanstack/react-router";
import { T, useGT } from "gt-react";
import { CheckIcon, ChevronDownIcon, CircleAlertIcon } from "lucide-react";
import { type ReactNode, useId, useRef, useState } from "react";

import ChatMarkdown from "~/components/ChatMarkdown";
import { Badge } from "~/components/ui/badge";
import { Button } from "~/components/ui/button";
import { Checkbox } from "~/components/ui/checkbox";
import { Collapsible, CollapsiblePanel, CollapsibleTrigger } from "~/components/ui/collapsible";
import { Radio, RadioGroup } from "~/components/ui/radio-group";
import { Spinner } from "~/components/ui/spinner";
import { Textarea } from "~/components/ui/textarea";
import { cn } from "~/lib/utils";
import { textDirection } from "~/textDirection";
import { buildThreadRouteParams } from "~/threadRoutes";
import { GroupMemberAvatar } from "../design/Avatar";
import type { ThreadUserInputQuestion } from "../gateway/upstream";
import { useChatStore } from "../gateway/chatStore";
import { type GroupQuestion, useQuestionAnswers } from "../gateway/useGroupQuestions";
import { activeRunOf } from "../model/rooms";
import { useMemberFolders } from "../gateway/useMemberFolders";
import {
  answerState,
  ownAnswer,
  pickedLabels,
  pickOption,
  takesOwnAnswer,
  writeAnswer,
} from "../model/questions";
import type { GroupChatMember } from "../model/types";
import { StopRuns } from "./StopRuns";

type Answers = ReturnType<typeof useQuestionAnswers>;
type Draft = Answers["drafts"][string] | undefined;

function QuestionText({ asked, text }: { asked: GroupQuestion; text: string }) {
  const folder = useMemberFolders()(asked.member);
  return <ChatMarkdown text={text} cwd={folder} threadRef={asked.threadRef} lineBreaks />;
}

/** One option. The preview stays outside the label, since it can hold links of its own. */
function Option({
  asked,
  option,
  picked,
  disabled,
  control,
}: {
  asked: GroupQuestion;
  option: ThreadUserInputQuestion["options"][number];
  picked: boolean;
  disabled: boolean;
  control: ReactNode;
}) {
  return (
    <div className={cn("rounded-md", picked && "bg-accent")}>
      <label
        className={cn(
          "flex items-start gap-2.5 px-2 py-1.5",
          disabled ? "opacity-64" : "cursor-pointer hover:bg-accent/60",
        )}
      >
        <span className="flex h-(--text-line) shrink-0 items-center [--text-line:1.4375rem]">
          {control}
        </span>
        <span className="min-w-0 flex-1 wrap-anywhere">
          <span className="kupa-body block" dir={textDirection(option.label)}>
            {option.label}
          </span>
          {option.description === option.label ? null : (
            <span
              className="kupa-label block text-muted-foreground"
              dir={textDirection(option.description)}
            >
              {option.description}
            </span>
          )}
        </span>
      </label>
      {option.preview ? (
        <div className="kupa-label ps-9 pe-2 pb-1.5">
          <QuestionText asked={asked} text={option.preview} />
        </div>
      ) : null}
    </div>
  );
}

function OwnAnswer({
  question,
  draft,
  disabled,
  onWrite,
}: {
  question: ThreadUserInputQuestion;
  draft: Draft;
  disabled: boolean;
  onWrite: (text: string) => void;
}) {
  const gt = useGT();
  const written = draft?.customAnswer ?? "";
  const unused = written === "" ? (draft?.unusedCustomAnswer ?? "") : "";
  const hasOptions = question.options.length > 0;
  return (
    <div className="flex flex-col gap-1 px-2">
      <Textarea
        size="sm"
        rows={hasOptions ? 1 : 3}
        disabled={disabled}
        value={written || unused}
        dir={textDirection(written || unused)}
        aria-label={gt`Your own answer`}
        placeholder={hasOptions ? gt`Or write your own answer` : gt`Write your answer`}
        onChange={(event) => onWrite(event.currentTarget.value)}
      />
      {unused !== "" ? (
        <p className="kupa-label flex flex-wrap items-center gap-x-1 text-muted-foreground">
          <T>An option is picked, so this text will not be submitted.</T>
          <Button size="xs" variant="link" disabled={disabled} onClick={() => onWrite(unused)}>
            <T>Use the text instead</T>
          </Button>
        </p>
      ) : hasOptions && written.trim() !== "" ? (
        <p className="kupa-label text-muted-foreground">
          <T>Your text will be submitted instead of the options.</T>
        </p>
      ) : null}
    </div>
  );
}

function QuestionStep({
  asked,
  question,
  answers,
}: {
  asked: GroupQuestion;
  question: ThreadUserInputQuestion;
  answers: Answers;
}) {
  const gt = useGT();
  const textId = useId();
  const draft = answers.drafts[question.id];
  const disabled = !answers.editable;
  const picked = new Set(pickedLabels(question, draft));
  const pick = (value: string) =>
    answers.edit(question, (current) => pickOption(question, current, value));
  const valueOf = (option: ThreadUserInputQuestion["options"][number]) =>
    option.value ?? option.label;
  const options = question.options.map((option) => (
    <Option
      key={valueOf(option)}
      asked={asked}
      option={option}
      picked={picked.has(option.label)}
      disabled={disabled}
      control={
        question.multiSelect ? (
          <Checkbox
            checked={picked.has(option.label)}
            disabled={disabled}
            onCheckedChange={() => pick(valueOf(option))}
          />
        ) : (
          <Radio value={valueOf(option)} />
        )
      }
    />
  ));
  const single = question.options.find((option) => picked.has(option.label));
  const minimum = question.minSelections ?? 1;
  return (
    <div className="flex flex-col gap-2">
      <div id={textId} className="kupa-body px-2">
        <QuestionText asked={asked} text={question.question} />
      </div>
      {question.initialAnswer !== undefined && draft?.customAnswer === question.initialAnswer ? (
        <p className="kupa-label px-2 text-muted-foreground">
          {gt`${{ name: asked.member.name }} suggested this answer. You can change it.`}
        </p>
      ) : null}
      {question.options.length === 0 ? null : question.multiSelect ? (
        <div role="group" aria-labelledby={textId} className="flex flex-col gap-0.5">
          <p className="kupa-label px-2 text-muted-foreground">
            {minimum > 1
              ? gt`Pick at least ${{ minimum }}`
              : question.required
                ? gt`Pick one or more`
                : gt`Pick any that apply, or none`}
          </p>
          {options}
        </div>
      ) : (
        <RadioGroup
          aria-labelledby={textId}
          disabled={disabled}
          value={single === undefined ? null : valueOf(single)}
          onValueChange={(value) => pick(String(value))}
        >
          <div className="flex flex-col gap-0.5">{options}</div>
        </RadioGroup>
      )}
      {takesOwnAnswer(question) ? (
        <OwnAnswer
          question={question}
          draft={draft}
          disabled={disabled}
          onWrite={(text) =>
            answers.edit(question, (current) => writeAnswer(question, current, text))
          }
        />
      ) : null}
    </div>
  );
}

/** What would be submitted for one question, in full. */
function AnswerText({ question, draft }: { question: ThreadUserInputQuestion; draft: Draft }) {
  const gt = useGT();
  const state = answerState(question, draft);
  const labels = pickedLabels(question, draft).map((label) => (
    <span key={label} dir={textDirection(label)}>
      {label}
    </span>
  ));
  if (state === "missing") {
    const minimum = question.minSelections ?? 1;
    return (
      <span className="flex flex-col gap-0.5">
        {labels}
        <span className="flex items-center gap-1.5 text-warning-foreground">
          <CircleAlertIcon aria-hidden className="size-3.5 shrink-0" />
          {labels.length > 0 ? gt`Pick at least ${{ minimum }}` : <T>Not answered yet</T>}
        </span>
      </span>
    );
  }
  if (state !== "answered") {
    return (
      <span className="text-muted-foreground">
        {question.multiSelect ? (
          <T>None of the options</T>
        ) : (
          <T>Optional, left without an answer</T>
        )}
      </span>
    );
  }
  const text = ownAnswer(question, draft);
  const files = draft?.attachmentCount ?? 0;
  return (
    <span className="flex flex-col gap-0.5">
      {text !== null ? (
        <span className="whitespace-pre-wrap" dir={textDirection(text)}>
          {text}
        </span>
      ) : (
        labels
      )}
      {files > 0 ? (
        <span className="text-muted-foreground">{gt`Files attached: ${{ files }}`}</span>
      ) : null}
    </span>
  );
}

function Review({
  asked,
  answers,
  onChange,
}: {
  asked: GroupQuestion;
  answers: Answers;
  onChange: (index: number) => void;
}) {
  const gt = useGT();
  return (
    <div className="flex flex-col gap-2 px-2">
      <p className="kupa-label text-muted-foreground">
        <T>Nothing has been submitted yet. Once submitted, the answers cannot be taken back.</T>
      </p>
      <ol className="flex flex-col divide-y">
        {asked.request.questions.map((question, index) => (
          <li key={question.id} className="flex items-start gap-3 py-2">
            <div className="min-w-0 flex-1 wrap-anywhere">
              <div className="kupa-label text-muted-foreground">
                <QuestionText asked={asked} text={question.question} />
              </div>
              <div className="kupa-body mt-1 font-medium">
                <AnswerText question={question} draft={answers.drafts[question.id]} />
              </div>
            </div>
            <Button
              size="xs"
              variant="outline"
              disabled={!answers.editable}
              aria-label={gt`Change the answer to ${{ question: question.header }}`}
              onClick={() => onChange(index)}
            >
              <T context="verb, edits an answer before it is submitted">Change</T>
            </Button>
          </li>
        ))}
      </ol>
    </div>
  );
}

function Status({ asked, answers }: { asked: GroupQuestion; answers: Answers }) {
  const gt = useGT();
  const { questions, responseCapability } = asked.request;
  if (answers.submission === "sending") {
    return (
      <Badge variant="outline">
        <Spinner />
        <T>Submitting</T>
      </Badge>
    );
  }
  if (answers.submission === "sent") {
    return (
      <Badge variant="success">
        <CheckIcon />
        <T>Submitted</T>
      </Badge>
    );
  }
  if (responseCapability === "not_resumable") {
    return (
      <Badge variant="outline">
        <T>Can no longer be answered</T>
      </Badge>
    );
  }
  const answered = questions.filter(
    (question) => answerState(question, answers.drafts[question.id]) === "answered",
  ).length;
  if (answered === questions.length) {
    return (
      <Badge variant="info">
        <T>Not submitted yet</T>
      </Badge>
    );
  }
  return (
    <Badge variant="warning">
      {answered === 0
        ? gt`Waiting for you`
        : gt`${{ answered }} of ${{ total: questions.length }} answered`}
    </Badge>
  );
}

function Steps({
  asked,
  answers,
  current,
  onOpen,
}: {
  asked: GroupQuestion;
  answers: Answers;
  current: number;
  onOpen: (index: number) => void;
}) {
  const gt = useGT();
  const { questions } = asked.request;
  const step = (index: number, label: string, done: boolean) => (
    <li key={index} className="min-w-0">
      <Button
        size="xs"
        variant={index === current ? "secondary" : "ghost"}
        aria-current={index === current ? "step" : undefined}
        className="max-w-48"
        onClick={() => onOpen(index)}
      >
        {done ? <CheckIcon aria-label={gt`Answered`} /> : null}
        <span className="truncate">{label}</span>
      </Button>
    </li>
  );
  return (
    <ol aria-label={gt`Questions`} className="flex flex-wrap gap-1">
      {questions.map((question, index) =>
        step(
          index,
          `${index + 1}. ${question.header}`,
          answerState(question, answers.drafts[question.id]) === "answered",
        ),
      )}
      {step(questions.length, gt`Check and submit`, false)}
    </ol>
  );
}

/**
 * A member's questions, answered where they were asked. Every question can be opened and changed
 * in any order until the user submits all of them together.
 */
function QuestionCard({
  asked,
  open,
  onOpenChange,
  onStop,
}: {
  asked: GroupQuestion;
  open: boolean;
  onOpenChange: (open: boolean) => void;
  onStop: (member: GroupChatMember) => void;
}) {
  const gt = useGT();
  const answers = useQuestionAnswers(asked);
  const [reviewing, setReviewing] = useState(false);
  const { member, subagent, request, threadRef } = asked;
  const { questions } = request;
  const several = questions.length > 1;
  const last = questions.length - 1;
  const current = several && reviewing ? questions.length : answers.step;
  const question = questions[current];
  const name = subagent === null ? member.name : `${member.name} · ${subagent}`;
  const content = useRef<HTMLDivElement>(null);
  const openStep = (index: number) => {
    // Off the button, which is about to become another one: a held Enter would press that too.
    content.current?.focus();
    setReviewing(index > last);
    if (index <= last) answers.goTo(index);
  };
  return (
    <Collapsible
      open={open}
      onOpenChange={onOpenChange}
      render={<section aria-label={gt`Question from ${{ name }}`} />}
      className="kupa-corner shrink-0 border bg-card"
    >
      <div className="flex items-center gap-2 p-2">
        <CollapsibleTrigger className="group/question flex min-w-0 flex-1 items-center gap-2 rounded-md text-start outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-inset">
          <GroupMemberAvatar member={member} size="sm" />
          <span className="kupa-label min-w-0 flex-1 truncate font-medium">
            {gt`${{ name }} is asking you`}
          </span>
          <Status asked={asked} answers={answers} />
          <ChevronDownIcon
            aria-hidden
            className="size-4 shrink-0 text-muted-foreground transition-transform duration-200 group-aria-expanded/question:rotate-180 motion-reduce:transition-none"
          />
        </CollapsibleTrigger>
        <Button
          size="xs"
          variant="ghost"
          render={
            <Link to="/$environmentId/$threadId" params={buildThreadRouteParams(threadRef)} />
          }
        >
          <T>Open chat</T>
        </Button>
      </div>
      <CollapsiblePanel>
        <div className="flex flex-col gap-2 px-2 pb-2">
          {several ? (
            <Steps asked={asked} answers={answers} current={current} onOpen={openStep} />
          ) : null}
          <div ref={content} tabIndex={-1} className="outline-none">
            {question === undefined ? (
              <Review asked={asked} answers={answers} onChange={openStep} />
            ) : (
              <QuestionStep key={question.id} asked={asked} question={question} answers={answers} />
            )}
          </div>
          {answers.error === null ? null : (
            <p role="alert" className="kupa-label px-2 text-destructive-foreground wrap-anywhere">
              {answers.error}
            </p>
          )}
          {answers.submission === "sent" ? (
            <p role="status" className="kupa-label px-2 text-muted-foreground">
              {gt`Submitted. ${{ name }} has not picked it up yet.`}
            </p>
          ) : request.responseCapability === "not_resumable" ? (
            <p className="kupa-label px-2 text-muted-foreground">
              {gt`The process that asked has ended. Send ${{ name: member.name }} a message to go on.`}
            </p>
          ) : !answers.permitted ? (
            <p className="kupa-label px-2 text-muted-foreground">
              <T>This connection can read the question but not answer it.</T>
            </p>
          ) : null}
          <div className="flex flex-wrap items-center justify-end gap-2 pt-1">
            <span className="me-auto">
              {request.dismissible ? (
                <Button
                  size="sm"
                  variant="ghost"
                  disabled={!answers.editable}
                  onClick={() => {
                    onOpenChange(true);
                    void answers.dismiss();
                  }}
                >
                  <T>Do not answer</T>
                </Button>
              ) : subagent === null && answers.editable && activeRunOf(member) !== null ? (
                <StopRuns
                  members={[member]}
                  label={gt`Stop instead of answering`}
                  hint={gt`${{ name: member.name }} waits for an answer. To leave it unanswered, stop the task.`}
                  button={
                    <Button size="sm" variant="ghost">
                      <T>Stop instead of answering</T>
                    </Button>
                  }
                  onStop={() => onStop(member)}
                />
              ) : null}
            </span>
            {several && current > 0 ? (
              <Button size="sm" variant="outline" onClick={() => openStep(current - 1)}>
                <T context="goes to the previous question">Back</T>
              </Button>
            ) : null}
            {several && current <= last ? (
              <Button size="sm" onClick={() => openStep(current + 1)}>
                {current === last ? (
                  <T>Check answers</T>
                ) : (
                  <T context="goes to the next question">Next</T>
                )}
              </Button>
            ) : (
              <Button
                size="sm"
                disabled={!answers.editable || !answers.complete}
                onClick={(event) => {
                  // The second half of a double click on the button that was here before.
                  if (event.detail > 1) return;
                  onOpenChange(true);
                  void answers.submit();
                }}
              >
                {gt`Submit to ${{ name }}`}
              </Button>
            )}
          </div>
        </div>
      </CollapsiblePanel>
    </Collapsible>
  );
}

/**
 * The group's open questions, one unfolded at a time, starting with the one that has waited
 * longest. Submitting one does not unfold the next: that would put another member's submit button
 * under a second click meant for this one.
 */
export function QuestionCards({
  questions,
  onStop,
}: {
  questions: ReadonlyArray<GroupQuestion>;
  onStop: (member: GroupChatMember) => void;
}) {
  // Undefined until the user unfolds, folds or submits a card. Null while they are all folded.
  const [chosen, setChosen] = useState<string | null>();
  const focusedQuestion = useChatStore((state) => state.focusedQuestion);
  const [appliedFocusNonce, setAppliedFocusNonce] = useState(0);
  if (focusedQuestion !== null && focusedQuestion.nonce !== appliedFocusNonce) {
    const match = questions.find((asked) => asked.member.key === focusedQuestion.memberKey);
    if (match !== undefined) {
      setAppliedFocusNonce(focusedQuestion.nonce);
      setChosen(match.key);
    }
  }
  // Once all are answered the next one to come in unfolds again.
  if (questions.length === 0 && chosen !== undefined) setChosen(undefined);
  const open = chosen === undefined ? questions[0]?.key : chosen;
  return questions.map((asked) => (
    <QuestionCard
      key={asked.key}
      asked={asked}
      open={asked.key === open}
      onOpenChange={(next) => setChosen(next ? asked.key : null)}
      onStop={onStop}
    />
  ));
}
