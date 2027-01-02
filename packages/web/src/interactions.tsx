import type {
  InteractionQuestion,
  PendingInteraction,
  ResolvedInteraction,
  Run,
} from "@syn7xx/opencode-dynamic-workflows/protocol"
import { createMemo, createSignal, For, Index, onCleanup, onMount, Show } from "solid-js"

import { ActionButton, CodeBlock, Link, Tag } from "./components"
import { useApp } from "./context"
import { clockTime, formatDuration, fullTime, relativeTime } from "./format"
import { plural, t } from "./i18n/i18n"
import { computeAnswers, isComplete } from "./interactions-form"
import { unitPath } from "./router"
import { answerLabel, ixHeader, ixPrompt, optionDescription } from "./server-text"

const KIND_KEYS: Record<string, string> = {
  question: "ix.kindQuestion",
  permission: "ix.kindPermission",
  approval: "ix.kindApproval",
}
const ORIGIN_KEYS: Record<string, string> = {
  script: "ix.originScript",
  agent: "ix.originAgent",
  permission: "ix.originPermission",
  engine: "ix.originEngine",
}

/** The localized label for an interaction kind/origin; unknown server values are shown verbatim. */
function kindLabel(kind: string): string {
  const key = KIND_KEYS[kind]
  return key ? t(key) : kind
}

function originLabel(origin: string): string {
  const key = ORIGIN_KEYS[origin]
  return key ? t(key) : origin
}

const OUTCOME_KEYS: Record<string, string> = {
  rejected: "ix.outcomeRejected",
  cancelled: "ix.outcomeCancelled",
}

/** The localized resolution outcome; unknown server values are shown verbatim. */
function outcomeLabel(outcome: string): string {
  const key = OUTCOME_KEYS[outcome]
  return key ? t(key) : outcome
}

function unitName(run: Run, unitId: string | null): string | null {
  if (!unitId) return null
  const unit = run.units.find((candidate) => candidate.unitId === unitId)
  return unit ? (unit.label ?? `${unit.subagent} #${unit.ordinal}`) : unitId
}

/**
 * Whether this interaction can be answered by clicking one of its option plates. Permission and approval
 * interactions carry a synthesized question with their options, so they qualify too — only a free-text or
 * multiple-choice question needs the form.
 */
export function isOneClick(interaction: PendingInteraction): boolean {
  const questions = interaction.questions
  return (
    interaction.kind !== "question" ||
    (questions.length === 1 && !questions[0]!.multiple && !questions[0]!.custom && questions[0]!.options.length > 0)
  )
}

/** The options a one-click card offers; empty for anything that needs the form. */
export function oneClickOptions(
  interaction: PendingInteraction,
): { label: string; description: string; recommended?: boolean }[] {
  return isOneClick(interaction) ? (interaction.questions[0]?.options ?? []) : []
}

export function InteractionsPanel(props: { run: Run }) {
  const app = useApp()
  const pending = () => props.run.interactions
  /**
   * The digit target: the first pending one-click card, and the ONLY one that prints its 1–9 badges. The listener
   * is bound once for the panel — per-card listeners answered every pending ask on one keypress, with the same
   * option sent to all of them — and the badges follow the same choice, so the number a card shows is the number
   * that answers it.
   */
  const digitTarget = () => pending().find((interaction) => oneClickOptions(interaction).length > 0)
  const onKey = (event: KeyboardEvent) => {
    if (event.metaKey || event.ctrlKey || event.altKey) return
    if ((event.target as HTMLElement | null)?.closest("input, textarea, select, [contenteditable]")) return
    const target = digitTarget()
    if (!target) return
    const options = oneClickOptions(target)
    const digit = Number(event.key)
    if (!Number.isInteger(digit) || digit < 1 || digit > options.length) return
    event.preventDefault()
    void app.api.reply(props.run.runId, target.interactionId, [[options[digit - 1]!.label]])
  }
  onMount(() => window.addEventListener("keydown", onKey))
  onCleanup(() => window.removeEventListener("keydown", onKey))
  return (
    <section
      class="panel interactions"
      id="run-waiting"
      aria-labelledby="interactions-title"
      data-attention={pending().length > 0 ? "" : undefined}
    >
      <header class="panel-head">
        <h2 id="interactions-title">
          {pending().length > 0 ? t("ix.titleWaiting") : t("ix.title")}
          <Show when={pending().length > 0}>
            <span class="ix-count num">{pending().length}</span>
          </Show>
        </h2>
      </header>
      <Show when={pending().length > 0} fallback={<p class="muted pad">{t("ix.nothing")}</p>}>
        <For each={pending()}>
          {(interaction) => (
            <PendingCard
              run={props.run}
              interaction={interaction}
              digitTarget={digitTarget()?.interactionId === interaction.interactionId}
            />
          )}
        </For>
      </Show>
      <Show when={props.run.resolved.length > 0}>
        <details class="resolved">
          <summary>{plural("count.resolved", props.run.resolved.length)}</summary>
          <ul class="resolved-list">
            <For each={props.run.resolved.toReversed()}>
              {(record) => <ResolvedRow run={props.run} record={record} />}
            </For>
          </ul>
        </details>
      </Show>
    </section>
  )
}

