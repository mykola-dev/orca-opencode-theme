// Pure page-text logic: no file access. Pages are latin1 strings, so every byte survives.
import { createHash } from 'node:crypto'

const NAME = 'opencode-theme'
const BEGIN = `<!-- ${NAME}:begin`
const END = `<!-- ${NAME}:end -->`
const HINT = /[ \t]*<link rel="modulepreload"[^<>]*>\r?\n/g

export const sha256 = (page) => createHash('sha256').update(page, 'latin1').digest('hex')

/** The block for a stylesheet, and the short hash that names this exact version. */
export function buildBlock(css) {
  // A template literal or editor could smuggle in bytes that latin1 pages cannot hold.
  if (/[^\x09\x0a\x20-\x7e]/.test(css) || /<\/?style|<!--|-->/i.test(css)) {
    throw new Error('the stylesheet must be plain ASCII and hold no HTML')
  }
  const ref = createHash('sha256').update(css).digest('hex').slice(0, 8)
  // Every byte here costs a preload hint, so comments and layout go.
  const small = css
    .replace(/\/\*[\s\S]*?\*\//g, '')
    .replace(/\s+/g, ' ')
    .replace(/ ?([{};]) ?/g, '$1')
    .replaceAll(';}', '}')
    .replaceAll('__REF__', ref)
    .trim()
  return { ref, begin: `${BEGIN} ${ref} -->`, text: `<style>${small}</style>` }
}

/** Whether a page carries our markers, whole or damaged. */
export const hasBlock = (page) => page.includes(`${NAME}:`)

const count = (text, part) => text.split(part).length - 1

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

/** What Orca needs from a page, in order: its app script and its stylesheets. */
const essentials = (page) => page.match(/<script\b[^>]*>|<link rel="stylesheet"[^>]*>/g) ?? []

/**
 * The original page with our block in its head and exactly as long as before: Electron cuts a page
 * at the length app.asar records. Room comes from the last `modulepreload` hints. They only tell the
 * browser early about files the app script imports anyway. `{ page, dropped }` or `{ error }`.
 */
export function composePage(original, block) {
  const error = hasBlock(original) ? 'it already holds OpenCode markers' : layoutProblem(original)
  if (error) {
    return { error }
  }
  const need = block.begin.length + block.text.length + END.length
  const headEnd = original.indexOf('</head>')
  const hints = [...original.slice(0, headEnd).matchAll(HINT)]
  let freed = 0
  let keep = hints.length
  while (freed < need && keep > 0) {
    freed += hints[--keep][0].length
  }
  if (freed < need) {
    return { error: 'it has no room for the colors' }
  }
  let head = original.slice(0, headEnd)
  for (const hint of hints.slice(keep).reverse()) {
    head = head.slice(0, hint.index) + head.slice(hint.index + hint[0].length)
  }
  const page = head + block.begin + block.text + ' '.repeat(freed - need) + END + original.slice(headEnd)
  if (
    page.length !== original.length ||
    layoutProblem(page) ||
    essentials(page).join() !== essentials(original).join()
  ) {
    return { error: 'the edited page would not match the original' }
  }
  return { page, dropped: hints.length - keep }
}
