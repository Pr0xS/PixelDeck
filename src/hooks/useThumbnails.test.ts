import { beforeEach, describe, expect, it } from 'vitest'
import type { CanvasFormatId } from '@/types'
import { useEditorStore } from '@/store'
import { createBackgroundLayer } from '@/store/helpers'
import { getGroupPreviewKey } from '@/utils/previewKey'
import {
  buildThumbnailRequests,
  getFreshThumbs,
  getPrecacheScheduleKey,
  needsThumbnailCapture,
  shouldRestoreCapturedSlideGroup,
} from './useThumbnails'

function restoreContext() {
  const state = useEditorStore.getState()
  return {
    projectId: state.project.id,
    groupId: state.activeSlideGroupId,
    family: state.activeFamily,
    canvasFormat: state.activeCanvasFormat,
  }
}

beforeEach(() => {
  useEditorStore.getState().resetProject()
  useEditorStore.setState({
    selection: null,
    editingGroupId: null,
    selectedAccentIndex: null,
  })
})

describe('thumbnail capture restoration', () => {
  it('leaves the active group and selection untouched when aborting before the first switch', () => {
    const before = useEditorStore.getState()
    const original = restoreContext()
    useEditorStore.setState({ selection: { slideGroupId: original.groupId, layerId: 'selected-layer' } })

    expect(shouldRestoreCapturedSlideGroup(useEditorStore.getState(), original, original.groupId)).toBe(false)
    expect(useEditorStore.getState().activeSlideGroupId).toBe(before.activeSlideGroupId)
    expect(useEditorStore.getState().selection).toEqual({ slideGroupId: original.groupId, layerId: 'selected-layer' })
  })

  it('does not restore over a user family switch during precache', () => {
    const phone = useEditorStore.getState().project.slideGroups[0]!
    const vision = { ...phone, id: 'vision-group', formats: ['visionpro' as CanvasFormatId] }
    useEditorStore.getState().updateProject({
      settings: { ...useEditorStore.getState().project.settings, activeFormats: ['iphone-69', 'visionpro'] },
      slideGroups: [phone, vision],
    })
    const original = restoreContext()

    useEditorStore.getState().setActiveSlideGroup(vision.id)

    expect(shouldRestoreCapturedSlideGroup(useEditorStore.getState(), original, 'capture-group')).toBe(false)
    expect(useEditorStore.getState().activeSlideGroupId).toBe(vision.id)
    expect(useEditorStore.getState().activeFamily).toBe('vr')
  })

  it('skips the restore write when a chunk exits before any group switch', () => {
    const original = restoreContext()
    let restoreCalls = 0

    if (shouldRestoreCapturedSlideGroup(useEditorStore.getState(), original, original.groupId)) {
      restoreCalls += 1
      useEditorStore.getState().setCaptureSlideGroup(original.groupId)
    }

    expect(restoreCalls).toBe(0)
  })

  it('clears a selection made in the transient capture group when restoring', () => {
    const originalGroup = useEditorStore.getState().project.slideGroups[0]!
    const captureGroup = { ...originalGroup, id: 'capture-group' }
    useEditorStore.getState().updateProject({ slideGroups: [originalGroup, captureGroup] })
    const original = restoreContext()

    useEditorStore.getState().setCaptureSlideGroup(captureGroup.id)
    const selection = { slideGroupId: captureGroup.id, layerId: 'selected-during-capture' }
    useEditorStore.setState({ selection, editingGroupId: 'editing-group', selectedAccentIndex: 2 })

    expect(shouldRestoreCapturedSlideGroup(useEditorStore.getState(), original, captureGroup.id)).toBe(true)
    useEditorStore.getState().setCaptureSlideGroup(original.groupId)
    if (useEditorStore.getState().selection?.slideGroupId !== original.groupId) {
      useEditorStore.setState({ selection: null, editingGroupId: null, selectedAccentIndex: null })
    }

    expect(useEditorStore.getState().selection).toBeNull()
    expect(useEditorStore.getState().editingGroupId).toBeNull()
    expect(useEditorStore.getState().selectedAccentIndex).toBeNull()
  })

  it('preserves a selection already belonging to the restored group', () => {
    const originalGroup = useEditorStore.getState().project.slideGroups[0]!
    const captureGroup = { ...originalGroup, id: 'capture-group' }
    useEditorStore.getState().updateProject({ slideGroups: [originalGroup, captureGroup] })
    const original = restoreContext()

    useEditorStore.getState().setCaptureSlideGroup(captureGroup.id)
    const selection = { slideGroupId: original.groupId, layerId: 'selected-in-original-group' }
    useEditorStore.setState({ selection, editingGroupId: 'editing-group', selectedAccentIndex: 2 })

    expect(shouldRestoreCapturedSlideGroup(useEditorStore.getState(), original, captureGroup.id)).toBe(true)
    useEditorStore.getState().setCaptureSlideGroup(original.groupId)
    if (useEditorStore.getState().selection?.slideGroupId !== original.groupId) {
      useEditorStore.setState({ selection: null, editingGroupId: null, selectedAccentIndex: null })
    }

    expect(useEditorStore.getState().selection).toEqual(selection)
    expect(useEditorStore.getState().editingGroupId).toBe('editing-group')
    expect(useEditorStore.getState().selectedAccentIndex).toBe(2)
  })
})

