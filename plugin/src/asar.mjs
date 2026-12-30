// Reads what Orca's own files say about its pages. Never writes.
import { open } from 'node:fs/promises'

// Electron's build-time switches sit in the exe right after this marker.
const FUSE_MARKER = Buffer.from('dL7pKGdnNz796PbbjQWNKmHXBZaB9tsX')
const INTEGRITY_FUSE = 4
const CHUNK = 4 * 1024 * 1024

async function readAt(handle, position, length) {
  const buffer = Buffer.alloc(length)
  let filled = 0
  while (filled < length) {
    const { bytesRead } = await handle.read(buffer, filled, length - filled, position + filled)
    if (bytesRead === 0) {
      break
    }
    filled += bytesRead
  }
  return buffer.subarray(0, filled)
}

/** Orca's own runtime is Electron, which shows app.asar as a folder unless told not to. */
function openPlain(file) {
  const before = process.noAsar
  process.noAsar = true
  try {
    return open(file, 'r')
  } finally {
    process.noAsar = before
  }
}

/**
 * The size and SHA-256 app.asar records for each renderer page. Electron serves an unpacked page
 * cut at the recorded size, whatever the file on disk holds, so an edit must keep that exact size.
 * The hash tells the page Orca shipped from any other.
 */
export async function readPageRecords(asarFile, names) {
  const handle = await openPlain(asarFile)
  try {
    const start = await readAt(handle, 0, 16)
    const length = start.length === 16 ? start.readUInt32LE(12) : 0
    if (length === 0 || length > 64 * 1024 * 1024) {
      throw new Error('app.asar has an unknown format')
    }
    const header = JSON.parse((await readAt(handle, 16, length)).toString('utf8'))
    const files = header.files?.out?.files?.renderer?.files ?? {}
    return new Map(
      names.map((name) => {
        const entry = Object.hasOwn(files, name) ? files[name] : undefined
        if (!entry) {
          return [name, null]
        }
        const hash = entry.integrity?.algorithm === 'SHA256' ? String(entry.integrity.hash).toLowerCase() : ''
        const known = entry.unpacked === true && Number.isSafeInteger(entry.size) && /^[0-9a-f]{64}$/.test(hash)
        return [name, known ? { size: entry.size, hash } : { unknown: true }]
      })
    )
  } finally {
    await handle.close()
  }
}

/** 'off' only when the exe clearly says Electron does not check file hashes; else 'on' or 'unknown'. */
export async function readIntegritySwitch(exeFile) {
  const handle = await open(exeFile, 'r')
  try {
    const found = []
    for (let position = 0; ; position += CHUNK) {
      // Overlap, so a marker across two chunks is still seen whole.
      const chunk = await readAt(handle, position, CHUNK + 64)
      for (let at = chunk.indexOf(FUSE_MARKER); at !== -1 && at < CHUNK; at = chunk.indexOf(FUSE_MARKER, at + 1)) {
        const wire = chunk.subarray(at + FUSE_MARKER.length)
        found.push(wire[0] === 1 && wire[1] > INTEGRITY_FUSE ? String.fromCharCode(wire[2 + INTEGRITY_FUSE]) : '?')
      }
      if (chunk.length < CHUNK + 64) {
        break
      }
    }
    return found.length > 0 && found.every((value) => value === '0') ? 'off' : found.includes('1') ? 'on' : 'unknown'
  } finally {
    await handle.close()
  }
}
