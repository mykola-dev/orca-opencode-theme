import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { test } from 'node:test'
import { applyBlock, buildBlock, removeBlock } from '../src/patch.mjs'
import { page } from './sample-page.mjs'

const block = buildBlock('a { color: red }')

test('fresh page: adds one block before </head> and keeps every other byte', () => {
  const original = page({ title: 'Orca \xff\x80' })
  const result = applyBlock(original, block)
  assert.equal(result.changed, true)
  assert.equal(result.page.replace(block.text, ''), original)
  assert.ok(result.page.includes(`${block.text}</head>`))
})

test('CRLF pages keep their line endings', () => {
  const original = page().replaceAll('\n', '\r\n')
  assert.equal(removeBlock(applyBlock(original, block).page).page, original)
})

test('already patched page: nothing to change', () => {
  const once = applyBlock(page(), block).page
  assert.deepEqual(applyBlock(once, block), { page: once, changed: false })
})

test('older block: replaced, not stacked', () => {
  const old = applyBlock(page(), buildBlock('a { color: blue }')).page
  assert.equal(applyBlock(old, block).page, applyBlock(page(), block).page)
})

test('undo returns the exact original, and is harmless on a clean page', () => {
  const original = page()
  assert.equal(removeBlock(applyBlock(original, block).page).page, original)
  assert.deepEqual(removeBlock(original), { page: original, changed: false })
})

test('unexpected layouts are refused', () => {
  const cases = {
    'no </head>': page().replace('</head>', ''),
    'two </head>': page().replace('</head>', '</head></head>'),
    'no root': page().replace('id="root"', 'id="app"'),
    'body first': page().replace('<body>', '').replace('<head>', '<body><head>'),
    'no app script': page().replace('type="module"', 'defer'),
    'no stylesheet': page().replace('rel="stylesheet"', 'rel="preload"'),
    '</head> in a comment': page().replace('</head>', '<!-- </head> -->'),
    empty: '',
    truncated: page().slice(0, 200)
  }
  for (const [name, text] of Object.entries(cases)) {
    assert.ok(applyBlock(text, block).error, name)
  }
})

test('damaged markers are refused by both apply and undo', () => {
  const patched = applyBlock(page(), block).page
  const cases = {
    'end lost': patched.replace('<!-- opencode-theme:end -->', ''),
    'begin lost': patched.replace(/<!-- opencode-theme:begin \w+ -->/, ''),
    doubled: patched.replace('</head>', `${block.text}</head>`),
    'begin edited': patched.replace(/begin \w+/, 'begin nope')
  }
  for (const [name, text] of Object.entries(cases)) {
    assert.ok(applyBlock(text, block).error, name)
    assert.ok(removeBlock(text).error, name)
  }
})

test('security policy: accepts one that allows inline styles, refuses one that does not', () => {
  const withPolicy = (policy: string) => page({ policy })
  for (const policy of ["img-src 'self'", "default-src 'self'; style-src 'self' 'unsafe-inline'"]) {
    assert.equal(applyBlock(withPolicy(policy), block).error, undefined, policy)
  }
  for (const policy of [
    "default-src 'self'",
    "style-src 'self'",
    "style-src 'unsafe-inline' 'nonce-abc'",
    "style-src 'unsafe-inline'; style-src-elem 'self'"
  ]) {
    assert.match(applyBlock(withPolicy(policy), block).error ?? '', /security policy/, policy)
  }
})

test('a stylesheet that could break out of the block is refused', () => {
  for (const css of ['</style>', '<!-- x', 'a::after { content: "\u2022" }']) {
    assert.throws(() => buildBlock(css))
  }
})

test('the shipped stylesheet builds, and its reload rule names its own version', () => {
  const css = readFileSync(new URL('../styles/opencode-chat.css', import.meta.url), 'utf8').replaceAll('\r\n', '\n')
  const shipped = buildBlock(css)
  assert.ok(shipped.text.includes(`[opencode-colors ${shipped.ref}]`))
  assert.ok(!shipped.text.includes('__REF__'))
})
