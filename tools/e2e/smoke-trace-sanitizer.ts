import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { chmodSync, mkdtempSync, rmSync } from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { sanitizeTraceArchive } from './evidence.js'

const CREATE_FIXTURE = String.raw`
import json,sys,zipfile
archive=sys.argv[1]
rows=[
  {'type':'action','title':'synthetic row-key check','params':{'selector':'[data-row-key="QA_PERSON_PRIVATE_ABC123:QA_CONTRACT_PRIVATE_DEF456"]'},'personId':'QA_PERSON_PRIVATE_ABC123','contractId':'QA_CONTRACT_PRIVATE_DEF456','jobNumber':'87654','national_id':'1234567890123','authorization':'Bearer QA_BEARER_PRIVATE_TOKEN','secretText':'access_token=QA_ACCESS_PRIVATE_TOKEN','freeText':'unkeyed private number 9876543210123','opaqueId':'abcdef0123456789abcdef01','compactHexId':'abcdef0123456789abcdef0123456789','uuid':'123e4567-e89b-12d3-a456-426614174000','ulid':'01ARZ3NDEKTSV4RRFFQ69G5FAV','date':'2026-07-07','clock':'06:03'},
  {'type':'console','message':'QA_CONSOLE_PRIVATE_MARKER'}
]
with zipfile.ZipFile(archive,'w',zipfile.ZIP_DEFLATED) as z:
  z.writestr('trace.trace','\n'.join(json.dumps(row,separators=(',',':')) for row in rows)+'\n')
  z.writestr('trace.network','QA_NETWORK_PRIVATE_MARKER')
  z.writestr('resources/payload.json','QA_RESOURCE_PRIVATE_MARKER')
  z.writestr('frame.png',b'QA_IMAGE_PRIVATE_MARKER')
`

const INSPECT_FIXTURE = String.raw`
import json,sys,zipfile
archive=sys.argv[1]
with zipfile.ZipFile(archive) as z:
  names=z.namelist()
  payload='\n'.join(z.read(name).decode('utf-8',errors='replace') for name in names if name=='trace.trace' or name.endswith(('.json','.txt','.trace','.stacks')))
  result={
    'networkRemoved':'trace.network' not in names,
    'resourcesRemoved':not any(name.startswith('resources/') for name in names),
    'consoleRemoved':'QA_CONSOLE_PRIVATE_MARKER' not in payload,
    'personIdRemoved':'QA_PERSON_PRIVATE_ABC123' not in payload,
    'contractIdRemoved':'QA_CONTRACT_PRIVATE_DEF456' not in payload,
    'jobNumberRemoved':'87654' not in payload,
    'nationalIdRemoved':'1234567890123' not in payload,
    'bearerRemoved':'QA_BEARER_PRIVATE_TOKEN' not in payload,
    'accessTokenRemoved':'QA_ACCESS_PRIVATE_TOKEN' not in payload,
    'opaqueIdRemoved':'abcdef0123456789abcdef01' not in payload,
    'compactHexIdRemoved':'abcdef0123456789abcdef0123456789' not in payload,
    'uuidRemoved':'123e4567-e89b-12d3-a456-426614174000' not in payload,
    'ulidRemoved':'01ARZ3NDEKTSV4RRFFQ69G5FAV' not in payload,
    'syntheticImageRemoved':'frame.png' not in names,
    'redactionMarkersPresent':'[REDACTED_ID]' in payload and '[REDACTED_NUMBER]' in payload and '[REDACTED_SECRET]' in payload,
    'datePreserved':'2026-07-07' in payload,
    'clockPreserved':'06:03' in payload,
  }
  print(json.dumps(result))
`

function createArchive(filePath: string): void {
  execFileSync('python3', ['-c', CREATE_FIXTURE, filePath], { stdio: 'ignore' })
}

function inspectArchive(filePath: string): Record<string, boolean> {
  const output = execFileSync('python3', ['-c', INSPECT_FIXTURE, filePath], { encoding: 'utf8' })
  return JSON.parse(output) as Record<string, boolean>
}

const scratch = mkdtempSync(path.join(os.tmpdir(), 'tajwal-trace-sanitizer-'))
chmodSync(scratch, 0o700)
try {
  const defaultArchive = path.join(scratch, 'default.zip')
  createArchive(defaultArchive)
  sanitizeTraceArchive(defaultArchive)
  const legacy = inspectArchive(defaultArchive)
  assert.equal(legacy.networkRemoved, true)
  assert.equal(legacy.resourcesRemoved, true)
  assert.equal(legacy.consoleRemoved, true)
  assert.equal(legacy.personIdRemoved, false, 'default sanitizer behavior must remain unchanged')

  const privacyArchive = path.join(scratch, 'privacy.zip')
  createArchive(privacyArchive)
  sanitizeTraceArchive(privacyArchive, { identifiers: ['QA_PERSON_PRIVATE_ABC123', 'QA_CONTRACT_PRIVATE_DEF456'] })
  const privacy = inspectArchive(privacyArchive)
  for (const [name, passed] of Object.entries(privacy)) {
    assert.equal(passed, true, `opt-in privacy sanitizer check failed: ${name}`)
  }
  process.stdout.write('Trace sanitizer smoke PASS: legacy behavior preserved; opt-in identifier, credential, image, and long-number redaction verified.\n')
} finally {
  rmSync(scratch, { recursive: true, force: true })
}
