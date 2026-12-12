# opencode-compaction-model

Pick, per project, the model and reasoning effort that compresses context, from a
closable side tab beside the conversation.

When a session nears its model's context limit, OpenCode replaces older turns with a
summary. By default that summary runs on the session's own model. This panel writes a
different choice into the project's config, so every session in that project compacts
on the model you picked (a cheaper or larger one, a different reasoning effort) without
a restart.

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

Requirements: OpenCode Desktop with GUI plugin support (developed on 2.4.6, active on
2.5.1), and a way to run the build (bun, or the CLI that ships with the app).

```bash
git clone https://github.com/reece762/opencode-compaction-model.git
cd opencode-compaction-model
bun install
bun run build
```

Output: `dist/gui-experimental.cjs`, the single CommonJS bundle the app runs.

### No bun? Use the CLI that ships with the desktop app

The app bundles bun as its own CLI, so a machine without node or bun can still build:

```powershell
$env:BUN_BE_BUN = "1"
$cli = Join-Path $env:LOCALAPPDATA "Programs\ai.opencode.desktop\resources\opencode-cli.exe"
& $cli install
& $cli run build
```

`BUN_BE_BUN=1` makes the CLI's `run` and `install` behave as plain bun. Drop the
variable when you want its `api` subcommand instead.

### Register it

Add the plugin directory to `plugins` in your global config
(`~/.config/opencode/opencode.json`) or in one project's config, then restart the app:

```jsonc
{
  "plugins": [
    "/path/to/opencode-compaction-model"
  ]
}
```

A local directory is loaded by path. Use forward slashes on Windows
(`C:/Users/you/Documents/opencode/compaction-model`) and make it an absolute path.

## Using it

Open a session, click **+** in the side panel, and choose **Open context compaction**
(開啟上下文壓縮). The tab sits beside the conversation and is remembered per session,
like the run history tab; close it with the tab's close button.

### Model

The trigger opens a searchable list, like the composer's model menu:

- Typing filters by **model name**, **model id** and **provider id**, case-insensitive.
- **↑ / ↓** moves, **Enter** picks, **Escape** closes. A press outside closes too.
- Enter and Escape are ignored while an input method is composing, so typing Chinese
  never picks a row by accident.
- Each row shows the model's name with its `provider/model` id underneath; the current
  choice carries a check mark.
- **Follow the session's model** is the unset choice and is also filtered by the query
  (words `session`, `inherit`, `default`).

### Reasoning effort

Lists the variants the selected model declares in the model catalog (`minimal`, `low`,
`medium`, `high`, … as that model defines them). **Default** stores no variant, letting
the model run exactly as it does elsewhere. The field is disabled while the model is
unset; choosing a different model clears the variant, since variants are per model.

### In effect now

The line under the model reads the compaction agent's resolved model from
`client.agent.list()` for this project, and says whether it comes from this project or
from global config. Resolving the model this way reads the config live: after a save the
new value is visible to the app immediately, with no restart.

### Saving

**Save** is enabled only when the selection differs from the file. A success toast
shows the file that was written; the path is also printed at the bottom of the panel.
Switching sessions reloads the panel for that session's project and discards unsaved
changes.

## Where it writes

OpenCode reads these files for a project, highest precedence first:

1. `.opencode/opencode.json`
2. `.opencode/opencode.jsonc`
3. `opencode.json`
4. `opencode.jsonc`

The first one that exists is edited **in place**, so comments, key order and unrelated
settings survive (`jsonc-parser` computes edits; the file is never rewritten from a
parsed object). A file with a BOM keeps it, and CRLF files stay CRLF. When none exists,
`opencode.json` at the project root is created with a `$schema` line.

The panel shows the exact file it will edit before you save, so nested-versus-root
precedence is never a guess.

## Scope

One project per panel: the project of the session the panel is mounted in
(`session.project.worktree`, else the session directory). There is no project picker
and no scan of other projects' configs; a save only ever touches the current session's
own project file.

