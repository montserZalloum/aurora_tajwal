import { execFileSync } from 'node:child_process'
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import path from 'node:path'
import { closeContext, createContext, launchBrowser } from '/Users/montaser/projects/corex-customers/tajwal-qa-work/wt-oc-s2/tools/e2e/browser.js'
import { loadConfig } from '/Users/montaser/projects/corex-customers/tajwal-qa-work/wt-oc-s2/tools/e2e/config.js'
import { readonlyQuery } from '/Users/montaser/projects/corex-customers/tajwal-qa-work/wt-oc-s2/tools/e2e/sql.js'
import { HarnessError, ProductError } from '/Users/montaser/projects/corex-customers/tajwal-qa-work/wt-oc-s2/tools/e2e/errors.js'
import { loginAs } from '/Users/montaser/projects/corex-customers/tajwal-qa-work/wt-oc-s2/tools/e2e/auth.js'
import * as t2 from '/Users/montaser/projects/corex-customers/tajwal-qa-work/wt-oc-s2/tools/e2e/actions/t2.js'
import * as t16 from '/Users/montaser/projects/corex-customers/tajwal-qa-work/wt-oc-s2/tools/e2e/actions/t16.js'
import * as c1 from '/Users/montaser/projects/corex-customers/tajwal-qa-work/wt-oc-s2/tools/e2e/actions/c1.js'

const config = loadConfig()
if (config.expectedDb !== 'tajwal_qa_oc_s2') throw new HarnessError('DATABASE', 'S2 step 4c requires tajwal_qa_oc_s2.')
const date = '2026-07-29'
const site = 'الفوسفات — الشيدية'
const department = 'الفوسفات'
const client = 'شركة مناجم الفوسفات الأردنية'
const key = { date, site, department, client }
const run01 = '/Users/montaser/projects/corex-customers/tajwal/qa/coverage/2026-07/phosphate/runs/2026-10-04-run-01'
const cohort = `${run01}/calc/ui-cohort.json`
const inventory = '/Users/montaser/projects/corex-customers/tajwal/docs/self-learning/cohorts/phosphate-2026-07/inventory.yaml'
const ruby = "require 'json';require 'yaml';c=JSON.parse(File.read(ARGV[0]));e=YAML.load_file(ARGV[1])['employees'];x=c['employees'].find{|v|v['alias']==ARGV[2]};raise 'alias absent' unless x;y=e.find{|r|r['row']==x['salary_row']||r['dowam_sheet_row']==x['salary_row']};raise 'inventory row absent' unless y;puts y['name']"
const smoke = JSON.parse(readFileSync(path.join(config.runDir, 'data/action-smoke-t16-returned-segment-edit.json'), 'utf8')) as {
  alias: string; date: string; status: number; mode: string; persisted: boolean; deviceEvidenceUnchanged: boolean
  expectedTypedSegments: Array<{ in_at: string; out_at: string }>; reasonCode: string; supersededTypedSegmentCount: number
}
const selection = JSON.parse(readFileSync(path.join(config.runDir, 'data/s2-target-selection.json'), 'utf8')) as {
  target: { alias: string; typedPlan: { in_at: string; out_at: string } | null; deviceSegmentsBefore: Array<{ origin: string; in_at: string; out_at: string; crosses_midnight: boolean; duration_seconds: number }> }
}
if (smoke.alias !== 'E12' || smoke.date !== date || smoke.status !== 200 || smoke.persisted !== true ||
    smoke.deviceEvidenceUnchanged !== true || smoke.mode !== 'add-mixed-origin-typed-segment' ||
    selection.target.alias !== smoke.alias || selection.target.typedPlan?.in_at !== '19:00' || selection.target.typedPlan?.out_at !== '20:00') {
  throw new HarnessError('CONFIGURATION', 'The final S2 replay requires the permitted E12 mixed-origin edit smoke to pass on the preselected 19:00–20:00 target.')
}
const worker = execFileSync('ruby', ['-e', ruby, cohort, inventory, smoke.alias], { encoding: 'utf8' }).trim()
const out: Record<string, unknown> = {
  buildCommit: execFileSync('git', ['rev-parse', 'HEAD'], { cwd: config.worktree, encoding: 'utf8' }).trim(),
  database: config.expectedDb, date, actors: ['U-133/hr-reviewer', 'U-171b/client-representative', 'U-121/preparer'],
  target: { alias: smoke.alias, typedInterval: selection.target.typedPlan, selectedBeforeRouting: true },
  step3Readback: null, stages: [],
}

