import { ROLES, cleanPalette, isColor, resolvePalette, toHex, toRgb, unreadable } from '../src/palette.mjs'

/** Orca repaints the whole app for each change, so a drag sends a few a second. */
const SEND_MS = 150
const $ = (id) => document.getElementById(id)
const label = (id) => ROLES.find((role) => role.id === id).label
const rows = new Map()
let palette = cleanPalette(null)
let picked = null
let failure = ''

function make(tag, props = {}, ...children) {
  const node = Object.assign(document.createElement(tag), props)
  node.append(...children)
  return node
}

export function toHsv([r, g, b]) {
  const max = Math.max(r, g, b)
  const span = max - Math.min(r, g, b)
  const turn = !span ? 0 : max === r ? (g - b) / span : max === g ? 2 + (b - r) / span : 4 + (r - g) / span
  return [(turn * 60 + 360) % 360, max ? span / max : 0, max / 255]
}

export function fromHsv([h, s, v]) {
  return [5, 3, 1].map((n) => {
    const k = (n + h / 60) % 6
    return 255 * (v - v * s * Math.max(0, Math.min(k, 4 - k, 1)))
  })
}

// One request at a time, and the newest colors always get sent last.
let sending = false
let waiting = false
async function send() {
  waiting = true
  if (sending) {
    return
  }
  sending = true
  while (waiting) {
    waiting = false
    try {
      await orca.plugin.request('palette.set', palette)
      failure = ''
    } catch (error) {
      failure = `Orca did not take the colors: ${error.message}`
    }
    draw()
    await new Promise((resolve) => setTimeout(resolve, SEND_MS))
  }
  sending = false
}

function change(next) {
  palette = cleanPalette(next)
  draw()
  void send()
}

function setColor(id, color) {
  const colors = { ...palette.colors }
  if (color) {
    colors[id] = color
  } else {
    delete colors[id]
  }
  change({ ...palette, colors })
}

/** The open picker. It keeps its own hue, which gray and black have none of. */
function buildPicker(id) {
  let hsv = toHsv(toRgb(resolvePalette(palette)[id]))
  const dot = make('div', { className: 'dot' })
  const field = make('div', { className: 'field', tabIndex: 0 }, dot)
  field.setAttribute('role', 'slider')
  field.setAttribute('aria-label', `${label(id)}: saturation and brightness. Use the arrow keys.`)
  const hue = make('input', { className: 'hue', type: 'range', min: '0', max: '359', ariaLabel: 'Hue' })
  const hex = make('input', { className: 'hex', type: 'text', maxLength: 7, spellcheck: false, ariaLabel: 'Hex color' })
  const show = () => {
    field.style.background = `linear-gradient(to top, #000, transparent), linear-gradient(to right, #fff, hsl(${hsv[0]} 100% 50%))`
    dot.style.left = `${hsv[1] * 100}%`
    dot.style.top = `${(1 - hsv[2]) * 100}%`
    hue.value = String(Math.round(hsv[0]))
    field.setAttribute('aria-valuenow', String(Math.round(hsv[2] * 100)))
    field.setAttribute('aria-valuetext', toHex(fromHsv(hsv)))
    if (document.activeElement !== hex) {
      hex.value = toHex(fromHsv(hsv))
      hex.ariaInvalid = 'false'
    }
  }
  const pick = (next) => {
    hsv = next
    show()
    setColor(id, toHex(fromHsv(hsv)))
  }
  const unit = (value) => Math.min(1, Math.max(0, value))
  const point = (event) => {
    const box = field.getBoundingClientRect()
    pick([hsv[0], unit((event.clientX - box.left) / box.width), unit(1 - (event.clientY - box.top) / box.height)])
  }
  field.addEventListener('pointerdown', (event) => {
    field.setPointerCapture(event.pointerId)
    point(event)
  })
  field.addEventListener('pointermove', (event) => {
    if (field.hasPointerCapture(event.pointerId)) {
      point(event)
    }
  })
  field.addEventListener('keydown', (event) => {
    const step = { ArrowLeft: [-1, 0], ArrowRight: [1, 0], ArrowUp: [0, 1], ArrowDown: [0, -1] }[event.key]
    if (step) {
      event.preventDefault()
      pick([hsv[0], unit(hsv[1] + step[0] / 100), unit(hsv[2] + step[1] / 100)])
    }
  })
  hue.addEventListener('input', () => pick([Number(hue.value), hsv[1], hsv[2]]))
  hex.addEventListener('input', () => {
    const typed = hex.value.trim().toLowerCase()
    const color = typed.startsWith('#') ? typed : `#${typed}`
    hex.ariaInvalid = String(!isColor(color))
    if (isColor(color)) {
      pick(toHsv(toRgb(color)))
    }
  })
  hex.addEventListener('blur', show)
  show()
  return {
    node: make('div', { className: 'picker' }, field, hue, hex),
    /** Follows a change made elsewhere, such as a reset. */
    sync: (color) => {
      if (color !== toHex(fromHsv(hsv))) {
        hsv = toHsv(toRgb(color))
        show()
      }
    }
  }
}

function toggle(id) {
  const closing = picked?.id === id
  picked?.node.remove()
  picked = closing ? null : { id, ...buildPicker(id) }
  if (picked) {
    rows.get(id).row.after(picked.node)
  }
  draw()
}

function build() {
  let group
  for (const role of ROLES) {
    if (role.group !== group) {
      group = role.group
      $('list').append(make('h2', { textContent: group }))
    }
    const swatch = make('span', { className: 'swatch' })
    const value = make('span', { className: 'value' })
    const open = make('button', { className: 'open', onclick: () => toggle(role.id) }, swatch, make('span', { className: 'name', textContent: role.label }), value)
    const reset = make('button', { className: 'reset', textContent: '\u21ba', title: 'Reset', ariaLabel: `Reset ${role.label}`, onclick: () => setColor(role.id, null) })
    const row = make('div', { className: 'row' }, open, reset)
    rows.set(role.id, { row, swatch, value, open, reset })
    $('list').append(row)
  }
  $('follow').addEventListener('change', (event) => change({ ...palette, follow: event.target.checked }))
  $('reset-all').addEventListener('click', () => change(null))
}

function draw() {
  const all = resolvePalette(palette)
  for (const [id, { swatch, value, open, reset }] of rows) {
    swatch.style.background = all[id]
    value.textContent = all[id]
    open.ariaExpanded = String(picked?.id === id)
    reset.hidden = !palette.colors[id]
  }
  picked?.sync(all[picked.id])
  $('follow').checked = palette.follow
  $('reset-all').disabled = palette.follow && !Object.keys(palette.colors).length
  const [clash] = unreadable(all)
  $('note').textContent =
    failure || (clash ? `"${label(clash[0])}" is hard to read on "${label(clash[1])}". Orca paints its own colors instead of such a pair.` : '')
}

build()
try {
  palette = cleanPalette((await orca.plugin.request('palette.get')) ?? null)
} catch (error) {
  failure = `Could not read your colors: ${error.message}`
}
draw()
