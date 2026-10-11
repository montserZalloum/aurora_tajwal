import { execFileSync } from 'node:child_process'
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import path from 'node:path'
import { closeContext, createContext, launchBrowser } from '/Users/montaser/projects/corex-customers/tajwal-qa-work/wt-oc-s2/tools/e2e/browser.js'
import { loadConfig } from '/Users/montaser/projects/corex-customers/tajwal-qa-work/wt-oc-s2/tools/e2e/config.js'
import { readonlyQuery } from '/Users/montaser/projects/corex-customers/tajwal-qa-work/wt-oc-s2/tools/e2e/sql.js'
import { HarnessError, ProductError } from '/Users/montaser/projects/corex-customers/tajwal-qa-work/wt-oc-s2/tools/e2e/errors.js'
import { loginAs } from '/Users/montaser/projects/corex-customers/tajwal-qa-work/wt-oc-s2/tools/e2e/auth.js'
import { normalizeT2WorkerText } from '/Users/montaser/projects/corex-customers/tajwal-qa-work/wt-oc-s2/tools/e2e/actions/t1.js'
import * as t2 from '/Users/montaser/projects/corex-customers/tajwal-qa-work/wt-oc-s2/tools/e2e/actions/t2.js'
import * as t16 from '/Users/montaser/projects/corex-customers/tajwal-qa-work/wt-oc-s2/tools/e2e/actions/t16.js'
import * as c1 from '/Users/montaser/projects/corex-customers/tajwal-qa-work/wt-oc-s2/tools/e2e/actions/c1.js'

