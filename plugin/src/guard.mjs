// Finds Orca's page files, keeps their originals and rewrites them safely.
import { copyFile, mkdir, open, readFile, readdir, rename, rm, stat, writeFile } from 'node:fs/promises'
import { basename, dirname, join } from 'node:path'
import { setTimeout as sleep } from 'node:timers/promises'
import { fileURLToPath } from 'node:url'
import { readIntegritySwitch, readPageRecords } from './asar.mjs'
import { composePage, hasBlock, sha256 } from './patch.mjs'

/** Only these two pages load the chat. index.html is the desktop window; web-index.html is what a
 *  paired browser gets, and may be absent. */
const PAGES = [
  { name: 'index.html', required: true },
  { name: 'web-index.html', required: false }
]
const TEMP_SUFFIX = '.opencode-theme.tmp'
const RETRY_MS = [50, 100, 200, 400, 800]
export const RECOVERY_NAME = 'Restore Orca.cmd'
const RECOVERY_SOURCE = fileURLToPath(new URL(`../recovery/${RECOVERY_NAME}`, import.meta.url))

/**
 * The Orca that started this process, or null anywhere else. `orca plugin test` and `check` run
 * this code too, on the same machine: without the worker entry in argv there is no install, so
 * they can never edit a real one. Windows only: elsewhere an edit would break the app's signature.
 */
export function findInstall({ argv, env, platform } = process) {
  const entry = argv.find((arg) => /(?:^|[\\/])plugin-host-entry(?:\.[cm]?js)?$/.test(arg))
  // Orca names its resources for its bundled runtime. Without that runtime it runs its own copy of
  // the entry file, which sits in them.
  const resources = env.ORCA_APP_RESOURCES_PATH || /^(.+[\\/]resources)[\\/]app\.asar(?:\.unpacked)?[\\/]/.exec(entry ?? '')?.[1]
  if (!entry || platform !== 'win32' || !resources || !env.LOCALAPPDATA) {
    return null
  }
  return installAt(resources, join(env.LOCALAPPDATA, 'orca-opencode-theme'))
}

/** `home` holds the recovery file and one folder per install with its original pages. */
export function installAt(resources, home) {
  return {
    renderer: join(resources, 'app.asar.unpacked', 'out', 'renderer'),
    asar: join(resources, 'app.asar'),
    exe: join(dirname(resources), 'Orca.exe'),
    home,
    store: join(home, sha256(resources.toLowerCase()).slice(0, 8))
  }
}

async function readOrNull(file, encoding = 'latin1') {
  try {
    return await readFile(file, encoding)
  } catch (error) {
    if (error.code === 'ENOENT') {
      return null
    }
    throw error
  }
}

/** Swaps in a whole new file, so a reader gets the old bytes or the new ones, never half of them.
 *  With `before`, the file must still hold exactly that. */
