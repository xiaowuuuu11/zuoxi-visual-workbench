import { ArrowRight, LayoutGrid } from "lucide-react"
import { HomeTopBar } from "@/components/home/HomeTopBar"
import { CREATIVE_BOARDS } from "@/config/creativeBoards"
import type { useHome } from "./useHome"

export function HomePage(p: ReturnType<typeof useHome>) {
  return (
    <div className="relative min-h-screen overflow-hidden bg-gradient-to-br from-background via-secondary/40 to-background">
      <div
        aria-hidden
        className="pointer-events-none absolute inset-0 bg-[radial-gradient(circle_at_78%_8%,hsl(var(--primary)/0.16),transparent_34%)]"
      />
      <div
        aria-hidden
        className="pointer-events-none absolute -left-24 top-40 h-72 w-72 rounded-full bg-primary/10 blur-3xl"
      />

      <HomeTopBar onEnterWorkbench={p.goWorkbench} />

      <main className="relative mx-auto w-full max-w-[1280px] px-4 py-8 sm:px-6 sm:py-10 lg:px-8 lg:py-12">
        {/* 板块标题 */}
        <div className="mb-8 text-center sm:mb-10">
          <div className="mb-3 inline-flex items-center gap-2 rounded-full border border-primary/25 bg-primary/10 px-3.5 py-1 text-xs font-semibold text-primary">
            <LayoutGrid className="h-3.5 w-3.5" />
            三大创作板块
          </div>
          <h1 className="text-3xl font-extrabold tracking-tight text-foreground sm:text-4xl">
            选一个板块，开始创作
          </h1>
          <p className="mx-auto mt-3 max-w-lg text-sm leading-relaxed text-muted-foreground">
            从换衣、换脸换背景到自由创作，三步出图。所有结果自动存进历史记录。
          </p>
        </div>

        {/* 三大板块卡片 */}
        <div className="grid grid-cols-1 gap-5 md:grid-cols-3 md:gap-6">
          {CREATIVE_BOARDS.map((board) => {
            const Icon = board.icon
            return (
              <button
                key={board.key}
                type="button"
                onClick={() => p.openTool(board.toolKey, true)}
                className="group relative flex flex-col overflow-hidden rounded-2xl border border-border/70 bg-card text-left shadow-[var(--elev-raised)] transition-all duration-300 hover:-translate-y-1 hover:border-primary/40 hover:shadow-[0_16px_44px_hsl(var(--primary)/0.22)] focus-visible:shadow-[var(--focus-ring)]"
              >
                {/* 封面 */}
                <div className="relative h-48 w-full overflow-hidden sm:h-56">
                  <img
                    src={board.cover}
                    alt={board.name}
                    className="h-full w-full object-cover transition-transform duration-500 group-hover:scale-105"
                    draggable={false}
                  />
                  <div className="absolute inset-0 bg-gradient-to-t from-foreground/70 via-foreground/5 to-transparent" />
                  <span className="absolute left-4 top-4 inline-flex h-10 w-10 items-center justify-center rounded-xl bg-primary text-primary-foreground shadow-lg ring-1 ring-white/30">
                    <Icon className="h-5 w-5" strokeWidth={1.9} />
                  </span>
                </div>

                {/* 内容 */}
                <div className="flex flex-1 flex-col p-5">
                  <div className="mb-1 text-[11px] font-semibold tracking-wider text-primary/80">
                    {board.enName}
                  </div>
                  <h2 className="text-xl font-bold tracking-tight text-foreground">{board.name}</h2>
                  <p className="mt-2 flex-1 text-sm leading-relaxed text-muted-foreground">{board.desc}</p>

                  <div className="mt-4 flex flex-wrap gap-1.5">
                    {board.steps.map((step, i) => (
                      <span
                        key={step}
                        className="inline-flex items-center gap-1 rounded-full bg-secondary px-2.5 py-1 text-[11px] font-medium text-secondary-foreground"
                      >
                        <span className="flex h-4 w-4 items-center justify-center rounded-full bg-primary/15 text-[10px] font-bold text-primary">
                          {i + 1}
                        </span>
                        {step}
                      </span>
                    ))}
                  </div>

                  <div className="mt-5 inline-flex items-center gap-1.5 text-sm font-semibold text-primary">
                    进入板块
                    <ArrowRight className="h-4 w-4 transition-transform group-hover:translate-x-1" />
                  </div>
                </div>
              </button>
            )
          })}
        </div>

        <p className="mt-10 text-center text-xs text-muted-foreground">
          需要更多能力？<button onClick={p.goWorkbench} className="font-medium text-primary hover:underline">进入工作台</button> 查看历史记录与设置
        </p>
      </main>
    </div>
  )
}
