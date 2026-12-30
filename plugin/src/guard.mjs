// Finds Orca's page files and rewrites them safely.
import { open, readFile, readdir, rename, rm, stat } from 'node:fs/promises'
import { basename, dirname, join } from 'node:path'
import { setTimeout as sleep } from 'node:timers/promises'
import { applyBlock, removeBlock } from './patch.mjs'

/** Only these two pages load the chat. index.html is the desktop window; web-index.html is what a
 *  paired browser gets, and may be absent. */
const PAGES = [
  { name: 'index.html', required: true },
  { name: 'web-index.html', required: false }
]
const TEMP_SUFFIX = '.opencode-theme.tmp'
const RETRY_MS = [50, 100, 200, 400, 800]

/**
 * The renderer folder of the Orca that started this process, or null anywhere else. `orca plugin
 * test` and `check` run this code too, on the same machine: without the worker entry in argv there
 * is no folder, so they can never edit a real install.
 */
export function findRendererDir({ argv, env, execPath } = process) {
  if (!argv.some((arg) => /^plugin-host-entry(?:\.[cm]?js)?$/.test(basename(arg.replaceAll('\\', '/'))))) {
    return null
  }
  // Orca names its resources for its bundled runtime; the older fork runs Orca.exe itself.
  const resources = env.ORCA_APP_RESOURCES_PATH || join(dirname(execPath), 'resources')
  return join(resources, 'app.asar.unpacked', 'out', 'renderer')
}

async function readPage(file) {
  try {
    return await readFile(file, 'latin1')
  } catch (error) {
    if (error.code === 'ENOENT') {
      return null
    }
    throw error
  }
}

/** Swaps in a whole new file, so Orca reads the old page or the new one, never half of one. */
async function replacePage(file, before, after) {
  const temp = file + TEMP_SUFFIX
  try {
    // Beside the page, so it gets the folder's permissions and the rename stays on one volume.
    const handle = await open(temp, 'w', (await stat(file)).mode)
    try {
      await handle.writeFile(after, 'latin1')
      await handle.sync()
    } finally {
      await handle.close()
    }
    if ((await readFile(temp, 'latin1')) !== after) {
      throw new Error('the new page did not reach the disk intact')
    }
    for (let attempt = 0; ; attempt++) {
      if ((await readPage(file)) !== before) {
        throw new Error('the page changed while it was being edited')
      }
      try {
        await rename(temp, file)
        return
      } catch (error) {
        // Windows refuses while a scanner or a loading window holds the file.
        if (!['EPERM', 'EACCES', 'EBUSY'].includes(error.code) || attempt >= RETRY_MS.length) {
          throw error
        }
        await sleep(RETRY_MS[attempt])
      }
    }
  } finally {
    await rm(temp, { force: true }).catch(() => {})
  }
}

async function editPages(dir, edit) {
  const plan = []
  let edited = false
  try {
    // A crash mid-write leaves only this file; the page itself is always whole.
    for (const name of await readdir(dir)) {
      if (name.endsWith(TEMP_SUFFIX)) {
        await rm(join(dir, name), { force: true })
      }
    }
    // Plan every page before writing any: one surprise means no page changes.
    for (const { name, required } of PAGES) {
      const before = await readPage(join(dir, name))
      if (before === null) {
        if (required) {
          return { state: 'unexpected', detail: `${name} is missing` }
        }
        continue
      }
      const result = edit(before)
      if (result.error) {
        return { state: 'unexpected', detail: `${name}: ${result.error}` }
      }
      if (result.changed) {
        plan.push({ file: join(dir, name), before, after: result.page })
      }
    }
    for (const { file, before, after } of plan) {
      await replacePage(file, before, after)
      edited = true
    }
    return { state: 'ok', changed: plan.length > 0 }
  } catch (error) {
    return { state: 'failed', detail: error.code ?? error.message, changed: edited }
  }
}

/** `{ state: 'ok', changed }`, `{ state: 'unexpected', detail }` or `{ state: 'failed', detail }`. */
export const applyToPages = (dir, block) => editPages(dir, (page) => applyBlock(page, block))
export const removeFromPages = (dir) => editPages(dir, removeBlock)