describe('thumbnail cache keys', () => {
  it('treats key-mismatched thumbnails as stale while retaining matching entries', () => {
    const entries = { group: { key: 'iphone', thumbs: ['data:image/jpeg;base64,thumb'] } }

    expect(getFreshThumbs(entries, 'group', 'iphone')).toEqual(entries.group.thumbs)
    expect(needsThumbnailCapture(entries, 'group', 'iphone', 1)).toBe(false)
    expect(getFreshThumbs(entries, 'group', 'wearos')).toBeUndefined()
    expect(needsThumbnailCapture(entries, 'group', 'wearos', 1)).toBe(true)
  })

  it('requires a complete non-empty thumbnail array for every slide', () => {
    expect(needsThumbnailCapture({ group: { key: 'key', thumbs: ['one'] } }, 'group', 'key', 2)).toBe(true)
    expect(needsThumbnailCapture({ group: { key: 'key', thumbs: ['one', ''] } }, 'group', 'key', 2)).toBe(true)
    expect(needsThumbnailCapture({ group: { key: 'key', thumbs: ['one', 'two'] } }, 'group', 'key', 2)).toBe(false)
  })

  it('changes preview and scheduler keys for brand color value changes, not renames', () => {
    const group = useEditorStore.getState().project.slideGroups[0]!
    const palette = [{ id: 'accent', name: 'Accent', value: '#ff0000' }]
    const renamed = [{ ...palette[0], name: 'New name' }]
    const changed = [{ ...palette[0], value: '#0000ff' }]
    const pano = { gapPx: 24, compensate: false }
    const preview = (colors: typeof palette) =>
      getGroupPreviewKey(group, 'iphone-69', 'en', pano, colors)
    const scheduler = (colors: typeof palette) =>
      getPrecacheScheduleKey('phone', 'iphone-69', 'en', pano, colors)
    expect(preview(renamed)).toBe(preview(palette))
    expect(preview(changed)).not.toBe(preview(palette))
    expect(scheduler(renamed)).toBe(scheduler(palette))
    expect(scheduler(changed)).not.toBe(scheduler(palette))
  })

  it('changes the precache scheduler identity for format-only swaps in one family', () => {
    const iWatch = getPrecacheScheduleKey('watch', 'apple-watch-45', 'en', { gapPx: 24, compensate: false })
    const wearOs = getPrecacheScheduleKey('watch', 'wearos-round', 'en', { gapPx: 24, compensate: false })

    expect(wearOs).not.toBe(iWatch)
  })
})

describe('thumbnail request building', () => {
  it('includes the active group when it is the only group in its family', () => {
    const source = useEditorStore.getState().project.slideGroups[0]!
    const activeGroup = { ...source, id: 'vision', formats: ['visionpro' as CanvasFormatId] }
    const project = { ...useEditorStore.getState().project, slideGroups: [activeGroup] }

    const requests = buildThumbnailRequests(project, 'vr', {
      groupId: activeGroup.id, format: 'visionpro', locale: 'en', pano: { gapPx: 24, compensate: false },
    }, {})

    expect(requests).toHaveLength(1)
    expect(requests[0]?.groupId).toBe(activeGroup.id)
  })

  it('recaptures cached thumbnails when a shared brand color changes', () => {
    const source = useEditorStore.getState().project.slideGroups[0]!
    const activeGroup = {
      ...source, id: 'vision-one', formats: ['visionpro' as CanvasFormatId],
      layers: [createBackgroundLayer({ fill: '{brand:accent}' })],
    }
    const inactiveGroup = { ...activeGroup, id: 'vision-two' }
    const project = {
      ...useEditorStore.getState().project,
      settings: {
        ...useEditorStore.getState().project.settings,
        brandColors: [{ id: 'accent', name: 'Accent', value: '#ff0000' }],
      },
      slideGroups: [activeGroup, inactiveGroup],
    }
    const active = {
      groupId: activeGroup.id, format: 'visionpro' as CanvasFormatId,
      locale: 'en', pano: { gapPx: 24, compensate: false },
    }
    const requests = buildThumbnailRequests(project, 'vr', active, {})
    const entries = Object.fromEntries(requests.map(request => [
      request.groupId, { key: request.key, thumbs: ['old thumbnail'] },
    ]))
    expect(buildThumbnailRequests(project, 'vr', active, entries)).toEqual([])
    const recolored = {
      ...project,
      settings: { ...project.settings, brandColors: [{ id: 'accent', name: 'Accent', value: '#0000ff' }] },
    }
    expect(buildThumbnailRequests(recolored, 'vr', active, entries).map(r => r.groupId))
      .toEqual([activeGroup.id, inactiveGroup.id])
    // Switching back to the original palette makes its matching cached thumbnails fresh.
    expect(buildThumbnailRequests(project, 'vr', active, entries)).toEqual([])
  })

  it('includes both active and inactive stale groups in one family', () => {
    const source = useEditorStore.getState().project.slideGroups[0]!
    const activeGroup = { ...source, id: 'vision-one', formats: ['visionpro' as CanvasFormatId] }
    const inactiveGroup = { ...source, id: 'vision-two', formats: ['visionpro' as CanvasFormatId] }
    const project = { ...useEditorStore.getState().project, slideGroups: [activeGroup, inactiveGroup] }

    const requests = buildThumbnailRequests(project, 'vr', {
      groupId: activeGroup.id, format: 'visionpro', locale: 'en', pano: { gapPx: 24, compensate: false },
    }, {})

    expect(requests).toHaveLength(2)
    expect(requests.map((request) => request.groupId)).toEqual([activeGroup.id, inactiveGroup.id])
  })
})
