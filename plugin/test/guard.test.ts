import assert from 'node:assert/strict'
import { chmod, mkdtemp, open, readFile, readdir, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { test } from 'node:test'
import { applyToPages, findRendererDir, removeFromPages } from '../src/guard.mjs'
import { applyBlock, buildBlock } from '../src/patch.mjs'
import { page } from './sample-page.mjs'

const block = buildBlock('a { color: red }')

async function renderer(files: Record<string, string>, run: (dir: string, read: (name: string) => Promise<string>) => Promise<void>) {
  const dir = await mkdtemp(join(tmpdir(), 'opencode-theme-'))
  try {
    for (const [name, text] of Object.entries(files)) {
      await writeFile(join(dir, name), text, 'latin1')
    }
    await run(dir, (name) => readFile(join(dir, name), 'latin1'))
  } finally {
    await rm(dir, { recursive: true, force: true })
  }
}

test('patches both chat pages once, leaves other pages alone, and undoes to the original', () =>
  renderer({ 'index.html': page(), 'web-index.html': page({ title: 'Web' }), 'popout.html': page() }, async (dir, read) => {
    assert.deepEqual(await applyToPages(dir, block), { state: 'ok', changed: true })
    assert.equal(await read('index.html'), applyBlock(page(), block).page)
    assert.equal(await read('popout.html'), page())
    assert.deepEqual(await applyToPages(dir, block), { state: 'ok', changed: false })
    assert.deepEqual(await removeFromPages(dir), { state: 'ok', changed: true })
    assert.equal(await read('index.html'), page())
    assert.equal(await read('web-index.html'), page({ title: 'Web' }))
    assert.deepEqual((await readdir(dir)).sort(), ['index.html', 'popout.html', 'web-index.html'])
  }))

test('page replaced by an update: the block comes back on the new page', () =>
  renderer({ 'index.html': page() }, async (dir, read) => {
    await applyToPages(dir, block)
    const updated = page({ build: 'NewBuild1' })
    await writeFile(join(dir, 'index.html'), updated)
    assert.deepEqual(await applyToPages(dir, block), { state: 'ok', changed: true })
    assert.equal(await read('index.html'), applyBlock(updated, block).page)
  }))

test('one unexpected page: no page changes', () =>
  renderer({ 'index.html': page(), 'web-index.html': '<html>new shape</html>' }, async (dir, read) => {
    const result = await applyToPages(dir, block)
    assert.equal(result.state, 'unexpected')
    assert.match(result.detail, /^web-index\.html: /)
    assert.equal(await read('index.html'), page())
  }))

test('missing index.html, missing folder', () =>
  renderer({}, async (dir) => {
    assert.equal((await applyToPages(dir, block)).state, 'unexpected')
    assert.equal((await applyToPages(join(dir, 'gone'), block)).state, 'failed')
  }))

test('a leftover temp file from a crash is cleaned up', () =>
  renderer({ 'index.html': page(), 'index.html.opencode-theme.tmp': 'half' }, async (dir) => {
    await applyToPages(dir, block)
    assert.deepEqual(await readdir(dir), ['index.html'])
  }))

test('a page that cannot be written stays whole and is reported', { skip: process.platform !== 'win32' }, () =>
  renderer({ 'index.html': page() }, async (dir, read) => {
    // Windows refuses to rename over a read-only file.
    await chmod(join(dir, 'index.html'), 0o444)
    const result = await applyToPages(dir, block)
    await chmod(join(dir, 'index.html'), 0o666)
    if (result.state === 'ok') {
      assert.equal(await read('index.html'), applyBlock(page(), block).page)
    } else {
      assert.equal(result.state, 'failed')
      assert.equal(await read('index.html'), page())
    }
    assert.deepEqual(await readdir(dir), ['index.html'])
  }))

test('a page being read during the swap', () =>
  renderer({ 'index.html': page() }, async (dir, read) => {
    const reader = await open(join(dir, 'index.html'), 'r')
    const swapped = applyToPages(dir, block)
    setTimeout(() => void reader.close(), 120)
    assert.deepEqual(await swapped, { state: 'ok', changed: true })
    assert.equal(await read('index.html'), applyBlock(page(), block).page)
  }))

test('finds the install only inside an Orca plugin worker', () => {
  const execPath = join('C:', 'Orca', 'resources', 'runtime', 'bun-aot', 'orca-runtime.exe')
  const env = { ORCA_APP_RESOURCES_PATH: join('C:', 'Orca', 'resources') }
  const expected = join('C:', 'Orca', 'resources', 'app.asar.unpacked', 'out', 'renderer')
  assert.equal(findRendererDir({ argv: [execPath, '--orca-internal-child', 'plugin-host-entry'], env, execPath }), expected)
  const forked = { argv: ['x', 'C:\\Orca\\resources\\app.asar.unpacked\\out\\main\\plugin-host-entry.js'], env: {}, execPath: join('C:', 'Orca', 'Orca.exe') }
  assert.equal(findRendererDir(forked), expected)
  assert.equal(findRendererDir({ argv: ['node', 'main.test.ts'], env, execPath }), null)
  assert.equal(findRendererDir(), null)
})
