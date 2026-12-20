"use strict"

const plugin = require("@opencode/plugin")
const ui = require("@opencode/ui")
const { read: readConfig, save: writeConfig } = require("./config")

/** Sentinel for "no variant", so a real variant id can never collide with it. */
const NONE = "__none__"

const ref = (entry) => `${entry.providerID}/${entry.modelID}`

const base = (directory) => directory.split(/[\\/]/).filter(Boolean).pop() ?? directory

const errorText = (cause) => (cause instanceof Error ? cause.message : String(cause))

function displayPath(directory, file) {
  if (!directory) return file
  const sep = directory.includes("\\") ? "\\" : "/"
  const root = directory.replace(/[\\/]+$/, "")
  return `${root}${sep}${file.split("/").join(sep)}`
}

module.exports = plugin.defineWindow((ctx) => {
  const I18n = ctx.GetService("I18n")
  const Server = ctx.GetService("Server")
  const Workspace = ctx.GetService("Workspace")
  const Toast = ctx.GetService("Toast")
  const redraw = ctx.CreateSignal()
  const editor = ctx.CreateEditor()

  let models = []
  let config
  let effective
  let model
  let variant
  let loading = true
  let saving = false
  let error
  let loadedDirectory = ""
  let pendingDirectory = ""
  let directoryNow = ""
  let generation = 0

  // The model picker: an inline searchable list under its trigger.
  let open = false
  let active = 0

  I18n.Changed.Connect(() => redraw.Fire())

  editor.Changed.Connect(() => {
    if (!open) return
    active = 0
    redraw.Fire()
  })

  editor.KeyPressed.Connect((key) => {
    if (!open) return
    if (key === "Escape") closePicker()
    else if (key === "ArrowDown") move(1)
    else if (key === "ArrowUp") move(-1)
  })

  function requestError(response) {
    if (response.error) return response.error
    if (response.text) return response.text
    return `HTTP ${response.status}`
  }

  async function fetchModels(directory) {
    const response = await Server.RequestAsync("GET", "/api/model", undefined, { directory, timeout: 10 })
    if (!response.ok) throw new Error(requestError(response))
    const list = response.json && Array.isArray(response.json.data) ? response.json.data : []
    return list.filter((entry) => entry && entry.enabled)
  }

  async function fetchCompactionAgent(directory) {
    const response = await Server.RequestAsync("GET", "/api/agent", undefined, { directory, timeout: 10 })
    if (!response.ok) throw new Error(requestError(response))
    const list = response.json && Array.isArray(response.json.data) ? response.json.data : []
    return list.find((entry) => entry && entry.id === "compaction")
  }

  const selected = () => models.find((entry) => ref(entry) === model)

  const menuLabel = () => {
    const info = selected()
    return info ? info.name : I18n.T("model.inherit.short")
  }

  const savedVariant = () => (config && config.model !== undefined ? config.variant : undefined)

  const dirty = () => config !== undefined && (config.model !== model || savedVariant() !== variant)

  const effectiveText = () => {
    const resolved = effective && effective.model
    if (!resolved) return I18n.T("effective.session")
    const reference = `${resolved.providerID}/${resolved.id}${resolved.variant ? `#${resolved.variant}` : ""}`
    const key = config && config.model === `${resolved.providerID}/${resolved.id}` ? "effective.project" : "effective.global"
    return I18n.T(key, { model: reference })
  }

  const queryText = () => (editor.Text() || "").trim().toLowerCase()

  const matches = (...parts) => {
    const text = queryText()
    return text === "" || parts.join(" ").toLowerCase().includes(text)
  }

  const inheritVisible = () =>
    matches(I18n.T("model.inherit"), I18n.T("model.inherit.short"), "session", "inherit", "default")

  /** Providers with the models that match the query, in display order. */
  function groups() {
    const filtered = models.filter((entry) =>
      matches(entry.name || "", entry.modelID || "", entry.providerID || ""),
    )
    const grouped = new Map()
    for (const entry of filtered) {
      const list = grouped.get(entry.providerID)
      if (list) list.push(entry)
      else grouped.set(entry.providerID, [entry])
    }
    return [...grouped.entries()].sort(([a], [b]) => a.localeCompare(b))
  }

  /** The visible rows in order, for keyboard navigation. */
  function choices() {
    const rows = []
    if (inheritVisible()) rows.push({ value: undefined, label: I18n.T("model.inherit") })
    for (const [, list] of groups()) {
      for (const entry of list) rows.push({ value: ref(entry), label: entry.name || ref(entry) })
    }
    return rows
  }

  const indexOf = (value) => choices().findIndex((row) => row.value === value)

  function pick(next) {
    if (next !== model) variant = undefined
    model = next
    redraw.Fire()
  }

  function closePicker() {
    open = false
    if ((editor.Text() || "") !== "") editor.SetText("")
    active = 0
    redraw.Fire()
  }

  function resetPicker() {
    open = false
    if ((editor.Text() || "") !== "") editor.SetText("")
    active = 0
  }

  function togglePicker() {
    if (open) {
      closePicker()
      return
    }
    open = true
    editor.SetText("")
    active = Math.max(0, indexOf(model))
    redraw.Fire()
    task.spawn(async () => {
      await task.wait()
      if (open) editor.Focus()
    })
  }

  function choose(value) {
    pick(value)
    closePicker()
  }

  function move(delta) {
    const count = choices().length
    if (count === 0) return
    active = (active + delta + count) % count
    redraw.Fire()
  }

  function commit() {
    const row = choices()[active]
    if (row) choose(row.value)
  }

  async function load(directory, gen) {
    try {
      const [catalog, current, agent] = await Promise.all([
        fetchModels(directory),
        readConfig(Workspace),
        fetchCompactionAgent(directory),
      ])
      if (gen !== generation) return
      models = catalog
      config = current
      model = current.model
      variant = current.variant
      effective = agent
      loading = false
      redraw.Fire()
    } catch (cause) {
      if (gen !== generation) return
      loading = false
      error = I18n.T("error.read", { message: errorText(cause) })
      redraw.Fire()
    }
  }

  function startLoad(directory) {
    if (!directory) return
    loadedDirectory = directory
    generation += 1
    const gen = generation
    resetPicker()
    models = []
    config = undefined
    effective = undefined
    model = undefined
    variant = undefined
    error = undefined
    loading = true
    redraw.Fire()
    void load(directory, gen)
  }

  function ensureLoaded(directory) {
    if (!directory) return
    if (loadedDirectory === directory || pendingDirectory === directory) return
    pendingDirectory = directory
    task.defer(() => {
      if (pendingDirectory !== directory) return
      pendingDirectory = ""
      startLoad(directory)
    })
  }

  function startSave(directory) {
    if (!directory || saving) return
    task.spawn(() => save(directory))
  }

  async function save(directory) {
    const gen = generation
    saving = true
    redraw.Fire()
    try {
      const next = await writeConfig(Workspace, { model, variant })
      Toast.Show({ title: I18n.T("saved"), description: displayPath(directory, next.path), variant: "success" })
      // The user may have switched sessions while the write ran; only report
      // into the panel when it still shows the project that was saved.
      if (gen !== generation) return
      config = next
      variant = next.variant
      redraw.Fire()
      try {
        const agent = await fetchCompactionAgent(directory)
        if (gen === generation) {
          effective = agent
          redraw.Fire()
        }
      } catch {
        // The save itself succeeded; keep the last known effective line.
      }
    } catch (cause) {
      Toast.Show({ title: I18n.T("saveFailed"), description: errorText(cause), variant: "error", duration: 8 })
    } finally {
      saving = false
      redraw.Fire()
    }
  }

  function optionRow(value, name, detail, index) {
    const props = {
      key: value === undefined ? "inherit" : `model:${value}`,
      selected: model === value,
      w: "full",
      pad: 6,
      radius: 6,
      hover: "surface-hover",
      onPress: () => choose(value),
    }
    if (index === active) props.fill = "surface-hover"
    return ui.option(props, [
      ui.col({ gap: 0, grow: 1 }, [
        ui.text(name, { size: 12, color: "text-base", lineHeight: 16, truncate: true }),
        ui.text(detail, { size: 10, color: "text-faint", lineHeight: 14, truncate: true }),
      ]),
      ...(model === value ? [ui.icon("check", { size: 14, color: "text-base" })] : []),
    ])
  }

  function renderPanel() {
    const directory = directoryNow
    const content = []

    content.push(
      ui.col({ w: "full", gap: 2 }, [
        ui.text(I18n.T("panel.title"), { size: 13, weight: "medium", color: "text-strong", lineHeight: 18 }),
        ui.text(base(directory || ""), {
          size: 11,
          color: "text-faint",
          lineHeight: 16,
          truncate: true,
          help: directory || undefined,
        }),
      ]),
    )

    if (!directory || loadedDirectory !== directory || loading) {
      content.push(ui.col({ w: "full", py: 12, align: "center" }, [ui.loader({ size: 20 })]))
      return ui.col({ w: "full", h: "full", pad: 12, gap: 14 }, content)
    }

    if (!config) {
      content.push(
        ui.col({ w: "full", gap: 8 }, [
          ui.text(error || "", { size: 11, color: "status-danger", lineHeight: 16, wrap: true, role: "alert" }),
          ui.button({ text: I18n.T("retry"), size: "small", onPress: () => startLoad(directory) }),
        ]),
      )
      return ui.col({ w: "full", h: "full", pad: 12, gap: 14, scrollY: true }, content)
    }

    // Model picker.
    const info = selected()
    const field = [
      ui.text(I18n.T("row.model"), { size: 11, color: "text-faint", lineHeight: 16 }),
      ui.button({
        w: "full",
        text: menuLabel(),
        icon: "models",
        variant: "outline",
        size: "normal",
        onPress: togglePicker,
      }),
    ]

    if (open) {
      const hasQuery = (editor.Text() || "").length > 0
      field.push(
        ui.field({
          w: "full",
          editor,
          icon: "search",
          clearable: hasQuery,
          size: "normal",
          placeholder: I18n.T("model.search"),
          label: I18n.T("model.search"),
          keys: ["ArrowUp", "ArrowDown", "Escape"],
          onSubmit: () => commit(),
        }),
      )

      const rows = []
      let index = 0
      if (inheritVisible()) {
        rows.push(optionRow(undefined, I18n.T("model.inherit"), I18n.T("model.inherit.short"), index))
        index += 1
      }
      for (const [provider, list] of groups()) {
        rows.push(
          ui.text(provider, {
            key: `group:${provider}`,
            size: 10,
            color: "text-faint",
            lineHeight: 14,
            px: 8,
            pt: 6,
            pb: 2,
            noWrap: true,
          }),
        )
        for (const entry of list) {
          rows.push(optionRow(ref(entry), entry.name || ref(entry), `${entry.providerID}/${entry.modelID}`, index))
          index += 1
        }
      }
      if (index === 0) {
        rows.push(
          ui.text(models.length === 0 ? I18n.T("empty.models") : I18n.T("model.empty"), {
            key: "empty",
            size: 11,
            color: "text-faint",
            px: 8,
            py: 12,
            textAlign: "center",
          }),
        )
      }
      field.push(
        ui.listbox(
          { w: "full", maxH: 260, scrollY: true, gap: 1, pad: 4, radius: 8, fill: "surface-1", border: "border-base" },
          rows,
        ),
      )
    }

    field.push(
      ui.text(effectiveText(), { size: 11, color: "text-faint", lineHeight: 16, truncate: true }),
    )
    content.push(ui.col({ w: "full", gap: 6 }, field))

    // Reasoning effort.
    const variantOptions = info
      ? [
          { value: NONE, label: I18n.T("variant.default") },
          ...(info.variants || []).map((entry) => ({ value: entry.id, label: entry.id })),
        ]
      : []
    content.push(
      ui.col({ w: "full", gap: 6 }, [
        ui.text(I18n.T("row.variant"), { size: 11, color: "text-faint", lineHeight: 16 }),
        ui.select({
          w: "full",
          value: variant === undefined ? NONE : variant,
          options: variantOptions,
          disabled: !info,
          placeholder: I18n.T("variant.unavailable"),
          onChange: (event) => {
            const next = event.value
            variant = next === NONE || next === undefined ? undefined : next
            redraw.Fire()
          },
        }),
      ]),
    )

    content.push(
      ui.row({ w: "full", gap: 10, align: "center" }, [
        ui.button({
          text: I18n.T("save"),
          variant: "contrast",
          size: "normal",
          disabled: !dirty(),
          loading: saving,
          onPress: () => startSave(directory),
        }),
      ]),
    )

    if (error) {
      content.push(ui.text(error, { size: 11, color: "status-danger", lineHeight: 16, wrap: true, role: "alert" }))
    }

    content.push(
      ui.text(displayPath(directory, config.path), {
        size: 10,
        color: "text-faint",
        lineHeight: 14,
        wrap: true,
        selectable: true,
      }),
    )

    return ui.col({ w: "full", h: "full", pad: 12, gap: 14, scrollY: true }, content)
  }

  ctx.AddPanel({
    id: "compaction",
    title: I18n.T("panel.title"),
    icon: "models",
    order: 42,
    mobile: {
      title: I18n.T("panel.title"),
      order: 42,
      kind: "menu",
      icon: "models",
    },
    render: (view, props) => {
      const directory = props.directory || ""
      directoryNow = directory
      if (directory && loadedDirectory !== directory) ensureLoaded(directory)
      return view.Memo("compaction-model", `${redraw.Version()}:${editor.Version()}:${directory}`, () => renderPanel())
    },
  })
})
