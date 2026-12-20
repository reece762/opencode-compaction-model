# opencode-compaction-model

Pick, per project, the model and reasoning effort that compresses context, from the
**Context compaction** side panel in OpenCode.

When a session nears its model's context limit, OpenCode replaces older turns with a
summary. By default that summary runs on the session's own model. This panel writes a
different choice into the project's config, so every session in that project compacts
on the model you picked (a cheaper or larger one, a different reasoning effort) without
a restart.

Version 0.2.0 is a Psychoscript GUI plugin: it runs directly from `gui/plugin.toml` and
plain CommonJS files, with no build step and no Electron main process.

## What it writes

```jsonc
// opencode.json (or .opencode/opencode.json) in the project
{
  "$schema": "https://opencode.ai/config.json",
  "agents": {
    "compaction": {
      "model": "opencode-go/glm-5.4",
      "variant": "high"
    }
  }
}
```

`model` is `providerID/modelID`; `variant` is stored beside it, not as a `#variant`
suffix. Leaving the model unset removes `agents.compaction`, then `agents` when it has
become empty, so the file reads as it did before the first save.

## Install

Requirements: OpenCode Desktop with Psychoscript GUI plugin support (GUI plugin
contract 1.20). Nothing has to be compiled or installed to use the plugin.

```bash
git clone https://github.com/reece762/opencode-compaction-model.git
```

Register the plugin **directory** in `plugins` in your global config
(`~/.config/opencode/opencode.json`) or in one project's config, then restart the app
or reload plugins:

```jsonc
{
  "plugins": [
    "C:/Users/you/Documents/opencode/compaction-model"
  ]
}
```

A local directory is loaded by path. Use an absolute path and forward slashes on
Windows. The first activation may ask you to allow the plugin's `workspace-write`
capability, which is required to save the config file.

The host reads only `gui/`:

| File | Role |
| --- | --- |
| `gui/plugin.toml` | Manifest: id `opencode-compaction-model`, version, contract 1.20, `workspace-write` capability |
| `gui/init.js` | Panel registration, UI state, model/agent requests, save flow |
| `gui/config.js` | Config precedence, normalization, JSONC editing, Workspace read/write |
| `gui/jsonc.js` | Vendored `jsonc-parser` 3.3.1 as a CommonJS bundle (MIT) |
| `gui/locales/*.json` | `en`, `zh-TW`, `zh-CN` strings |

The old `src/`, `dist/`, `vite.config.ts` and build/typecheck scripts are kept as
legacy reference for the previous Electron bundle. They are not loaded by the new
plugin host and are not needed to install or run it.

## Using it

Open the **Context compaction** panel from the side panel launcher (mobile: menu). The
panel follows the active session's directory / active local workspace. Closing and
reopening it reloads the config from disk.

### Model

The trigger opens a searchable list inline under it:

- Typing filters by **model name**, **model id** and **provider id**, case-insensitive.
- **↑ / ↓** moves the highlight, **Enter** picks, **Escape** closes. Clicking a row
  picks it.
- The picker has no outside-click close: close it with the trigger button again,
  **Escape**, or by choosing a row. On long lists the keyboard highlight does not
  scroll itself into view; filter the list or scroll it.
- Each row shows the model's name with its `provider/model` id underneath; the current
  choice carries a check mark. Rows are grouped by provider.
- **Follow the session's model** is the unset choice and is filtered by the query too
  (words `session`, `inherit`, `default`).

### Reasoning effort

The select lists the variants the selected model declares in the model catalog
(`minimal`, `low`, `medium`, `high`, … as that model defines them). **Default** stores
no variant, letting the model run exactly as it does elsewhere. The field is disabled
while the model is unset; choosing a different model clears the variant, since variants
are per model.

### In effect now

The line under the model reads the compaction agent the host reports for this directory
from `GET /api/agent`. If that entry carries a resolved `model`, the line shows it and
whether it comes from this project or global config. Current hosts do not return a
model on the compaction agent entry, so the line shows **Follows the session's model**
even after you save a project config; the saved file is still what compaction uses on
its next run.

### Saving

**Save** is enabled only when the selection differs from the file. A success toast
shows the file that was written; the path is also printed at the bottom of the panel.
Switching sessions or directories reloads the panel for the new project and discards
unsaved changes. A failed read or write shows an inline error and leaves the file
untouched. If an existing config has a syntax error, the panel refuses to edit it; fix
the file by hand and press **Retry**.

## Where it writes

OpenCode reads these files for a project, highest precedence first:

1. `.opencode/opencode.json`
2. `.opencode/opencode.jsonc`
3. `opencode.json`
4. `opencode.jsonc`