## How it works

The tab runs in the window, where `fs` is an inert placeholder, so the read and write
happen in the Electron main process over an Ipc:

| Piece | Role |
| --- | --- |
| `src/panel.tsx` | The tab: model picker, effort select, save, effective line |
| `src/gui.tsx` | Registration: panel tab, `+` menu item, stylesheet, and the bundle's default export |
| `src/main.ts` | Main-process read/save: precedence, JSONC edits, cleanup of empty objects |
| `src/contract.ts` | Effect schemas and the Ipc definition (`opencode-compaction-model.config`) |
| `src/definition.ts` | `Plugin.define` with the i18n catalogs |
| `src/i18n/*.ts` | `en`, `zh-TW`, `zh-CN`; copies for every string |
| `src/panel.css` | Panel styles, imported inline into the bundle |

`Plugin.define({ ...definition, main, setup })` puts **both** halves in the bundle's
default export. That detail matters: the host evaluates the bundle and reads `setup`
and `main` from the default export object, so a separately named `main` export alone is
ignored and the panel spins forever waiting for an Ipc that was never provided. See
Troubleshooting.

Every window call is wrapped in a 10 s timeout (`panel.tsx`), so a main process that
never answers produces an error message and a **Retry** button instead of an endless
loader.

## Troubleshooting

**The panel spins forever, or says the main process did not answer.**
The bundle's default export is missing `main`. Rebuild with the current source (the
default export must be `Plugin.define({ ...definition, main, setup })`), then restart
the app: the main process is only re-created at startup.

**The plugin does not appear at all.**
Check `plugins` holds the plugin **directory** (absolute, forward slashes), then check
`/api/plugin` lists `opencode-compaction-model` as active with `gui: true`. A stale
build or a missing `dist/gui-experimental.cjs` also keeps it out.

**The model list is empty.**
The panel lists models the app reports as enabled for that project
(`client.model.list({ location })`). If a provider is disabled for this project, its
models are absent by design.

**Reasoning effort is empty or disabled.**
The select only offers variants the chosen model declares in the catalog. Many models
declare none; **Default** is then the only correct choice, and the field is disabled
while no model is chosen.

**"The file is not valid JSON or JSONC."**
The target config has a syntax error and the panel refuses to edit it, so it cannot
corrupt it further. Fix the file by hand, then press **Retry**.

**The save says it worked but compaction still uses the session model.**
Read the path line at the bottom of the panel: that is the file that was edited. If a
nested `.opencode/opencode.json` exists, it outranks a root `opencode.json`, and this
panel edits the highest-precedence one. A running session only picks up the new model
on its next compaction.

**Two panels, or the tab did not open.**
The tab is per session; reopening a session restores it. The `+` menu item appears only
while a session is routed.

## Compatibility

Built against `@opencode/plugin` 2.3.0 and `@opencode/client` 2.3.0, type-checked
against them, and built as a GUI plugin bundle for the desktop app. It was developed and
used end-to-end on 2.4.6, and the same plugin reports active on 2.5.1.

The API gives no variant on an agent's resolved model (`AgentInfo.model` carries
`providerID` and `id` only), so **In effect now** shows the model; the effort shown is
the one this panel wrote, not one read back from the resolved agent. The panel also
tolerates both `agents.compaction.model` as a string and as a `{ providerID, model }`
object when reading, and writes the string form.

Only the desktop app's GUI plugin host is targeted; there is no terminal/TUI UI here.

## Development

```bash
bun run typecheck   # tsc --noEmit
bun run build       # vite build -> dist/gui-experimental.cjs
bun run dev         # vite build --watch
```

The plugin is plain Solid + `@opencode/plugin/gui`; no app source is needed. To try an
edit, rebuild and restart the app — the window picks up the new bundle, the main process
needs the restart.

## License

MIT. See [LICENSE](LICENSE).
