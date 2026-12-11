import { HomeTopBar } from "@/components/home/HomeTopBar"
import { CategoryTabs } from "@/components/home/CategoryTabs"
import { FeaturedTools } from "@/components/home/FeaturedTools"
import { AllToolsGrid } from "@/components/home/AllToolsGrid"
import { ToolkitPack, toToolkitItems } from "@/components/home/ToolkitPack"
import type { useHome } from "./useHome"

export function HomePage(p: ReturnType<typeof useHome>) {
  const empty =
    p.featuredCards.length === 0 &&
    (p.toolkitCards?.length || 0) === 0 &&
    p.compactCards.length === 0

  return (
    <div className="relative min-h-screen overflow-hidden bg-gradient-to-br from-background via-secondary/40 to-background">
      <div
        aria-hidden
        className="pointer-events-none absolute inset-0 bg-[radial-gradient(circle_at_80%_10%,hsl(var(--primary)/0.16),transparent_34%)]"
      />
      <div
        aria-hidden
        className="pointer-events-none absolute -left-24 top-40 h-72 w-72 rounded-full bg-primary/10 blur-3xl"
      />

      <HomeTopBar onEnterWorkbench={p.goWorkbench} />

      <main className="relative mx-auto w-full max-w-[1680px] space-y-6 px-4 py-5 sm:px-6 sm:py-6 lg:px-8 lg:py-8 xl:px-10">
        <CategoryTabs
          categories={p.categories}
          activeId={p.activeCategoryId}
          counts={p.categoryStats}
          onChange={p.setActiveCategoryId}
        />

        {empty ? (
          <div className="rounded-2xl border border-dashed border-border bg-card/60 px-6 py-16 text-center text-sm text-muted-foreground">
            这一类暂时还没有工具，换个类目看看吧
          </div>
        ) : (
          <>
            <FeaturedTools cards={p.featuredCards} onOpen={p.openTool} />
            <ToolkitPack
              items={toToolkitItems(p.toolkitCards || [])}
              onOpen={p.openTool}
            />
            <AllToolsGrid cards={p.compactCards} onOpen={p.openTool} />
          </>
        )}
      </main>
    </div>
  )
}