The first one that exists is edited **in place**, so comments, key order and unrelated
settings survive (`jsonc-parser` computes edits; the file is never rewritten from a
parsed object). A file with a BOM keeps it, and CRLF files stay CRLF. When none exists,
`opencode.json` at the project root is created with a `$schema` line. Writes go through
`Workspace.WriteFileAsync(..., { createDirs: true })`, and output is parsed back before
it is written; a broken existing file is never overwritten.

The panel shows the exact file it will edit before you save, so nested-versus-root
precedence is never a guess.

## Scope

One active local workspace per panel. Reads and writes use the host's `Workspace`
service, which is strictly confined to the active local workspace; remote workspaces
and background projects are not supported. There is no project picker and no scan of
other projects' configs; a save only touches the active project's own config file.

## How it works

The plugin is a window-half Psychoscript plugin. It has no Node `fs`, no DOM or CSS, no
Electron main process, and no IPC timeout wrapper:

- `Server.RequestAsync` loads the enabled model catalog (`/api/model`) and compaction
  agent info (`/api/agent`) for the panel's directory.
- `Workspace.StatAsync` / `ReadFileAsync` / `WriteFileAsync` read and save configs
  relative to the active local workspace. This needs the `workspace-write` capability.
- Rendering is synchronous via `ctx.CreateSignal()` and `view.Memo`; async loads are
  started with `task.defer` / `task.spawn` and stale results are dropped with a
  generation counter.
- `gui/jsonc.js` is a plain CommonJS bundle of `jsonc-parser` 3.3.1 (MIT, Microsoft
  Corporation) bundled with `bun build --format=cjs --target=node`; it exposes the
  parser API to the plugin host without a build step.

## Troubleshooting

**The plugin does not appear at all.**
Check `plugins` holds the plugin **directory** (absolute, forward slashes), then check
`opencode-cli plugin list` or `/api/plugin` lists `opencode-compaction-model` as active
with `gui: true`. Check the app log for manifest or conversion errors. Reload plugins
or restart the app after changing manifest files.

**Saving fails with a permission or workspace error.**
The plugin needs the `workspace-write` capability. Allow it when activating the plugin
and make sure the panel is open in a project in the active local workspace.

**"The file is not valid JSON or JSONC."**
The target config has a syntax error and the panel refuses to edit it, so it cannot
corrupt it further. Fix the file by hand, then press **Retry**.

**The model list is empty.**
The panel lists models the app reports as enabled for that directory in `/api/model`.
If a provider is disabled for this project, its models are absent by design.

**Reasoning effort is empty or disabled.**
The select only offers variants the chosen model declares in the catalog. Many models
declare none; **Default** is then the only correct choice, and the field is disabled
while no model is chosen.

**The picker stays open when clicking elsewhere.**
By design in 0.2.0: use the trigger, **Escape**, or pick a row. See the model section
above.

**The save says it worked but compaction still uses the session model.**
Read the path line at the bottom of the panel: that is the file that was edited. If a
nested `.opencode/opencode.json` exists, it outranks a root `opencode.json`, and this
panel edits the highest-precedence one. A running session only picks up the new model
on its next compaction. Also note that the "In effect now" line may keep showing
**Follows the session's model** because the host does not report a resolved compaction
model yet.

## Compatibility

Targets the Psychoscript GUI plugin contract 1.20 (loaded by OpenCode Desktop CLI
2.6.3). Strings are provided in English, Traditional Chinese and Simplified Chinese.

The API gives no variant on an agent's resolved model (`AgentInfo.model` carries
`providerID` and `id` only), so **In effect now** shows the model; the effort shown is
the one this panel wrote, not one read back from the resolved agent. The panel also
tolerates both `agents.compaction.model` as a string (including a `#variant` suffix)
and as a `{ providerID, model }` object when reading, and writes the string form.

Only the desktop app's GUI plugin host is targeted; there is no terminal/TUI UI here.

## Development

No build is required for the Psychoscript plugin: edit `gui/*.js` or
`gui/locales/*.json`, then let the host hot-reload the plugin or restart the app. The
old bundle commands are kept for legacy reference only:

```bash
bun run typecheck   # tsc --noEmit (legacy src/)
bun run build       # vite build -> dist/gui-experimental.cjs (legacy, not loaded by 0.2.0)
bun run dev         # vite build --watch (legacy)
```

## License

MIT. See [LICENSE](LICENSE). Bundled `jsonc-parser` is MIT, Copyright (c) Microsoft
Corporation; see `node_modules/jsonc-parser/LICENSE.md` for its license text.
