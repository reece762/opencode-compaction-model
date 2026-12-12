import { mkdir, readFile, stat, writeFile } from "node:fs/promises"
import path from "node:path"
import { applyEdits, modify, parse } from "jsonc-parser"
import type { Plugin } from "@opencode/plugin/gui"
import { ConfigIpc, type ConfigState, type SaveInput } from "./contract"

/**
 * The files OpenCode reads for a project, highest precedence first. When none
 * exists the save creates the first entry of the last group, `opencode.json` at
 * the project root.
 */
const direct = (root: string) => [path.join(root, "opencode.json"), path.join(root, "opencode.jsonc")]
const nested = (root: string) => [
  path.join(root, ".opencode", "opencode.json"),
  path.join(root, ".opencode", "opencode.jsonc"),
]

const fallback = (root: string) => path.join(root, "opencode.json")

async function isFile(file: string): Promise<boolean> {
  try {
    return (await stat(file)).isFile()
  } catch {
    return false
  }
}

async function pickFile(root: string): Promise<string> {
  for (const file of [...nested(root), ...direct(root)]) {
    if (await isFile(file)) return file
  }
  return fallback(root)
}

function checkRoot(projectRoot: string): string {
  if (!path.isAbsolute(projectRoot)) throw new Error("The project directory must be absolute.")
  const root = path.resolve(projectRoot)
  return root
}

/** Reads `agents.compaction.model` in either the string or the object form. */
function normalize(compaction: unknown): { model?: string; variant?: string } {
  if (!compaction || typeof compaction !== "object") return {}
  const entry = compaction as Record<string, unknown>
  const raw = entry.model
  const agentVariant = typeof entry.variant === "string" && entry.variant ? entry.variant : undefined

  if (typeof raw === "string") {
    const hash = raw.indexOf("#")
    if (hash === -1) return { model: raw, variant: agentVariant }
    return { model: raw.slice(0, hash), variant: raw.slice(hash + 1) || agentVariant }
  }

  if (raw && typeof raw === "object") {
    const ref = raw as Record<string, unknown>
    const providerID = typeof ref.providerID === "string" ? ref.providerID : undefined
    const model = typeof ref.model === "string" ? ref.model : undefined
    const variant =
      typeof ref.variant === "string" && ref.variant
        ? ref.variant
        : agentVariant
    if (providerID && model) return { model: `${providerID}/${model}`, variant }
    return { variant }
  }

  return { variant: agentVariant }
}

function decode(text: string): unknown {
  const errors: { error: number; offset: number; length: number }[] = []
  const json = parse(text, errors, { allowTrailingComma: true, disallowComments: false })
  if (errors.length > 0) throw new Error("The file is not valid JSON or JSONC.")
  return json
}

function readState(file: string, text: string | undefined): ConfigState {
  if (text === undefined) return { path: file, exists: false }
  const json = decode(text)
  const agents = json && typeof json === "object" ? (json as Record<string, unknown>).agents : undefined
  const compaction =
    agents && typeof agents === "object" ? (agents as Record<string, unknown>).compaction : undefined
  const { model, variant } = normalize(compaction)
  return { path: file, exists: true, model, variant }
}

async function read(projectRoot: string): Promise<ConfigState> {
  const root = checkRoot(projectRoot)
  const file = await pickFile(root)
  if (!(await isFile(file))) return { path: file, exists: false }
  const raw = await readFile(file, "utf8")
  const bom = raw.startsWith("\uFEFF")
  return readState(file, bom ? raw.slice(1) : raw)
}

function edit(text: string, model: string | undefined, variant: string | undefined): string {
  const eol = text.includes("\r\n") ? "\r\n" : "\n"
  const options = { formattingOptions: { insertSpaces: true, tabSize: 2, eol } }
  let next = text

  next = applyEdits(
    next,
    modify(next, ["agents", "compaction", "model"], model, options),
  )
  next = applyEdits(
    next,
    modify(next, ["agents", "compaction", "variant"], variant, options),
  )

  // Clearing the model leaves an empty object behind; take it out so the file
  // reads as it did before the first save.
  if (model === undefined && variant === undefined) {
    const json = decode(next) as Record<string, unknown> | undefined
    const agents = json?.agents as Record<string, unknown> | undefined
    const compaction = agents?.compaction
    if (compaction && typeof compaction === "object" && Object.keys(compaction).length === 0) {
      next = applyEdits(next, modify(next, ["agents", "compaction"], undefined, options))
      const after = decode(next) as Record<string, unknown> | undefined
      const left = after?.agents
      if (left && typeof left === "object" && Object.keys(left).length === 0) {
        next = applyEdits(next, modify(next, ["agents"], undefined, options))
      }
    }
  }

  return next
}

async function save(input: SaveInput): Promise<ConfigState> {
  const root = checkRoot(input.projectRoot)
  const model = input.model
  const variant = model === undefined ? undefined : input.variant

  if (model !== undefined && !/^[^/#]+\/[^#]+$/.test(model)) {
    throw new Error(`Invalid model reference "${model}".`)
  }
  if (variant !== undefined && (!variant || variant.includes("#") || /\s/.test(variant))) {
    throw new Error(`Invalid variant "${variant}".`)
  }

  const file = await pickFile(root)
  const current = (await isFile(file)) ? await readFile(file, "utf8") : undefined
  const bom = current?.startsWith("\uFEFF") ?? false
  const body = bom ? current!.slice(1) : current
  const text = body && body.trim() ? body : `{\n  "$schema": "https://opencode.ai/config.json"\n}\n`
  const next = edit(text, model, variant)

  await mkdir(path.dirname(file), { recursive: true })
  await writeFile(file, bom ? `\uFEFF${next}` : next, "utf8")
  return readState(file, next)
}

export const main: Plugin.MainSetup = (ctx) => {
  ctx.provide(ConfigIpc, {
    read: (input) => read(input.projectRoot),
    save: (input) => save(input),
  })
}