async function replaceFile(file, after, before) {
  const temp = file + TEMP_SUFFIX
  try {
    // Beside the target, so it gets the folder's permissions and the rename stays on one volume.
    const handle = await open(temp, 'w')
    try {
      await handle.writeFile(after, 'latin1')
      await handle.sync()
    } finally {
      await handle.close()
    }
    if ((await readFile(temp, 'latin1')) !== after) {
      throw new Error('the new file did not reach the disk intact')
    }
    for (let attempt = 0; ; attempt++) {
      if (before !== undefined && (await readOrNull(file)) !== before) {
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

const backupFile = (install, name, hash) => join(install.store, `${name}.${hash}.original`)

/** The page exactly as this Orca version shipped it, from disk or from our copy; else null. */
async function originalOf(install, name, record, page) {
  const isOriginal = (text) => text !== null && text.length === record.size && sha256(text) === record.hash
  if (isOriginal(page)) {
    return page
  }
  const saved = await readOrNull(backupFile(install, name, record.hash))
  return isOriginal(saved) ? saved : null
}

async function readPages(install) {
  // A crash mid-write leaves only this file; the page itself is always whole.
  for (const name of await readdir(install.renderer)) {
    if (name.endsWith(TEMP_SUFFIX)) {
      await rm(join(install.renderer, name), { force: true })
    }
  }
  const records = await readPageRecords(install.asar, PAGES.map((page) => page.name))
  const pages = []
  for (const { name, required } of PAGES) {
    const file = join(install.renderer, name)
    const page = await readOrNull(file)
    const record = records.get(name)
    if (page === null && record === null && !required) {
      continue
    }
    if (page === null || record === null || record.unknown) {
      pages.push({ name, file, problem: page === null ? 'it is missing' : 'app.asar does not describe it' })
      continue
    }
    const original = await originalOf(install, name, record, page)
    const state = page === original ? 'original' : hasBlock(page) ? 'ours' : 'foreign'
    pages.push({ name, file, page, record, original, state })
  }
  return pages
}

const unexpected = (name, problem) => ({ state: 'unexpected', detail: `${name}: ${problem}` })

async function guarded(work) {
  const progress = { changed: false }
  try {
    return await work(progress)
  } catch (error) {
    return { state: 'failed', detail: error.code ?? error.message, changed: progress.changed }
  }
}

/** Reading the 250 MB exe is the slow part of a check, so its answer is kept until the exe changes. */
async function integrityOf(install) {
  const { size, mtimeMs } = await stat(install.exe)
  const state = await readState(install)
  if (state.exe?.size === size && state.exe.mtimeMs === mtimeMs) {
    return state.exe.integrity
  }
  const integrity = await readIntegritySwitch(install.exe)
  await writeState(install, { exe: { size, mtimeMs, integrity } })
  return integrity
}

/** `{ state: 'ok', changed }`, `{ state: 'unexpected', detail }` or `{ state: 'failed', detail }`. */
export const applyToPages = (install, block) =>
  guarded(async (progress) => {
    const integrity = await integrityOf(install)
    if (integrity !== 'off') {
      return unexpected('Orca.exe', integrity === 'on' ? 'it now checks its files for changes' : 'its file checks could not be read')
    }
    const pages = await readPages(install)
    // Plan every page before writing any: one surprise means no page changes.
    const plan = []
    for (const { name, file, page, record, original, state, problem } of pages) {
      if (problem) {
        return unexpected(name, problem)
      }
      if (state === 'foreign') {
        return unexpected(name, 'something else changed it')
      }
      if (original === null) {
        return unexpected(name, 'the saved original is missing')
      }
      const composed = composePage(original, block)
      if (composed.error) {
        return unexpected(name, composed.error)
      }
      if (composed.page.length !== record.size) {
        return unexpected(name, 'the edited page would be cut')
      }
      plan.push({ name, file, page, record, original, next: composed.page })
    }
    // Undo and recovery come first: no page changes until both are on disk and read back.
    await mkdir(install.store, { recursive: true })
    await copyFile(RECOVERY_SOURCE, join(install.home, RECOVERY_NAME))
    for (const { name, record, original } of plan) {
      const file = backupFile(install, name, record.hash)
      if ((await readOrNull(file)) !== original) {
        await replaceFile(file, original)
      }
    }
    await writeState(install, { renderer: install.renderer, asar: install.asar })
    for (const { file, page, next } of plan) {
      if (page !== next) {
        await replaceFile(file, next, page)
        progress.changed = true
      }
    }
    // Copies of an older Orca's pages must never come back, so they are not kept.
    const current = plan.map(({ name, record }) => basename(backupFile(install, name, record.hash)))
    for (const name of await readdir(install.store)) {
      if (name.endsWith('.original') && !current.includes(name)) {
        await rm(join(install.store, name), { force: true })
      }
    }
    return { state: 'ok', changed: progress.changed }
  })

/** Puts Orca's own pages back. A page without our block is never touched. */
export const removeFromPages = (install) =>
  guarded(async (progress) => {
    const ours = (await readPages(install)).filter((page) => page.state === 'ours')
    const lost = ours.find((page) => page.original === null)
    if (lost) {
      return { state: 'failed', detail: `the saved original of ${lost.name} is missing`, changed: false }
    }
    for (const { file, page, original } of ours) {
      await replaceFile(file, original, page)
      progress.changed = true
    }
    return { state: 'ok', changed: progress.changed }
  })

export async function readState(install) {
  try {
    return JSON.parse((await readOrNull(join(install.store, 'state.json'), 'utf8')) ?? '{}')
  } catch {
    return {}
  }
}

export async function writeState(install, change) {
  await mkdir(install.store, { recursive: true })
  const next = { ...(await readState(install)), ...change }
  // JSON.stringify with ASCII escapes: the recovery file reads this with an old PowerShell.
  const text = JSON.stringify(next, null, 2).replace(/[^\x00-\x7e]/g, (c) => `\\u${c.charCodeAt(0).toString(16).padStart(4, '0')}`)
  await replaceFile(join(install.store, 'state.json'), text)
}

const pausedFile = (install) => join(install.store, 'paused')

/** Why the guard must leave Orca alone, or null. The recovery file writes this too. */
export const readPause = async (install) => (await readOrNull(pausedFile(install)))?.trim() ?? null
export async function pause(install, reason) {
  await mkdir(install.store, { recursive: true })
  await writeFile(pausedFile(install), reason)
}
export const unpause = (install) => rm(pausedFile(install), { force: true })
