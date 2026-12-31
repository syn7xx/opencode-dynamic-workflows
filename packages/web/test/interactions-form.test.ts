import { describe, expect, test } from "bun:test"

import type { InteractionQuestion } from "@syn7xx/opencode-dynamic-workflows/protocol"

import { computeAnswers, isComplete } from "../src/interactions-form"

const single = (): InteractionQuestion => ({
  header: "Approach",
  prompt: "Pick an option or write your own",
  options: [
    { label: "Yes", description: "" },
    { label: "No", description: "" },
  ],
  multiple: false,
  custom: true,
})

const multiple = (): InteractionQuestion => ({ ...single(), multiple: true })

describe("computeAnswers", () => {
  test("custom text displaces the selected options of a single-choice question", () => {
    // Both exclusion rules of the form collapse into one priority: a non-empty custom text wins,
    // mirroring the textarea's onInput. The row never carries more than one answer.
    expect(computeAnswers([single()], [["Yes"]], ["  my own answer "])).toEqual([["my own answer"]])
  })

  test("a selection without text stays as is", () => {
    expect(computeAnswers([single()], [["Yes"]], [""])).toEqual([["Yes"]])
    expect(computeAnswers([single()], [["Yes"]], ["   "])).toEqual([["Yes"]])
  })

  test("a multiple question may combine labels with the custom text", () => {
    expect(computeAnswers([multiple()], [["Yes", "No"]], ["also this"])).toEqual([["Yes", "No", "also this"]])
  })

  test("a question without custom never yields text", () => {
    const closed = { ...single(), custom: false }
    expect(computeAnswers([closed], [["Yes"]], ["free text"])).toEqual([["Yes"]])
  })

  test("one row per question even with short input arrays", () => {
    expect(computeAnswers([single(), single()], [["Yes"]], [])).toEqual([["Yes"], []])
  })
})

describe("isComplete", () => {
  test("a single-choice row needs exactly one answer", () => {
    expect(isComplete([single()], [["Yes"]])).toBe(true)
    expect(isComplete([single()], [["Yes", "my own answer"]])).toBe(false)
    expect(isComplete([single()], [[]])).toBe(false)
    expect(isComplete([single()], [])).toBe(false)
  })

  test("a multiple row needs at least one answer", () => {
    expect(isComplete([multiple()], [["Yes"]])).toBe(true)
    expect(isComplete([multiple()], [["Yes", "No"]])).toBe(true)
    expect(isComplete([multiple()], [[]])).toBe(false)
  })

  test("every question must be complete", () => {
    expect(isComplete([single(), multiple()], [["Yes"], ["No"]])).toBe(true)
    expect(isComplete([single(), multiple()], [["Yes"], []])).toBe(false)
  })
})
