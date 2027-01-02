import { expect, it, vi } from 'vitest'
import { parseArgs } from './args.mjs'
import { runExport } from './export.mjs'

// A missing image per locale exposes which job was selected before launching a browser.
const project = {
  settings: { defaultLocale: 'en', locales: ['en', 'es'] },
  slideGroups: [{ layers: [{ type: 'image', localeContent: {
    en: { src: 'only-en.png' }, es: { src: 'only-es.png' },
  } }] }],
}
vi.mock('fs', async (importOriginal) => ({
  ...await importOriginal(),
  existsSync: () => true,
  statSync: () => ({ isFile: () => true }),
  readFileSync: () => Buffer.from(JSON.stringify(project)),
}))

it.each([
  [[], 'only-es.png'],
  [['--all-locales='], 'only-es.png'],
  [['--all-locales=false'], 'only-es.png'],
  [['--all-locales', 'FALSE'], 'only-es.png'],
  [['--all-locales'], 'only-en.png'],
  [['--all-locales=true'], 'only-en.png'],
  [['--all-locales=0'], 'only-en.png'],
])('selects the requested locale for export with flags %j', async (flags, missing) => {
  const opts = parseArgs(['--project=demo.json', '--output=out', '--locale=es', ...flags])
  await expect(runExport(opts)).rejects.toThrow(missing)
})
