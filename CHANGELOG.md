# Changelog

## 0.2.0 - 2026-12-18

### Changed

- Migrated from the legacy Electron GUI bundle (`dist/gui-experimental.cjs`) to the
  Psychoscript GUI plugin format: `gui/plugin.toml`, CommonJS `gui/*.js`, and locale
  JSON files under `gui/locales/`. `exports["./gui-experimental"]` now points at
  `gui/plugin.toml`; `files` ships `gui/` only. No build step is needed.
- Rebuilt the panel with the built-in `ui.*` nodes: button trigger, inline searchable
  `ui.field` + `ui.listbox` + `ui.option` picker, `ui.select` for reasoning effort,
  and `ui.button` for Save. Model picker keyboard handling uses the editor's
  `KeyPressed` signal.
- Config reads and writes now use the host `Workspace` service (`StatAsync`,
  `ReadFileAsync`, `WriteFileAsync`) and require the `workspace-write` capability.
  Scope is the active local workspace only; remote workspaces are not supported.
- `jsonc-parser` 3.3.1 is vendored as a plain CommonJS bundle in `gui/jsonc.js`
  (MIT), so the plugin host can `require` it without installing dependencies.
- Requests use `Server.RequestAsync` for `/api/model` and `/api/agent` with the panel
  directory; save/read failures surface through the new `Toast` API
  (`variant: "success" | "error"`, seconds-based duration).
- Persisted `agent` state and config writes validate input; an invalid existing JSONC
  file is rejected before any write, and generated output is parsed back before saving.
- Updated README for the new architecture and kept `src/`, `dist/`, and the Vite
  build/typecheck scripts as legacy reference.

### Removed / Known differences

- No Electron main process, no main-process IPC, and no 10 s IPC timeout wrapper.
- No `+` menu item registration; the panel is provided by the host launcher.
- The model picker does not close on outside clicks: close it with the trigger,
  `Escape`, or by selecting a row. The listbox does not auto-scroll the keyboard
  highlight into view on long lists.
- Removed unused locale strings `panel.menuOpen` and `panel.timeout`.

## 0.1.0

- Initial release: per-project compaction model and reasoning effort picker with
  JSONC-preserving config edits and effective-model display.
