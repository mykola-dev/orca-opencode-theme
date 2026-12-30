// Runs the plugin in Orca's own worker runtime, against a throwaway copy of Orca's page files.
// Usage: node dev/real-runtime-check.mjs [<Orca install folder>]   (the install is only read)
import assert from 'node:assert/strict'
import { spawn } from 'node:child_process'
import { cp, mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'

const install = resolve(process.argv[2] ?? join(process.env.LOCALAPPDATA, 'Programs', 'orca'))
const plugin = fileURLToPath(new URL('../plugin', import.meta.url))
const copy = await mkdtemp(join(tmpdir(), 'orca-copy-'))
const resources = join(copy, 'resources')
const pages = join('app.asar.unpacked', 'out', 'renderer')
const runtime = join('runtime', 'bun-aot', 'orca-runtime.exe')
await mkdir(join(resources, pages), { recursive: true })
await cp(join(install, 'resources', runtime), join(resources, runtime))
const names = ['index.html', 'web-index.html', 'popout.html', 'space.html']
const shipped = {}
for (const name of names) {
  shipped[name] = await readFile(join(install, 'resources', pages, name))
  await writeFile(join(resources, pages, name), shipped[name])
}
const read = (name) => readFile(join(resources, pages, name))

const settings = {}
async function session(steps) {
  const started = performance.now()
  const child = spawn(join(resources, runtime), ['--orca-internal-child', 'plugin-host-entry'], {
    cwd: copy,
    windowsHide: true,
    stdio: ['ignore', 'pipe', 'pipe', 'ipc'],
    serialization: 'json',
    // What Orca passes: an allowlist, its resources folder, and JSON messages.
    env: {
      SystemRoot: process.env.SystemRoot, TEMP: process.env.TEMP, TMP: process.env.TMP, PATH: process.env.PATH,
      ORCA_APP_RESOURCES_PATH: resources, ORCA_PLUGIN_HOST_STRUCTURED_IPC: '1', BUN_OPTIONS: '--smol'
    }
  })
  const timeout = setTimeout(() => child.kill(), 15_000)
  child.once('exit', () => clearTimeout(timeout))
  const statuses = []
  const waiting = new Map()
  let ready
  const isReady = new Promise((done, fail) => {
    ready = done
    child.once('exit', (code) => fail(new Error(`worker exited (${code})`)))
  })
  child.stderr.on('data', (data) => process.stderr.write(data))
  child.on('message', (message) => {
    if (message.kind === 'evt' && message.event === 'ready') ready(message.payload.commands)
    if (message.kind === 'evt' && message.event === 'fatal') console.error('fatal', message.payload)
    if (message.kind === 'res') waiting.get(message.id)?.(message)
    if (message.kind === 'req') {
      const { method, params, id } = message
      if (method === 'settings.set') settings[params.key] = params.value
      if (method === 'statusBar.update') statuses.push({ ...params, ms: Math.round(performance.now() - started) })
      child.send({ orca: 1, kind: 'res', id, result: method === 'settings.get' ? { settings } : { ok: true } })
    }
  })
  child.send({ orca: 1, kind: 'evt', event: 'init', payload: { pluginId: 'local.opencode-theme', pluginRoot: plugin, mainEntry: 'src/main.mjs', grantedCapabilities: ['settings:own'] } })
  const commands = await isReady
  const status = async (count) => {
    for (let i = 0; statuses.length < count && i < 250; i++) await new Promise((done) => setTimeout(done, 20))
    assert.ok(statuses.length >= count, 'no status from the worker')
    return statuses.at(-1)
  }
  let id = 0
  const command = (commandId) => new Promise((done) => {
    waiting.set(++id, done)
    child.send({ orca: 1, kind: 'req', id, method: 'command.invoke', params: { commandId } })
  })
  await steps({ commands, status, command })
  const gone = new Promise((done) => child.once('exit', done))
  child.disconnect()
  await gone
}

try {
  await session(async ({ commands, status }) => {
    const first = await status(1)
    console.log('first start:', first.text, `(${first.ms} ms after spawn); commands: ${commands}`)
    assert.ok((await read('index.html')).includes('opencode-theme:begin'))
    assert.ok((await read('web-index.html')).includes('opencode-theme:begin'))
    for (const name of ['popout.html', 'space.html']) assert.deepEqual(await read(name), shipped[name])
  })
  const patched = await read('index.html')
  await writeFile(join(resources, pages, 'index.html'), shipped['index.html'])
  await session(async ({ status }) => {
    console.log('after an update replaced index.html:', (await status(1)).text)
    assert.deepEqual(await read('index.html'), patched)
  })
  await session(async ({ status, command }) => {
    await status(1)
    await command('remove')
    console.log('undo:', (await status(2)).text)
    for (const name of names) assert.deepEqual(await read(name), shipped[name], name)
  })
  delete settings.chatColors
  await writeFile(join(resources, pages, 'index.html'), '<html>a new layout</html>')
  await session(async ({ status }) => {
    const odd = await status(1)
    console.log('unexpected layout:', odd.text, '|', odd.tooltip)
    assert.equal(String(await read('index.html')), '<html>a new layout</html>')
  })
  console.log('ok')
} finally {
  await rm(copy, { recursive: true, force: true, maxRetries: 10, retryDelay: 200 })
}
