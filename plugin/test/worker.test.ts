import assert from 'node:assert/strict'
import { appendFile, mkdir } from 'node:fs/promises'
import { join } from 'node:path'
import { mockHost, mountWorker, test } from 'orca/testing'
import { applyToPages, pause, readPause, writeState } from '../src/guard.mjs'
import activate, { deactivate, statusFor } from '../src/main.mjs'
import { buildBlock } from '../src/patch.mjs'
import { withInstall } from './fake-install.mjs'
import { page } from './sample-page.mjs'

const PID = 4242

/** One Orca run after another on the same install. */
async function orca(run: (kit: any) => Promise<void>, pages: Record<string, string> = { 'index.html': page() }) {
  await withInstall(pages, async (kit: any) => {
    await mkdir(join(kit.root, 'logs'))
    const log = (name: string, data = {}) =>
      appendFile(
        join(kit.root, 'logs', 'main.trace.ndjson'),
        `${JSON.stringify({ startTimeUnixNano: `${Date.now()}000000`, attributes: { 'breadcrumb.name': name, 'window.kind': 'main', 'breadcrumb.data': data } })}\n`
      )
    const until = async (ready: () => unknown, what = 'condition') => {
      for (let i = 0; i < 150; i++) {
        if (await ready()) return
        await new Promise((resolve) => setTimeout(resolve, 20))
      }
      assert.fail(`timed out waiting for ${what}`)
    }
    /** `window`: what the window logs as it loads. */
    const start = async (window: string[], more = {}) => {
      await log('main_process_lifecycle_started', { mainProcessPid: PID })
      for (const name of window) await log(name)
      const options = { install: kit.install, userData: kit.root, orcaPid: PID, connected: () => true, pollMs: 20, bootLimitMs: 600, earlyQuitMs: 0, launchWaitMs: 100, ...more }
      const worker = await mountWorker({ default: (api: never) => activate(api, options), deactivate }, { host: mockHost() })
      const status = () => worker.host.callsOf('statusBar.update').at(-1) as Record<string, any>
      await until(() => status() !== undefined, 'a status')
      return {
        worker,
        status,
        text: (text: string) => until(() => status().text === text, `"${text}", last was ${JSON.stringify(status())}`),
        quit: async () => {
          await log('shutdown-stage')
          await worker.deactivate()
        },
        removePlugin: () => worker.deactivate()
      }
    }
    await run({ ...kit, log, start, until, index: () => kit.read('index.html') })
  })
}

const GOOD = ['renderer_bootstrap_started', 'renderer_bootstrap_rendered']
const BLANK = ['renderer_bootstrap_started', 'renderer_root_missing']
const RELOAD = 'Reload for OpenCode colors'

test('start: patches the page and asks for a reload that a patched window hides', () =>
  orca(async ({ start, index }) => {
    const run = await start(GOOD)
    await run.text(RELOAD)
    const ref = /opencode-theme:begin (\w+)/.exec(await index())?.[1]
    assert.ok(run.status().tooltip.includes(`[opencode-colors ${ref}]`))
    assert.ok((await index()).includes(`[aria-label*="[opencode-colors ${ref}]"]`))
    await run.worker.command('check')
    assert.equal(run.status().visible, false)
    await run.quit()
  }))

test('good starts keep the colors, run after run', () =>
  orca(async ({ start, index, install }) => {
    for (let i = 0; i < 3; i++) {
      const run = await start(GOOD)
      await run.text(RELOAD)
      await run.quit()
      assert.ok((await index()).includes('opencode-theme:begin'))
      assert.equal(await readPause(install), null)
    }
  }))

test('a blank window: the originals come back at once and the next start stays unpatched', () =>
  orca(async ({ start, index }) => {
    await (await start(GOOD)).quit()
    const blank = await start(BLANK)
    await blank.text('OpenCode colors paused')
    assert.equal(await index(), page())
    await blank.quit()
    const next = await start(GOOD)
    await next.text('OpenCode colors paused')
    assert.equal(await index(), page())
    await next.worker.command('check')
    assert.ok((await index()).includes('opencode-theme:begin'))
    await next.quit()
  }))

test('a window that never says anything counts as blank after the limit', () =>
  orca(async ({ start, index }) => {
    await (await start(GOOD)).quit()
    const silent = await start([])
    await silent.text('OpenCode colors paused')
    assert.equal(await index(), page())
    await silent.quit()
  }))

