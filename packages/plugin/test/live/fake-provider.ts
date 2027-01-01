/**
 * A fake OpenAI-compatible provider for the live smoke: a local `Bun.serve` that answers every chat completion
 * with one streamed assistant turn saying "OK" — no account, no API key, no model download. `WF_LIVE_FAKE=1`
 * makes `smoke.live.ts` start it and pass its `providers` block to `startLive`; run with
 * `WF_LIVE_MODEL=fake/local-model WF_LIVE_FAKE=1 bun run verify:live:smoke`.
 */

const MODEL_ID = "local-model"

export interface FakeProvider {
  /** The `providers` config block for the isolated config (`LiveOptions.providers`). */
  providers: Record<string, unknown>
  stop(): void
}

/** OpenAI chat-completions SSE for a single "OK" turn — what `@ai-sdk/openai-compatible` parses. */
function okStream(): string {
  const chunk = (delta: Record<string, unknown>, finish: string | null) =>
    `data: ${JSON.stringify({
      id: "chatcmpl-fake",
      object: "chat.completion.chunk",
      created: 0,
      model: MODEL_ID,
      choices: [{ index: 0, delta, finish_reason: finish }],
    })}\n\n`
  return [chunk({ role: "assistant", content: "OK" }, null), chunk({}, "stop"), "data: [DONE]\n\n"].join("")
}

export function startFakeProvider(): FakeProvider {
  // The provider config reads the API key from this env var; a dummy keeps the provider enabled everywhere.
  process.env.FAKE_API_KEY ??= "fake-key"
  const server = Bun.serve({
    port: 0,
    fetch: (request) => {
      if (new URL(request.url).pathname.endsWith("/models"))
        return Response.json({ object: "list", data: [{ id: MODEL_ID, object: "model", owned_by: "fake" }] })
      return new Response(okStream(), { headers: { "content-type": "text/event-stream" } })
    },
  })
  return {
    providers: {
      fake: {
        name: "Fake",
        env: ["FAKE_API_KEY"],
        package: "@ai-sdk/openai-compatible",
        settings: { baseURL: `http://127.0.0.1:${server.port}/v1` },
        models: { [MODEL_ID]: { name: "Local Model" } },
      },
    },
    stop: () => server.stop(true),
  }
}
