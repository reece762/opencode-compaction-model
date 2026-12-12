import { createEffect, createSignal, For, onCleanup, Show } from "solid-js"
import { usePlugin, type MountedSession } from "@opencode/plugin/gui"
import type { AgentInfo, ModelInfo } from "@opencode/client/promise"
import type { definition } from "./definition"
import { ConfigIpc, type ConfigState } from "./contract"

/** Sentinel for "no variant", so a real variant id can never collide with it. */
const NONE = "__none__"

/** How long the window waits for the main process before it says so instead of spinning. */
const TIMEOUT = 10_000

const ref = (model: ModelInfo) => `${model.providerID}/${model.modelID}`

const base = (directory: string) => directory.split(/[\\/]/).filter(Boolean).pop() ?? directory

const message = (error: unknown) => (error instanceof Error ? error.message : String(error))

function timeout<T>(promise: Promise<T>, ms = TIMEOUT): Promise<T> {
  return new Promise<T>((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error("__timeout__")), ms)
    promise.then(
      (value) => {
        clearTimeout(timer)
        resolve(value)
      },
      (error) => {
        clearTimeout(timer)
        reject(error)
      },
    )
  })
}

export default function CompactionPanel(props: { session: MountedSession }) {
  const ctx = usePlugin<typeof definition>()
  const config = ctx.main(ConfigIpc)

  const [models, setModels] = createSignal<ModelInfo[]>([])
  const [state, setState] = createSignal<ConfigState>()
  const [effective, setEffective] = createSignal<AgentInfo>()
  const [model, setModel] = createSignal<string>()
  const [variant, setVariant] = createSignal<string>()
  const [loading, setLoading] = createSignal(true)
  const [saving, setSaving] = createSignal(false)
  const [error, setError] = createSignal<string>()

  // The model picker: a searchable list that opens under its trigger, like the
  // composer's model menu.
  const [open, setOpen] = createSignal(false)
  const [query, setQuery] = createSignal("")
  const [active, setActive] = createSignal(0)
  let anchor: HTMLDivElement | undefined
  let picker: HTMLDivElement | undefined

  // Every load carries the generation it started in, so a slower answer for a
  // session the user already left never overwrites the current one.
  let generation = 0

  /** The project root this session belongs to: its config file is the one edited. */
  const root = () => props.session.project?.worktree ?? props.session.directory

  const selected = () => models().find((entry) => ref(entry) === model())

  const menuLabel = () => selected()?.name ?? ctx.t("model.inherit.short")

  const variantOptions = () => {
    const info = selected()
    if (!info) return []
    return [
      { value: NONE, label: ctx.t("variant.default") },
      ...info.variants.map((entry) => ({ value: entry.id, label: entry.id })),
    ]
  }

  const savedVariant = () => (state()?.model === undefined ? undefined : state()?.variant)

  const dirty = () => state() !== undefined && (state()!.model !== model() || savedVariant() !== variant())

  const effectiveText = () => {
    const resolved = effective()?.model
    if (!resolved) return ctx.t("effective.session")
    const reference = `${resolved.providerID}/${resolved.id}${resolved.variant ? `#${resolved.variant}` : ""}`
    const key = state()?.model === `${resolved.providerID}/${resolved.id}` ? "effective.project" : "effective.global"
    return ctx.t(key, { model: reference })
  }

  const queryText = () => query().trim().toLowerCase()

  const matches = (...parts: string[]) => {
    const text = queryText()
    return text === "" || parts.join(" ").toLowerCase().includes(text)
  }

  const inheritVisible = () =>
    matches(ctx.t("model.inherit"), ctx.t("model.inherit.short"), "session", "inherit", "default")

  /** Providers with the models that match the query, in display order. */
  const groups = () => {
    const filtered = models().filter((entry) => matches(entry.name, entry.modelID, entry.providerID))
    const grouped = new Map<string, ModelInfo[]>()
    for (const entry of filtered) {
      const list = grouped.get(entry.providerID)
      if (list) list.push(entry)
      else grouped.set(entry.providerID, [entry])
    }
    return [...grouped.entries()].sort(([a], [b]) => a.localeCompare(b))
  }

  type Choice = { value: string | undefined; label: string }

  /** The visible rows in order, for keyboard navigation. */
  const choices = (): Choice[] => {
    const rows: Choice[] = []
    if (inheritVisible()) rows.push({ value: undefined, label: ctx.t("model.inherit") })
    for (const [, list] of groups()) {
      for (const entry of list) rows.push({ value: ref(entry), label: entry.name })
    }
    return rows
  }

  const indexOf = (value: string | undefined) => choices().findIndex((row) => row.value === value)

  const pick = (next: string | undefined) => {
    if (next !== model()) setVariant(undefined)
    setModel(next)
  }

  const closePicker = () => {
    setOpen(false)
    setQuery("")
    setActive(0)
  }

  const openPicker = () => {
    setQuery("")
    const index = choices().findIndex((row) => row.value === model())
    setActive(index < 0 ? 0 : index)
    setOpen(!open())
  }

  const choose = (value: string | undefined) => {
    pick(value)
    closePicker()
  }

  const move = (delta: number) => {
    const count = choices().length
    if (count === 0) return
    setActive((index) => (index + delta + count) % count)
  }

  const commit = () => {
    const row = choices()[active()]
    if (row) choose(row.value)
  }

  const onKeyDown = (event: KeyboardEvent) => {
    // Enter and Escape belong to the IME while it composes a candidate.
    if (event.isComposing) return
    if (event.key === "Escape") {
      event.preventDefault()
      closePicker()
      return
    }
    if (event.key === "ArrowDown") {
      event.preventDefault()
      move(1)
      return
    }
    if (event.key === "ArrowUp") {
      event.preventDefault()
      move(-1)
      return
    }
    if (event.key === "Enter") {
      event.preventDefault()
      commit()
    }
  }

  // While open: focus the search field, close on a click outside, and keep the
  // active row in view as the arrow keys move it.
  createEffect(() => {
    if (!open()) return
    queueMicrotask(() => picker?.querySelector("input")?.focus())
    const outside = (event: PointerEvent) => {
      // The trigger sits outside the picker box, so test the whole field: a
      // press on the trigger must close through its own click, not here.
      if (anchor && !anchor.contains(event.target as Node)) closePicker()
    }
    document.addEventListener("pointerdown", outside)
    onCleanup(() => document.removeEventListener("pointerdown", outside))
  })

  createEffect(() => {
    active()
    if (!open()) return
    queueMicrotask(() => picker?.querySelector('[data-active="true"]')?.scrollIntoView({ block: "nearest" }))
  })

  const load = async (directory: string, gen: number) => {
    setLoading(true)
    setError(undefined)
    try {
      const [catalog, current, agents] = await Promise.all([
        timeout(ctx.client.model.list({ location: { directory } })),
        timeout(config.read({ projectRoot: directory })),
        timeout(ctx.client.agent.list({ location: { directory } })),
      ])
      if (gen !== generation) return
      setModels(catalog.data.filter((entry) => entry.enabled))
      setState(current)
      setModel(current.model)
      setVariant(current.variant)
      setEffective(agents.data.find((entry) => entry.id === "compaction"))
    } catch (cause) {
      if (gen !== generation) return
      const text = message(cause)
      setError(ctx.t(text === "__timeout__" ? "panel.timeout" : "error.read", { message: text }))
    } finally {
      if (gen === generation) setLoading(false)
    }
  }

  const reload = () => {
    const directory = root()
    if (directory) void load(directory, ++generation)
  }

  const save = async () => {
    const directory = root()
    if (!directory || saving()) return
    const gen = generation
    setSaving(true)
    setError(undefined)
    try {
      const next = await timeout(config.save({ projectRoot: directory, model: model(), variant: variant() }))
      ctx.toast.show({ title: ctx.t("saved"), description: next.path, variant: "success" })
      // The user may have switched sessions while the write ran; only report
      // into the panel when it still shows the project that was saved.
      if (gen !== generation) return
      setState(next)
      setVariant(next.variant)
      const agents = await timeout(ctx.client.agent.list({ location: { directory } }))
      if (gen === generation) setEffective(agents.data.find((entry) => entry.id === "compaction"))
    } catch (cause) {
      const text = message(cause)
      const copy = text === "__timeout__" ? ctx.t("panel.timeout") : ctx.t("saveFailed")
      ctx.toast.show({ title: copy, description: text === "__timeout__" ? undefined : text, variant: "error", duration: 8000 })
    } finally {
      setSaving(false)
    }
  }

  createEffect(() => {
    const directory = root()
    if (!directory) return
    closePicker()
    void load(directory, ++generation)
  })

  return (
    <div data-component="compaction-model">
      <div>
        <div data-slot="compaction-title">{ctx.t("panel.title")}</div>
        <div data-slot="compaction-project" title={root()}>
          {base(root() ?? "")}
        </div>
      </div>
      <Show when={!loading()} fallback={<ctx.ui.Loader />}>
        <Show
          when={state() !== undefined}
          fallback={
            <div data-slot="compaction-field">
              <div data-slot="compaction-error">{error()}</div>
              <ctx.ui.Button size="small" onClick={reload}>
                {ctx.t("retry")}
              </ctx.ui.Button>
            </div>
          }
        >
          <div data-slot="compaction-field" ref={anchor}>
            <div data-slot="compaction-label">{ctx.t("row.model")}</div>
            <button
              type="button"
              data-slot="cm-picker-trigger"
              aria-expanded={open()}
              aria-label={ctx.t("row.model")}
              onClick={openPicker}
            >
              <ctx.ui.Icon name="models" size="small" />
              <span data-slot="cm-picker-name">{menuLabel()}</span>
              <ctx.ui.Icon name="chevron-down" size="small" />
            </button>
            <Show when={open()}>
              <div data-slot="cm-picker" ref={picker} onKeyDown={onKeyDown}>
                <ctx.ui.TextInput
                  type="search"
                  size="normal"
                  class="cm-search"
                  label={ctx.t("model.search")}
                  placeholder={ctx.t("model.search")}
                  value={query()}
                  onInput={(value) => {
                    setQuery(value)
                    setActive(0)
                  }}
                />
                <div data-slot="cm-picker-list" role="listbox" aria-label={ctx.t("row.model")}>
                  <Show when={inheritVisible()}>
                    <button
                      type="button"
                      role="option"
                      aria-selected={model() === undefined}
                      data-slot="cm-model-item"
                      data-active={indexOf(undefined) === active() ? "true" : undefined}
                      onMouseEnter={() => setActive(indexOf(undefined))}
                      onClick={() => choose(undefined)}
                    >
                      <span data-slot="cm-model-copy">
                        <span data-slot="cm-model-name">{ctx.t("model.inherit")}</span>
                        <span data-slot="cm-model-id">{ctx.t("model.inherit.short")}</span>
                      </span>
                      <Show when={model() === undefined}>
                        <ctx.ui.Icon name="check" size="small" />
                      </Show>
                    </button>
                  </Show>
                  <For each={groups()}>
                    {([provider, list]) => (
                      <>
                        <div data-slot="cm-picker-group">{provider}</div>
                        <For each={list}>
                          {(entry) => (
                            <button
                              type="button"
                              role="option"
                              aria-selected={ref(entry) === model()}
                              data-slot="cm-model-item"
                              data-active={indexOf(ref(entry)) === active() ? "true" : undefined}
                              onMouseEnter={() => setActive(indexOf(ref(entry)))}
                              onClick={() => choose(ref(entry))}
                            >
                              <span data-slot="cm-model-copy">
                                <span data-slot="cm-model-name">{entry.name}</span>
                                <span data-slot="cm-model-id">
                                  {entry.providerID}/{entry.modelID}
                                </span>
                              </span>
                              <Show when={ref(entry) === model()}>
                                <ctx.ui.Icon name="check" size="small" />
                              </Show>
                            </button>
                          )}
                        </For>
                      </>
                    )}
                  </For>
                  <Show when={choices().length === 0}>
                    <div data-slot="cm-picker-empty">
                      {models().length === 0 ? ctx.t("empty.models") : ctx.t("model.empty")}
                    </div>
                  </Show>
                </div>
              </div>
            </Show>
            <div data-slot="compaction-hint">{effectiveText()}</div>
          </div>
          <div data-slot="compaction-field">
            <div data-slot="compaction-label">{ctx.t("row.variant")}</div>
            <ctx.ui.Select
              label={ctx.t("row.variant")}
              options={variantOptions()}
              value={variant() ?? NONE}
              onChange={(value) => setVariant(value === NONE ? undefined : value)}
              disabled={!selected()}
              placeholder={ctx.t("variant.unavailable")}
            />
          </div>
          <div data-slot="compaction-actions">
            <ctx.ui.Button variant="contrast" disabled={!dirty()} busy={saving()} onClick={() => void save()}>
              {ctx.t("save")}
            </ctx.ui.Button>
          </div>
          <Show when={error()}>
            <div data-slot="compaction-error">{error()}</div>
          </Show>
          <div data-slot="compaction-path">{state()?.path}</div>
        </Show>
      </Show>
    </div>
  )
}
