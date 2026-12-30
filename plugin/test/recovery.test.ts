import assert from 'node:assert/strict'
import { spawnSync } from 'node:child_process'
import { readFile, writeFile } from 'node:fs/promises'
import { dirname, join } from 'node:path'
import { test } from 'node:test'
import { RECOVERY_NAME, applyToPages, readPause } from '../src/guard.mjs'
import { buildBlock } from '../src/patch.mjs'
import { hashOf, withInstall } from './fake-install.mjs'
import { page } from './sample-page.mjs'

const block = buildBlock('a { color: red }')
const windows = { skip: process.platform !== 'win32' }

/** What a double click does, with no Orca and no plugin around. */
function doubleClick(install: any) {
  const { SystemRoot, PATH } = process.env
  const run = spawnSync(`"${join(install.home, RECOVERY_NAME)}"`, {
    shell: true,
    input: '\r\n',
    encoding: 'latin1',
    env: { SystemRoot, PATH, LOCALAPPDATA: dirname(install.home) } as any
  })
  return { code: run.status, out: run.stdout + run.stderr }
}

test('double-click recovery restores patched, broken and missing pages, and keeps the guard away', windows, () =>
  withInstall({ 'index.html': page(), 'web-index.html': page({ title: 'Web' }) }, async ({ install, read, write, list }) => {
    await applyToPages(install, block)
    await write('web-index.html', '')
    const first = doubleClick(install)
    assert.equal(first.code, 0, first.out)
    assert.equal(await read('index.html'), page())
    assert.equal(await read('web-index.html'), page({ title: 'Web' }))
    assert.equal(await readPause(install), 'recovery')
    assert.deepEqual(await list(), ['index.html', 'web-index.html'])
    assert.match(doubleClick(install).out, /already the original/)
  }))

test('recovery leaves a newer Orca and damaged copies alone', windows, () =>
  withInstall({ 'index.html': page() }, async ({ install, read, write, update }) => {
    await applyToPages(install, block)
    const newer = page({ build: 'NewBuild1' })
    await update({ 'index.html': newer })
    assert.match(doubleClick(install).out, /Orca has been updated/)
    assert.equal(await read('index.html'), newer)

    await update({ 'index.html': page() })
    await write('index.html', 'broken')
    await writeFile(join(install.store, `index.html.${hashOf(page())}.original`), 'damaged')
    assert.equal(doubleClick(install).code, 1)
    assert.equal(await read('index.html'), 'broken')
  }))

test('the recovery file keeps Windows line endings', async () => {
  const text = await readFile(new URL(`../recovery/${RECOVERY_NAME}`, import.meta.url), 'latin1')
  assert.ok(!/[^\r]\n/.test(text) && !/[^\x00-\x7f]/.test(text))
})
