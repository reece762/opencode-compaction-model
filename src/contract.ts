import { Schema } from "effect"
import { Ipc, type IpcClient } from "@opencode/plugin/gui"

const ProjectInput = Schema.Struct({ projectRoot: Schema.String })

/**
 * What one project's config file says about compaction, plus the file the
 * save would edit. `model` is `providerID/modelID` in the config's own format.
 */
export const ConfigState = Schema.Struct({
  path: Schema.String,
  exists: Schema.Boolean,
  model: Schema.optional(Schema.String),
  variant: Schema.optional(Schema.String),
})

export type ConfigState = Schema.Schema.Type<typeof ConfigState>

export const SaveInput = Schema.Struct({
  projectRoot: Schema.String,
  model: Schema.optional(Schema.String),
  variant: Schema.optional(Schema.String),
})

export type SaveInput = Schema.Schema.Type<typeof SaveInput>

export const ConfigIpc = Ipc.define({
  id: "opencode-compaction-model.config",
  methods: {
    read: { input: ProjectInput, output: ConfigState },
    save: { input: SaveInput, output: ConfigState },
  },
})

export type ConfigClient = IpcClient<typeof ConfigIpc.spec>
