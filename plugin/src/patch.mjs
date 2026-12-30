// Pure page-text logic: no file access. Pages are latin1 strings, so every byte survives.
import { createHash } from 'node:crypto'

const NAME = 'opencode-theme'
const BEGIN = new RegExp(`<!-- ${NAME}:begin ([0-9a-f]{8}) -->`, 'g')
const END = `<!-- ${NAME}:end -->`

/** The block for a stylesheet, and the short hash that names this exact version. */
export function buildBlock(css) {
  // A template literal or editor could smuggle in bytes that latin1 pages cannot hold.
  if (/[^\x09\x0a\x20-\x7e]/.test(css) || /<\/?style|<!--|-->/i.test(css)) {
    throw new Error('the stylesheet must be plain ASCII and hold no HTML')
  }
  const ref = createHash('sha256').update(css).digest('hex').slice(0, 8)
  const text = [
    `<!-- ${NAME}:begin ${ref} -->`,
    '<style>',
    css.replaceAll('__REF__', ref).trim(),
    '</style>',
    END
  ].join('\n')
  return { ref, text }
}

const count = (text, part) => text.split(part).length - 1

/** Splits a page around our block. `block` is null for a page without one. */
function split(page) {
  const begins = [...page.matchAll(BEGIN)]
  const ends = count(page, END)
  if (begins.length === 0 && ends === 0 && !page.includes(`${NAME}:`)) {
    return { original: page, block: null }
  }
  const from = begins[0]?.index ?? -1
  const to = page.indexOf(END)
  if (begins.length !== 1 || ends !== 1 || count(page, `${NAME}:`) !== 2 || to < from) {
    return { error: 'its OpenCode markers are damaged' }
  }
  return { original: page.slice(0, from) + page.slice(to + END.length), block: page.slice(from, to + END.length) }
}

function inlineStylesBlocked(head) {
  for (const [tag] of head.matchAll(/<meta\b[^>]*>/gi)) {
    if (!/content-security-policy/i.test(tag)) {
      continue
    }
    const policy = /\bcontent\s*=\s*(?:"([^"]*)"|'([^']*)')/i.exec(tag)
    const directives = new Map(
      (policy?.[1] ?? policy?.[2] ?? '').split(';').map((entry) => {
        const [name = '', ...values] = entry.trim().split(/\s+/)
        return [name.toLowerCase(), values.join(' ')]
      })
    )
    const styles = ['style-src-elem', 'style-src', 'default-src']
      .map((name) => directives.get(name))
      .find((value) => value !== undefined)
    // A nonce or hash switches 'unsafe-inline' off.
    if (styles !== undefined && (!styles.includes("'unsafe-inline'") || /'(?:nonce|sha\d+)-/.test(styles))) {
      return true
    }
  }
  return false
}

/** Why this is not a page we know how to edit, or null. */
function layoutProblem(page) {
  for (const part of ['<head>', '</head>', '<body>', '</body>', '</html>', '<div id="root">']) {
    if (count(page, part) !== 1) {
      return `it should hold ${part} exactly once`
    }
  }
  const order = ['<head>', '</head>', '<body>', '<div id="root">', '</body>', '</html>'].map((part) => page.indexOf(part))
  if (!/^<!doctype html>/i.test(page) || order.some((at, index) => index > 0 && at < order[index - 1])) {
    return 'its sections are out of order'
  }
  const head = page.slice(order[0], order[1])
  if (!/<script type="module"[^>]* src="\.\/assets\//.test(head) || !/<link rel="stylesheet"[^>]* href="\.\/assets\//.test(head)) {
    return 'it does not load the app the usual way'
  }
  const open = [['<!--', '-->'], ['<script', '</script>'], ['<style', '</style>']]
  if (open.some(([start, end]) => head.lastIndexOf(start) > head.lastIndexOf(end))) {
    return 'its head ends inside another element'
  }
  return inlineStylesBlocked(head) ? 'its security policy blocks inline styles' : null
}

/** `{ page, changed }`, or `{ error }` when the page must be left alone. */
export function applyBlock(page, block) {
  const parts = split(page)
  if (parts.error) {
    return { error: parts.error }
  }
  const error = layoutProblem(parts.original)
  if (error) {
    return { error }
  }
  const at = parts.original.indexOf('</head>')
  const next = parts.original.slice(0, at) + block.text + parts.original.slice(at)
  return { page: next, changed: next !== page }
}

/** The page as Orca shipped it. Checks only the markers, so undo still works on a changed layout. */
export function removeBlock(page) {
  const parts = split(page)
  return parts.error ? { error: parts.error } : { page: parts.original, changed: parts.block !== null }
}
