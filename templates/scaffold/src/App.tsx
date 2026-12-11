import { Routes, Route, Navigate } from "react-router-dom"

export default function App() {
  return (
    <Routes>
      {/* rh-kiki-page-code 在 src/pages/<Name>/ 下生成页面后, 在这里挂路由:
          <Route path="/" element={<HomePage />} /> */}
      <Route path="*" element={<Navigate to="/" replace />} />
    </Routes>
  )
}
