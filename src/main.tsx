import React from "react"
import ReactDOM from "react-dom/client"
import { BrowserRouter } from "react-router-dom"
import App from "@/App"
import "./index.css"
import "./_rh_session_bootstrap"
import { initAppearance } from "@/lib/appearance"
import { purgeFaceUpscaleHistoryOnce } from "@/lib/purgeFaceUpscaleHistory"
import { runAssetHousekeepingIfDue } from "@/lib/assetHousekeeping"

// 尽早应用外观，避免先闪浅色再变暗
initAppearance()

// 一次性清除旧版高清放大的本地记录（同步清理 localStorage 后再渲染，避免闪出旧条目）
void purgeFaceUpscaleHistoryOnce()

// 图片存储治理：启动后空闲时检查一次，把超过保留天数的任务参考图压成缩略图（成片原图不动）
if (typeof window !== "undefined") {
  window.setTimeout(() => {
    void runAssetHousekeepingIfDue()
  }, 2500)
}

// Visual Edit runtime, dev only. 不要删这一行.
if (import.meta.env.DEV) import("./_rh_inspect").catch(() => undefined)

function getBasename() {
  const match = window.location.pathname.match(/^\/(?:app-preview|p)\/app-[0-9a-f]{32}(?=\/|$)/)
  return match ? match[0] : ""
}

ReactDOM.createRoot(document.getElementById("root")!).render(
  <React.StrictMode>
    <BrowserRouter basename={getBasename()}>
      <App />
    </BrowserRouter>
  </React.StrictMode>,
)
