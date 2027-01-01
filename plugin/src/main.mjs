import { readFile } from 'node:fs/promises'
import { setTimeout as sleep } from 'node:timers/promises'
import { createBootLog, judgeBoot, launchTime, windowClosed } from './boot-log.mjs'
import { applyToPages, findInstall, pause, readPause, readState, removeFromPages, unpause, writeState } from './guard.mjs'
import { serveColors } from './colors.mjs'
import { buildBlock } from './patch.mjs'

const RELOAD = 'Press Ctrl+Shift+R (Force Reload)'
const POLL_MS = 1000
/** A healthy window logs its first render within about a second of starting. */
const BOOT_LIMIT_MS = 45_000
/** Orca writes no goodbye when it is closed this soon, and nobody removes a plugin this soon. */
const EARLY_QUIT_MS = 5000
const LAUNCH_WAIT_MS = 1500

/** What the status item shows for a guard result. */
export function statusFor(result, wanted, ref) {
  if (result.state === 'paused') {
    return {
      visible: true,
      tone: 'warning',
      icon: 'warning',
      text: 'OpenCode colors paused',
      tooltip:
        result.reason === 'failed-start'
          ? "Orca's window did not open with the chat colors, so its original pages are back. Click to try the colors again."
          : "Orca's original pages were restored by hand. Click to add the chat colors again."
    }
  }
  if (result.state === 'unexpected') {
    return {
      visible: true,
      tone: 'danger',
      icon: 'warning',
      text: 'OpenCode colors off',
      tooltip: `This Orca is not what OpenCode Theme expects, so nothing was changed (${result.detail}). The plugin needs an update.`
    }
  }
  if (result.state === 'failed') {
    return {
      visible: true,
      tone: 'warning',
      icon: 'warning',
      text: wanted ? 'OpenCode colors not added' : 'OpenCode colors not removed',
      tooltip: `Could not finish with Orca's pages (${result.detail}). Click to try again.`
    }
  }
  if (wanted) {
    // Always sent: a window that loaded this exact block hides the item by its [ref], so it shows
    // only in a window that still needs the reload.
    return {
      visible: true,
      tone: 'warning',
      icon: 'refresh',
      text: 'Reload for OpenCode colors',
      tooltip: `Chat colors are ready. ${RELOAD} to see them. Click to dismiss. [opencode-colors ${ref}]`
    }
  }
  return result.changed
    ? {
        visible: true,
        tone: 'neutral',
        icon: 'refresh',
        text: 'Reload to drop OpenCode colors',
        tooltip: `Orca's pages are back to the original. ${RELOAD} to finish. Click to dismiss.`
      }
    : { visible: false }
}

let stop = null

/** Orca runs this when it closes, and when the plugin is disabled, updated or removed. */
export async function deactivate() {
  await stop?.()
}

