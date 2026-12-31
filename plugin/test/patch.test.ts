import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { test } from 'node:test'
import { buildBlock, composePage, hasBlock } from '../src/patch.mjs'
import { page } from './sample-page.mjs'

const block = buildBlock('a { color: red }')
const shippedCss = readFileSync(new URL('../styles/opencode-chat.css', import.meta.url), 'utf8').replaceAll('\r\n', '\n')
const withoutHints = (text: string) => text.replace(/[ \t]*<link rel="modulepreload"[^>]*>\r?\n/g, '')
const withoutBlock = (text: string) => text.replace(/<!-- opencode-theme:begin[\s\S]*<!-- opencode-theme:end -->/, '')

test('the page keeps its exact length and loses nothing but preload hints', () => {
  for (const original of [page({ title: 'Orca \xff\x80' }), page().replaceAll('\n', '\r\n')]) {
    const { page: next, dropped } = composePage(original, buildBlock(shippedCss))
    assert.equal(next.length, original.length)
    assert.ok(dropped > 0 && hasBlock(next))
    assert.equal(withoutBlock(withoutHints(next)), withoutHints(original))
  }
})

test('takes no more hints than it needs, from the end of the list', () => {
  const { page: next, dropped } = composePage(page(), block)
  assert.equal(next.match(/modulepreload/g)?.length, 107 - (dropped ?? 0))
  assert.ok(next.includes('chunk-0-') && !next.includes('chunk-106-'))
  assert.ok((dropped ?? 99) <= 3)
})

test('refuses a page without room for the colors', () => {
  assert.match(composePage(page({ hints: 1 }), buildBlock(shippedCss)).error ?? '', /no room/)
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
    truncated: page().slice(0, 200),
    'already edited': composePage(page(), block).page ?? ''
  }
  for (const [name, text] of Object.entries(cases)) {
    assert.ok(composePage(text, block).error, name)
  }
})

test('security policy: accepts one that allows inline styles, refuses one that does not', () => {
  const problem = (policy: string) => composePage(page({ policy }), block).error
  for (const policy of ["img-src 'self'", "default-src 'self'; style-src 'self' 'unsafe-inline'"]) {
    assert.equal(problem(policy), undefined, policy)
  }
  for (const policy of ["default-src 'self'", "style-src 'self'", "style-src 'unsafe-inline' 'nonce-abc'", "style-src 'unsafe-inline'; style-src-elem 'self'"]) {
    assert.match(problem(policy) ?? '', /security policy/, policy)
  }
})

test('a stylesheet that could break out of the block is refused', () => {
  for (const css of ['</style>', '<!-- x', 'a::after { content: "\u2022" }']) {
    assert.throws(() => buildBlock(css))
  }
})

test('the shipped stylesheet builds, and its reload rule names its own version', () => {
  const shipped = buildBlock(shippedCss)
  assert.ok(shipped.text.includes(`[opencode-colors ${shipped.ref}]`))
  assert.ok(!/__REF__|\/\*/.test(shipped.text))
})
