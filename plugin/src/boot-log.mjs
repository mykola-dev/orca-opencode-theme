// Answers two questions from Orca's own log: did a window that loaded our page come alive, and is
// Orca closing?
import { open, stat } from 'node:fs/promises'
import { join } from 'node:path'

const TAIL = 4 * 1024 * 1024
const INTERESTING = /renderer_bootstrap_started|renderer_bootstrap_rendered|renderer_root_missing|main_process_lifecycle_started|shutdown-stage/

export function parseBootEvents(text) {
  const events = []
  for (const line of text.split('\n')) {
    if (!INTERESTING.test(line)) {
      continue
    }
    try {
      const { startTimeUnixNano, attributes } = JSON.parse(line)
      const name = attributes['breadcrumb.name'] ?? attributes['session.op']
      const kind = attributes['window.kind']
      if (INTERESTING.test(name) && (kind === undefined || kind === 'main')) {
        events.push({ at: Number(startTimeUnixNano) / 1e6, name, pid: attributes['breadcrumb.data']?.mainProcessPid })
      }
    } catch {
      // A half-written last line; the next read sees all of it.
    }
  }
  return events
}

/**
 * 'alive', 'dead' or 'waiting' for the newest window load after `since`. Orca logs `started` when
 * its app script runs, then `rendered`, or `root_missing` when the page was cut.
 */
export function judgeBoot(events, { since, now, limit, expectLoad }) {
  const recent = events.filter((event) => event.at >= since)
  const start = recent.findLast((event) => event.name === 'renderer_bootstrap_started')
  if (!start) {
    return expectLoad && now - since > limit ? 'dead' : 'waiting'
  }
  const after = recent.slice(recent.indexOf(start))
  if (after.some((event) => event.name === 'renderer_root_missing')) {
    return 'dead'
  }
  if (after.some((event) => event.name === 'renderer_bootstrap_rendered')) {
    return 'alive'
  }
  return now - start.at > limit ? 'dead' : 'waiting'
}

/** Whether the window has said goodbye, as it does when Orca quits, and none has loaded since. */
export const windowClosed = (events) =>
  events.findLast((event) => event.name === 'shutdown-stage' || event.name === 'renderer_bootstrap_started')?.name === 'shutdown-stage'

/** When the Orca process `pid` started, by its own log entry. */
export const launchTime = (events, pid) =>
  events.findLast((event) => event.name === 'main_process_lifecycle_started' && event.pid === pid)?.at ?? null

/** Follows main.trace.ndjson, including its switch to a new file when it grows too big. */
export function createBootLog(userDataPath) {
  const file = join(userDataPath, 'logs', 'main.trace.ndjson')
  const events = []
  let offset = null
  let partial = ''

  async function readFrom(path, from) {
    let handle
    try {
      handle = await open(path, 'r')
      const { size } = await handle.stat()
      const buffer = Buffer.alloc(Math.max(0, size - from))
      const { bytesRead } = await handle.read(buffer, 0, buffer.length, from)
      return buffer.subarray(0, bytesRead).toString('latin1')
    } catch (error) {
      if (error.code === 'ENOENT') {
        return ''
      }
      throw error
    } finally {
      await handle?.close()
    }
  }

  return async function read() {
    const size = await stat(file).then((info) => info.size, () => 0)
    let text = ''
    if (offset === null) {
      offset = Math.max(0, size - TAIL)
    } else if (size < offset) {
      text = await readFrom(`${file}.1`, offset)
      offset = 0
    }
    if (size > offset) {
      const added = await readFrom(file, offset)
      offset += added.length
      text += added
    }
    const lines = partial + text
    const end = lines.lastIndexOf('\n') + 1
    partial = lines.slice(end)
    events.push(...parseBootEvents(lines.slice(0, end)))
    return events
  }
}
