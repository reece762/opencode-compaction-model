"use strict"

const { applyEdits, modify, parse } = require("./jsonc")

/**
 * The project-relative files OpenCode reads, highest precedence first. When
 * none exists the save creates the first entry of the last group,
 * `opencode.json` at the project root.
 */
const nested = [".opencode/opencode.json", ".opencode/opencode.jsonc"]
const direct = ["opencode.json", "opencode.jsonc"]
const fallbackPath = "opencode.json"

const schemaLine = '{\n  "$schema": "https://opencode.ai/config.json"\n}\n'

/** Reads `agents.compaction.model` in either the string or the object form. */
function normalize(compaction) {
  if (!compaction || typeof compaction !== "object") return {}
  const raw = compaction.model
  const agentVariant = typeof compaction.variant === "string" && compaction.variant ? compaction.variant : undefined

  if (typeof raw === "string") {
    const hash = raw.indexOf("#")
    if (hash === -1) return { model: raw, variant: agentVariant }
    return { model: raw.slice(0, hash), variant: raw.slice(hash + 1) || agentVariant }
  }

  if (raw && typeof raw === "object") {
    const providerID = typeof raw.providerID === "string" ? raw.providerID : undefined
    const model = typeof raw.model === "string" ? raw.model : undefined
    const variant =
      typeof raw.variant === "string" && raw.variant
        ? raw.variant
        : agentVariant
    if (providerID && model) return { model: `${providerID}/${model}`, variant }
    return { variant }
  }

  return { variant: agentVariant }
}

function decode(text) {
  const errors = []
  const json = parse(text, errors, { allowTrailingComma: true, disallowComments: false })
  if (errors.length > 0) throw new Error("The file is not valid JSON or JSONC.")
  return json
}

function readState(file, text) {
  if (text === undefined) return { path: file, exists: false }
  const json = decode(text)
  const agents = json && typeof json === "object" ? json.agents : undefined
  const compaction =
    agents && typeof agents === "object" ? agents.compaction : undefined
  const { model, variant } = normalize(compaction)
  return { path: file, exists: true, model, variant }
}

async function isFile(workspace, file) {
  try {
    const stat = await workspace.StatAsync(file)
    return !!(stat && stat.exists && !stat.isDir)
  } catch {
    return false
  }
}

/** The highest-precedence existing config file, or the root fallback. */
async function pickFile(workspace) {
  for (const file of [...nested, ...direct]) {
    if (await isFile(workspace, file)) return file
  }
  return fallbackPath
}

async function readText(workspace, file) {
  const result = await workspace.ReadFileAsync(file)
  if (!result || typeof result.text !== "string") {
    throw new Error((result && result.error) || "The config file could not be read.")
  }
  return result.text
}

async function read(workspace) {
  const file = await pickFile(workspace)
  if (!(await isFile(workspace, file))) return { path: file, exists: false }
  const raw = await readText(workspace, file)
  const bom = raw.charCodeAt(0) === 0xfeff
  return readState(file, bom ? raw.slice(1) : raw)
}

function edit(text, model, variant) {
  const eol = text.includes("\r\n") ? "\r\n" : "\n"
  const options = { formattingOptions: { insertSpaces: true, tabSize: 2, eol } }
  let next = text

  next = applyEdits(next, modify(next, ["agents", "compaction", "model"], model, options))
  next = applyEdits(next, modify(next, ["agents", "compaction", "variant"], variant, options))

  // Clearing the model leaves an empty object behind; take it out so the file
  // reads as it did before the first save.
  if (model === undefined && variant === undefined) {
    const json = decode(next)
    const agents = json && typeof json === "object" ? json.agents : undefined
    const compaction = agents && typeof agents === "object" ? agents.compaction : undefined
    if (compaction && typeof compaction === "object" && Object.keys(compaction).length === 0) {
      next = applyEdits(next, modify(next, ["agents", "compaction"], undefined, options))
      const after = decode(next)
      const left = after && typeof after === "object" ? after.agents : undefined
      if (left && typeof left === "object" && Object.keys(left).length === 0) {
        next = applyEdits(next, modify(next, ["agents"], undefined, options))
      }
    }
  }

  return next
}

async function save(workspace, input) {
  const model = input.model
  const variant = model === undefined ? undefined : input.variant

  if (model !== undefined && !/^[^/#]+\/[^#]+$/.test(model)) {
    throw new Error(`Invalid model reference "${model}".`)
  }
  if (variant !== undefined && (!variant || variant.includes("#") || /\s/.test(variant))) {
    throw new Error(`Invalid variant "${variant}".`)
  }

  const file = await pickFile(workspace)
  const current = (await isFile(workspace, file)) ? await readText(workspace, file) : undefined
  const bom = current !== undefined && current.charCodeAt(0) === 0xfeff
  const body = bom ? current.slice(1) : current
  if (body && body.trim()) decode(body)
  const text = body && body.trim() ? body : schemaLine
  const next = edit(text, model, variant)
  // Refuse to write output the host could not parse back.
  decode(next)
  const written = await workspace.WriteFileAsync(file, bom ? `\uFEFF${next}` : next, { createDirs: true })
  if (!written || !written.ok) {
    throw new Error((written && written.error) || "The config file could not be written.")
  }
  return readState(file, next)
}

module.exports = {
  nested,
  direct,
  fallbackPath,
  normalize,
  decode,
  readState,
  edit,
  read,
  save,
  pickFile,
}
