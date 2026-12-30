// A tiny Orca install: real app.asar header format, an exe with Electron's switches, page files.
import { createHash } from 'node:crypto'
import { mkdir, mkdtemp, readFile, readdir, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { installAt } from '../src/guard.mjs'

export const hashOf = (text) => createHash('sha256').update(text, 'latin1').digest('hex')

export function asarHeader(pages, { integrity = true } = {}) {
  const files = Object.fromEntries(
    Object.entries(pages).map(([name, text]) => [
      name,
      {
        size: text.length,
        unpacked: true,
        ...(integrity ? { integrity: { algorithm: 'SHA256', hash: hashOf(text), blockSize: 4194304, blocks: [hashOf(text)] } } : {})
      }
    ])
  )
  // The same file name elsewhere in the archive, as in the real one.
  const json = Buffer.from(JSON.stringify({ files: { out: { files: { 'mobile-web': { files: { 'index.html': { size: 5, offset: '0' } } }, renderer: { files } } } } }))
  const start = Buffer.alloc(16)
  start.writeUInt32LE(4, 0)
  start.writeUInt32LE(json.length + 8, 4)
  start.writeUInt32LE(json.length + 4, 8)
  start.writeUInt32LE(json.length, 12)
  return Buffer.concat([start, json, Buffer.from('hello')])
}

export const exeWith = (fuses) => Buffer.concat([Buffer.alloc(5000, 7), Buffer.from('dL7pKGdnNz796PbbjQWNKmHXBZaB9tsX'), Buffer.from([1, fuses.length]), Buffer.from(fuses), Buffer.alloc(300, 9)])
export const INTEGRITY_OFF = '101100011'
export const INTEGRITY_ON = '101110011'

/** What Orca's window receives: Electron cuts an unpacked file at the size app.asar records. */
export async function served(install, name) {
  const asar = await readFile(install.asar)
  const header = JSON.parse(asar.subarray(16, 16 + asar.readUInt32LE(12)).toString())
  return (await readFile(join(install.renderer, name), 'latin1')).slice(0, header.files.out.files.renderer.files[name].size)
}

export async function withInstall(pages, run, { fuses = INTEGRITY_OFF, integrity = true } = {}) {
  const root = await mkdtemp(join(tmpdir(), 'opencode theme '))
  const install = installAt(join(root, 'Orca', 'resources'), join(root, 'Local', 'orca-opencode-theme'))
  const kit = {
    root,
    install,
    read: (name) => readFile(join(install.renderer, name), 'latin1'),
    write: (name, text) => writeFile(join(install.renderer, name), text, 'latin1'),
    list: async () => (await readdir(install.renderer)).sort(),
    /** Files as an Orca update leaves them: new pages and a matching app.asar. */
    async update(next, options = { integrity }) {
      for (const [name, text] of Object.entries(next)) {
        await kit.write(name, text)
      }
      await writeFile(install.asar, asarHeader(next, options))
    }
  }
  try {
    await mkdir(install.renderer, { recursive: true })
    await writeFile(install.exe, exeWith(fuses))
    await kit.update(pages)
    await run(kit)
  } finally {
    await rm(root, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 })
  }
}
