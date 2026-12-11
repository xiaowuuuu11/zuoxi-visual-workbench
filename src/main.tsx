import React from "react"
import ReactDOM from "react-dom/client"
import { BrowserRouter } from "react-router-dom"
import App from "@/App"
import "./index.css"
import "./_rh_session_bootstrap"
import { initAppearance } from "@/lib/appearance"

// 尽早应用外观，避免先闪浅色再变暗
initAppearance()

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
