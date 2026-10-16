import { mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import path from 'node:path'
import { t7 } from '../../../../../../tools/e2e/actions/index.js'
import { loginAs } from '../../../../../../tools/e2e/auth.js'
import { closeContext, createContext, launchBrowser } from '../../../../../../tools/e2e/browser.js'
import { assertGuardedDatabase, loadConfig } from '../../../../../../tools/e2e/config.js'
import { HarnessError } from '../../../../../../tools/e2e/errors.js'
import { readonlyQuery } from '../../../../../../tools/e2e/sql.js'

const config = loadConfig()
assertGuardedDatabase(config)
if (config.expectedDb !== 'tajwal_qa_gfva_d1_g64_gas05') throw new HarnessError('G-64 T-7 choices require the fresh GAS imported clone.')
const source = path.resolve(config.worktree, 'qa/coverage/2026-05/gas/runs/2026-10-14-run-01')
const world = JSON.parse(readFileSync(path.join(source, 'system/world.json'), 'utf8')) as { persons: Array<{ alias: string; jobNumber: string }> }
const details = JSON.parse(readFileSync(path.join(source, 'data/stage2-gas05-midnight-item-details.json'), 'utf8')) as {
  items: Array<{ id: string; kind: string; aliasByEmployeeNumber: string; detail: Record<string, any>; reasonOptions: Array<{ text: string }> }>
}
const reasonCode = 'تصحيح إداري'
if (details.items.length !== 3 || details.items.some(item => item.kind !== 'midnight_ph_choice'
  || item.detail.status !== 'open' || !item.reasonOptions.some(reason => reason.text.includes(reasonCode)))) {
  throw new HarnessError('CONFIGURATION', 'GAS May 29 midnight sidecar no longer matches its three open, source-backed decisions.')
}
const targetJobs = [...new Set(details.items.map(item => item.aliasByEmployeeNumber))]
const jobList = targetJobs.map(job => `'${job.replaceAll("'", "''")}'`).join(',')
const liveRaw = readonlyQuery(`
  SELECT COALESCE(json_agg(json_build_object('id',q.id,'jobNumber',p.master_job_number::text,'date',ar.entry_date::text,'status',q.status)
    ORDER BY p.master_job_number),'[]'::json)::text
  FROM review_queue_item q JOIN attendance_record ar ON ar.id=q.subject_ref->>'attendance_record_id'
    JOIN person p ON p.id=ar.person_id
  WHERE q.kind='midnight_ph_choice' AND ar.entry_date=DATE '2026-05-29' AND p.master_job_number::text IN (${jobList})
`, { name: 'delta1-g64-midnight-target-resolve', config })
const liveItems = JSON.parse(liveRaw.result.trim()) as Array<{ id: string; jobNumber: string; date: string; status: string }>
if (liveItems.length !== 3) throw new HarnessError('CONFIGURATION', `Expected three live May 29 midnight items for the source aliases; found ${liveItems.length}.`)
const itemList = liveItems.map(item => `'${item.id.replaceAll("'", "''")}'`).join(',')
writeFileSync(liveRaw.path, JSON.stringify({ database: config.expectedDb, count: liveItems.length, targetDate: '2026-05-29' }) + '\n', { mode: 0o600 })
const before = readonlyQuery(`
  SELECT json_build_object('database',current_database(),'items',count(*)::int,
    'open',count(*) FILTER (WHERE q.status='open')::int,'resolved',count(*) FILTER (WHERE q.status='resolved')::int)::text
  FROM review_queue_item q WHERE q.id IN (${itemList})
`, { name: 'delta1-g64-midnight-before', config })
const beforeState = JSON.parse(before.result.trim()) as Record<string, any>
if (beforeState.items !== 3 || beforeState.open !== 3) throw new HarnessError('CONFIGURATION', 'Expected the three BR-5a decisions to remain open before the T-7 choice.')

const browser = await launchBrowser(config)
const decided: Array<{ alias: string; date: string; status: number }> = []
try {
  const context = await createContext(browser, { config, userId: 'U-140' })
  try {
    const page = await loginAs(context, 'U-140', config)
    for (const item of liveItems) {
      const detail = await t7.openDeepLinkedItem(page, { id: item.id }, { config })
      if (detail.id !== item.id || detail.kind !== 'midnight_ph_choice' || detail.status !== 'open') throw new HarnessError('CONFIGURATION', 'T-7 opened a different or non-open midnight decision.')
      const result = await t7.decideMidnightPh(page, { source: 'overtime_first', reasonCode }, { config })
      if (result.status < 200 || result.status >= 300) throw new HarnessError('DATABASE', 'T-7 did not persist the reviewed overtime_first selection.')
      const alias = world.persons.find(person => person.jobNumber === item.jobNumber)?.alias ?? 'unknown'
      const date = item.date
      decided.push({ alias, date, status: result.status })
    }
  } finally { await closeContext(context) }
} finally { await browser.close() }

const after = readonlyQuery(`
  SELECT json_build_object('database',current_database(),'items',count(*)::int,
    'resolved',count(*) FILTER (WHERE q.status='resolved')::int,
    'correctChoice',count(*) FILTER (WHERE q.resolution_kind='candidate_chosen' AND md.chosen_source='overtime_first'
      AND rc.name_ar=${`'${reasonCode.replaceAll("'", "''")}'`} AND actor.login='U-140')::int)::text
  FROM review_queue_item q LEFT JOIN midnight_ph_decision md ON md.review_item_id=q.id AND md.superseded_at IS NULL
    LEFT JOIN reason_code rc ON rc.id=md.reason_code_id LEFT JOIN user_account actor ON actor.id=md.decided_by
  WHERE q.id IN (${itemList})
`, { name: 'delta1-g64-midnight-after', config })
const readback = JSON.parse(after.result.trim()) as Record<string, any>
const pass = readback.items === 3 && readback.resolved === 3 && readback.correctChoice === 3
const output = { gap: 'G-64', database: config.expectedDb, actor: 'U-140', before: beforeState, decisions: decided, readback,
  verdict: pass ? 'PASS' : 'FAIL', classification: pass ? null : 'product',
  sqlEvidence: [path.relative(config.runDir, before.path).split(path.sep).join('/'), path.relative(config.runDir, after.path).split(path.sep).join('/')] }
mkdirSync(path.join(config.runDir, 'data'), { recursive: true, mode: 0o700 })
writeFileSync(path.join(config.runDir, 'data/delta1-g64-midnight-decisions.json'), `${JSON.stringify(output, null, 2)}\n`, { mode: 0o600 })
process.stdout.write(`${JSON.stringify({ gap: output.gap, verdict: output.verdict, readback })}\n`)
if (!pass) process.exitCode = 1