function safeSqlText(value: string): string { return value.replaceAll("'", "''") }

function jsonRead<T>(sql: string, name: string): T {
  const raw = readonlyQuery(sql, { name, config }).result.trim()
  if (!raw) throw new HarnessError('CONFIGURATION', `The read-only ${name} query returned no rows.`)
  return JSON.parse(raw) as T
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

  const returned = await t16.readReturnedSegments(hr, { ...key, worker }, { config })
  const returnedHasTarget = returned.segments.some((segment) => segment.in_at === '19:00' && segment.out_at === '20:00')
  if (returned.segments.length === 0) throw new HarnessError('SELECTOR_NOT_FOUND', 'T-16 returned no segment rows for the edited worker.')
  out.t16EditorReadback = {
    expectedAmmanInterval: { in_at: '19:00', out_at: '20:00' },
    editorSegments: returned.segments,
    exactClockMatch: returnedHasTarget,
  }

  const recordId = safeSqlText(returned.recordKey)
  type SegmentRow = { origin: string; in_at: string; out_at: string; crosses_midnight: boolean; duration_seconds: number; effective: boolean; superseded_by: string | null }
  const segments = jsonRead<SegmentRow[]>(`SELECT COALESCE(json_agg(json_build_object(
      'origin', pp.origin,
      'in_at', to_char(pp.in_at AT TIME ZONE 'Asia/Amman', 'HH24:MI'),
      'out_at', to_char(pp.out_at AT TIME ZONE 'Asia/Amman', 'HH24:MI'),
      'crosses_midnight', pp.crosses_midnight,
      'duration_seconds', pp.duration_seconds,
      'effective', pp.superseded_by_pair_id IS NULL,
      'superseded_by', pp.superseded_by_pair_id
    ) ORDER BY pp.in_at, pp.created_at), '[]'::json)::text
    FROM attendance_record ar
    JOIN punch_pair pp ON pp.person_id=ar.person_id
      AND pp.employment_contract_id=ar.employment_contract_id AND pp.entry_date=ar.entry_date
    WHERE ar.id='${recordId}' AND pp.entry_date=DATE '2026-07-29'`, 'oc-s2-step3-segments-and-history')
  const active = segments.filter((segment) => segment.effective)
  const typedActive = active.filter((segment) => segment.origin === 'supervisor_typed' || segment.origin === 'roster_suggestion_accepted')
  const supersededTyped = segments.filter((segment) => !segment.effective && (segment.origin === 'supervisor_typed' || segment.origin === 'roster_suggestion_accepted'))
  const deviceActive = active.filter((segment) => segment.origin === 'device' || segment.origin === 'device_repaired')
  const deviceBefore = selection.target.deviceSegmentsBefore
  const deviceUnchanged = JSON.stringify(deviceActive.map(({ origin, in_at, out_at, crosses_midnight, duration_seconds }) => ({ origin, in_at, out_at, crosses_midnight, duration_seconds }))) ===
    JSON.stringify(deviceBefore.map(({ origin, in_at, out_at, crosses_midnight, duration_seconds }) => ({ origin, in_at, out_at, crosses_midnight, duration_seconds })))
  if (typedActive.length !== 1 || typedActive[0]!.origin !== 'supervisor_typed' || typedActive[0]!.in_at !== '19:00' || typedActive[0]!.out_at !== '20:00' ||
      !deviceUnchanged || supersededTyped.length !== smoke.supersededTypedSegmentCount) {
    throw new HarnessError('UI_FEEDBACK_MISMATCH', 'The SQL segment history does not match the permitted typed mixed-origin correction and untouched device evidence.')
  }

  const hours = jsonRead<{ payableSeconds: number; deviceSeconds: number }>(`SELECT json_build_object(
      'payableSeconds', ar.payable_seconds,
      'deviceSeconds', ar.device_seconds
    )::text
    FROM attendance_record ar WHERE ar.id='${recordId}'`, 'oc-s2-step3-hours')
  const auditRaw = readonlyQuery(`SELECT json_build_object(
      'actorLogin', ua.login,
      'actorRole', ae.actor_role,
      'action', ae.action,
      'reasonCode', rc.code,
      'note', ae.reason,
      'addedSegmentCount', jsonb_array_length(COALESCE(ae.after->'segments', '[]'::jsonb)),
      'supersededSegmentCount', jsonb_array_length(COALESCE(ae.after->'superseded_segments', '[]'::jsonb)),
      'payableSeconds', (ae.after->>'payable_seconds')::integer,
      'at', ae.at
    )::text
    FROM audit_event ae
    JOIN user_account ua ON ua.id=ae.actor_id
    LEFT JOIN reason_code rc ON rc.id=ae.reason_code_id
    WHERE ae.entity_type='attendance_record' AND ae.entity_id='${recordId}'
      AND ua.login='U-133' AND ae.action='update'
    ORDER BY ae.at DESC LIMIT 1`, { name: 'oc-s2-step3-returned-edit-audit', config }).result.trim()
  const audit = auditRaw ? JSON.parse(auditRaw) as {
    actorLogin: string; actorRole: string; action: string; reasonCode: string; note: string
    addedSegmentCount: number; supersededSegmentCount: number; payableSeconds: number; at: string
  } : null
  if (!audit || audit.actorLogin !== 'U-133' || audit.action !== 'update' || audit.reasonCode !== smoke.reasonCode ||
      audit.addedSegmentCount !== 1 || audit.supersededSegmentCount !== supersededTyped.length || audit.payableSeconds !== hours.payableSeconds) {
    throw new HarnessError('UI_FEEDBACK_MISMATCH', 'The returned edit audit row did not match U-133, RC-01, the added segment, and the payable-hours readback.')
  }
  out.step3Readback = {
    verdict: 'PASS', class: 'pass', actor: 'U-133/hr-reviewer', station: 'T-16 returned internal holder',
    alias: smoke.alias, t16EditorContainsTypedSegment: returnedHasTarget,
    segments: active.map(({ origin, in_at, out_at, crosses_midnight, duration_seconds }) => ({ origin, in_at, out_at, crosses_midnight, duration_seconds })),
    supersededTypedSegments: supersededTyped.map(({ origin, in_at, out_at }) => ({ origin, in_at, out_at })),
    deviceEvidenceUnchanged: deviceUnchanged,
    hours: { payableSeconds: hours.payableSeconds, payableHours: hours.payableSeconds / 3600, deviceSecondsRollup: hours.deviceSeconds },
    audit,
  }
  if (!returnedHasTarget) {
    out.productFinding = {
      class: 'product', severity: 'medium', title: 'T-16 returned editor displays UTC clocks as Amman clocks',
      expected: 'The returned correction editor should show the typed segment as 19:00–20:00 in Asia/Amman.',
      actual: 'The T-16 editor readback showed a clock shifted three hours earlier, while SQL confirmed the stored interval is 19:00–20:00 Asia/Amman.',
      role: 'U-133/hr-reviewer',
      rootCause: 'The workflow API serializes effective segment instants with toISOString() (UTC Z), while the T-16 clock formatter slices the ISO hour/minute and assumes an Asia/Amman +03:00 offset.',
      screenshot: 'screenshots/s2-t16-returned-mixed-origin-after-edit.png',
    }
  }

  const resubmitted = await t16.resubmit(hr, { ...key, route: ['ممثل العميل'] }, { config })
  if (resubmitted.status < 200 || resubmitted.status >= 300) throw new ProductError('API_NON_2XX', `U-133 T-16 resubmission returned HTTP ${resubmitted.status}.`, { status: resubmitted.status })
  const clientBefore = await c1.readClientSheets(external, { date, department }, { config })
  const approvable = clientBefore.rows.filter((row) => row.text.includes('29/07/2026') && row.hasApprove)
  if (approvable.length !== 1) throw new HarnessError('SELECTOR_NOT_FOUND', `Expected one approvable July 29 C-1 sheet after resubmission; found ${approvable.length}.`)
  const finalApproval = await c1.approveSheet(external, { date, department, route: 'final' }, { config })
  const clientAfter = await c1.readClientSheets(external, { date, department }, { config })
  const finalRow = clientAfter.rows.find((row) => row.text.includes('29/07/2026'))
  const finalControlsHidden = Boolean(finalRow && !finalRow.hasApprove && !finalRow.hasReject)
  if (!finalRow || !finalControlsHidden) throw new HarnessError('UI_FEEDBACK_MISMATCH', 'C-1 did not read back a final sheet with decision controls hidden.')
  await external.screenshot({ path: path.join(config.runDir, 'screenshots/s2-step4c-client-final.png'), fullPage: false })

  const cell = await t2.readDailySheetGridCell(prep, { date, site, department, worker }, { config })
  const editedSegmentVisible = cell.segments.some((segment) => segment.in_at && new Intl.DateTimeFormat('en-GB', {
    timeZone: 'Asia/Amman', hour: '2-digit', minute: '2-digit', hourCycle: 'h23',
  }).format(new Date(segment.in_at)) === '19:00' && segment.out_at && new Intl.DateTimeFormat('en-GB', {
    timeZone: 'Asia/Amman', hour: '2-digit', minute: '2-digit', hourCycle: 'h23',
  }).format(new Date(segment.out_at)) === '20:00')
  if (!cell.recordPresent || !cell.locked || !editedSegmentVisible) {
    throw new HarnessError('UI_FEEDBACK_MISMATCH', 'T-2 did not read the edited 19:00–20:00 segment back locked after C-1 client-final approval.')
  }
  const rowCount = await prep.getByTestId('t2-row').count()
  const masks = Array.from({ length: rowCount }, (_, rowIndex) => [
    prep.getByTestId('t2-row').nth(rowIndex).locator('td:nth-child(2)'),
    prep.getByTestId('t2-row').nth(rowIndex).locator('td:nth-child(3)'),
  ]).flat()
  await prep.screenshot({ path: path.join(config.runDir, 'screenshots/s2-step4c-t2-final-lock.png'), fullPage: false, mask: masks })

  // The single post-final write probe targets the edited E12 day and must be refused as immutable.
  const immutable = await t2.assertDailySheetImmutable(prep, { date, site, department, worker }, { config })
  if (immutable.status !== 409 || immutable.code !== 'DailySheetImmutable') {
    throw new ProductError('UI_FEEDBACK_MISMATCH', `The edited E12 cell returned HTTP ${immutable.status} ${immutable.code}; expected 409 DailySheetImmutable.`, { status: immutable.status, payload: immutable })
  }
  out.stages = [
    { stage: 'U-133-HR-resubmits-to-client', status: resubmitted.status },
    { stage: 'U-171b-client-final', status: finalApproval.status },
  ]
  out.step4 = {
    verdict: 'PASS', class: 'pass', clientFinalControlsHidden: finalControlsHidden,
    lockedEditedCell: { alias: smoke.alias, recordPresent: cell.recordPresent, locked: cell.locked, editedSegmentVisible, hours: cell.hours, segmentCount: cell.segmentCount },
    immutableProbe: { actor: 'U-121/preparer', status: immutable.status, code: immutable.code, segmentCount: immutable.segmentCount, editedCell: true },
  }
  out.verdict = 'PASS'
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
  writeFileSync(path.join(config.runDir, 'data/s2-step4c-finalize-probe.json'), `${JSON.stringify(out, null, 2)}\n`, { mode: 0o600 })
  await closeContext(hrContext)
  await closeContext(clientContext)
  await closeContext(prepContext)
  await browser.close()
  process.stdout.write(`${JSON.stringify(out)}\n`)
}
