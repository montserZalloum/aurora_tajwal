import { chmodSync, copyFileSync, existsSync, mkdtempSync, renameSync, rmSync, statSync } from 'node:fs'
import { execFileSync } from 'node:child_process'
import os from 'node:os'
import path from 'node:path'
import { loadConfig } from '../../../../../../../tools/e2e/config.js'
import { sanitizeTraceArchive } from '../../../../../../../tools/e2e/evidence.js'
import { HarnessError } from '../../../../../../../tools/e2e/errors.js'

const config = loadConfig()
if (config.expectedDb !== 'tajwal_qa_gx_b2') throw new HarnessError('CONFIGURATION', 'The N-01 trace privacy refresh is scoped to tajwal_qa_gx_b2 evidence.')
const source = path.join(config.runDir, 'traces/gx-b2-n01-c1-terminal-label.zip')
const staged = `${source}.safe-new`
if (!existsSync(source) || existsSync(staged)) throw new HarnessError('EVIDENCE', 'The existing N-01 trace is absent or a staged replacement already exists.')

const VERIFY = String.raw`
import json,re,sys,zipfile
archive=sys.argv[1]
opaque=re.compile(r'(?i)(?<![a-z0-9])(?:[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}|[0-9a-f]{32}|[0-9a-f]{24}|[0-7][0-9a-hjkmnp-tv-z]{25})(?![a-z0-9])')
auth=re.compile(r'(?i)\b(?:bearer\s+[a-z0-9._~+/-]+=*|(?:access|refresh)[_-]?token\s*[:=]\s*[^\s,"\']+|authorization\s*[:=]\s*[^\s,"\']+)')
result={'opaqueIdentifiers':0,'authPatterns':0,'imageEntries':0,'networkEntries':0,'resourceEntries':0,'traceEntries':0,'screencastEntries':0}
with zipfile.ZipFile(archive) as z:
  for name in z.namelist():
    if name.lower().endswith(('.png','.jpg','.jpeg','.webp')): result['imageEntries']+=1
    if name.startswith('screencast/'): result['screencastEntries']+=1
    if name=='trace.network': result['networkEntries']+=1
    if name.startswith('resources/'): result['resourceEntries']+=1
    if name=='trace.trace': result['traceEntries']+=1
    try: text=z.read(name).decode('utf-8')
    except Exception: continue
    result['opaqueIdentifiers']+=len(opaque.findall(text))
    result['authPatterns']+=len(auth.findall(text))
print(json.dumps(result))
`

const scratch = mkdtempSync(path.join(os.tmpdir(), 'scopeux-n01-privacy-'))
chmodSync(scratch, 0o700)
const candidate = path.join(scratch, 'n01-trace.zip')
try {
  copyFileSync(source, candidate)
  chmodSync(candidate, 0o600)
  // The sentinel only activates generic trace scrubbing; no fixture identifier values are supplied or persisted.
  sanitizeTraceArchive(candidate, { identifiers: ['n01-privacy-redaction-opt-in'] })
  const validation = JSON.parse(execFileSync('python3', ['-c', VERIFY, candidate], { encoding: 'utf8' })) as Record<string, number>
  const safe = validation.opaqueIdentifiers === 0 && validation.authPatterns === 0 && validation.imageEntries === 0
    && validation.screencastEntries === 0 && validation.networkEntries === 0 && validation.resourceEntries === 0
    && validation.traceEntries === 1
  if (!safe) throw new HarnessError('EVIDENCE', 'The N-01 trace still contains an opaque identifier pattern after privacy sanitization.')
  copyFileSync(candidate, staged)
  chmodSync(staged, 0o600)
  renameSync(staged, source)
  chmodSync(source, 0o600)
  process.stdout.write(`N-01 trace privacy refresh PASS: opaque identifiers/auth patterns 0; screencast frames removed; ${statSync(source).size} bytes.\n`)
} finally {
  try { rmSync(staged, { force: true }) } catch { /* no staged replacement remains */ }
  rmSync(scratch, { recursive: true, force: true })
}