function PendingCard(props: { run: Run; interaction: PendingInteraction; digitTarget: boolean }) {
  const app = useApp()
  const i = () => props.interaction
  const unit = () => unitName(props.run, i().unitId)
  const readOnly = () => i().form !== undefined
  const reply = (answers: string[][]) => app.api.reply(props.run.runId, i().interactionId, answers)
  const titleId = () => `ix-${i().interactionId}`
  const answers = () => oneClickOptions(i())

  return (
    <article class="ix-card" data-kind={i().kind} aria-labelledby={titleId()}>
      <header class="ix-head">
        <span class="ix-kind" id={titleId()}>
          {kindLabel(i().kind)}
        </span>
        <span class="ix-meta">
          {originLabel(i().origin)}
          <Show when={unit()}>
            <span class="ix-sep" aria-hidden="true">
              /
            </span>
            <Link href={unitPath(props.run.runId, i().unitId!)}>{unit()}</Link>
          </Show>
          <Show when={i().phase}>
            <span class="ix-sep" aria-hidden="true">
              /
            </span>
            {i().phase}
          </Show>
        </span>
        <Show when={i().graceEndsAt !== null}>
          {(() => {
            // A deadline that has passed must not read "automation in 0ms": it says the answer is overdue instead.
            const left = () => (i().graceEndsAt ?? 0) - app.now()
            return (
              <span class="ix-when" data-overdue={left() <= 0 ? "" : undefined} title={t("ix.automationTitle")}>
                {left() <= 0 ? t("ix.automationOverdue") : t("ix.automationIn", { time: formatDuration(left()) })}
              </span>
            )
          })()}
        </Show>
        <span class="ix-since mono" title={fullTime(i().raisedAt)}>
          {relativeTime(i().raisedAt, app.now())}
        </span>
      </header>

      <Show when={i().permission}>
        {(permission) => (
          <div class="ix-detail">
            <div>
              <span class="muted">{t("ix.action")}</span> <code>{permission().action}</code>
            </div>
            <Show when={permission().resources.length > 0}>
              <div class="muted">{t("ix.resources")}</div>
              <ul class="plain mono">
                <For each={permission().resources}>{(resource) => <li>{resource}</li>}</For>
              </ul>
            </Show>
            <Show when={permission().save.length > 0}>
              <div class="muted small">
                {t("ix.alwaysAllowSaves")} <span class="mono">{permission().save.join(", ")}</span>
              </div>
            </Show>
          </div>
        )}
      </Show>

      <Show when={i().approval}>
        {(approval) => (
          <div class="ix-detail">
            <div class="muted small">
              {plural("ix.bytes", approval().bytes)} · sha256 <span class="mono">{approval().sha256}</span>
            </div>
            <CodeBlock text={approval().source} label={t("ix.inlineSource")} maxHeight="60vh" numbered language="ts" />
          </div>
        )}
      </Show>

      <Show
        when={!readOnly()}
        fallback={
          <div class="ix-detail">
            <For each={i().questions}>{(question) => <QuestionText question={question} />}</For>
            <p class="note">{t("ix.nativeForm")}</p>
          </div>
        }
      >
        <Show
          when={isOneClick(i())}
          fallback={
            <QuestionForm
              interaction={i()}
              onSubmit={reply}
              onCancel={() => app.api.cancel(props.run.runId, i().interactionId)}
            />
          }
        >
          <For each={i().questions}>{(question) => <QuestionText question={question} hideOptions />}</For>
          <div class="ix-options">
            <For each={answers()}>
              {(option, index) => (
                <button
                  type="button"
                  class="opt"
                  data-tone={option.label === "Reject" ? "danger" : index() === 0 ? "primary" : undefined}
                  title={option.description ? optionDescription(option.description) : undefined}
                  onClick={() => void reply([[option.label]])}
                >
                  <b>{answerLabel(option.label)}</b>
                  <Show when={option.recommended}>
                    <Tag tone="info">{t("ix.recommended")}</Tag>
                  </Show>
                  <Show when={option.description}>
                    <span>{optionDescription(option.description)}</span>
                  </Show>
                  <Show when={props.digitTarget && index() < 9}>
                    <span class="opt-key" aria-hidden="true">
                      {index() + 1}
                    </span>
                  </Show>
                </button>
              )}
            </For>
          </div>
          <Show when={i().kind === "question"}>
            <div class="ix-actions">
              <ActionButton
                tone="ghost"
                onAction={() => app.api.cancel(props.run.runId, i().interactionId)}
                title={t("ix.dismissTitle")}
                done={t("ix.dismissed")}
              >
                {t("action.dismiss")}
              </ActionButton>
            </div>
          </Show>
        </Show>
      </Show>
    </article>
  )
}

