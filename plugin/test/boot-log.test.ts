import assert from 'node:assert/strict'
import { appendFile, mkdir, mkdtemp, rename, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { test } from 'node:test'
import { createBootLog, judgeBoot, launchTime, parseBootEvents, windowClosed } from '../src/boot-log.mjs'

export const line = (at: number, name: string, data = {}, kind: string | undefined = 'main') =>
  `${JSON.stringify({ name: 'renderer.breadcrumb', startTimeUnixNano: `${at}000000`, attributes: { 'breadcrumb.name': name, 'window.kind': kind, 'breadcrumb.data': data } })}\n`
const judge = (text: string, options = {}) => judgeBoot(parseBootEvents(text), { since: 100, now: 200, limit: 1000, expectLoad: true, ...options })
const started = line(110, 'renderer_bootstrap_started')

test('a window is alive once it rendered, dead without its root or after the limit', () => {
  assert.equal(judge(started + line(111, 'renderer_bootstrap_rendered')), 'alive')
  assert.equal(judge(started + line(111, 'renderer_root_missing')), 'dead')
  assert.equal(judge(started), 'waiting')
  assert.equal(judge(started, { now: 1200 }), 'dead')
  assert.equal(judge('', { now: 1200 }), 'dead')
  assert.equal(judge('', { now: 1200, expectLoad: false }), 'waiting')
})

test('older loads, other windows and broken lines do not count', () => {
  const old = line(50, 'renderer_bootstrap_started') + line(51, 'renderer_bootstrap_rendered')
  const popout = line(120, 'renderer_bootstrap_started', {}, 'popout') + line(121, 'renderer_bootstrap_rendered', {}, 'popout')
  assert.equal(judge(`${old}${popout}{"renderer_bootstrap_rendered`), 'waiting')
  assert.equal(judge(started + line(111, 'renderer_bootstrap_rendered') + line(150, 'renderer_bootstrap_started') + line(151, 'renderer_root_missing')), 'dead')
})

test('a closed window is told from a reloaded one', () => {
  const goodbye = line(120, 'shutdown-stage').replace('breadcrumb.name', 'session.op')
  assert.equal(windowClosed(parseBootEvents(started + goodbye)), true)
  assert.equal(windowClosed(parseBootEvents(started + goodbye + line(130, 'renderer_bootstrap_started'))), false)
  assert.equal(windowClosed([]), false)
})

test('finds the start of one Orca process', () => {
  const events = parseBootEvents(line(10, 'main_process_lifecycle_started', { mainProcessPid: 7 }) + line(20, 'main_process_lifecycle_started', { mainProcessPid: 8 }))
  assert.equal(launchTime(events, 7), 10)
  assert.equal(launchTime(events, 9), null)
})

test('follows the log as it grows and when Orca starts a new file', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'opencode-theme-'))
  try {
    const file = join(dir, 'logs', 'main.trace.ndjson')
    const read = createBootLog(dir)
    assert.equal((await read()).length, 0)
    await mkdir(join(dir, 'logs'))
    await writeFile(file, 'x'.repeat(500) + '\n' + started.slice(0, 40))
    assert.equal((await read()).length, 0)
    await appendFile(file, started.slice(40))
    assert.equal((await read()).length, 1)
    await appendFile(file, line(111, 'renderer_bootstrap_rendered'))
    await rename(file, `${file}.1`)
    await writeFile(file, line(130, 'renderer_bootstrap_started'))
    assert.deepEqual((await read()).map((event: any) => event.at), [110, 111, 130])
  } finally {
    await rm(dir, { recursive: true, force: true })
  }
})
