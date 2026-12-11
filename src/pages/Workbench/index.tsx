import { WorkbenchPage } from "./WorkbenchPage"
import { useWorkbench } from "./useWorkbench"

export default function WorkbenchRoute() {
  const vm = useWorkbench()
  return <WorkbenchPage {...vm} />
}
