import { describe, it, expect } from 'vitest'
import { execFileSync } from 'node:child_process'
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { buildLocaleManifest, applyLocaleManifest } from './locale.mjs'

const project = {
  name: 'Test',
  settings: { defaultLocale: 'en', locales: ['en', 'es'] },
  slideGroups: [{
    id: 'g1', name: 'Group1',
    layers: [{
      id: 'l1', name: 'Title', type: 'text', text: 'Hello',
      localeOverrides: { es: { text: 'Hola' } },
    }],
  }],
}

function clone(value) {
  return JSON.parse(JSON.stringify(value))
}

describe('CLI locale manifest', () => {
  it('builds a manifest with default content and overrides', () => {
    const manifest = buildLocaleManifest(project)

    expect(manifest.groups).toHaveLength(1)
    expect(manifest.groups[0].name).toBe('Group1')
    expect(manifest.groups[0].layers).toHaveLength(1)
    expect(manifest.groups[0].layers[0].overrides.es.text).toBe('Hola')
    expect(manifest.groups[0].layers[0].default.text).toBe('Hello')
  })

  it('round-trips locale overrides back onto a stripped project', () => {
    const manifest = buildLocaleManifest(project)
    const stripped = clone(project)
    delete stripped.slideGroups[0].layers[0].localeOverrides

    const patched = applyLocaleManifest(stripped, manifest)

    expect(patched.slideGroups[0].layers[0].localeContent.es.text).toBe('Hola')
    expect(patched.slideGroups[0].layers[0]).not.toHaveProperty('localeOverrides')
  })

  it('uses manifest locale settings rather than input project settings', () => {
    const manifest = buildLocaleManifest(project)
    manifest.defaultLocale = 'fr'
    manifest.locales = ['fr', 'de']
    const input = clone(project)
    input.settings.defaultLocale = 'en'
    input.settings.locales = ['en', 'es']

    const patched = applyLocaleManifest(input, manifest)

    expect(patched.settings.defaultLocale).toBe('fr')
    expect(patched.settings.locales).toEqual(['fr', 'de'])
  })

  it('leaves localeOverrides absent when all manifest overrides are null', () => {
    const stripped = clone(project)
    delete stripped.slideGroups[0].layers[0].localeOverrides
    const manifest = buildLocaleManifest(project)
    manifest.groups[0].layers[0].overrides = { es: null }

    const patched = applyLocaleManifest(stripped, manifest)

    expect(patched.slideGroups[0].layers[0]).not.toHaveProperty('localeOverrides')
  })

  it('collects and patches nested group layer children', () => {
    const nestedProject = {
      name: 'Nested',
      settings: { defaultLocale: 'en', locales: ['en', 'es'] },
      slideGroups: [{
        id: 'g1', name: 'Group1',
        layers: [{
          id: 'grp', name: 'Wrapper', type: 'group', children: [{
            id: 'child', name: 'Nested Title', type: 'text', text: 'Hello',
            localeOverrides: { es: { text: 'Hola nested' } },
          }],
        }],
      }],
    }
    const manifest = buildLocaleManifest(nestedProject)
    const stripped = clone(nestedProject)
    delete stripped.slideGroups[0].layers[0].children[0].localeOverrides

    const patched = applyLocaleManifest(stripped, manifest)

    expect(manifest.groups[0].layers.map((layer) => layer.id)).toContain('child')
    expect(patched.slideGroups[0].layers[0].children[0].localeContent.es.text).toBe('Hola nested')
  })

  it('builds default content and overrides from localeContent', () => {
    const input = clone(project)
    const layer = input.slideGroups[0].layers[0]
    delete layer.text
    delete layer.localeOverrides
    layer.localeContent = { en: { text: 'Def' }, es: { text: 'Hola' } }

    const manifest = buildLocaleManifest(input)

    expect(manifest.groups[0].layers[0].default.text).toBe('Def')
    expect(manifest.groups[0].layers[0].overrides.es.text).toBe('Hola')
  })

  it('prefers default localeContent over the flat text field', () => {
    const input = clone(project)
    const layer = input.slideGroups[0].layers[0]
    layer.text = 'From base field'
    layer.localeContent = { en: { text: 'From content' } }

    const manifest = buildLocaleManifest(input)

    expect(manifest.groups[0].layers[0].default.text).toBe('From content')
  })

  it('exports current rich-text marks through the CLI', () => {
    const marks = [{ start: 0, end: 5, fontWeight: 700 }]
    const input = clone(project)
    input.slideGroups[0].layers = [
      { id: 'l1', name: 'Title', type: 'text', localizationMode: 'manual',
        text: 'Stale', marks: [{ start: 0, end: 1, italic: true }],
        localeContent: { en: { text: 'Hello', marks }, es: { text: 'Hola' } } },
    ]
    const dir = mkdtempSync(join(tmpdir(), 'pixeldeck-manifest-'))
    try {
      const projectPath = join(dir, 'project.json')
      const manifestPath = join(dir, 'locale.json')
      writeFileSync(projectPath, JSON.stringify(input))
      execFileSync(process.execPath, [fileURLToPath(new URL('./index.mjs', import.meta.url)),
        'locale-manifest', `--project=${projectPath}`, `--output=${manifestPath}`])
      const { groups: [{ layers }] } = JSON.parse(readFileSync(manifestPath, 'utf8'))

      expect(layers[0].default).toEqual({ text: 'Hello', marks })
      expect(layers[0].overrides.es).toEqual({ text: 'Hola' })
    } finally {
      rmSync(dir, { recursive: true, force: true })
    }
  })

  it('exports effective localization modes, including non-translatable layers', () => {
    const input = clone(project)
    input.slideGroups[0].layers = [
      { id: 'l1', name: 'Title', type: 'text', localizationMode: 'manual', text: 'Title' },
      { id: 'l2', name: 'Logo', type: 'text', localizationMode: 'skip', text: 'ACME' },
      { id: 'l3', name: 'Body', type: 'text', text: 'Body' },
      { id: 'l4', name: 'Screenshot', type: 'phone', localizationMode: 'auto', screenshotPath: 'screen.png' },
      { id: 'l5', name: 'Illustration', type: 'image', localizationMode: 'skip', src: 'img.png' },
      { id: 'g2', name: 'Nested group', type: 'group', children: [
        { id: 'l6', name: 'Nested image', type: 'image', src: 'image.png' },
      ] },
    ]
    expect(buildLocaleManifest(input).groups[0].layers.map((layer) => layer.mode))
      .toEqual(['manual', 'skip', 'auto', 'manual', 'skip', 'manual'])
  })

  it('keeps legacy flat marks and spans readable without mixing them', () => {
    const input = clone(project)
    const [layer] = input.slideGroups[0].layers
    const marks = [{ start: 0, end: 5, fontWeight: 700 }]
    const spans = [{ text: 'Hello', italic: true }]
    layer.marks = marks
    layer.spans = spans
    const first = buildLocaleManifest(input).groups[0].layers[0]
    expect(first.default).toEqual({ text: 'Hello', marks })

    delete layer.marks
    const legacy = buildLocaleManifest(input).groups[0].layers[0]
    expect(legacy.default).toEqual({ text: 'Hello', spans })
  })

  it.each([
    ['marks', [{ start: 0, end: 5, fontWeight: 700 }]],
    ['spans', [{ text: 'Hello', italic: true }]],
  ])('keeps flat %s when the default locale has no text', (field, style) => {
    const input = clone(project)
    const [layer] = input.slideGroups[0].layers
    layer[field] = style
    layer.localeContent = { en: {} }
    expect(buildLocaleManifest(input).groups[0].layers[0].default)
      .toEqual({ text: 'Hello', [field]: style })
  })

  it('does not resurrect stale flat marks when default locale content is unstyled', () => {
    const input = clone(project)
    const [layer] = input.slideGroups[0].layers
    layer.marks = [{ start: 0, end: 5, fontWeight: 700 }]
    layer.localeContent = { en: { text: 'Unstyled' } }
    expect(buildLocaleManifest(input).groups[0].layers[0].default).toEqual({ text: 'Unstyled' })
  })

  it('applies manifest overrides to localeContent only', () => {
    const input = clone(project)
    delete input.slideGroups[0].layers[0].localeOverrides
    const manifest = buildLocaleManifest(project)

    const patched = applyLocaleManifest(input, manifest)
    const layer = patched.slideGroups[0].layers[0]

    expect(layer.localeContent.es.text).toBe('Hola')
    expect(layer).not.toHaveProperty('localeOverrides')
  })

  it('preserves unrelated localeContent entries when applying overrides', () => {
    const input = clone(project)
    delete input.slideGroups[0].layers[0].localeOverrides
    input.slideGroups[0].layers[0].localeContent = { fr: { text: 'Bonjour' } }
    const manifest = buildLocaleManifest(project)

    const patched = applyLocaleManifest(input, manifest)
    const layer = patched.slideGroups[0].layers[0]

    expect(layer.localeContent.fr).toEqual({ text: 'Bonjour' })
    expect(layer.localeContent.es).toEqual({ text: 'Hola' })
  })
})

