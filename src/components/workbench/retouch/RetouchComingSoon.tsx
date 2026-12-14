import type { RetouchBoardItem } from "@/config/retouchBoards"

/** 未接入工作流的修图占位页 */
export function RetouchComingSoon({ item }: { item: RetouchBoardItem }) {
  const Icon = item.icon
  return (
    <div className="flex min-h-[70vh] items-center justify-center">
      <div className="w-full max-w-lg rounded-2xl border border-[#E7DCC4] bg-gradient-to-b from-[#FBF7ED] to-card p-10 text-center shadow-sm">
        <div className="mx-auto flex h-16 w-16 items-center justify-center rounded-2xl bg-white shadow-sm ring-1 ring-[#E7DCC4]">
          <Icon className="h-8 w-8 text-[#B98A3E]" strokeWidth={1.6} />
        </div>
        <p className="mt-6 text-[11px] font-semibold tracking-[0.2em] text-[#B98A3E]/80">
          {item.enName}
        </p>
        <h1 className="mt-2 text-2xl font-bold text-foreground">{item.name}</h1>
        <p className="mt-3 text-[13px] leading-relaxed text-muted-foreground">{item.desc}</p>
        <div className="mt-6 inline-flex items-center gap-2 rounded-full bg-[#F8F2E5] px-4 py-2 text-[12px] font-medium text-[#6B5427] ring-1 ring-[#E7DCC4]">
          <span className="h-1.5 w-1.5 rounded-full bg-[#D79B2E]" />
          即将上线
        </div>
      </div>
    </div>
  )
}
