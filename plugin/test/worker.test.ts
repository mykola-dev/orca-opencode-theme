import assert from 'node:assert/strict'
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { mockHost, mountWorker, test } from 'orca/testing'
import activate, { statusFor } from '../src/main.mjs'
import { page } from './sample-page.mjs'

async function guarded(html: string, run: (kit: any) => Promise<void>) {
  const dir = await mkdtemp(join(tmpdir(), 'opencode-theme-'))
  const file = join(dir, 'index.html')
  await writeFile(file, html, 'latin1')
  try {
    const worker = await mountWorker({ default: (orca: never) => activate(orca, { rendererDir: dir }) }, { host: mockHost() })
    const status = () => worker.host.callsOf('statusBar.update').at(-1) as Record<string, any>
    const until = async (ready: () => boolean | Promise<boolean>) => {
      for (let i = 0; i < 100; i++) {
        if (await ready()) return
        await new Promise((resolve) => setTimeout(resolve, 20))
      }
      assert.fail(`timed out; last status ${JSON.stringify(status())}`)
    }
    await until(() => status() !== undefined)
    await run({ worker, status, until, read: () => readFile(file, 'latin1') })
    assert.deepEqual(worker.refusals, [])
    await worker.deactivate()
  } finally {
    await rm(dir, { recursive: true, force: true })
  }
}

test('start: patches the page and asks for a reload that a patched window hides', () =>
  guarded(page(), async ({ worker, status, read }) => {
    const html = await read()
    const ref = /opencode-theme:begin (\w+)/.exec(html)?.[1]
    assert.equal(status().text, 'Reload for OpenCode colors')
    assert.ok(status().tooltip.includes(`[opencode-colors ${ref}]`))
    assert.ok(html.includes(`[aria-label*="[opencode-colors ${ref}]"]`))
    await worker.command('check')
    assert.equal(status().visible, false)
  }))

test('undo: one command restores the page and turns the guard off', () =>
  guarded(page(), async ({ worker, status, read }) => {
    await worker.command('remove')
    assert.equal(await read(), page())
    assert.equal(worker.host.data().settings.chatColors, false)
    assert.equal(status().text, 'Reload to drop OpenCode colors')
    await worker.command('check')
    assert.equal(await read(), page())
    assert.equal(status().visible, false)
    await worker.command('restore')
    assert.ok((await read()).includes('opencode-theme:begin'))
  }))

test('unexpected page: untouched, and the status item says so', () =>
  guarded('<html>new shape</html>', async ({ status, read }) => {
    assert.equal(await read(), '<html>new shape</html>')
    assert.equal(status().tone, 'danger')
    assert.equal(status().text, 'OpenCode colors off')
  }))

test('every status fits what Orca accepts', () => {
  for (const wanted of [true, false]) {
    for (const result of [
      { state: 'ok', changed: true },
      { state: 'ok', changed: false },
      { state: 'failed', detail: 'the page changed while it was being edited' },
      { state: 'unexpected', detail: 'web-index.html: it should hold <div id="root"> exactly once' }
    ]) {
      const status = statusFor(result, wanted, 'deadbeef')
      assert.ok((status.text ?? '').length <= 64 && (status.tooltip ?? '').length <= 256, JSON.stringify(status))
    }
  }
})