function QuestionText(props: { question: InteractionQuestion; hideOptions?: boolean }) {
  // `prompt` is the ask; a payload built without one still shows its header rather than an empty line.
  const ask = () => props.question.prompt?.trim() || props.question.header?.trim() || ""
  return (
    <div class="ix-question">
      <Show when={props.question.header && props.question.header !== props.question.prompt}>
        <div class="ix-q-header">{ixHeader(props.question.header)}</div>
      </Show>
      <Show when={ask()}>
        <p class="ix-prompt">{ixPrompt(ask())}</p>
      </Show>
      <Show when={!props.hideOptions && props.question.options.length > 0}>
        <ul class="plain">
          <For each={props.question.options}>
            {(option) => (
              <li>
                <strong>{answerLabel(option.label)}</strong>{" "}
                <span class="muted">{optionDescription(option.description ?? "")}</span>{" "}
                <Show when={option.recommended}>
                  <Tag tone="info">{t("ix.recommended")}</Tag>
                </Show>
              </li>
            )}
          </For>
        </ul>
      </Show>
    </div>
  )
}

function QuestionForm(props: {
  interaction: PendingInteraction
  onSubmit: (answers: string[][]) => Promise<unknown>
  onCancel: () => Promise<unknown>
}) {
  const questions = () => props.interaction.questions
  const [chosen, setChosen] = createSignal<string[][]>(questions().map(() => []))
  const [custom, setCustom] = createSignal<string[]>(questions().map(() => ""))
  const answers = createMemo(() => computeAnswers(questions(), chosen(), custom()))
  const complete = () => isComplete(questions(), answers())
  const toggle = (index: number, label: string, question: InteractionQuestion) => {
    setChosen((rows) =>
      rows.map((row, i) =>
        i !== index
          ? row
          : question.multiple
            ? row.includes(label)
              ? row.filter((l) => l !== label)
              : [...row, label]
            : [label],
      ),
    )
    // Mirrors the textarea's onInput: picking an option clears the custom text of a single-choice question.
    if (!question.multiple && question.custom) setCustom((rows) => rows.map((row, i) => (i === index ? "" : row)))
  }
  const base = `q-${props.interaction.interactionId}`

  return (
    <form
      class="ix-form"
      onSubmit={(event) => {
        event.preventDefault()
      }}
    >
      <Index each={questions()}>
        {(question, index) => (
          <fieldset class="ix-fieldset">
            <legend>
              <span class="ix-q-header">{ixHeader(question().header)}</span>
            </legend>
            <p class="ix-prompt">{ixPrompt(question().prompt)}</p>
            <div
              class="ix-options"
              role={question().multiple ? "group" : "radiogroup"}
              aria-label={ixHeader(question().header)}
            >
              <For each={question().options}>
                {(option, optionIndex) => {
                  const id = `${base}-${index}-${optionIndex()}`
                  return (
                    <label class="ix-option" for={id}>
                      <input
                        id={id}
                        type={question().multiple ? "checkbox" : "radio"}
                        name={`${base}-${index}`}
                        checked={(chosen()[index] ?? []).includes(option.label)}
                        onChange={() => toggle(index, option.label, question())}
                      />
                      <span>
                        <strong>{answerLabel(option.label)}</strong>
                        <Show when={option.recommended}>
                          <Tag tone="info">{t("ix.recommended")}</Tag>
                        </Show>
                        <Show when={option.description}>
                          <span class="muted"> — {optionDescription(option.description ?? "")}</span>
                        </Show>
                      </span>
                    </label>
                  )
                }}
              </For>
            </div>
            <Show when={question().custom}>
              <label class="field">
                <span class="field-label">
                  {question().options.length > 0 ? t("ix.ownAnswer") : t("ix.yourAnswer")}
                </span>
                <textarea
                  rows={2}
                  value={custom()[index] ?? ""}
                  onInput={(event) => {
                    const value = event.currentTarget.value
                    setCustom((rows) => rows.map((row, i) => (i === index ? value : row)))
                    if (!question().multiple && value.trim())
                      setChosen((rows) => rows.map((row, i) => (i === index ? [] : row)))
                  }}
                  onKeyDown={(event) => {
                    if (event.key === "Enter" && (event.metaKey || event.ctrlKey)) {
                      event.preventDefault()
                      event.currentTarget.form?.querySelector<HTMLButtonElement>("button.submit")?.click()
                    }
                  }}
                />
              </label>
            </Show>
          </fieldset>
        )}
      </Index>
      <div class="ix-actions">
        <ActionButton
          tone="primary"
          disabled={!complete()}
          onAction={() => props.onSubmit(answers())}
          done={t("ix.answerSent")}
          class="submit"
          aria-keyshortcuts="Control+Enter"
        >
          {t("ix.send")}
        </ActionButton>
        <span class="spacer" />
        <ActionButton tone="ghost" onAction={props.onCancel} title={t("ix.dismissTitle")} done={t("ix.dismissed")}>
          {t("action.dismiss")}
        </ActionButton>
      </div>
    </form>
  )
}