/** The second argument is for tests; Orca passes only `orca`. */
export default function activate(orca, options = {}) {
  const {
    install = findInstall(),
    userData = process.env.ORCA_USER_DATA_PATH,
    orcaPid = process.ppid,
    connected = () => process.connected,
    pollMs = POLL_MS,
    bootLimitMs = BOOT_LIMIT_MS,
    earlyQuitMs = EARLY_QUIT_MS,
    launchWaitMs = LAUNCH_WAIT_MS
  } = options
  const workerStarted = Date.now()
  const readLog = userData ? createBootLog(userData) : async () => []
  let queue = Promise.resolve()
  let dropPending = false
  let timer
  let stopped = false
  // The window load that still has to prove itself: `{ since, expectLoad }`.
  let watch = null
  const show = (status) => orca.host.call('statusBar.update', { id: 'guard', ...status })

  /** At most one check is ever due. */
  function poll() {
    clearTimeout(timer)
    if (watch && !stopped) {
      timer = setTimeout(() => void run(checkBoot), pollMs)
      timer.unref?.()
    }
  }

  async function setWatch(next) {
    watch = next
    poll()
    await writeState(install, { unprovenStart: next?.expectLoad === true })
  }

  const judge = async () => judgeBoot(await readLog(), { ...watch, now: Date.now(), limit: bootLimitMs })

  async function giveUp() {
    await pause(install, 'failed-start')
    const result = await removeFromPages(install)
    orca.log(`the window did not open with the chat colors; originals restored: ${JSON.stringify(result)}`)
    return result
  }

  async function checkBoot() {
    if (!watch) {
      return
    }
    const verdict = await judge()
    if (verdict === 'waiting') {
      poll()
      return
    }
    await setWatch(null)
    if (verdict === 'dead') {
      await giveUp()
      await sync()
    }
  }

  async function sync({ dismiss = false, resume = false } = {}) {
    if (!install) {
      await show({ visible: false })
      return
    }
    const wanted = (await orca.settings.get('chatColors')) !== false
    if (resume || !wanted) {
      await unpause(install)
    }
    const paused = await readPause(install)
    if (paused !== null) {
      const result = await removeFromPages(install)
      await show(statusFor(result.state === 'ok' ? { state: 'paused', reason: paused } : result, false))
      return
    }
    const css = await readFile(new URL('../styles/opencode-chat.css', import.meta.url), 'utf8')
    const block = buildBlock(css.replaceAll('\r\n', '\n'))
    const result = wanted ? await applyToPages(install, block) : await removeFromPages(install)
    orca.log(`chat colors ${wanted ? 'on' : 'off'}: ${JSON.stringify(result)}`)
    if (result.changed) {
      await setWatch(wanted ? { since: Date.now(), expectLoad: false } : null)
    }
    // A window keeps the colors it loaded, so the reload hint must outlive the next clean check.
    dropPending = !wanted && !dismiss && (dropPending || result.changed === true)
    // Pressing the item when nothing was left to do hides it until Orca next starts.
    const done = dismiss && result.state === 'ok' && !result.changed
    await show(done ? { visible: false } : statusFor(dropPending && result.state === 'ok' ? { ...result, changed: true } : result, wanted, block.ref))
  }

  /** Orca writes its log in batches, so its launch can take a moment to appear. */
  async function findLaunch() {
    for (const until = Date.now() + launchWaitMs; ; await sleep(100)) {
      const launched = launchTime(await readLog(), orcaPid)
      if (launched !== null || Date.now() >= until) {
        return launched
      }
    }
  }

  /** Before anything else: a start that never got its window must not be followed by another. */
  async function begin() {
    if (install) {
      if ((await readState(install)).unprovenStart) {
        await setWatch(null)
        await giveUp()
      } else {
        // Without its launch in the log, Orca has been open for long and its window is up: then only
        // a window that logs a failure counts as blank.
        const launched = await findLaunch()
        // Unpatched pages need no proof; sync() starts its own watch if it edits them.
        await setWatch({ since: launched ?? workerStarted, expectLoad: launched !== null })
      }
    }
    await sync()
    if (watch?.expectLoad) {
      await checkBoot()
    }
  }

  // One at a time; an escaped rejection would kill the worker.
  const run = (task) => {
    queue = queue.then(task).catch(async (error) => {
      orca.log(`guard failed: ${error?.stack ?? error}`)
      await show({
        visible: true,
        tone: 'warning',
        icon: 'warning',
        text: 'OpenCode colors: error',
        tooltip: 'OpenCode Theme could not check Orca. Click to try again; details are in the plugin log.'
      }).catch(() => {})
    })
    return queue
  }

  /** Orca says "stop" both when it quits and when the plugin is disabled or removed. Only a quit
   *  closes the window first. If the log cannot tell, the originals go back, and the next start
   *  merely needs one more reload. */
  async function orcaIsClosing() {
    const launched = launchTime(await readLog(), orcaPid)
    if (launched !== null && Date.now() - launched < earlyQuitMs) {
      return true
    }
    // The log can lag while Orca shuts down. Orca kills this process 2 seconds after asking, so
    // this leaves time to write the pages.
    for (const until = Date.now() + 800; Date.now() < until; ) {
      if (!connected() || windowClosed(await readLog())) {
        return true
      }
      await sleep(100)
    }
    return false
  }

  stop = async () => {
    stopped = true
    clearTimeout(timer)
    await queue
    if (!install) {
      return
    }
    if (!(await orcaIsClosing())) {
      await setWatch(null)
      await removeFromPages(install)
    } else if (watch?.expectLoad && (await judge()) !== 'alive') {
      await setWatch(null)
      await giveUp()
    } else {
      await writeState(install, { unprovenStart: false })
    }
  }

  orca.commands.register('check', () => run(async () => sync({ dismiss: true, resume: (await readPauseOrNull()) !== null })))
  orca.commands.register('remove', async () => {
    await orca.settings.set('chatColors', false)
    await run(sync)
  })
  orca.commands.register('restore', async () => {
    await orca.settings.set('chatColors', true)
    await run(() => sync({ resume: true }))
  })
  serveColors(orca)
  orca.settings.onDidChange(() => void run(sync))
  // Not awaited: Orca should see the worker ready before it waits on a busy file.
  void run(begin)

  function readPauseOrNull() {
    return install ? readPause(install) : null
  }
}
