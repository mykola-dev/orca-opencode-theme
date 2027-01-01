import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'
import { mockHost, mountWorker, test } from 'orca/testing'
import { serveColors } from '../src/colors.mjs'
import { ROLES, cleanPalette, contrast, paintThemes, resolvePalette, unreadable } from '../src/palette.mjs'

const text = (path: string) => readFile(new URL(`../${path}`, import.meta.url), 'utf8')
const app = JSON.parse(await text('themes/opencode.json'))
const terminal = JSON.parse(await text('terminal-themes/opencode.json'))
const resolve = (colors: Record<string, string>, follow = true) => resolvePalette(cleanPalette({ colors, follow }))

test('untouched colors give the shipped themes', () => {
  assert.deepEqual(paintThemes(app, terminal, resolve({})), { app, terminal })
  assert.deepEqual(unreadable(resolve({})), [])
})

test('every color in the panel reaches a theme, and nothing else moves with it', () => {
  for (const { id, value } of ROLES) {
    const painted = paintThemes(app, terminal, resolve({ [id]: '#123456' }, false))
    const moved = Object.keys(app.tokens).filter((token) => painted.app.tokens[token] !== app.tokens[token])
    assert.ok(moved.length > 0, id)
    for (const token of moved) {
      assert.ok(app.tokens[token] === value || /-gutter$|accent-foreground$|primary-foreground$|muted|ignored|placeholder|^--host-badge-foreground|^--tab-inactive-foreground/.test(token), `${id} moved ${token}`)
    }
  }
})

test('the stylesheet recognizes the theme in any colors', async () => {
  const css = await text('styles/opencode-chat.css')
  const painted = paintThemes(app, terminal, resolve(Object.fromEntries(ROLES.map(({ id }) => [id, '#777777']))))
  for (const token of ['--tab-active-indicator', '--chat-inline-code-border']) {
    assert.ok(css.includes(`style(${token}: ${painted.app.tokens[token]})`), token)
  }
  for (const [, token] of css.matchAll(/var\((--(?:chart|chat|git|diff|primary|secondary|card|input|muted|foreground|background)[\w-]*)\)/g)) {
    assert.ok(token in app.tokens, `the theme does not set ${token}`)
  }
})

test('panels keep their distance from the background until someone sets them', () => {
  const all = resolve({ background: '#1a1b26', active: '#444444' })
  assert.equal(all.panel, '#242530')
  assert.equal(all.active, '#444444')
  assert.equal(resolve({ background: '#1a1b26' }, false).panel, '#141414')
  assert.equal(resolve({ background: '#ffffff' }).panel, '#f5f5f5')
})

test('dim text stays readable on lighter backgrounds', () => {
  for (const background of ['#000000', '#1a1b26', '#282c34', '#3b4252']) {
    const all = resolve({ background })
    assert.ok(contrast(all.muted, all.prompt) >= 4.5, background)
  }
  assert.ok(unreadable(resolve({ background: '#ffffff' })).some(([role]) => role === 'text'))
})

test('only known roles with plain hex colors are kept', () => {
  assert.deepEqual(cleanPalette({ colors: { background: '#ABCDEF', text: 'red', nope: '#000000', panel: 7 } }), {
    colors: { background: '#abcdef' },
    follow: true
  })
  assert.deepEqual(cleanPalette(null), { colors: {}, follow: true })
})

test('the worker publishes, retries after a conflict, and remembers', async () => {
  let conflicts = 1
  const host = mockHost({
    results: {
      'appearance.read': { revision: 'a'.repeat(64) },
      'appearance.apply': () => {
        if (conflicts-- > 0) {
          throw Object.assign(new Error('stale'), { code: 'conflict' })
        }
        return { revision: 'b'.repeat(64), themeId: 'plugin:x/runtime-dark', mode: 'dark', delivery: 'published' }
      }
    }
  } as never)
  const worker = await mountWorker({ default: serveColors } as never, { host })
  await worker.request('palette.set' as never, { colors: { background: '#112233' }, follow: true } as never)
  const calls = host.callsOf('appearance.apply') as { app: string; terminal: string }[]
  assert.equal(calls.length, 2)
  assert.equal(JSON.parse(calls[1]!.app).tokens['--background'], '#112233')
  assert.equal(JSON.parse(calls[1]!.terminal).terminal.background, '#112233')
  assert.ok(calls[1]!.app.length < 16 * 1024)
  assert.deepEqual(await worker.request('palette.get' as never), { colors: { background: '#112233' }, follow: true })
})