test('a blank window after a reload restores the originals too', () =>
  orca(async ({ start, index, log }) => {
    const run = await start(GOOD)
    await run.text(RELOAD)
    for (const name of BLANK) await log(name)
    await run.text('OpenCode colors paused')
    assert.equal(await index(), page())
    await run.quit()
  }))

test('closing Orca before its window appeared, or killing it, restores the originals', () =>
  orca(async ({ start, index, install }) => {
    await (await start(GOOD)).quit()
    const closed = await start(['renderer_bootstrap_started'])
    await closed.quit()
    assert.equal(await index(), page())
    assert.equal(await readPause(install), 'failed-start')
  }).then(() =>
    orca(async ({ start, index, install }) => {
      await (await start(GOOD)).quit()
      // A killed worker leaves only this note behind.
      await writeState(install, { unprovenStart: true })
      const next = await start(GOOD)
      await next.text('OpenCode colors paused')
      assert.equal(await index(), page())
      await next.quit()
    })
  ))

test('undo: one command restores the page and turns the guard off', () =>
  orca(async ({ start, index }) => {
    const { worker, status, text, quit } = await start(GOOD)
    await text(RELOAD)
    await worker.command('remove')
    assert.equal(await index(), page())
    assert.equal(worker.host.data().settings.chatColors, false)
    assert.equal(status().text, 'Reload to drop OpenCode colors')
    await worker.command('check')
    assert.equal(status().visible, false)
    await worker.command('restore')
    assert.ok((await index()).includes('opencode-theme:begin'))
    await quit()
    assert.deepEqual(worker.refusals, [])
  }))

test('disabling or removing the plugin restores the page; closing Orca does not', () =>
  orca(async ({ start, index }) => {
    const first = await start(GOOD)
    await first.text(RELOAD)
    await first.quit()
    assert.ok((await index()).includes('opencode-theme:begin'))
    const second = await start(GOOD)
    await second.text(RELOAD)
    await second.removePlugin()
    assert.equal(await index(), page())
  }))

test('closing Orca right after it opened keeps the colors, though Orca logs no goodbye', () =>
  orca(async ({ start, index, install }) => {
    await (await start(GOOD)).quit()
    const brief = await start(GOOD, { earlyQuitMs: 5000 })
    await brief.text(RELOAD)
    await brief.worker.deactivate()
    assert.ok((await index()).includes('opencode-theme:begin'))
    assert.equal(await readPause(install), null)
  }))

test('a worker that starts in a long-open Orca does not take its window for a blank one', () =>
  orca(async ({ start, index, install }) => {
    await (await start(GOOD)).quit()
    // Its launch has left the log: no entry names this process.
    const late = await start([], { orcaPid: PID + 1 })
    await late.text(RELOAD)
    await new Promise((resolve) => setTimeout(resolve, 900))
    assert.ok((await index()).includes('opencode-theme:begin'))
    assert.equal(await readPause(install), null)
    await late.quit()
  }))

test('after a manual recovery the guard waits for a click', () =>
  orca(async ({ start, index, install }) => {
    await pause(install, 'recovery')
    const run = await start(GOOD)
    await run.text('OpenCode colors paused')
    assert.equal(await index(), page())
    await run.worker.command('check')
    await run.text(RELOAD)
    assert.ok((await index()).includes('opencode-theme:begin'))
    await run.quit()
  }))

test('unexpected page: untouched, and the status item says so', () =>
  orca(
    async ({ start, index }) => {
      const run = await start(GOOD)
      await run.text('OpenCode colors off')
      assert.equal(await index(), '<html>new shape</html>')
      await run.quit()
    },
    { 'index.html': '<html>new shape</html>' }
  ))

test('the shipped colors fit the pages', () =>
  orca(async ({ install }) => {
    assert.deepEqual(await applyToPages(install, buildBlock('a { color: red }')), { state: 'ok', changed: true })
  }))

test('every status fits what Orca accepts', () => {
  for (const wanted of [true, false]) {
    for (const result of [
      { state: 'ok', changed: true },
      { state: 'ok', changed: false },
      { state: 'paused', reason: 'failed-start' },
      { state: 'paused', reason: 'recovery' },
      { state: 'failed', detail: 'the saved original of web-index.html is missing' },
      { state: 'unexpected', detail: 'web-index.html: it should hold <div id="root"> exactly once' }
    ]) {
      const status = statusFor(result, wanted, 'deadbeef') as any
      assert.ok((status.text ?? '').length <= 64 && (status.tooltip ?? '').length <= 256, JSON.stringify(status))
    }
  }
})
