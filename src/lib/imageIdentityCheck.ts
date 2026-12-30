/**
 * 生成结果与输入参考图的「是否原样复读」检测。
 *
 * 背景：模特套图的图1是编辑底图，如果模型偷懒把图1原样返回，用户会拿到两张
 * 和参考图一模一样的废图还照样扣积分。这里在每次调用返回后用 32×32 缩略图
 * 做逐像素 RGB 平均差对比，几乎相同就立刻中止整批后续任务，不再继续烧积分。
 *
 * 对比本身失败（跨域、解码失败等）返回 null，绝不误伤正常结果。
 */

async function sourceToBlob(src: Blob | string): Promise<Blob | null> {
  if (typeof src !== "string") return src
  try {
    const res = await fetch(src)
    if (!res.ok) return null
    const blob = await res.blob()
    return blob.size > 0 ? blob : null
  } catch {
    return null
  }
}

async function rasterize(blob: Blob, w: number, h: number): Promise<{ data: Uint8ClampedArray; ratio: number } | null> {
  try {
    const bmp = await createImageBitmap(blob)
    const ratio = bmp.width / Math.max(1, bmp.height)
    let canvas: OffscreenCanvas | HTMLCanvasElement
    let ctx: OffscreenCanvasRenderingContext2D | CanvasRenderingContext2D | null
    if (typeof OffscreenCanvas !== "undefined") {
      canvas = new OffscreenCanvas(w, h)
      ctx = canvas.getContext("2d")
    } else {
      canvas = document.createElement("canvas")
      canvas.width = w
      canvas.height = h
      ctx = (canvas as HTMLCanvasElement).getContext("2d")
    }
    if (!ctx) return null
    ctx.drawImage(bmp, 0, 0, w, h)
    const data = ctx.getImageData(0, 0, w, h).data
    try {
      bmp.close()
    } catch {
      /* ignore */
    }
    return { data, ratio }
  } catch {
    return null
  }
}

/**
 * 判断两张图是否视觉上几乎相同。
 * 返回 true=几乎相同，false=明显不同，null=无法判断（例如跨域拿不到像素）。
 */
export async function imagesLookIdentical(
  a: Blob | string,
  b: Blob | string,
  threshold = 0.02,
): Promise<boolean | null> {
  const N = 32
  const [blobA, blobB] = await Promise.all([sourceToBlob(a), sourceToBlob(b)])
  if (!blobA || !blobB) return null
  const [imgA, imgB] = await Promise.all([rasterize(blobA, N, N), rasterize(blobB, N, N)])
  if (!imgA || !imgB) return null
  // 宽高比差异超过 3% 不可能是同一张图
  if (Math.abs(imgA.ratio - imgB.ratio) > Math.max(imgA.ratio, imgB.ratio) * 0.03) return false
  let sum = 0
  const len = N * N * 4
  for (let i = 0; i < len; i += 4) {
    sum += Math.abs(imgA.data[i] - imgB.data[i])
    sum += Math.abs(imgA.data[i + 1] - imgB.data[i + 1])
    sum += Math.abs(imgA.data[i + 2] - imgB.data[i + 2])
  }
  const meanDiff = sum / ((N * N) * 3 * 255)
  return meanDiff < threshold
}
