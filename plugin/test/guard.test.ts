import assert from 'node:assert/strict'
import { open, readFile, readdir, rm, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { test } from 'node:test'
import { readIntegritySwitch, readPageRecords } from '../src/asar.mjs'
import { applyToPages, findInstall, pause, readPause, removeFromPages } from '../src/guard.mjs'
import { buildBlock, composePage } from '../src/patch.mjs'
import { INTEGRITY_ON, exeWith, hashOf, served, withInstall } from './fake-install.mjs'
import { page } from './sample-page.mjs'

const block = buildBlock('a { color: red }')
const patched = (text: string) => composePage(text, block).page
const both = () => ({ 'index.html': page(), 'web-index.html': page({ title: 'Web' }) })

test('version 1 broke Orca: a longer page is served without its root element; this one is not', () =>
  withInstall({ 'index.html': page() }, async ({ install, write }) => {
    const longer = page().replace('</head>', `<style>${'x'.repeat(2600)}</style></head>`)
    await write('index.html', longer)
    assert.ok(longer.includes('<div id="root">'))
    assert.ok(!(await served(install, 'index.html')).includes('<div id="root">'))

    await write('index.html', page())
    assert.equal((await applyToPages(install, block)).state, 'ok')
    const seen = await served(install, 'index.html')
    assert.ok(seen.includes('opencode-theme:end') && seen.includes('<div id="root">') && seen.endsWith('</html>\n'))
  }))

test('patches both chat pages once, leaves others alone, and undoes to the original bytes', () =>
  withInstall({ ...both(), 'popout.html': page() }, async ({ install, read, list }) => {
    assert.deepEqual(await applyToPages(install, block), { state: 'ok', changed: true })
    assert.equal(await read('index.html'), patched(page()))
    assert.equal(await read('popout.html'), page())
    assert.deepEqual(await applyToPages(install, block), { state: 'ok', changed: false })
    assert.deepEqual(await removeFromPages(install), { state: 'ok', changed: true })
    assert.equal(await read('index.html'), page())
    assert.equal(await read('web-index.html'), page({ title: 'Web' }))
    assert.deepEqual(await removeFromPages(install), { state: 'ok', changed: false })
    assert.deepEqual(await list(), ['index.html', 'popout.html', 'web-index.html'])
  }))

test('a new block replaces the old one and starts from the original', () =>
  withInstall(both(), async ({ install, read }) => {
    await applyToPages(install, buildBlock('a { color: blue }'))
    assert.deepEqual(await applyToPages(install, block), { state: 'ok', changed: true })
    assert.equal(await read('index.html'), patched(page()))
  }))

test('update: new pages are patched, and the old originals are gone', () =>
  withInstall(both(), async ({ install, read, update }) => {
    await applyToPages(install, block)
    await update({ 'index.html': page({ build: 'NewBuild1', hints: 120 }), 'web-index.html': page({ title: 'Web 2' }) })
    assert.deepEqual(await applyToPages(install, block), { state: 'ok', changed: true })
    assert.equal(await read('index.html'), patched(page({ build: 'NewBuild1', hints: 120 })))
    assert.equal((await readdir(install.store)).filter((name) => name.includes(hashOf(page()))).length, 0)
    await removeFromPages(install)
    assert.equal(await read('index.html'), page({ build: 'NewBuild1', hints: 120 }))
  }))

test('never brings an old page back over a newer Orca', () =>
  withInstall({ 'index.html': page() }, async ({ install, read, write, update }) => {
    await applyToPages(install, block)
    const old = await read('index.html')
    await update({ 'index.html': page({ build: 'NewBuild1' }) })
    // Only app.asar moved on: the page still holds our old edit.
    await write('index.html', old)
    assert.equal((await removeFromPages(install)).state, 'failed')
    assert.equal((await applyToPages(install, block)).state, 'unexpected')
    assert.equal(await read('index.html'), old)
  }))

test('refuses, and changes nothing, when anything is not as Orca shipped it', async () => {
  const cases: [string, (kit: any) => Promise<unknown>, object?][] = [
    ['page edited by something else', ({ write }) => write('web-index.html', page({ title: 'Mine' }))],
    ['page of another size', ({ write }) => write('index.html', `${page()} `)],
    ['page missing', ({ install }) => rm(join(install.renderer, 'web-index.html'))],
    ['new layout', ({ update }) => update({ 'index.html': '<html>new shape</html>' })],
    ['no recorded hash', ({ update }) => update(both(), { integrity: false })],
    ['app.asar unreadable', ({ install }) => writeFile(install.asar, 'junk')],
    ['app.asar missing', ({ install }) => rm(install.asar)],
    ['integrity checks on', async () => {}, { fuses: INTEGRITY_ON }],
    ['integrity switch not found', ({ install }) => writeFile(install.exe, 'no switches here')]
  ]
  for (const [name, change, options] of cases) {
    await withInstall(both(), async (kit) => {
      await change(kit)
      const before = await kit.read('index.html')
      const result = await applyToPages(kit.install, block)
      assert.notEqual(result.state, 'ok', name)
      assert.equal(await kit.read('index.html'), before, name)
    }, options)
  }
})

test('no page changes when the originals cannot be saved', () =>
  withInstall(both(), async ({ install, read }) => {
    const blocked = { ...install, home: join(install.asar, 'not-a-folder'), store: join(install.asar, 'not-a-folder', 'x') }
    assert.equal((await applyToPages(blocked, block)).state, 'failed')
    assert.equal(await read('index.html'), page())
  }))

test('a damaged saved original is never used', () =>
  withInstall({ 'index.html': page() }, async ({ install, read }) => {
    await applyToPages(install, block)
    await writeFile(join(install.store, `index.html.${hashOf(page())}.original`), 'damaged')
    assert.equal((await removeFromPages(install)).state, 'failed')
    assert.equal(await read('index.html'), patched(page()))
  }))

test('a leftover temp file from a crash is cleaned up', () =>
  withInstall({ 'index.html': page() }, async ({ install, write, list }) => {
    await write('index.html.opencode-theme.tmp', 'half')
    await applyToPages(install, block)
    assert.deepEqual(await list(), ['index.html'])
  }))

test('a page being read during the swap', () =>
  withInstall({ 'index.html': page() }, async ({ install, read }) => {
    const reader = await open(join(install.renderer, 'index.html'), 'r')
    const swapped = applyToPages(install, block)
    setTimeout(() => void reader.close(), 120)
    assert.deepEqual(await swapped, { state: 'ok', changed: true })
    assert.equal(await read('index.html'), patched(page()))
  }))

test('reads sizes and the integrity switch, also across a read boundary', () =>
  withInstall(both(), async ({ install }) => {
    const records = await readPageRecords(install.asar, ['index.html', 'gone.html'])
    assert.deepEqual(records.get('index.html'), { size: page().length, hash: hashOf(page()) })
    assert.equal(records.get('gone.html'), null)
    assert.equal(await readIntegritySwitch(install.exe), 'off')
    await writeFile(install.exe, Buffer.concat([Buffer.alloc(4 * 1024 * 1024 - 5000 - 10), exeWith(INTEGRITY_ON)]))
    assert.equal(await readIntegritySwitch(install.exe), 'on')
  }))

test('a pause is remembered', () =>
  withInstall(both(), async ({ install }) => {
    assert.equal(await readPause(install), null)
    await pause(install, 'failed-start')
    assert.equal(await readPause(install), 'failed-start')
  }))

test('finds the install only inside an Orca plugin worker on Windows', () => {
  const env = { ORCA_APP_RESOURCES_PATH: join('C:', 'Orca', 'resources'), LOCALAPPDATA: join('C:', 'Local') }
  const argv = ['orca-runtime.exe', '--orca-internal-child', 'plugin-host-entry']
  assert.equal(findInstall({ argv, env, platform: 'win32' })?.renderer, join('C:', 'Orca', 'resources', 'app.asar.unpacked', 'out', 'renderer'))
  // Without the bundled runtime Orca.exe runs the entry file itself and names no resources.
  const own = ['C:\\Orca\\Orca.exe', 'C:\\Orca\\resources\\app.asar.unpacked\\out\\main\\plugin-host-entry.js']
  assert.equal(findInstall({ argv: own, env: { LOCALAPPDATA: 'C:\\Local' }, platform: 'win32' })?.asar, join('C:\\Orca\\resources', 'app.asar'))
  assert.equal(findInstall({ argv, env, platform: 'darwin' }), null)
  assert.equal(findInstall({ argv, env: {}, platform: 'win32' }), null)
  assert.equal(findInstall({ argv: ['node', 'main.test.ts'], env, platform: 'win32' }), null)
  assert.equal(findInstall(), null)
})
