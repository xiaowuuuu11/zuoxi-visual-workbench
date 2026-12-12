import { Routes, Route, Navigate } from "react-router-dom"
import { Toaster } from "@/components/ui/sonner"
import WorkbenchRoute from "@/pages/Workbench/index.tsx"

export default function App() {
  return (
    <>
      <Routes>
        {/* 已移除首页：根路径直接进入工作台 */}
        <Route path="/" element={<WorkbenchRoute />} />
        <Route path="/workbench" element={<WorkbenchRoute />} />
        <Route path="*" element={<Navigate to="/" replace />} />
      </Routes>
      <Toaster position="top-center" richColors closeButton />
    </>
  )
}