describe('locale-import --locale', () => {
  it('imports only the requested translation without changing other locales', () => {
    const input = clone(project)
    input.settings.locales = ['en', 'es', 'fr', 'de']
    input.slideGroups[0].layers[0].localeContent = {
      en: { text: 'Hello' }, es: { text: 'Old Spanish' }, fr: { text: 'Keep French' },
    }
    const manifest = buildLocaleManifest(input)
    manifest.locales = ['en', 'es', 'fr']
    manifest.groups[0].layers[0].overrides = { es: { text: 'Nuevo' }, fr: { text: 'Do not import' } }
    const dir = mkdtempSync(join(tmpdir(), 'pixeldeck-locale-import-'))
    try {
      const projectPath = join(dir, 'project.json')
      const manifestPath = join(dir, 'manifest.json')
      const outputPath = join(dir, 'output.json')
      writeFileSync(projectPath, JSON.stringify(input))
      writeFileSync(manifestPath, JSON.stringify(manifest))
      execFileSync(process.execPath, [fileURLToPath(new URL('./index.mjs', import.meta.url)),
        'locale-import', `--project=${projectPath}`, `--manifest=${manifestPath}`,
        '--locale=es', `--output=${outputPath}`])
      const result = JSON.parse(readFileSync(outputPath, 'utf8'))
      expect(result.settings).toEqual(input.settings)
      expect(result.slideGroups[0].layers[0].localeContent).toEqual({
        en: { text: 'Hello' }, es: { text: 'Nuevo' }, fr: { text: 'Keep French' },
      })
      expect(JSON.parse(readFileSync(projectPath, 'utf8'))).toEqual(input)
    } finally {
      rmSync(dir, { recursive: true, force: true })
    }
  })

  it('adds a requested new locale without removing existing locale settings', () => {
    const input = clone(project)
    const manifest = buildLocaleManifest(input)
    manifest.locales = ['en', 'fr']
    manifest.groups[0].layers[0].overrides = { fr: { text: 'Bonjour' } }
    const result = applyLocaleManifest(input, manifest, 'fr')
    expect(result.settings.locales).toEqual(['en', 'es', 'fr'])
    expect(result.settings.defaultLocale).toBe('en')
    expect(result.slideGroups[0].layers[0].localeContent.fr.text).toBe('Bonjour')
  })

  it('rejects a locale that is not a non-default translation in the manifest', () => {
    const manifest = buildLocaleManifest(project)
    expect(() => applyLocaleManifest(project, manifest, 'fr')).toThrow(/locale/i)
    expect(() => applyLocaleManifest(project, manifest, 'en')).toThrow(/locale/i)
  })
})
