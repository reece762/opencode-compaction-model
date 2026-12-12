import {
  MenuItem,
  Panel,
  Plugin,
  Style,
  type MenuItem as MenuItemType,
  type PanelTab,
} from "@opencode/plugin/gui"
import { definition } from "./definition"
import { main } from "./main"
import CompactionPanel from "./panel"
import css from "./panel.css?inline"

export { main }

const setup: Plugin.Setup<typeof definition> = (ctx) => {
  ctx.add(Style, css)

  const key = `${ctx.id}:compaction`
  const tab: PanelTab = {
    id: "compaction",
    get title() {
      return ctx.t("panel.title")
    },
    closable: "hover",
  }

  ctx.add(Panel, {
    id: "compaction",
    region: "side",
    mobile: {
      get title() {
        return ctx.t("panel.title")
      },
      order: 42,
      kind: "menu",
      icon: "models",
    },
    // Like the run history tab: listed only while open, opened from the + menu.
    list: (input) => (input.open.includes(tab.id) ? [tab] : []),
    render: (props) => <CompactionPanel session={props.session} />,
  })

  ctx.add(MenuItem, (): MenuItemType | undefined => {
    const session = ctx.sessions.current()
    if (!session) return undefined
    return {
      menu: "session.panel",
      id: "compaction",
      title: ctx.t("panel.menuOpen"),
      icon: "models",
      order: 40,
      opened: ctx.layout.state(key, session) !== "closed",
      run: () => ctx.layout.open(key, session),
    }
  })
}

export default Plugin.define({ ...definition, main, setup })
