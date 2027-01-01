import type { InteractionQuestion } from "@syn7xx/opencode-dynamic-workflows/protocol"

/**
 * The answer rows the form currently holds, one per question: the chosen labels, plus the trimmed
 * custom text for questions that allow it (a question without `custom` never yields text). For a
 * single-choice question a non-empty custom text displaces the labels — mirroring the form's
 * `onInput`, where typing clears the selection — so a row never carries more than one answer.
 */
export function computeAnswers(
  questions: readonly InteractionQuestion[],
  chosen: readonly (readonly string[])[],
  custom: readonly string[],
): string[][] {
  return questions.map((question, index) => {
    const labels = chosen[index] ?? []
    const text = (custom[index] ?? "").trim()
    if (question.custom && text) return question.multiple ? [...labels, text] : [text]
    return [...labels]
  })
}

/**
 * Whether the rows would pass the server's `coerceAnswers`: at least one entry per row and, for a
 * single-choice question, exactly one.
 */
export function isComplete(
  questions: readonly InteractionQuestion[],
  answers: readonly (readonly string[])[],
): boolean {
  return questions.every((question, index) => {
    const row = answers[index] ?? []
    return question.multiple ? row.length > 0 : row.length === 1
  })
}
