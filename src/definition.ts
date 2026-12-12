import { Plugin } from "@opencode/plugin/gui"
import en from "./i18n/en"
import zhTW from "./i18n/zh-TW"
import zhCN from "./i18n/zh-CN"

export const definition = Plugin.define({
  i18n: { en, "zh-TW": zhTW, "zh-CN": zhCN },
})
