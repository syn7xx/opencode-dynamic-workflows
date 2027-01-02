/**
 * The short token figure every surface prints, and the exact count its tooltip carries.
 *
 * One rule, three surfaces (TUI, desktop panel, browser app): `2.6M`, `300.3k`, `1.4B`, `812` — one decimal, a whole
 * figure written whole, and never a `1000k` that should have been `1M`. The separator follows the interface language.
 */
import { describe, expect, test } from "bun:test"

import { exactTokens, formatTokenScale, formatTokens, tokenMagnitude } from "../src/progress"
import { tokenBreakdownText } from "../src/ui/format"

describe("token figures", () => {
  test("magnitudes: thousands, millions, billions, trillions", () => {
    expect(tokenMagnitude(999)).toEqual({ unit: "", scale: 1 })
    expect(tokenMagnitude(1_000)).toEqual({ unit: "k", scale: 1_000 })
    expect(tokenMagnitude(2_600_000)).toEqual({ unit: "M", scale: 1_000_000 })
    expect(tokenMagnitude(1_400_000_000)).toEqual({ unit: "B", scale: 1_000_000_000 })
    expect(tokenMagnitude(3_000_000_000_000)).toEqual({ unit: "T", scale: 1_000_000_000_000 })
  })

  test("the figures a person reads: one decimal, whole numbers whole", () => {
    expect(formatTokenScale(0)).toBe("0")
    expect(formatTokenScale(812)).toBe("812")
    expect(formatTokenScale(1_250)).toBe("1.3k")
    expect(formatTokenScale(56_700)).toBe("56.7k")
    expect(formatTokenScale(300_300)).toBe("300.3k")
    expect(formatTokenScale(2_600_000)).toBe("2.6M")
    expect(formatTokenScale(1_400_000_000)).toBe("1.4B")
    // A trailing zero is noise in a column: 2M, not 2.0M.
    expect(formatTokenScale(2_000_000)).toBe("2M")
  })

  test("a count that would round to 1000k is written in the next unit", () => {
    expect(formatTokenScale(999_950)).toBe("1M")
    expect(formatTokenScale(999_999)).toBe("1M")
    // Just below the promotion threshold stays in its own unit.
    expect(formatTokenScale(999_400)).toBe("999.4k")
  })

  test("a negative or non-finite count never breaks a column", () => {
    expect(formatTokenScale(-5)).toBe("0")
    expect(formatTokenScale(Number.NaN)).toBe("0")
    expect(formatTokenScale(Number.POSITIVE_INFINITY)).toBe("0")
  })

  test("the separator follows the interface language", () => {
    expect(formatTokenScale(300_300, "en")).toBe("300.3k")
    expect(formatTokenScale(300_300, "ru")).toBe("300,3k")
    expect(formatTokenScale(2_600_000, "de")).toBe("2,6M")
  })

  test("formatTokens is the same rule under its old name", () => {
    for (const value of [0, 812, 1_250, 56_700, 300_300, 2_600_000, 1_400_000_000])
      expect(formatTokens(value)).toBe(formatTokenScale(value))
  })

  test("the exact count for a tooltip is grouped, never abbreviated", () => {
    expect(exactTokens(2_600_000, "en")).toBe("2,600,000")
    expect(exactTokens(2_600_000, "ru")).not.toBe("2,600,000")
    expect(exactTokens(812, "en")).toBe("812")
    expect(exactTokens(Number.NaN)).toBe("—")
  })

  test("the breakdown behind a short figure names the total and the split", () => {
    const usage = {
      tokens: { input: 2_000_000, output: 600_000, reasoning: 12_000, cacheRead: 0, cacheWrite: 500 },
      cost: 3.5,
    }
    // The TUI prints this line; the panel and the browser app put it in a tooltip.
    expect(tokenBreakdownText(usage)).toBe(
      "2,612,000 tokens · in 2,000,000 · out 600,000 · reasoning 12,000 · cache write 500",
    )
    // A zero cache counter is left out rather than printed as noise.
    expect(tokenBreakdownText(usage)).not.toContain("cache read")
    // Every word is the caller's: the desktop panel passes its own catalog's labels, so nothing is half-localized.
    expect(
      tokenBreakdownText(usage, {
        locale: "ru",
        tokens: "токенов",
        input: "вход",
        output: "выход",
        reasoning: "рассуждения",
        cacheRead: "чтение кэша",
        cacheWrite: "запись кэша",
      }).replaceAll("\u00a0", " "),
    ).toBe("2 612 000 токенов · вход 2 000 000 · выход 600 000 · рассуждения 12 000 · запись кэша 500")
  })
})
