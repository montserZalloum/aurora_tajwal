import { mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import path from 'node:path'
import { t7 } from '../../../../../../../tools/e2e/actions/index.js'
import { closeContext, createContext, launchBrowser } from '../../../../../../../tools/e2e/browser.js'
import { assertGuardedDatabase, loadConfig } from '../../../../../../../tools/e2e/config.js'
import { loginAs } from '../../../../../../../tools/e2e/auth.js'
import { readonlyQuery } from '../../../../../../../tools/e2e/sql.js'

const config = loadConfig()
assertGuardedDatabase(config)
if (config.expectedDb !== 'tajwal_qa_amco_202607_r2' || config.apiPort !== 3560 || config.appPort !== 4733) throw new Error('AMCO T-7 sample read requires the guarded working DB and 3560/4733 stack.')
const runDir = config.runDir
const registered = JSON.parse(readFileSync(path.join(runDir, 'data/registered-people.json'), 'utf8')) as Array<{ alias: string; personId: string }>
const aliases = new Map(registered.map(person => [person.personId, person.alias]))
const sampleRows = JSON.parse(readonlyQuery(`
  SELECT COALESCE(json_agg(json_build_object(
           'id', q.id, 'kind', q.kind, 'status', q.status,
           'entry_date', q.subject_ref->>'entry_date',
           'contract_id', q.subject_ref->>'employment_contract_id',
           'person_id', ec.person_id,
           'evidence', q.evidence
         ) ORDER BY q.kind, q.id), '[]'::json)
    FROM review_queue_item q
    LEFT JOIN employment_contract ec ON ec.id=q.subject_ref->>'employment_contract_id'
   WHERE q.kind IN ('roster_mismatch','unauthorised_overtime')
     AND q.status <> 'resolved'
     AND q.site_id=(SELECT id FROM site WHERE code='AMCO-HK-SITE')
`, { name: 'amco-t7-sample-candidates', config }).result.trim()) as Array<Record<string, unknown>>
const pick = (kind: string) => sampleRows.find(row => row.kind === kind)
const roster = pick('roster_mismatch')
const overtime = pick('unauthorised_overtime')
if (!roster || !overtime) throw new Error('AMCO T-7 sample read expected open roster and overtime queue kinds.')

const browser = await launchBrowser(config)
const context = await createContext(browser, { config, userId: 'U-140' })
try {
  const page = await loginAs(context, 'U-140', config)
  const rosterDetail = await t7.openDeepLinkedItem(page, { id: String(roster.id) }, { config, evidence: 'shot', evidenceKey: 'stage2-t7-roster-mismatch-sample' })
  const overtimeDetail = await t7.openDeepLinkedItem(page, { id: String(overtime.id) }, { config, evidence: 'shot', evidenceKey: 'stage2-t7-unauthorised-overtime-sample' })
  const output = {
    actor: 'U-140 project_manager',
    samples: [
      { kind: 'roster_mismatch', alias: aliases.get(String(roster.person_id)) ?? null, entryDate: roster.entry_date ?? null, status: rosterDetail.status, detail: rosterDetail },
      { kind: 'unauthorised_overtime', alias: aliases.get(String(overtime.person_id)) ?? null, entryDate: overtime.entry_date ?? null, status: overtimeDetail.status, detail: overtimeDetail },
    ],
  }
  mkdirSync(path.join(runDir, 'data'), { recursive: true, mode: 0o700 })
  writeFileSync(path.join(runDir, 'data/queue-samples.json'), `${JSON.stringify(output, null, 2)}\n`, { mode: 0o600 })
  process.stdout.write(`AMCO T-7 sample details ${JSON.stringify(output.samples.map(sample => ({ kind: sample.kind, alias: sample.alias, entryDate: sample.entryDate, status: sample.status })))}\n`)
} finally {
  await closeContext(context)
  await browser.close()
}
