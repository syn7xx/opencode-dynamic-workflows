import type { LibraryEntry, PendingInteraction } from "@syn7xx/opencode-dynamic-workflows/protocol"
import { createEffect, createMemo, createSignal, For, Match, on, onCleanup, onMount, Show, Switch } from "solid-js"

import { ApiError, createApi, localTokenStorage, type GatewayInfo, type TokenStorage } from "./api"
import { ErrorNote, Link } from "./components"
import { App as AppCtx, type AppContext } from "./context"
import { shortId } from "./format"
import { EventHub, type LocationStatus } from "./hub"
import { locale, t } from "./i18n/i18n"
import { LibraryPage } from "./library"
import { RunsRail } from "./rail"
import { currentPath, parseRoute, runPath } from "./router"
import { RunPage } from "./run"
import { upsertLibraryEntry } from "./state"

interface Toast {
  id: number
  message: string
  tone: "info" | "attention" | "error"
  href?: string
  /** An interaction this toast is about; it goes away when the interaction resolves. */
  interactionId?: string
}

export function App() {
  const stored = localTokenStorage()
  const [tokenRevision, setTokenRevision] = createSignal(0)
  const tokens: TokenStorage = {
    get: () => stored.get(),
    set(token) {
      stored.set(token)
      setTokenRevision((n) => n + 1)
    },
  }
  const api = createApi({ tokens })
  const [info, setInfo] = createSignal<GatewayInfo | null>(null)
  const [bootError, setBootError] = createSignal<unknown>(null)
  const [needsPairing, setNeedsPairing] = createSignal(false)
  const [now, setNow] = createSignal(Date.now())
  const [toasts, setToasts] = createSignal<Toast[]>([])
  const [liveText, setLiveText] = createSignal("")
  const [statuses, setStatuses] = createSignal<Map<string, LocationStatus>>(new Map())
  const [pairing, setPairing] = createSignal<{ reason?: string; resolve: (ok: boolean) => void } | null>(null)
  /**
   * Runs with an interaction waiting on a person, and how many. This is the call in the rail: it is driven by the same
   * events the rest of the app already reads, and it goes out when the interaction resolves on any surface.
   */
  const [pending, setPending] = createSignal<Map<string, number>>(new Map())
  /** Runs whose call the reader has already answered or opened; those stop being counted until something new arrives. */
  const [seen, setSeen] = createSignal<Set<string>>(new Set())
  /**
   * Every Run the Gateway knows about, kept live at the shell so the rail can list them on every route. The library page
   * reads the same list, so it no longer polls separately; a 10 s fallback poll stays while the tab is visible.
   */
  const [runs, setRuns] = createSignal<LibraryEntry[]>([])
  const [runsLoaded, setRunsLoaded] = createSignal(false)
  /** A failed list load, so the rail and the library can say so and offer a retry instead of "Loading Runs…" forever. */
  const [runsError, setRunsError] = createSignal<unknown>(null)
  let toastId = 0

  const hub = new EventHub({
    eventsUrl: () => api.eventsUrl(),
    authHeaders: () => api.authHeaders(),
    onUnauthorized: () => {
      // A token the Gateway no longer knows would fail every read; drop it (loopback reads need none).
      if (api.tokens.get()) api.tokens.set(null)
    },
  })

  const announce: AppContext["announce"] = (message, tone = "info") => {
    push({ message, tone })
  }
  const push = (toast: Omit<Toast, "id">) => {
    const id = ++toastId
    setToasts((list) => [...list.slice(-4), { ...toast, id }])
    setLiveText(toast.message)
    setTimeout(
      () => setToasts((list) => list.filter((toast_) => toast_.id !== id)),
      toast.tone === "error" ? 9000 : toast.tone === "attention" ? 12000 : 4000,
    )
  }

  const requestPairing: AppContext["requestPairing"] = (reason) =>
    new Promise<boolean>((resolve) => {
      pairing()?.resolve(false)
      setPairing({ reason, resolve })
    })

  const markSeen = (runId: string) => setSeen((current) => new Set(current).add(runId))
  /**
   * Runs waiting on a person that the reader has not attended to yet — what the rail's call stands for. The list the
   * Gateway returns is authoritative (`waiting`), so the call works on a first load with no events; `pending` adds the
   * count for a Run whose interaction arrived while this tab was open.
   */
  const unattended = createMemo(() => {
    const seenNow = seen()
    return runs()
      .filter((entry) => entry.waiting && !seenNow.has(entry.runId))
      .map((entry) => ({ runId: entry.runId, count: pending().get(entry.runId) ?? 1 }))
  })

  // The rail's list. One request for every Run, refreshed on `library.changed`, on a throttled Run event, on a stream
  // resync and by a 10 s fallback poll — the same cadence the library page used when it owned this list.
  let runsInflight = false
  let runsAgain = false
  const fetchRuns = async () => {
    if (runsInflight) {
      runsAgain = true
      return
    }
    runsInflight = true
    try {
      setRuns(await api.listRuns({ limit: 500 }))
      setRunsLoaded(true)
      setRunsError(null)
    } catch (caught) {
      // Only a load with no list to fall back on is reported. A later poll failing leaves the last good list on screen
      // (the connection strip already speaks for the stream), and a single blip must not park an assertive alert over
      // rows the reader can still use.
      setRunsError((current) => (runs().length > 0 ? current : caught))
      setRunsLoaded(true)
    } finally {
      runsInflight = false
      if (runsAgain) {
        runsAgain = false
        void fetchRuns()
      }
    }
  }
  const reloadInfo = async () => {
    const loaded = await api.info()
    setInfo(loaded)
    for (const { location } of loaded.locations) hub.ensure(location)
    hub.retain(loaded.locations.map((entry) => entry.location))
  }
  // index.html ships `lang="en"`: keep it in step with the locale, or assistive tech voices Russian text in English.
  createEffect(() => {
    document.documentElement.lang = locale()
  })
  // A token was issued or dropped: the header's paired state comes from the Gateway, so ask again.
  createEffect(on(tokenRevision, () => void (info() && reloadInfo().catch(() => {})), { defer: true }))

  const boot = async () => {
    for (let attempt = 0; ; attempt++) {
      try {
        const loaded = await api.info()
        setInfo(loaded)
        setNeedsPairing(false)
        setBootError(null)
        for (const { location } of loaded.locations) hub.ensure(location)
        hub.retain(loaded.locations.map((entry) => entry.location))
        void fetchRuns()
        return
      } catch (error) {
        if (error instanceof ApiError && error.code === "unauthorized") {
          setInfo(null)
          setNeedsPairing(true)
          return
        }
        // A network/5xx failure: retry with a small backoff, so the page recovers on its own after a service restart or
        // a briefly unavailable loopback port, instead of parking on an error (or on "Connecting…") until a reload.
        // Only the last attempt surfaces the error, with the manual Retry button.
        if (attempt >= 5) {
          if (!info()) setBootError(error)
          return
        }
        await new Promise((resolve) => setTimeout(resolve, Math.min(500 * 2 ** attempt, 8_000)))
      }
    }
  }

  onMount(() => {
    void boot()
    const tick = setInterval(() => setNow(Date.now()), 1000)
    // New locations register with the Gateway as OpenCode opens projects.
    const refreshInfo = setInterval(() => {
      if (info() && !document.hidden) void reloadInfo().catch(() => {})
    }, 30_000)
    const pollRuns = setInterval(() => {
      if (!document.hidden) void fetchRuns()
    }, 10_000)
    const offStatus = hub.onStatus((map) => setStatuses(new Map(map)))
    const offEvents = hub.listen({
      event(event) {
        if (event.type === "interaction.pending") {
          const interaction = event.data as PendingInteraction
          setPending((current) => {
            const next = new Map(current)
            next.set(event.runId, (next.get(event.runId) ?? 0) + 1)
            return next
          })
          setSeen((current) => {
            if (!current.has(event.runId)) return current
            const next = new Set(current)
            next.delete(event.runId)
            return next
          })
          const what =
            interaction.kind === "permission"
              ? t("toast.permission")
              : interaction.kind === "approval"
                ? t("toast.approval")
                : t("toast.answer")
          const message = t("toast.runNeeds", { what, id: shortId(event.runId) })
          // On that Run's page the panel is right there: announce it, but skip the visual toast.
          if (runId() === event.runId) setLiveText(message)
          else
            push({ message, tone: "attention", href: runPath(event.runId), interactionId: interaction.interactionId })
        } else if (event.type === "interaction.resolved") {
          const id = (event.data as { interactionId?: string }).interactionId
          setPending((current) => {
            const count = current.get(event.runId) ?? 0
            if (count === 0) return current
            const next = new Map(current)
            if (count <= 1) next.delete(event.runId)
            else next.set(event.runId, count - 1)
            return next
          })
          setToasts((list) => list.filter((toast) => toast.interactionId !== id))
        } else if (event.type === "library.changed") {
          setRuns((current) => upsertLibraryEntry(current, event.data as LibraryEntry))
          scheduleRuns(150)
        } else if (event.runId) {
          scheduleRuns(2000)
        }
      },
      resync() {
        scheduleRuns(0)
      },
    })
    onCleanup(() => {
      clearInterval(tick)
      clearInterval(refreshInfo)
      clearInterval(pollRuns)
      if (runsSoon) clearTimeout(runsSoon)
      offStatus()
      offEvents()
      hub.close()
    })
  })

  // Progress events arrive per Run; refresh the rail at most every 2 s rather than on each one.
  let runsSoon: ReturnType<typeof setTimeout> | undefined
  let lastProgress = 0
  const scheduleRuns = (delay: number) => {
    if (runsSoon) return
    if (delay === 2000) {
      if (Date.now() - lastProgress < 2000) return
      lastProgress = Date.now()
    }
    runsSoon = setTimeout(() => {
      runsSoon = undefined
      void fetchRuns()
    }, delay)
  }

  const route = createMemo(() => parseRoute(currentPath().split("?")[0] ?? "/"))
  const runId = createMemo(() => {
    const r = route()
    return r.name === "run" || r.name === "unit" ? r.runId : null
  })
  const unitId = () => {
    const r = route()
    return r.name === "unit" ? r.unitId : undefined
  }

  // A Run opened from a pasted link is not in the rail yet. The effect must also re-run when the list lands: on a cold
  // deep link `runId` is already set at mount and never changes, so a `runId`-only trigger (with `defer`) never fired.
  // It must fire ONCE per Run, though: `fetchRuns` sets `runs()`, which this effect reads, so an unguarded retry loops
  // forever on a Run the list will never contain (`scheduleRuns(0)` bypasses the throttle and the `runsSoon` guard).
  const refetchTried = new Set<string>()
  createEffect(() => {
    const id = runId()
    if (!id || !runsLoaded() || refetchTried.has(id)) return
    if (runs().some((entry) => entry.runId === id)) return
    refetchTried.add(id)
    scheduleRuns(0)
  })
  const connection = createMemo(() => {
    const values = [...statuses().values()]
    if (values.length === 0) return { state: "idle" as const, label: t("conn.noStreams") }
    if (values.some((status) => status === "unauthorized"))
      return { state: "error" as const, label: t("conn.unauthorized") }
    // A stream that ended for good (a 404: an older Gateway, a location this process no longer serves) never
    // reconnects; showing it as "connecting" would be a lie.
    if (values.some((status) => status === "closed")) return { state: "error" as const, label: t("conn.disconnected") }
    if (values.every((status) => status === "open")) return { state: "ok" as const, label: t("conn.live") }
    if (values.some((status) => status === "retrying")) return { state: "warn" as const, label: t("conn.reconnecting") }
    return { state: "warn" as const, label: t("conn.connecting") }
  })
  // Only complain about a stream that stayed down for a few seconds.
  const [stale, setStale] = createSignal(false)
  let staleTimer: ReturnType<typeof setTimeout> | undefined
  createEffect(
    on(
      () => connection().state === "warn" || connection().state === "error",
      (down) => {
        if (down) {
          if (!staleTimer) staleTimer = setTimeout(() => setStale(true), 3000)
        } else {
          if (staleTimer) clearTimeout(staleTimer)
          staleTimer = undefined
          setStale(false)
        }
      },
    ),
  )

  return (
    <>
      <a class="skip" href="#main">
        {t("app.skipToContent")}
      </a>
      <div class="shell">
        <Show when={info()}>
          {(loaded) => (
            <RunsRail
              runs={runs()}
              runsLoaded={runsLoaded()}
              runsError={runsError()}
              onRefreshRuns={() => void fetchRuns()}
              runId={runId()}
              connState={connection().state}
              connLabel={connection().label}
              connTitle={[...statuses().entries()]
                .map(([location, status]) => `${location}: ${t(`conn.${status}`)}`)
                .join("\n")}
              unattended={unattended().length}
              unattendedRunId={unattended()[0]?.runId ?? null}
              version={loaded().plugin.version}
              paired={Boolean(loaded().auth.device)}
              scope={loaded().auth.device ? "paired" : loaded().auth.loopback ? "readonly" : "remote"}
              pairLabel={
                loaded().auth.device
                  ? t("app.pairedAs", { name: loaded().auth.device!.name })
                  : loaded().auth.loopback
                    ? t("app.readOnlyPairLong")
                    : t("app.pairThisBrowser")
              }
              onPair={() => void requestPairing()}
            />
          )}
        </Show>
        <div class="shell-body">
          <Show when={stale()}>
            <div class="banner" role="status">
              {t("app.staleBanner")}
            </div>
          </Show>

          <main id="main" tabIndex={-1}>
            <Switch>
              <Match when={needsPairing()}>
                <div class="page narrow">
                  <PairingForm intro={t("app.pairingIntro")} onPaired={() => void boot()} api={api} />
                </div>
              </Match>
              <Match when={bootError()}>
                <div class="page narrow">
                  <ErrorNote error={bootError()} retry={() => void boot()} />
                </div>
              </Match>
              <Match when={info()}>
                {(loaded) => (
                  <AppCtx.Provider
                    value={{
                      api,
                      hub,
                      info: loaded,
                      now,
                      announce,
                      requestPairing,
                      pending,
                      seen,
                      markSeen,
                      runs,
                      runsLoaded,
                      runsError,
                      refreshRuns: fetchRuns,
                    }}
                  >
                    <Switch fallback={<NotFound />}>
                      <Match when={route().name === "library"}>
                        <LibraryPage />
                      </Match>
                      <Match when={runId()} keyed>
                        {(id) => <RunPage runId={id} unitId={unitId()} />}
                      </Match>
                    </Switch>
                  </AppCtx.Provider>
                )}
              </Match>
              <Match when={true}>
                <div class="page">
                  <p class="muted">{t("app.connecting")}</p>
                </div>
              </Match>
            </Switch>
          </main>
        </div>
      </div>

      <div class="sr-only" aria-live="polite" aria-atomic="true">
        {liveText()}
      </div>
      <div class="toasts">
        <For each={toasts()}>
          {(toast) => (
            <div class="toast" data-tone={toast.tone} role={toast.tone === "error" ? "alert" : undefined}>
              <span>{toast.message}</span>
              <Show when={toast.href}>
                <Link
                  href={toast.href!}
                  onClick={() => setToasts((list) => list.filter((toast_) => toast_.id !== toast.id))}
                >
                  {t("action.open")}
                </Link>
              </Show>
              <button
                type="button"
                class="btn btn-ghost btn-xs"
                aria-label={t("action.dismiss")}
                onClick={() => setToasts((list) => list.filter((toast_) => toast_.id !== toast.id))}
              >
                <svg width="10" height="10" viewBox="0 0 10 10" aria-hidden="true">
                  <path
                    d="M1.5 1.5 8.5 8.5M8.5 1.5 1.5 8.5"
                    stroke="currentColor"
                    stroke-width="1.4"
                    stroke-linecap="round"
                  />
                </svg>
              </button>
            </div>
          )}
        </For>
      </div>

      <Show when={pairing()}>
        {(request) => (
          <PairingDialog
            reason={request().reason}
            api={api}
            loopback={info()?.auth.loopback ?? false}
            onClose={(ok) => {
              request().resolve(ok)
              setPairing(null)
              if (ok) void boot()
            }}
          />
        )}
      </Show>
    </>
  )
}

