import { Routes, Route, Navigate } from "react-router-dom"
import { Toaster } from "@/components/ui/sonner"
import HomeRoute from "@/pages/Home/index.tsx"
import WorkbenchRoute from "@/pages/Workbench/index.tsx"

export default function App() {
  return (
    <>
      <Routes>
        <Route path="/" element={<HomeRoute />} />
        <Route path="/workbench" element={<WorkbenchRoute />} />
        <Route path="*" element={<Navigate to="/" replace />} />
      </Routes>
      <Toaster position="top-center" richColors closeButton />
    </>
  )
}
