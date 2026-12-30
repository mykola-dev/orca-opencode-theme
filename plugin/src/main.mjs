import { readFile } from 'node:fs/promises'
import { applyToPages, findRendererDir, removeFromPages } from './guard.mjs'
import { buildBlock } from './patch.mjs'

const RELOAD = 'Press Ctrl+Shift+R (Force Reload)'

/** What the status item shows for a guard result. */
export function statusFor(result, wanted, ref) {
  if (result.state === 'unexpected') {
    return {
      visible: true,
      tone: 'danger',
      icon: 'warning',
      text: 'OpenCode colors off',
      tooltip: `Orca's page is not what OpenCode Theme expects, so nothing was changed (${result.detail}). The plugin needs an update.`
    }
  }
  if (result.state === 'failed') {
    return {
      visible: true,
      tone: 'warning',
      icon: 'warning',
      text: wanted ? 'OpenCode colors not added' : 'OpenCode colors not removed',
      tooltip: `Could not write Orca's page (${result.detail}). Click to try again.`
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

/** `rendererDir` is for tests; Orca passes only `orca`. */
export default function activate(orca, { rendererDir = findRendererDir() } = {}) {
  let queue = Promise.resolve()
  let dropPending = false
  const show = (status) => orca.host.call('statusBar.update', { id: 'guard', ...status })

  async function sync({ dismiss = false } = {}) {
    const wanted = (await orca.settings.get('chatColors')) !== false
    if (!rendererDir) {
      await show({ visible: false })
      return
    }
    const block = buildBlock(await readFile(new URL('../styles/opencode-chat.css', import.meta.url), 'utf8').then((css) => css.replaceAll('\r\n', '\n')))
    const result = wanted ? await applyToPages(rendererDir, block) : await removeFromPages(rendererDir)
    orca.log(`chat colors ${wanted ? 'on' : 'off'}: ${JSON.stringify(result)}`)
    // A window keeps the colors it loaded, so the reload hint must outlive the next clean check.
    dropPending = !wanted && !dismiss && (dropPending || result.changed === true)
    // Pressing the item when nothing was left to do hides it until Orca next starts.
    const done = dismiss && result.state === 'ok' && !result.changed
    await show(done ? { visible: false } : statusFor(dropPending && result.state === 'ok' ? { ...result, changed: true } : result, wanted, block.ref))
  }

  // One at a time; an escaped rejection would kill the worker.
  const run = (options) => {
    queue = queue.then(() => sync(options)).catch(async (error) => {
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

  orca.commands.register('check', () => run({ dismiss: true }))
  orca.commands.register('remove', async () => {
    await orca.settings.set('chatColors', false)
    await run()
  })
  orca.commands.register('restore', async () => {
    await orca.settings.set('chatColors', true)
    await run()
  })
  orca.settings.onDidChange(() => void run())
  // Not awaited: Orca should see the worker ready before it waits on a busy file.
  void run()
}