function NotFound() {
  // The tab and the history entry are part of the UI too: without this the Russian app advertised the English title
  // index.html ships with.
  createEffect(() => {
    document.title = t("app.notFound")
  })
  return (
    <div class="page narrow">
      <h1>{t("app.notFound")}</h1>
      <p>
        <Link href="/">{t("app.backToLibrary")}</Link>
      </p>
    </div>
  )
}

function defaultDeviceName(): string {
  const platform =
    (navigator as Navigator & { userAgentData?: { platform?: string } }).userAgentData?.platform ??
    navigator.platform ??
    ""
  return `browser${platform ? ` on ${platform}` : ""}`
}

function PairingForm(props: {
  intro?: string
  api: ReturnType<typeof createApi>
  onPaired: () => void
  loopback?: boolean
}) {
  const [code, setCode] = createSignal("")
  const [name, setName] = createSignal(defaultDeviceName())
  const [busy, setBusy] = createSignal(false)
  const [error, setError] = createSignal<string | null>(null)
  const submit = async () => {
    setBusy(true)
    setError(null)
    try {
      await props.api.pair(code(), name().trim() || "browser")
      props.onPaired()
    } catch (caught) {
      setError(caught instanceof Error ? caught.message : String(caught))
    } finally {
      setBusy(false)
    }
  }
  const local = async () => {
    setBusy(true)
    setError(null)
    try {
      await props.api.pairLocal()
      props.onPaired()
    } catch (caught) {
      setError(caught instanceof Error ? caught.message : String(caught))
    } finally {
      setBusy(false)
    }
  }
  return (
    <form
      class="pairing"
      onSubmit={(event) => {
        event.preventDefault()
        void submit()
      }}
    >
      <h1>{t("app.pairTitle")}</h1>
      <Show when={props.intro}>
        <p>{props.intro}</p>
      </Show>
      <label class="field">
        <span class="field-label">{t("app.pairingCode")}</span>
        <input
          class="input mono code-input"
          autocomplete="one-time-code"
          autocapitalize="characters"
          spellcheck={false}
          required
          value={code()}
          onInput={(event) => setCode(event.currentTarget.value)}
          ref={(el) => queueMicrotask(() => el.focus())}
        />
      </label>
      <label class="field">
        <span class="field-label">{t("app.deviceName")}</span>
        <input class="input" value={name()} onInput={(event) => setName(event.currentTarget.value)} />
      </label>
      <Show when={error()}>
        <p class="err" role="alert">
          {error()}
        </p>
      </Show>
      <div class="controls">
        <button type="submit" class="btn btn-primary" disabled={busy() || !code().trim()}>
          {t("action.pair")}
        </button>
        <Show when={props.loopback}>
          <button
            type="button"
            class="btn"
            disabled={busy()}
            onClick={() => void local()}
            title={t("app.pairLocalTitle")}
          >
            {t("app.pairLocal")}
          </button>
        </Show>
      </div>
      <p class="muted small">{t("app.tokenNote")}</p>
    </form>
  )
}

function PairingDialog(props: {
  reason?: string
  api: ReturnType<typeof createApi>
  loopback: boolean
  onClose: (ok: boolean) => void
}) {
  let dialog: HTMLDialogElement | undefined
  onMount(() => dialog?.showModal())
  return (
    <dialog
      ref={dialog}
      class="dialog"
      aria-label={t("app.pairTitle")}
      onCancel={(event) => {
        event.preventDefault()
        props.onClose(false)
      }}
    >
      <PairingForm
        intro={props.reason ?? t("app.pairDialogIntro")}
        api={props.api}
        loopback={props.loopback}
        onPaired={() => props.onClose(true)}
      />
      <div class="controls">
        <span class="spacer" />
        <button type="button" class="btn btn-ghost btn-sm" onClick={() => props.onClose(false)}>
          {t("action.cancel")}
        </button>
      </div>
    </dialog>
  )
}