const config = loadConfig()
if (config.expectedDb !== 'tajwal_qa_oc_s2') throw new HarnessError('DATABASE', 'S2 step 4b requires tajwal_qa_oc_s2.')
const date = '2026-07-29'
const site = 'الفوسفات — الشيدية'
const department = 'الفوسفات'
const client = 'شركة مناجم الفوسفات الأردنية'
const key = { date, site, department, client }
const run01 = '/Users/montaser/projects/corex-customers/tajwal/qa/coverage/2026-07/phosphate/runs/2026-10-04-run-01'
const cohort = `${run01}/calc/ui-cohort.json`
const inventory = '/Users/montaser/projects/corex-customers/tajwal/docs/self-learning/cohorts/phosphate-2026-07/inventory.yaml'
const ruby = "require 'json';require 'yaml';c=JSON.parse(File.read(ARGV[0]));e=YAML.load_file(ARGV[1])['employees'];puts JSON.generate(c['employees'].map{|x|y=e.find{|r|r['row']==x['salary_row']||r['dowam_sheet_row']==x['salary_row']};[x['alias'],y['name']]} .to_h)"
const names = JSON.parse(execFileSync('ruby', ['-e', ruby, cohort, inventory], { encoding: 'utf8' })) as Record<string, string>
function ammanClock(instant: string): string {
  const parts = new Intl.DateTimeFormat('en-GB', { timeZone: 'Asia/Amman', hour: '2-digit', minute: '2-digit', hourCycle: 'h23' }).formatToParts(new Date(instant))
  const values = Object.fromEntries(parts.map((part) => [part.type, part.value]))
  return `${values.hour}:${values.minute}`
}
const smoke = JSON.parse(readFileSync(path.join(config.runDir, 'data/action-smoke-t16-returned-segment-edit.json'), 'utf8')) as {
  alias: string; date: string; beforeClock?: string; expectedClock: string; reasonCode: string; persisted?: boolean
  verdict?: string; class?: string; status?: number | null; code?: string
}
if (smoke.alias !== 'E12' || smoke.date !== date || (smoke.persisted !== true && (smoke.class !== 'product' || smoke.status !== 409 || smoke.code !== 'DeviceSegmentExists'))) {
  throw new HarnessError('CONFIGURATION', 'The T-16 E12 smoke must either pass or record the expected device-origin refusal before finalization.')
}
const editPassed = smoke.persisted === true
const expectedCellClock = editPassed ? smoke.expectedClock : smoke.beforeClock
if (!expectedCellClock) throw new HarnessError('CONFIGURATION', 'The T-16 smoke did not record the cell clock to verify after return.')
const worker = names[smoke.alias]
if (!worker) throw new HarnessError('CONFIGURATION', 'The smoke alias has no cohort worker mapping.')
const out: Record<string, unknown> = {
  buildCommit: execFileSync('git', ['rev-parse', 'HEAD'], { cwd: config.worktree, encoding: 'utf8' }).trim(),
  database: config.expectedDb, date, actors: ['U-133/hr-reviewer', 'U-171b/client-representative', 'U-121/preparer'],
  returnedCellAlias: smoke.alias, attemptedClock: smoke.expectedClock, editPassed,
}
const browser = await launchBrowser(config)
const hrContext = await createContext(browser, { config, userId: 'U-133' })
const clientContext = await createContext(browser, { config, userId: 'U-171b' })
const prepContext = await createContext(browser, { config, userId: 'U-121' })
try {
  const hr = await loginAs(hrContext, 'U-133', config)
  const staffPassword = process.env.SEED_DEFAULT_PASSWORD
  const invitedPassword = process.env.TAJWAL_QA_INVITED_PASSWORD
  if (!staffPassword || !invitedPassword) throw new HarnessError('CONFIGURATION', 'Both staff and invited QA passwords must be loaded from their designated private sources.')
  process.env.SEED_DEFAULT_PASSWORD = invitedPassword
  let external: Awaited<ReturnType<typeof loginAs>>
  try { external = await loginAs(clientContext, 'U-171b', config, 'external') }
  finally { process.env.SEED_DEFAULT_PASSWORD = staffPassword }
  const prep = await loginAs(prepContext, 'U-121', config)

  const current = await t16.readReturnedSegments(hr, { ...key, worker }, { config })
  const returnedCellClock = current.segments.find((segment) => segment.in_at === expectedCellClock)
  if (!returnedCellClock) throw new HarnessError('UI_FEEDBACK_MISMATCH', `T-16 did not read back the expected returned-cell clock ${expectedCellClock}.`)
  const changes = await t16.readChanges(hr, key, { config })
  const recordKey = current.recordKey.replaceAll("'", "''")
  const segmentSql = `SELECT COALESCE(json_agg(json_build_object(
      'in_at', to_char(pp.in_at AT TIME ZONE 'Asia/Amman', 'HH24:MI'),
      'out_at', to_char(pp.out_at AT TIME ZONE 'Asia/Amman', 'HH24:MI'),
      'crosses_midnight', pp.crosses_midnight,
      'origin', pp.origin
    ) ORDER BY pp.in_at), '[]'::json)::text
    FROM attendance_record ar
    JOIN punch_pair pp ON pp.person_id=ar.person_id
      AND pp.employment_contract_id=ar.employment_contract_id AND pp.entry_date=ar.entry_date
    WHERE ar.id='${recordKey}' AND pp.superseded_by_pair_id IS NULL`
  const segmentReadback = JSON.parse(readonlyQuery(segmentSql, { name: 'oc-s2-step3-edited-segments', config }).result) as Array<{
    in_at: string; out_at: string; crosses_midnight: boolean; origin: string
  }>
  if (segmentReadback.length === 0 || (editPassed && !segmentReadback.some((segment) => segment.in_at === expectedCellClock))) {
    throw new HarnessError('UI_FEEDBACK_MISMATCH', 'The persisted punch_pair segment set did not match the T-16 editor readback.')
  }
  const auditSql = `SELECT json_build_object(
      'actorRole', ae.actor_role,
      'action', ae.action,
      'reasonCode', rc.code,
      'note', ae.reason,
      'afterVersion', ae.after->>'version',
      'addedSegmentCount', jsonb_array_length(COALESCE(ae.after->'segments', '[]'::jsonb)),
      'supersededSegmentCount', jsonb_array_length(COALESCE(ae.after->'superseded_segments', '[]'::jsonb)),
      'at', ae.at
    )::text
    FROM audit_event ae
    LEFT JOIN reason_code rc ON rc.id=ae.reason_code_id
    WHERE ae.entity_type='attendance_record' AND ae.entity_id='${recordKey}'
      AND ae.actor_id=(SELECT id FROM user_account WHERE login='U-133') AND ae.action='update'
    ORDER BY ae.at DESC LIMIT 1`
  const auditRaw = readonlyQuery(auditSql, { name: 'oc-s2-step3-returned-edit-audit', config }).result.trim()
  const auditReadback = auditRaw ? JSON.parse(auditRaw) as {
    actorRole: string; action: string; reasonCode: string; note: string; afterVersion: string
    addedSegmentCount: number; supersededSegmentCount: number; at: string
  } : null
  if (editPassed && (!auditReadback || auditReadback.action !== 'update' || auditReadback.reasonCode !== smoke.reasonCode || !auditReadback.note)) {
    throw new HarnessError('UI_FEEDBACK_MISMATCH', 'The returned-cell audit event did not retain U-133, the selected correction reason and the note.')
  }
  if (!editPassed && auditReadback) throw new HarnessError('UI_FEEDBACK_MISMATCH', 'A refused T-16 device-segment write unexpectedly created an attendance-record edit audit event.')
  out.step3 = {
    verdict: editPassed ? 'PASS' : 'FAIL', class: editPassed ? 'harness/expectation-refutation' : 'product', actor: 'U-133/hr-reviewer', editor: 'T-16',
    alias: smoke.alias, segmentCount: segmentReadback.length, beforeClock: smoke.beforeClock ?? null,
    attemptedClock: smoke.expectedClock, persistedClock: expectedCellClock, editControlShown: true,
    refusal: editPassed ? null : { status: smoke.status, code: smoke.code, rootCause: 'T-16 offered an edit for a device-origin segment; the API protects device evidence and directs the correction to T-6.' },
    databaseSegments: segmentReadback, t16ChangeEntries: changes.changes.length, auditReadback,
  }

  const resubmitted = await t16.resubmit(hr, { ...key, route: ['ممثل العميل'] }, { config })
  if (resubmitted.status < 200 || resubmitted.status >= 300) throw new ProductError('API_NON_2XX', `U-133 T-16 resubmission returned HTTP ${resubmitted.status}.`, { status: resubmitted.status })
  const clientBefore = await c1.readClientSheets(external, { date, department }, { config })
  const approvable = clientBefore.rows.filter((row) => row.text.includes('29/07/2026') && row.hasApprove)
  if (approvable.length !== 1) throw new HarnessError('SELECTOR_NOT_FOUND', `Expected one approvable July 29 C-1 sheet; found ${approvable.length}.`)
  const finalApproval = await c1.approveSheet(external, { date, department, route: 'final' }, { config })
  const clientAfter = await c1.readClientSheets(external, { date, department }, { config })
  const finalRow = clientAfter.rows.find((row) => row.text.includes('29/07/2026'))
  if (!finalRow || finalRow.hasApprove || finalRow.hasReject) throw new HarnessError('UI_FEEDBACK_MISMATCH', 'C-1 did not read back a final sheet with decision controls hidden.')
  await external.screenshot({ path: path.join(config.runDir, 'screenshots/s2-step4b-client-final.png'), fullPage: false })

  const cell = await t2.readDailySheetGridCell(prep, { date, site, department, worker }, { config })
  const finalClockPresent = cell.segments.some((segment) => segment.in_at && ammanClock(segment.in_at) === expectedCellClock)
  if (!cell.recordPresent || !cell.locked || !cell.segments.length || (editPassed && !finalClockPresent)) {
    throw new HarnessError('UI_FEEDBACK_MISMATCH', 'The returned E12 segment did not read back locked in T-2 after client-final approval.')
  }
  const rowCount = await prep.getByTestId('t2-row').count()
  const masks = Array.from({ length: rowCount }, (_, rowIndex) => [
    prep.getByTestId('t2-row').nth(rowIndex).locator('td:nth-child(2)'),
    prep.getByTestId('t2-row').nth(rowIndex).locator('td:nth-child(3)'),
  ]).flat()
  await prep.screenshot({ path: path.join(config.runDir, 'screenshots/s2-step4b-t2-final-lock.png'), fullPage: false, mask: masks })

  // One direct write only: the returned E12 cell must be immutable after the client-final decision.
  const immutable = await t2.assertDailySheetImmutable(prep, { date, site, department, worker }, { config })
  if (immutable.status !== 409 || immutable.code !== 'DailySheetImmutable') {
    throw new ProductError('UI_FEEDBACK_MISMATCH', 'The returned E12 cell did not return 409 DailySheetImmutable after client-final approval.', { status: immutable.status, payload: immutable })
  }
  out.step4 = {
    verdict: editPassed ? 'PASS' : 'PARTIAL', class: editPassed ? 'pass' : 'product-prerequisite-not-met',
    resubmitStatus: resubmitted.status, clientFinalStatus: finalApproval.status,
    clientFinalControlsHidden: true, lockedCell: true, editedCell: editPassed,
    verifiedCellClock: expectedCellClock,
    immutableProbe: { actor: 'U-121/preparer', status: immutable.status, code: immutable.code, segmentCount: immutable.segmentCount, editedCell: editPassed },
  }
  out.verdict = editPassed ? 'PASS' : 'PARTIAL_PRODUCT_STEP3_EDIT_REFUSED'
} catch (error) {
  const candidate = error as { kind?: unknown; name?: unknown }
  out.verdict = 'FAIL'
  out.failure = {
    class: error instanceof HarnessError ? 'harness' : error instanceof ProductError ? 'product' : 'uncertain',
    kind: typeof candidate.kind === 'string' ? candidate.kind : typeof candidate.name === 'string' ? candidate.name : 'Error',
    rootCause: error instanceof Error ? error.message : 'Unknown error.',
  }
  throw error
} finally {
  mkdirSync(path.join(config.runDir, 'data'), { recursive: true, mode: 0o700 })
  writeFileSync(path.join(config.runDir, 'data/s2-step4b-finalize-probe.json'), `${JSON.stringify(out, null, 2)}\n`, { mode: 0o600 })
  await closeContext(hrContext)
  await closeContext(clientContext)
  await closeContext(prepContext)
  await browser.close()
  process.stdout.write(`${JSON.stringify(out)}\n`)
}
