import { afterEach, describe, expect, test } from "bun:test"

import {
  APPROVAL_OPTIONS,
  PERMISSION_OPTIONS,
  RUN_HEADER,
  SAVE_HEADER,
  SAVE_OPTIONS,
  approvalRunPrompt,
  approvalSavePrompt,
  permissionHeader,
  permissionPrompt,
  sessionGoneMessage,
} from "@syn7xx/opencode-dynamic-workflows/interaction-text"

import { setLocale } from "../src/i18n/i18n"
import { answerLabel, ixHeader, ixPrompt, optionDescription, serverMessage } from "../src/server-text"

// The locale signal is module state shared across test files in one `bun test` run: leave it at `en`,
// or later files (api.test.ts asserts English copy) see whatever language the last test picked.
afterEach(() => setLocale("en"))

// The strings below come from the SERVER's own builders, not copies, so rewording `broker.ts` / `service.ts`
// fails here instead of silently dropping the Russian at runtime (the web app parses these shapes in server-text.ts).
const SHA = "abc123def456"
const SERVER = {
  permissionHeader: permissionHeader("read"),
  permissionPrompt: permissionPrompt("read", ["notes.txt", "../shared/plan.md"]),
  permissionNoResource: permissionPrompt("bash", []),
  saveHeader: SAVE_HEADER,
  savePrompt: approvalSavePrompt("my-flow", 120, SHA),
  runHeader: RUN_HEADER,
  runPrompt: approvalRunPrompt(120, SHA),
  sessionGone: sessionGoneMessage(new Error("Session not found")),
}

describe("server wording", () => {
  test("English reproduces the server's wording: the catalogs mirror what the UI parses", () => {
    setLocale("en")
    expect(ixHeader(SERVER.permissionHeader)).toBe(SERVER.permissionHeader)
    expect(ixPrompt(SERVER.permissionPrompt)).toBe(SERVER.permissionPrompt)
    expect(ixPrompt(SERVER.permissionNoResource)).toBe(SERVER.permissionNoResource)
    expect(ixHeader(SERVER.saveHeader)).toBe(SERVER.saveHeader)
    expect(ixPrompt(SERVER.savePrompt)).toBe(SERVER.savePrompt)
    expect(ixHeader(SERVER.runHeader)).toBe(SERVER.runHeader)
    expect(ixPrompt(SERVER.runPrompt)).toBe(SERVER.runPrompt)
    expect(serverMessage(SERVER.sessionGone)).toBe(SERVER.sessionGone)
  })

  test("Russian localizes the known shapes", () => {
    setLocale("ru")
    expect(ixHeader(SERVER.permissionHeader)).toBe("Разрешение: read")
    expect(ixPrompt(SERVER.permissionPrompt)).toBe("Запрос юнита — read: notes.txt, ../shared/plan.md")
    expect(ixPrompt(SERVER.permissionNoResource)).toBe("Запрос юнита — bash: (нет ресурса)")
    expect(ixHeader(SERVER.saveHeader)).toBe("Сохранить встроенный воркфлоу?")
    expect(ixPrompt(SERVER.savePrompt)).toBe(
      "Модель хочет сохранить встроенный воркфлоу как «my-flow» (120 байт, sha256 abc123def456). " +
        "Сохранённый воркфлоу запускается по имени, без подтверждения, с вашими правами.",
    )
    expect(ixHeader(SERVER.runHeader)).toBe("Запустить встроенный воркфлоу?")
    expect(ixPrompt(SERVER.runPrompt)).toBe(
      "Модель хочет запустить встроенный воркфлоу (120 байт, sha256 abc123def456). " +
        "Встроенные воркфлоу выполняются с вашими правами внутри сервиса OpenCode.",
    )
    expect(serverMessage(SERVER.sessionGone)).toBe("Сессия юнита недоступна (Session not found).")
  })

  test("every canned answer and option description the server sends is localized", () => {
    setLocale("ru")
    // The server's own option tables: a reworded label or description in broker.ts must fail here, not in a browser.
    const options = [...PERMISSION_OPTIONS, ...APPROVAL_OPTIONS, ...SAVE_OPTIONS]
    for (const option of options) {
      expect(answerLabel(option.label)).not.toBe(option.label)
      expect(optionDescription(option.description)).not.toBe(option.description)
    }
  })

  test("wording the UI does not know shows verbatim", () => {
    setLocale("ru")
    expect(ixHeader("Approve deployment?")).toBe("Approve deployment?")
    expect(ixPrompt("Deploy to production?")).toBe("Deploy to production?")
    expect(serverMessage("Something else went wrong.")).toBe("Something else went wrong.")
  })
})
