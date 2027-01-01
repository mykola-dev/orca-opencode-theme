// Serves the color panel: keeps the chosen colors and hands Orca the themes painted in them.
import { readFile } from 'node:fs/promises'
import { cleanPalette, paintThemes, resolvePalette } from './palette.mjs'

const KEY = 'palette'
const TRIES = 4
const readJson = async (path) => JSON.parse(await readFile(new URL(path, import.meta.url), 'utf8'))

async function publish(orca, palette) {
  const [app, terminal] = await Promise.all([
    readJson('../themes/opencode.json'),
    readJson('../terminal-themes/opencode.json')
  ])
  const themes = paintThemes(app, terminal, resolvePalette(palette))
  for (let left = TRIES; ; left--) {
    const { revision } = await orca.host.call('appearance.read')
    try {
      await orca.host.call('appearance.apply', {
        expectedRevision: revision,
        app: JSON.stringify(themes.app),
        terminal: JSON.stringify(themes.terminal)
      })
      return
    } catch (error) {
      // Something else changed the appearance between the two calls.
      if (error?.code !== 'conflict' || left <= 1) {
        throw error
      }
    }
  }
}

export function serveColors(orca) {
  let queue = Promise.resolve()
  orca.panels.handle('palette.get', async () => cleanPalette(await orca.storage.get(KEY)))
  orca.panels.handle('palette.set', (input) => {
    const task = queue.then(async () => {
      const palette = cleanPalette(input)
      await publish(orca, palette)
      await orca.storage.set(KEY, palette)
      return palette
    })
    queue = task.catch(() => {})
    return task
  })
}
