import type { BrandColor, SlideGroup, PanoSettings } from '@/types'
import type { CanvasFormatId } from '@/types'

function fnv1a(str: string): string {
  let h = 2166136261
  for (let i = 0; i < str.length; i++) {
    h ^= str.charCodeAt(i)
    h = (h * 16777619) >>> 0
  }
  return h.toString(36)
}

/** Names are not rendered; only the token IDs and their resolved colors matter. */
export function getBrandPaletteKey(brandColors: readonly BrandColor[] | undefined): string {
  return JSON.stringify((brandColors ?? []).map(({ id, value }) => [id, value]))
}

export function getGroupPreviewKey(
  group: SlideGroup,
  format: CanvasFormatId,
  locale: string,
  pano: PanoSettings | undefined,
  brandColors: readonly BrandColor[] | undefined,
): string {
  const effectiveGap = pano?.compensate ? (pano.gapPx ?? 0) : 0
  const payload = JSON.stringify({
    layers: group.layers,
    numSlides: group.numSlides,
    slideWidth: group.slideWidth,
    slideHeight: group.slideHeight,
    format,
    locale,
    panoGapPx: effectiveGap,
    brandPalette: getBrandPaletteKey(brandColors),
  })
  return fnv1a(payload)
}
