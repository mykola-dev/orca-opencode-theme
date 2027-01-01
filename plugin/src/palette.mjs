// The colors a person can edit, and how they become themes. Pure: the panel page imports it too.

/** Theme files spell each role with its default color, so a role is replaced wherever it appears. */
export const ROLES = [
  { id: 'background', group: 'Surfaces', label: 'Background', value: '#0a0a0a' },
  { id: 'panel', group: 'Surfaces', label: 'Panels, sidebars', value: '#141414' },
  { id: 'prompt', group: 'Surfaces', label: 'Prompts, message box', value: '#1e1e1e' },
  { id: 'active', group: 'Surfaces', label: 'Hover, selected', value: '#282828' },
  { id: 'border', group: 'Surfaces', label: 'Borders', value: '#3c3c3c' },
  { id: 'strong', group: 'Surfaces', label: 'Strong borders, selection', value: '#484848' },
  { id: 'text', group: 'Text and accents', label: 'Text', value: '#eeeeee' },
  { id: 'muted', group: 'Text and accents', label: 'Secondary text', value: '#8f8f8f' },
  { id: 'primary', group: 'Text and accents', label: 'Accent, functions', value: '#fab283' },
  { id: 'line', group: 'Text and accents', label: 'Line beside prompts', value: '#3c70b8' },
  { id: 'heading', group: 'Markdown and code', label: 'Headings, keywords', value: '#9d7cd8' },
  { id: 'bold', group: 'Markdown and code', label: 'Bold, numbers', value: '#f5a742' },
  { id: 'italic', group: 'Markdown and code', label: 'Italic, quotes, types', value: '#e5c07b' },
  { id: 'code', group: 'Markdown and code', label: 'Inline code, strings', value: '#7fd88f' },
  { id: 'link', group: 'Markdown and code', label: 'Links, operators', value: '#56b6c2' },
  { id: 'variable', group: 'Markdown and code', label: 'Variables', value: '#e06c75' },
  { id: 'comment', group: 'Markdown and code', label: 'Comments, command output', value: '#808080' },
  { id: 'added', group: 'Diffs', label: 'Added lines', value: '#20303b' },
  { id: 'removed', group: 'Diffs', label: 'Removed lines', value: '#37222c' }
]

const DEFAULTS = Object.fromEntries(ROLES.map(({ id, value }) => [id, value]))
const ROLE_OF = new Map(ROLES.map(({ id, value }) => [value, id]))
const FOLLOWERS = ['panel', 'prompt', 'active', 'border', 'strong']
/** Labels on an accent fill: whichever of dark and white reads better there. */
const ON_ACCENT = new Set(['--primary-foreground', '--sidebar-primary-foreground', '--theme-accent-foreground'])
const DARK = '#0a0a0a'
const WHITE = '#ffffff'

export const isColor = (value) => typeof value === 'string' && /^#[0-9a-f]{6}$/.test(value)
export const toRgb = (hex) => [1, 3, 5].map((at) => parseInt(hex.slice(at, at + 2), 16))
export const toHex = (rgb) =>
  `#${rgb.map((part) => Math.round(Math.min(255, Math.max(0, part))).toString(16).padStart(2, '0')).join('')}`
const mix = (from, to, share) => {
  const target = toRgb(to)
  return toHex(toRgb(from).map((part, i) => part + (target[i] - part) * share))
}

function luminance(hex) {
  const [r, g, b] = toRgb(hex).map((part) => {
    const value = part / 255
    return value <= 0.04045 ? value / 12.92 : ((value + 0.055) / 1.055) ** 2.4
  })
  return 0.2126 * r + 0.7152 * g + 0.0722 * b
}

export function contrast(a, b) {
  const [low, high] = [luminance(a), luminance(b)].sort((x, y) => x - y)
  return (high + 0.05) / (low + 0.05)
}

/** The color, moved toward `text` only as far as it takes to read on `surface`. */
function readable(color, surface, text, min) {
  for (let share = 0; share < 1; share += 0.05) {
    const next = mix(color, text, share)
    if (contrast(next, surface) >= min) {
      return next
    }
  }
  return text
}

/** What the person chose: `{ colors: { role: '#rrggbb' }, follow }`. Anything else is dropped. */
export function cleanPalette(input) {
  const colors = {}
  for (const { id, value } of ROLES) {
    const color = typeof input?.colors?.[id] === 'string' ? input.colors[id].toLowerCase() : null
    if (isColor(color) && (color !== value || input.follow !== false)) {
      colors[id] = color
    }
  }
  return { colors, follow: input?.follow !== false }
}

/** Every role's color. With `follow`, surfaces nobody set keep their distance from the background. */
export function resolvePalette({ colors, follow }) {
  const all = { ...DEFAULTS, ...colors }
  if (follow) {
    const base = toRgb(DEFAULTS.background)
    const background = toRgb(all.background)
    const direction = luminance(all.background) > 0.4 ? -1 : 1
    for (const id of FOLLOWERS) {
      if (!colors[id]) {
        all[id] = toHex(toRgb(DEFAULTS[id]).map((part, i) => background[i] + direction * (part - base[i])))
      }
    }
  }
  // Orca drops a pair it finds unreadable, which would bring its own gray back on both.
  if (!colors.muted) {
    all.muted = readable(all.muted, all.prompt, all.text, 4.6)
  }
  if (!colors.comment) {
    all.comment = readable(all.comment, all.panel, all.text, 3.1)
  }
  return all
}

const TEXT_ON = [
  ['text', 'background'],
  ['text', 'panel'],
  ['text', 'prompt'],
  ['text', 'active'],
  ['text', 'strong'],
  ['text', 'added'],
  ['text', 'removed'],
  ['muted', 'background'],
  ['muted', 'panel'],
  ['muted', 'prompt'],
  ['bold', 'background'],
  ['bold', 'prompt'],
  ['code', 'panel'],
  ['primary', 'background'],
  ['primary', 'prompt']
]

/** Pairs Orca will refuse to paint, as `[text role, surface role]`. */
export const unreadable = (all) => TEXT_ON.filter(([text, surface]) => contrast(all[text], all[surface]) < 4.5)

/** The two theme files in these colors. `app` and `terminal` are the parsed files of the plugin. */
export function paintThemes(app, terminal, all) {
  const paint = (value) => {
    const role = ROLE_OF.get(value)
    return role ? all[role] : value
  }
  const onAccent = contrast(DARK, all.primary) >= contrast(WHITE, all.primary) ? DARK : WHITE
  const tokens = Object.fromEntries(
    Object.entries(app.tokens).map(([token, value]) => [token, ON_ACCENT.has(token) ? onAccent : paint(value)])
  )
  for (const side of ['added', 'removed']) {
    if (all[side] !== DEFAULTS[side]) {
      tokens[`--diff-${side}-gutter`] = mix(all[side], all.background, 0.2)
    }
  }
  return {
    app: {
      ...app,
      tokens,
      tokenColors: app.tokenColors.map((rule) => ({
        ...rule,
        settings: { ...rule.settings, foreground: paint(rule.settings.foreground) }
      }))
    },
    terminal: {
      ...terminal,
      terminal: Object.fromEntries(Object.entries(terminal.terminal).map(([slot, value]) => [slot, paint(value)]))
    }
  }
}