function ResolvedRow(props: { run: Run; record: ResolvedInteraction }) {
  const r = () => props.record
  const answer = () =>
    r()
      .answers.map((row) => row.map(answerLabel).join(", "))
      .join(" · ")
  const label = () => {
    const question = r().questions[0]
    if (!question) return ""
    return question.header ? ixHeader(question.header) : ixPrompt(question.prompt)
  }
  return (
    <li class="resolved-row">
      <span class="mono muted">{clockTime(r().resolvedAt)}</span>
      <span>{kindLabel(r().kind)}</span>
      <span
        class="truncate"
        title={r()
          .questions.map((q) => ixPrompt(q.prompt))
          .join("\n")}
      >
        {label()}
      </span>
      <span>
        <Show
          when={answer()}
          fallback={<span class="muted">{r().outcome ? outcomeLabel(r().outcome!) : t("ix.noAnswer")}</span>}
        >
          <strong>{answer()}</strong>
        </Show>
      </span>
      <Tag tone={r().by === "human" ? "info" : "muted"}>
        {r().by === "human" ? t("ix.byHuman") : t("ix.byAutomation")}
      </Tag>
      <Show when={r().outcome && r().outcome !== "answered"}>
        <Tag tone="muted">{outcomeLabel(r().outcome ?? "")}</Tag>
      </Show>
    </li>
  )
}
