import { readdirSync } from 'node:fs'
import path from 'node:path'
import { loadConfig } from '../../../../../../tools/e2e/config.js'
import { sanitizeTraceArchive } from '../../../../../../tools/e2e/evidence.js'

const config = loadConfig()
const traces = path.join(config.runDir, 'traces')
const identifiers = Array.from({ length: 40 }, (_, index) => String(90_000 + index))
const archives = readdirSync(traces).filter(name => name.endsWith('.zip'))
for (const archive of archives) sanitizeTraceArchive(path.join(traces, archive), { identifiers })
process.stdout.write(`Sanitized ${archives.length} trace archives with fixture identifiers.\n`)
