import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import path from 'node:path'
import { closeContext, createContext, launchBrowser } from '../browser.js'
import { loadConfig } from '../config.js'
import { HarnessError, ProductError } from '../errors.js'
import { loginAs } from '../auth.js'
import { readonlyQuery } from '../sql.js'
import * as p1 from './p1.js'
import * as p2 from './p2.js'
import * as p3 from './p3.js'
import * as p4 from './p4.js'
import * as p7 from './p7.js'
import * as p10 from './p10.js'
import * as p11 from './p11.js'
import * as r7 from './r7.js'
import * as e2 from './e2.js'
import * as e3 from './e3.js'
import * as e7 from './e7.js'
import * as e8 from './e8.js'
import * as r1 from './r1.js'
import * as r2 from './r2.js'
import * as r5 from './r5.js'
import * as p12 from './p12.js'
import * as t6 from './t6.js'
import * as t5 from './t5.js'
import * as a10 from './a10.js'
import * as a9 from './a9.js'
import * as a8 from './a8.js'
import * as a11 from './a11.js'
import * as a1 from './a1.js'
import * as a2 from './a2.js'
import * as a3 from './a3.js'
import * as a4 from './a4.js'
import * as a5 from './a5.js'
import * as a6 from './a6.js'
import * as a7 from './a7.js'
import * as a12 from './a12.js'
import * as a13 from './a13.js'
import * as a18 from './a18.js'
import * as a15 from './a15.js'
import * as a17 from './a17.js'
import * as a21 from './a21.js'
import * as a16 from './a16.js'
import * as b3 from './b3.js'
import * as b2 from './b2.js'
import * as b4 from './b4.js'
import * as e1 from './e1.js'
import * as t10 from './t10.js'
import * as t11 from './t11.js'
import * as t7 from './t7.js'
import * as t2 from './t2.js'
import * as t1 from './t1.js'
import * as t3 from './t3.js'
import * as c1 from './c1.js'

const onlyAt = process.argv.indexOf('--only')
const only = onlyAt >= 0 ? process.argv[onlyAt + 1] : undefined

if (only === 'month-picker-ready') {
  const { runMonthPickerReadySmoke } = await import('./smoke-month-picker-ready.js')
  await runMonthPickerReadySmoke()
  process.exit(0)
}

if (only === 'roster-feature') {
  const { runRosterFeatureActionsSmoke } = await import('./smoke-roster-feature.js')
  await runRosterFeatureActionsSmoke()
  process.exit(0)
}

if (only === 's1') {
  const { runS1LeaveBalancesSmoke } = await import('./smoke-s1-leave-balances.js')
  await runS1LeaveBalancesSmoke()
  process.exit(0)
}

if (only === 'p5-leave-correction-actions') {
  const { runP5LeaveCorrectionActionsSmoke } = await import('./smoke-p5-leave-correction-actions.js')
  await runP5LeaveCorrectionActionsSmoke()
  process.exit(0)
}

if (only === 'classification-run') {
  const { runClassificationRunSmoke } = await import('./smoke-classification-run.js')
  await runClassificationRunSmoke()
  process.exit(0)
}

if (only === 'p2-read-runs') {
  const { runP2ReadRunsSmoke } = await import('./smoke-p2-read-runs.js')
  await runP2ReadRunsSmoke()
  process.exit(0)
}

if (only === 'g82-payroll-readers') {
  const { runG82PayrollReadersSmoke } = await import('./smoke-g82-payroll-readers.js')
  await runG82PayrollReadersSmoke()
  process.exit(0)
}

if (only === 'g82-transmitted-difference-link') {
  const { runG82TransmittedDifferenceLinkSmoke } = await import('./smoke-g82-transmitted-difference-link.js')
  await runG82TransmittedDifferenceLinkSmoke()
  process.exit(0)
}

if (only === 'p2-recompute-allowance') {
  const { runP2RecomputeAllowanceSmoke } = await import('./smoke-p2-recompute-allowance.js')
  await runP2RecomputeAllowanceSmoke()
  process.exit(0)
}

if (only === 'pay-cycle-actions') {
  const { runPayCycleActionsSmoke } = await import('./smoke-pay-cycle-actions.js')
  await runPayCycleActionsSmoke()
  process.exit(0)
}

if (only === 't2-read-empty') {
  const { runT2ReadEmptySmoke } = await import('./smoke-t2-read-empty.js')
  await runT2ReadEmptySmoke()
  process.exit(0)
}

// This smoke uses only a synthetic local DOM fixture, so it can run without starting an API/app.
if (only === 't16-device-guidance') {
  const { runT16DeviceGuidanceSmoke } = await import('./smoke-t16-device-guidance.js')
  await runT16DeviceGuidanceSmoke()
  process.exit(0)
}

if (only === 'p9-free-date-cycle') {
  const { runP9FreeDateCycleSmoke } = await import('./smoke-p9-free-date-cycle.js')
  await runP9FreeDateCycleSmoke()
  process.exit(0)
}

if (only === 'p9-advance-window-options') {
  const { runP9AdvanceWindowOptionsSmoke } = await import('./smoke-p9-advance-window-options.js')
  await runP9AdvanceWindowOptionsSmoke()
  process.exit(0)
}

if (only === 'p6-recovery-history') {
  const { runP6RecoveryHistorySmoke } = await import('./smoke-p6-recovery-history.js')
  await runP6RecoveryHistorySmoke()
  process.exit(0)
}

if (only === 'p6-reconciliation') {
  const { runP6ReconciliationSmoke } = await import('./smoke-p6-reconciliation.js')
  await runP6ReconciliationSmoke()
  process.exit(0)
}

if (only === 'shut0405-world-entry') {
  const { runShut0405WorldEntrySmoke } = await import('./smoke-shut0405-world-entry.js')
  await runShut0405WorldEntrySmoke()
  process.exit(0)
}

if (only === 't16-returned-segment-editor-shot') {
  const { runT16ReturnedSegmentEditorShotSmoke } = await import('./smoke-t16-returned-segment-editor-shot.js')
  await runT16ReturnedSegmentEditorShotSmoke()
  process.exit(0)
}

if (only === 'a9-fork-id') {
  const { runA9ForkIdSmoke } = await import('./smoke-a9-fork-id.js')
  await runA9ForkIdSmoke()
  process.exit(0)
}

if (only === 'c1-cross-client-scope') {
  const { runC1CrossClientScopeSmoke } = await import('./smoke-c1-cross-client-scope.js')
  await runC1CrossClientScopeSmoke()
  process.exit(0)
}

if (only === 'p4-delayed-lines') {
  const { runP4DelayedLinesSmoke } = await import('./smoke-p4-delayed-lines.js')
  await runP4DelayedLinesSmoke()
  process.exit(0)
}

if (only === 't6-complete-missing') {
  const { runT6CompleteMissingSmoke } = await import('./smoke-t6-complete-missing.js')
  await runT6CompleteMissingSmoke()
  process.exit(0)
}

if (only === 'c1-reuse-open-month') {
  const { runC1ReuseMonthSmoke } = await import('./smoke-c1-reuse-month.js')
  await runC1ReuseMonthSmoke()
  process.exit(0)
}

if (only === 'c1-completed-in-place') {
  const { runC1CompletedInPlaceSmoke } = await import('./smoke-c1-completed-in-place.js')
  await runC1CompletedInPlaceSmoke()
  process.exit(0)
}

if (only === 'e2-person-read') {
  const { runE2PersonReadSmoke } = await import('./smoke-e2-person-read.js')
  await runE2PersonReadSmoke()
  process.exit(0)
}

if (only === 'e2-display-name') {
  const { runE2DisplayNameSmoke } = await import('./smoke-e2-display-name.js')
  await runE2DisplayNameSmoke()
  process.exit(0)
}

if (only === 'e3-job-title-code-fallback') {
  const { runE3JobTitleCodeFallbackSmoke } = await import('./smoke-e3-job-title-code-fallback.js')
  await runE3JobTitleCodeFallbackSmoke()
  process.exit(0)
}

if (only === 'e3-device-work-code') {
  const { runE3DeviceWorkCodeSmoke } = await import('./smoke-e3-device-work-code.js')
  await runE3DeviceWorkCodeSmoke()
  process.exit(0)
}

if (only === 'e3-correct-device-work-code') {
  const { runE3CorrectDeviceWorkCodeSmoke } = await import('./smoke-e3-correct-device-work-code.js')
  await runE3CorrectDeviceWorkCodeSmoke()
  process.exit(0)
}

if (only === 'e3-device-work-code-history-read') {
  const { runE3DeviceWorkCodeHistoryReadSmoke } = await import('./smoke-e3-device-work-code-history-read.js')
  await runE3DeviceWorkCodeHistoryReadSmoke()
  process.exit(0)
}

if (only === 'a3-contract-picker-dom') {
  const { runA3ContractPickerDomSmoke } = await import('./smoke-a3-contract-picker-dom.js')
  await runA3ContractPickerDomSmoke()
  process.exit(0)
}

if (only === 'r5-pattern-period-fallback') {
  const { runR5PatternPeriodFallbackSmoke } = await import('./smoke-r5-pattern-period-fallback.js')
  await runR5PatternPeriodFallbackSmoke()
  process.exit(0)
}

if (only === 'e7-ocr-settlement') {
  const { runE7OcrSettlementSmoke } = await import('./smoke-e7-ocr-settlement.js')
  await runE7OcrSettlementSmoke()
  process.exit(0)
}

if (only === 'gx-b2-chain-readback') {
  const { runGxB2ChainReadbackSmoke } = await import('./smoke-gx-b2-chain-readback.js')
  await runGxB2ChainReadbackSmoke()
  process.exit(0)
}

if (only === 'a14-missing-reason') {
  const { runA14MissingReasonSmoke } = await import('./smoke-a14-missing-reason.js')
  await runA14MissingReasonSmoke()
  process.exit(0)
}

function requiredSmokeEnv(name: string, pattern?: RegExp): string {
  const value = process.env[name]?.trim()
  if (!value) throw new HarnessError('CONFIGURATION', `Set ${name} for this segment-action smoke.`)
  if (pattern && !pattern.test(value)) throw new HarnessError('CONFIGURATION', `${name} has an invalid smoke fixture value.`)
  return value
}

function useInvitedQaPassword(actorLogin: string): void {
  if (/^U-\d+$/.test(actorLogin)) return
  const passwordFile = process.env.TAJWAL_QA_INVITED_PASSWORD_FILE
  const password = process.env.TAJWAL_QA_INVITED_PASSWORD ?? (passwordFile ? readFileSync(passwordFile, 'utf8').trim() : '')
  if (password.length < 12) throw new HarnessError('CONFIGURATION', 'A private QA owner-role password is required for the segment-action smoke.')
  process.env.SEED_DEFAULT_PASSWORD = password
}

function segmentActionActor(): string {
  const configured = process.env.TAJWAL_E2E_SEGMENT_ACTION_ACTOR?.trim()
  if (!configured) return 'QA-R03-OT-AUTH'
  if (!/^[A-Za-z0-9_-]+$/.test(configured)) throw new HarnessError('CONFIGURATION', 'TAJWAL_E2E_SEGMENT_ACTION_ACTOR has an invalid login value.')
  return configured
}

const config = loadConfig()
if (!config.expectedDb?.startsWith('tajwal_qa_')) throw new HarnessError('CONFIGURATION', 'Action smoke requires a guarded tajwal_qa_* database.')
if (only === 'gd-sick-conflict-copy') {
  const { runGdSickConflictCopySmoke } = await import('./smoke-gd-sick-conflict-copy.js')
  await runGdSickConflictCopySmoke()
  process.exit(0)
}
if (only === 't1-adjust-hours') {
  const { runT1AdjustHoursSmoke } = await import('./smoke-t1-adjust-hours.js')
  await runT1AdjustHoursSmoke()
  process.exit(0)
}
const health = await fetch(`${config.appUrl}/api/health`)
if (!health.ok || health.headers.get('x-qa-upstream-port') !== String(config.apiPort)) throw new HarnessError('CONFIGURATION', 'QA app proxy is not connected to the configured API.')
if (only === 'p4-empty-halted') {
  const { runP4EmptyHaltedSmoke } = await import('./smoke-p4-empty-halted.js')
  await runP4EmptyHaltedSmoke()
  process.exit(0)
}
if (only === 'p7-adjustment') {
  const { runP7AdjustmentSmoke } = await import('./smoke-p7-adjustment.js')
  await runP7AdjustmentSmoke()
  process.exit(0)
}
if (only === 'a10-targeting') {
  const { runA10TargetingSmoke } = await import('./smoke-a10-targeting.js')
  await runA10TargetingSmoke()
  process.exit(0)
}
if (only === 'a9-fork') {
  await import('./smoke-a9-fork.js')
  process.exit(0)
}
if (only === 'p7-edit-adjustment') {
  const { runP7EditAdjustmentSmoke } = await import('./smoke-p7-edit-adjustment.js')
  await runP7EditAdjustmentSmoke()
  process.exit(0)
}
if (only === 'p7-same-actor-refusal') {
  const { runP7SameActorRefusalSmoke } = await import('./smoke-p7-direct-probes.js')
  await runP7SameActorRefusalSmoke()
  process.exit(0)
}
if (only === 'p7-post-close-refusal') {
  const { runP7PostCloseRefusalSmoke } = await import('./smoke-p7-direct-probes.js')
  await runP7PostCloseRefusalSmoke()
  process.exit(0)
}
if (only === 'e2-hire-date-read') {
  const { runE2HireDateReadSmoke } = await import('./smoke-e2-hire-date-read.js')
  await runE2HireDateReadSmoke()
  process.exit(0)
}
if (only === 'p2-existing-run-summary') {
  const { runP2ExistingRunSummarySmoke } = await import('./smoke-p2-existing-run-summary.js')
  await runP2ExistingRunSummarySmoke()
  process.exit(0)
}
if (only === 'p7-adjustment-action-state') {
  const { runP7AdjustmentActionStateSmoke } = await import('./smoke-p7-adjustment-action-state.js')
  await runP7AdjustmentActionStateSmoke()
  process.exit(0)
}
if (only === 'p3-version-ids') {
  const { runP3VersionIdsSmoke } = await import('./smoke-p3-version-ids.js')
  await runP3VersionIdsSmoke()
  process.exit(0)
}
if (only === 'p12-assembly') {
  const { runP12AssemblySmoke } = await import('./smoke-p12-assembly.js')
  await runP12AssemblySmoke()
  process.exit(0)
}
if (only === 'p2-concurrent-starts') {
  const { runP2ConcurrentStartsSmoke } = await import('./smoke-p2-concurrent-starts.js')
  await runP2ConcurrentStartsSmoke()
  process.exit(0)
}
if (only === 'p8-wage-bounds') {
  const { runP8WageBoundsSmoke } = await import('./smoke-p8.js')
  await runP8WageBoundsSmoke(config)
  process.exit(0)
}
if (only === 'c1-duplicate-department-id') {
  const { runC1DuplicateDepartmentIdSmoke } = await import('./smoke-c1-duplicate-department-id.js')
  await runC1DuplicateDepartmentIdSmoke(config)
  process.exit(0)
}
if (only === 'r5-exact-pattern') {
  const { runR5ExactPatternSmoke } = await import('./smoke-r5-exact-pattern.js')
  await runR5ExactPatternSmoke(config)
  process.exit(0)
}
if (only === 'a11-site-id') {
  const { runA11SiteIdSmoke } = await import('./smoke-a11-site-id.js')
  await runA11SiteIdSmoke(config)
  process.exit(0)
}
if (only === 'e4-manual-identifier') {
  const { runE4ManualIdentifierSmoke } = await import('./smoke-e4-manual-identifier.js')
  await runE4ManualIdentifierSmoke(config)
  process.exit(0)
}
if (only === 't7-attribution-assignment') {
  const { runT7AttributionAssignmentSmoke } = await import('./smoke-t7-attribution-assignment.js')
  await runT7AttributionAssignmentSmoke(config)
  process.exit(0)
}
const approvalRoutingTokens = new Set(['a1', 'a2', 'a13', 'a14', 'n1', 't2', 't2-manual', 't2-u4-refusal', 't2-route-probe', 't16', 'c1', 'p11', 'p2', 'b1', 'b2', 't8'])
const fixRetestActionTokens = new Set(['a7-read', 'e9-read', 'e9-installment-schedule', 'p5-read', 'e3-allowances-read', 'p12-readiness', 't2-readiness-links', 't2-grid-cell', 't2-immutable', 't2-manual-immutable', 't16-inbox-read', 'e4-map-scope', 'e4-map-raw-badge', 'e4-map-badge', 't7-queue-overview', 't7-paired-fails-closed', 't7-deep-link', 't7-midnight-detail', 't7-filtered-row-deep-link', 't7-pending-detail-waiter'])
const ocS2ActionTokens = new Set(['t2-out-of-roster', 't16-returned-segment-edit'])
if (only && ocS2ActionTokens.has(only)) {
  const { runOcS2ActionSmoke } = await import('./smoke-oc-s2.js')
  await runOcS2ActionSmoke(only as 't2-out-of-roster' | 't16-returned-segment-edit')
  process.exit(0)
}
if (only === 'b2-cancel-draft') {
  const { runB2CancelDraftSmoke } = await import('./smoke-b2-cancel.js')
  await runB2CancelDraftSmoke()
  process.exit(0)
}
if (only && fixRetestActionTokens.has(only)) {
  const { runFixRetestActionSmoke } = await import('./smoke-fix-retest.js')
  await runFixRetestActionSmoke(only as 'a7-read' | 'e9-read' | 'e9-installment-schedule' | 'p5-read' | 'e3-allowances-read' | 'p12-readiness' | 't2-readiness-links' | 't2-grid-cell' | 't2-immutable' | 't2-manual-immutable' | 't16-inbox-read' | 'e4-map-scope' | 'e4-map-raw-badge' | 'e4-map-badge' | 't7-queue-overview' | 't7-paired-fails-closed' | 't7-deep-link' | 't7-midnight-detail' | 't7-filtered-row-deep-link' | 't7-pending-detail-waiter')
  process.exit(0)
}
if (only && approvalRoutingTokens.has(only)) {
  const { runApprovalRoutingSmoke } = await import('./smoke-approval-routing.js')
  await runApprovalRoutingSmoke(only as 'a1' | 'a2' | 'a13' | 'a14' | 'n1' | 't2' | 't2-manual' | 't2-u4-refusal' | 't2-route-probe' | 't16' | 'c1' | 'p11' | 'p2' | 'b1' | 'b2' | 't8')
  process.exit(0)
}

const needsLegacyFixture = !only || ![
  'a1', 'a1-code-refactor', 'a1-successor', 'a2', 'a2-site-name-scope', 'a3-work-package', 'a4', 'a4-grade-picker', 'a5',
  'a6', 'a6-reserved-reason', 'a6-negative-category', 'a7', 'a7-kind-inspection', 'a7-create', 'a7-create-scheduled-type', 'a7-set-accrual-rule',
  'a8', 'a9', 'a9-fork', 'a9-activation-preview', 'a10-code-refactor', 'a10-targeting-conjunction', 'a10-array-parameters', 'a10-scalar-array-roundtrip',
  'a11', 'a12', 'a13', 'a13-deactivate-user', 'a15', 'a16', 'a17-department-period', 'a18-invite', 'a18-offboard-client-representative', 'a18-offboard-same-day', 'a21',
  'b1-e12-jul29', 'b2-template-default', 'b2-e20-unpaired', 'b3', 'b4', 'b5-c16-p7',
  'e1', 'e2-hire-date', 'e2-hire-date-read', 'e3-primary', 'e3-device-work-code', 'e3-work-package', 'e3-site-picker', 'e3-contract-form', 'e3-first-day-package',
  'a13-site-picker', 't7-site-picker', 'e7', 'e7-name', 'e8-device-work-code', 'p2-freeze', 'p3', 'p3-version-ids', 'p4-negative-net', 'p7-add',
  'p7-edit-adjustment', 'p7-same-actor-refusal', 'p7-post-close-refusal', 'p7-adjustment-action-state', 'p8-wage-bounds',
  'p10', 'p11-reopen', 'p2-existing-run-summary', 'p2-concurrent-starts', 'p12-assembly', 'r1', 'r2', 'r03-roster', 'r03-t7-site-filter',
  'r03-t2-accepted-status', 'r03-t5-duplicate-confirm-guard', 't1-segments', 't1-device-hours-adjustment', 't1-out-of-roster', 't2-suggestion', 't2-amco-department-name',
  't2-noholder-warning', 'c1-amco-pending-read', 'c1-duplicate-department-id', 'r5-exact-pattern', 'a11-site-id', 'e4-manual-identifier',
  't7-attribution-assignment', 't3-segments', 't6-conflict-resolution', 't10', 't11', 't5-timesheet-reason-names',
].includes(only)
const aliasSql = `WITH alias_src AS (
 SELECT DISTINCT CASE d.name_ar WHEN 'المختبر' THEN 'A' WHEN 'الصيانة الكهربائية' THEN 'B' WHEN 'الصيانة الميكانيكية' THEN 'C' END prefix, s.person_id
 FROM payslip s JOIN payroll_run r ON r.id=s.payroll_run_id JOIN accounting_period ap ON ap.id=r.accounting_period_id
 JOIN department d ON d.id=ap.department_id WHERE ap.year_month='2026-08' AND r.version_kind='payment' AND d.name_ar IN ('الصيانة الميكانيكية','الصيانة الكهربائية','المختبر')
), numbered AS (SELECT prefix||row_number() OVER (PARTITION BY prefix ORDER BY person_id) alias, person_id FROM alias_src)
SELECT json_object_agg(alias, json_build_object('job',p.master_job_number,'id',p.id)) FROM numbered n JOIN person p ON p.id=n.person_id WHERE alias IN ('A2','B2','B4','C1','C4','C7')`
type Person = { job: string; id: string }
const C1: Person = (() => {
  if (!needsLegacyFixture) return { job: '', id: '' }
  const people = JSON.parse(readonlyQuery(aliasSql, { name: 'smoke-aliases', config }).result) as Record<string, Person>
  const person = people.C1
  if (!person) throw new HarnessError('CONFIGURATION', 'C1 alias was not found in the QA clone.')
  return person
})()
const department = needsLegacyFixture ? readonlyQuery("SELECT d.name_ar FROM department d JOIN site s ON s.id=d.site_id WHERE s.name_ar='سمنترا' AND d.name_ar='الصيانة الميكانيكية' AND daterange(d.opened_on,d.closed_on,'[)') @> DATE '2026-08-01' ORDER BY d.opened_on DESC,d.id LIMIT 1", { name: 'smoke-department', config }).result.trim() : ''
const site = needsLegacyFixture ? readonlyQuery("SELECT s.name_ar FROM site s JOIN department d ON d.site_id=s.id WHERE s.name_ar='سمنترا' AND d.name_ar='الصيانة الميكانيكية' AND daterange(d.opened_on,d.closed_on,'[)') @> DATE '2026-08-01' ORDER BY d.opened_on DESC,d.id LIMIT 1", { name: 'smoke-site', config }).result.trim() : ''
const browser = await launchBrowser(config)
const context = await createContext(browser, { config, userId: 'U-104', context: { acceptDownloads: true } })
const page = await loginAs(context, 'U-104', config)
const cases: Record<string, () => Promise<void>> = {
  'a10-code-refactor': async () => {
    const fixtureRaw = readonlyQuery(
      `SELECT json_build_object(
        'ruleSetId', rs.id,
        'ruleSetName', rs.name,
        'tagName', (SELECT t.name_ar FROM tag t WHERE t.legal_entity_id=rs.legal_entity_id AND t.retired_at IS NULL ORDER BY t.name_ar,t.id LIMIT 1),
        'gradeLabel', (SELECT jt.name_ar || ' · ' || g.code FROM grade g JOIN job_title jt ON jt.id=g.job_title_id WHERE jt.legal_entity_id=rs.legal_entity_id AND jt.archived_at IS NULL AND g.archived_at IS NULL ORDER BY jt.name_ar,g.code LIMIT 1),
        'templateLabel', (SELECT rt.code || ' · v' || rt.template_version::text FROM rule_template rt WHERE rt.kind='queue_sla' AND rt.retired_at IS NULL ORDER BY rt.template_version DESC,rt.code LIMIT 1)
      )
      FROM rule_set rs
      WHERE rs.kind='system' AND rs.status IN ('draft','dry_run_ready')
      ORDER BY (rs.status='draft') DESC, rs.created_at DESC, rs.id
      LIMIT 1`,
      { name: 'smoke-a10-code-refactor-fixtures', config },
    ).result.trim()
    if (!fixtureRaw) throw new HarnessError('CONFIGURATION', 'A-10 code-refactor smoke needs a mutable system rule set in the QA clone.')
    const fixture = JSON.parse(fixtureRaw) as {
      ruleSetId: string | null; ruleSetName: string | null; tagName: string | null; gradeLabel: string | null; templateLabel: string | null
    }
    if (!fixture.ruleSetId || !fixture.tagName || !fixture.gradeLabel || !fixture.templateLabel) {
      throw new HarnessError('CONFIGURATION', `A-10 code-refactor smoke needs a mutable rule set, a tag, a grade, and a queue-SLA template: ${fixtureRaw}`)
    }
    const marker = `QA L9 tag ID picker ${Date.now().toString(36)}`
    const result = await a10.createRuleWithPickerEvidence(page, {
      ruleSetId: fixture.ruleSetId,
      kind: 'queue_sla',
      template: fixture.templateLabel,
      priority: 9901,
      targeting: { attribute: 'tag', operator: 'has', value: fixture.tagName },
      parameters: { 'دور التصعيد': 'department_head' },
      notes: marker,
      expectedGradeLabel: fixture.gradeLabel,
    }, { config, evidence: 'shot', evidenceKey: 'codes-a10-tag-id-grade-role-pickers' })
    const { pickerEvidence } = result
    if (pickerEvidence.tag.optionValue === null || pickerEvidence.tag.selectedValue !== pickerEvidence.tag.optionValue
      || pickerEvidence.tag.selectedLabel !== fixture.tagName) {
      throw new Error(`A-10 tag picker did not select the tag row id: ${JSON.stringify(pickerEvidence.tag)}`)
    }
    if (!pickerEvidence.gradeOptions.some((option) => option.label === fixture.gradeLabel)) {
      throw new Error(`A-10 grade picker omitted the title/letter label ${fixture.gradeLabel}.`)
    }
    if (pickerEvidence.escalationRole.controlTagName !== 'select'
      || !pickerEvidence.escalationRole.options.some((option) => option.value === 'department_head')
      || pickerEvidence.escalationRole.selectedValue !== 'department_head') {
      throw new Error(`A-10 queue-SLA escalation role is not a populated role picker: ${JSON.stringify(pickerEvidence.escalationRole)}`)
    }
    const escapedMarker = marker.replaceAll("'", "''")
    const readbackRaw = readonlyQuery(
      `SELECT json_build_object('ruleId',r.id,'targeting',r.targeting,'parameters',r.parameters,'templateId',r.template_id)
       FROM rule r WHERE r.rule_set_id='${fixture.ruleSetId.replaceAll("'", "''")}' AND r.notes='${escapedMarker}' AND r.archived_at IS NULL ORDER BY r.id LIMIT 1`,
      { name: 'smoke-a10-tag-id-rule-readback', config },
    ).result.trim()
    if (!readbackRaw) throw new Error('A-10 tag rule was not found in the draft-rule read-back.')
    const readback = JSON.parse(readbackRaw) as {
      ruleId: string; targeting: { all?: Array<{ attr?: string; op?: string; value?: unknown }>; any?: Array<{ attr?: string; op?: string; value?: unknown }> };
      parameters: Record<string, unknown>; templateId: string
    }
    const condition = [...(readback.targeting.all ?? []), ...(readback.targeting.any ?? [])].find((entry) => entry.attr === 'tag')
    if (condition?.op !== 'has' || condition.value !== pickerEvidence.tag.optionValue) {
      throw new Error(`A-10 saved tag targeting did not persist the selected tag id: ${readbackRaw}`)
    }
    writeFileSync(path.join(config.runDir, 'data/codes-a10-code-field-pickers.json'), `${JSON.stringify({
      actor: 'U-104', ruleSetName: fixture.ruleSetName, tagName: fixture.tagName, gradeLabel: fixture.gradeLabel,
      templateLabel: fixture.templateLabel, pickerEvidence, savedResponse: result.response.json, readback,
    }, null, 2)}\n`, { mode: 0o600 })
  },
  a1: async () => {
    const admin = await createContext(browser, { config, userId: 'U-152' })
    try {
      const adminPage = await loginAs(admin, 'U-152', config)
      const clientCode = 'QA عميل اختبار A1'
      const clients = await a1.readClients(adminPage, { config })
      if (!clients.some(row => Object.values(row).includes(clientCode))) {
        const created = await a1.createClient(adminPage, { nameAr: clientCode, nameEn: 'QA A1 Smoke Client' }, { config })
        if (created.status < 200 || created.status >= 300) throw new Error('A-1 client smoke create failed')
      } else process.stdout.write('SKIP a1.createClient reason=smoke client already exists\n')

      const contractCode = 'QA-R03-SMOKE-A1-CC'
      const priorContract = Number(readonlyQuery(`SELECT count(*) FROM commercial_contract WHERE contract_number='${contractCode}'`, { name: 'smoke-a1-existing-contract', config }).result.trim())
      if (!priorContract) {
        const created = await a1.createCommercialContract(adminPage, { clientName: clientCode, contractNumber: contractCode, validFrom: '2026-01-01', validTo: '2026-12-31' }, { config })
        if (created.status < 200 || created.status >= 300) throw new Error('A-1 commercial contract smoke create failed')
      } else process.stdout.write('SKIP a1.createCommercialContract reason=smoke contract already exists\n')
    }
    finally { await closeContext(admin) }
  },
  'a1-code-refactor': async () => {
    const suffix = Date.now().toString(36)
    const clientName = `QA L9 client ${suffix}`
    const numberedClientName = `QA L9 numbered client ${suffix}`
    const contractNumber = `QA-L9-${suffix}`
    const admin = await createContext(browser, { config, userId: 'U-152' })
    try {
      const adminPage = await loginAs(admin, 'U-152', config)
      const createForm = await a1.inspectClientCreateForm(adminPage, {}, { config, evidence: 'shot', evidenceKey: 'codes-a1-client-create-form-no-code' })
      if (createForm.codeControlCount || createForm.labels.some(label => /رمز|رقم العميل|كود/i.test(label))) {
        throw new Error(`A-1 client creation form exposed a code field: ${JSON.stringify(createForm.labels)}`)
      }
      await a1.cancelClientCreateForm(adminPage, {}, { config })

      const created = await a1.createClient(adminPage, { nameAr: clientName, nameEn: `QA L9 ${suffix}` }, {
        config, evidence: 'shot', evidenceKey: 'codes-a1-client-created-without-code',
      })
      if (created.status < 200 || created.status >= 300) throw new Error('A-1 no-code client create failed.')

      const duplicate = await a1.probeDuplicateClientName(adminPage, { nameAr: clientName }, {
        config, evidence: 'shot', evidenceKey: 'codes-a1-duplicate-live-client-refusal',
      })
      const duplicatePayload = duplicate.payload as { code?: unknown; message_ar?: unknown; messageAr?: unknown } | null
      const duplicateMessage = String(duplicatePayload?.message_ar ?? duplicatePayload?.messageAr ?? '')
      if (duplicate.status < 400 || !duplicateMessage.includes(clientName) || !duplicate.dialogText.includes(clientName)) {
        throw new Error(`A-1 duplicate live client refusal did not name ${clientName}: ${JSON.stringify(duplicate)}`)
      }
      await a1.cancelClientCreateForm(adminPage, {}, { config })
      const archived = await a1.archiveClient(adminPage, { name: clientName }, { config, evidence: 'shot', evidenceKey: 'codes-a1-client-archived' })
      if (archived.status < 200 || archived.status >= 300) throw new Error('A-1 client archive failed before same-name recreation.')
      const recreated = await a1.createClient(adminPage, { nameAr: clientName, nameEn: `QA L9 recreated ${suffix}` }, {
        config, evidence: 'shot', evidenceKey: 'codes-a1-archived-client-name-recreated',
      })
      if (recreated.status < 200 || recreated.status >= 300) throw new Error('A-1 refused to recreate an archived client name.')
      const numberedClient = await a1.createClient(adminPage, { nameAr: numberedClientName }, { config })
      if (numberedClient.status < 200 || numberedClient.status >= 300) throw new Error('A-1 second client create failed.')

      const withoutNumber = await a1.createCommercialContract(adminPage, {
        clientName, validFrom: '2025-01-01', validTo: '2025-12-31',
      }, { config, evidence: 'shot', evidenceKey: 'codes-a1-contract-without-number' })
      if (withoutNumber.status < 200 || withoutNumber.status >= 300) throw new Error('A-1 contract without contract number failed.')
      const numbered = await a1.createCommercialContract(adminPage, {
        clientName: numberedClientName, contractNumber, validFrom: '2026-01-01',
      }, { config, evidence: 'shot', evidenceKey: 'codes-a1-numbered-contract' })
      if (numbered.status < 200 || numbered.status >= 300) throw new Error('A-1 numbered commercial contract failed.')
      const successor = await a1.createCommercialContractSuccessor(adminPage, {
        clientName: numberedClientName, contractNumber, effectiveFrom: '2026-11-01', validTo: '2027-10-31',
      }, { config, evidence: 'shot', evidenceKey: 'codes-a1-successor-inherited-number' })
      if (successor.status < 200 || successor.status >= 300) throw new Error('A-1 commercial contract successor failed.')

      const numberlessTimeline = await a1.readContractTimeline(adminPage, { clientName }, { config, evidence: 'shot', evidenceKey: 'codes-a1-contract-timeline-numberless-label' })
      if (!numberlessTimeline.includes(`${clientName} — من`) || !numberlessTimeline.includes('2025')) {
        throw new Error(`A-1 contract timeline omitted the client/date fallback: ${numberlessTimeline}`)
      }
      const numberedTimeline = await a1.readContractTimeline(adminPage, { clientName: numberedClientName }, { config, evidence: 'shot', evidenceKey: 'codes-a1-contract-timeline-numbered-label' })
      if (!numberedTimeline.includes(contractNumber)) {
        throw new Error(`A-1 contract timeline omitted the contract number: ${numberedTimeline}`)
      }
      const contractReadback = Number(readonlyQuery(
        `SELECT count(*) FROM commercial_contract WHERE contract_number='${contractNumber.replaceAll("'", "''")}' AND supersedes_commercial_contract_id IS NOT NULL AND valid_from=DATE '2026-11-01' AND valid_to=DATE '2027-10-31'`,
        { name: 'smoke-a1-successor-number-readback', config },
      ).result.trim())
      if (contractReadback !== 1) throw new Error('A-1 successor did not preserve its predecessor contract number.')
    } finally { await closeContext(admin) }

    const billing = await createContext(browser, { config, userId: 'U-140' })
    try {
      const billingPage = await loginAs(billing, 'U-140', config)
      const picker = await a3.inspectCommercialContractPicker(billingPage, { clientName: numberedClientName }, {
        config, evidence: 'shot', evidenceKey: 'codes-a1-a3-contract-picker-labels',
      })
      if (!picker.contractOptions.some(label => label.includes(contractNumber))) {
        throw new Error(`A-3 contract picker omitted the contract number: ${JSON.stringify(picker.contractOptions)}`)
      }
    } finally { await closeContext(billing) }
  },
  'a1-successor': async () => {
    const admin = await createContext(browser, { config, userId: 'U-152' })
    try {
      const adminPage = await loginAs(admin, 'U-152', config)
      const clientCode = 'QA عميل إصدار اختبار'
      const clients = await a1.readClients(adminPage, { config })
      if (!clients.some(row => Object.values(row).includes(clientCode))) {
        await a1.createClient(adminPage, { nameAr: clientCode, nameEn: 'QA successor smoke client' }, { config })
      }

      const contractCode = 'QA-R04-SMOKE-A1S-CC'
      const contractCount = Number(readonlyQuery(`SELECT count(*) FROM commercial_contract WHERE contract_number='${contractCode}'`, { name: 'smoke-a1-successor-contract', config }).result.trim())
      if (!contractCount) {
        const created = await a1.createCommercialContract(adminPage, { clientName: clientCode, contractNumber: contractCode, validFrom: '2026-01-01', validTo: '2026-12-31' }, { config })
        if (created.status < 200 || created.status >= 300) throw new Error('A-1 successor smoke contract create failed')
      }

      const successorCount = Number(readonlyQuery(`SELECT count(*) FROM commercial_contract WHERE contract_number='${contractCode}' AND supersedes_commercial_contract_id IS NOT NULL`, { name: 'smoke-a1-successor-existing', config }).result.trim())
      if (!successorCount) {
        const created = await a1.createCommercialContractSuccessor(adminPage, {
          clientName: clientCode, contractNumber: contractCode, effectiveFrom: '2026-10-03', validTo: '2027-12-31',
        }, { config })
        if (created.status < 200 || created.status >= 300) throw new Error('A-1 successor smoke action failed')
      } else process.stdout.write('SKIP a1.createCommercialContractSuccessor reason=smoke successor already exists\n')

      const verified = Number(readonlyQuery(`SELECT count(*) FROM commercial_contract WHERE contract_number='${contractCode}' AND valid_from='2026-10-03' AND valid_to='2027-12-31' AND supersedes_commercial_contract_id IS NOT NULL`, { name: 'smoke-a1-successor-readback', config }).result.trim())
      if (verified !== 1) throw new Error('A-1 successor smoke read-back did not find the dated version')
    } finally { await closeContext(admin) }
  },
  a2: async () => {
    const admin = await createContext(browser, { config, userId: 'U-152' })
    try {
      const adminPage = await loginAs(admin, 'U-152', config)
      await a2.readSites(adminPage, { config })
      const clientCode = 'QA عميل اختبار A2'
      const priorClient = Number(readonlyQuery(`SELECT count(*) FROM client WHERE name_ar='${clientCode.replaceAll("'", "''")}'`, { name: 'smoke-a2-existing-client', config }).result.trim())
      if (!priorClient) {
        await a1.createClient(adminPage, { nameAr: clientCode, nameEn: 'QA A2 Smoke Client' }, { config })
      }
      const suffix = Date.now().toString(36)
      const siteCode = `QA L9 site ${suffix}`
      const siteCreated = await a2.createSite(adminPage, { client: clientCode, nameAr: siteCode, nameEn: `QA A2 ${suffix}` }, {
        config, evidence: 'shot', evidenceKey: 'codes-a2-site-created-without-code',
      })
      if (siteCreated.status < 200 || siteCreated.status >= 300 || siteCreated.form.codeFieldCount !== 0
        || siteCreated.form.visibleLabels.some((label) => /رمز|كود|code/i.test(label))) {
        throw new Error(`A-2 site form exposed a code field or failed to create: ${JSON.stringify(siteCreated.form)}`)
      }
      const departmentName = `QA L9 Department Cycle ${suffix}`
      const created = await a2.createDepartment(adminPage, { site: siteCode, nameAr: departmentName, nameEn: 'QA L9 department cycle', openedOn: '2026-01-01' }, {
        config, evidence: 'shot', evidenceKey: 'codes-a2-department-created',
      })
      if (created.status < 200 || created.status >= 300) throw new Error('A-2 department smoke create failed')
      const openRefusal = await a2.probeDirectReopenOpenDepartment(adminPage, { site: siteCode, department: departmentName, openedOn: '2026-10-11' }, {
        config, evidence: 'shot', evidenceKey: 'codes-a2-open-department-reopen-refusal',
      })
      if (openRefusal.status < 400) throw new Error(`A-2 direct reopen probe unexpectedly accepted an already-open department: ${JSON.stringify(openRefusal)}`)
      const closed = await a2.closeDepartment(adminPage, { site: siteCode, department: departmentName, closedOn: '2026-10-11', reason: 'L9 verification close' }, {
        config, evidence: 'shot', evidenceKey: 'codes-a2-department-closed',
      })
      if (closed.status < 200 || closed.status >= 300) throw new Error('A-2 department close smoke failed')
      const reopened = await a2.reopenDepartment(adminPage, { site: siteCode, department: departmentName, closedOn: '2026-10-11', openedOn: '2026-10-12' }, {
        config, evidence: 'shot', evidenceKey: 'codes-a2-department-reopened',
      })
      if (reopened.status < 200 || reopened.status >= 300) throw new Error('A-2 department reopen smoke failed')
      const duplicateRefusal = await a2.probeDuplicateDepartmentName(adminPage, {
        site: siteCode, nameAr: departmentName, nameEn: 'QA L9 duplicate department', openedOn: '2026-10-12',
      }, { config, evidence: 'shot', evidenceKey: 'codes-a2-same-name-department-refusal' })
      const duplicatePayload = duplicateRefusal.payload
      const duplicateMessage = typeof duplicatePayload === 'object' && duplicatePayload !== null && 'message_ar' in duplicatePayload
        ? String(duplicatePayload.message_ar)
        : ''
      const reopenedExists = Number(readonlyQuery(
        "SELECT count(*) FROM department d JOIN site s ON s.id=d.site_id WHERE s.name_ar='سمنترا' AND d.name_ar='الغسيل' AND d.opened_on=DATE '2026-05-01'",
        { name: 'smoke-a2-existing-reopen', config },
      ).result.trim())
      if (!reopenedExists) {
        const reopened = await a2.reopenDepartment(adminPage, {
          site: 'سمنترا', department: 'الغسيل', closedOn: '2026-04-30', openedOn: '2026-05-01',
        }, { config, evidence: 'shot', evidenceKey: 'codes-a2-existing-department-reopened' })
        if (reopened.status < 200 || reopened.status >= 300) throw new Error('A-2 explicit department reopen smoke failed')
      } else process.stdout.write('SKIP a2.reopenDepartment reason=reopened row already exists\n')
      const lifecycleReadbackRaw = readonlyQuery(
        `SELECT json_agg(json_build_object('name',d.name_ar,'openedOn',d.opened_on,'closedOn',d.closed_on,'site',s.name_ar) ORDER BY d.opened_on,d.id)
         FROM department d JOIN site s ON s.id=d.site_id WHERE s.name_ar='${siteCode.replaceAll("'", "''")}' AND d.name_ar='${departmentName.replaceAll("'", "''")}'`,
        { name: 'smoke-a2-department-lifecycle-readback', config },
      ).result.trim()
      if (!lifecycleReadbackRaw) throw new Error('A-2 department lifecycle read-back was empty.')
      const lifecycleRows = JSON.parse(lifecycleReadbackRaw) as Array<{ openedOn: string; closedOn: string | null }>
      if (!lifecycleRows.some((row) => row.openedOn === '2026-01-01' && row.closedOn === '2026-10-11')
        || !lifecycleRows.some((row) => row.openedOn === '2026-10-12' && row.closedOn === null)) {
        throw new Error(`A-2 close/reopen lifecycle did not persist the old and successor rows: ${lifecycleReadbackRaw}`)
      }
      writeFileSync(path.join(config.runDir, 'data/codes-a2-department-lifecycle.json'), `${JSON.stringify({
        actor: 'U-152', site: siteCode, department: departmentName, openRefusal, created: created.json,
        closed: closed.json, reopened: reopened.json, duplicateRefusal, duplicateMessage, lifecycleRows,
      }, null, 2)}\n`, { mode: 0o600 })
      if (duplicateRefusal.status < 400 || !duplicateMessage.includes(departmentName) || !duplicateRefusal.inlineText.includes(departmentName)) {
        throw new Error(`A-2 same-name department refusal did not name ${departmentName}: ${JSON.stringify(duplicateRefusal)}`)
      }
    }
    finally { await closeContext(admin) }
  },
  'a2-site-name-scope': async () => {
    const admin = await createContext(browser, { config, userId: 'U-152' })
    try {
      const adminPage = await loginAs(admin, 'U-152', config)
      const suffix = Date.now().toString(36)
      const clientA = `QA L9 site scope A ${suffix}`
      const clientB = `QA L9 site scope B ${suffix}`
      const sharedSiteName = `QA L9 shared site ${suffix}`
      await a1.createClient(adminPage, { nameAr: clientA }, { config })
      await a1.createClient(adminPage, { nameAr: clientB }, { config })
      const first = await a2.createSite(adminPage, { client: clientA, nameAr: sharedSiteName }, { config })
      if (first.status < 200 || first.status >= 300) throw new Error('A-2 first same-name cross-client site create failed.')
      const second = await a2.createSite(adminPage, { client: clientB, nameAr: sharedSiteName }, {
        config, evidence: 'shot', evidenceKey: 'codes-a2-same-site-different-client',
      })
      if (second.status < 200 || second.status >= 300) throw new Error(`A-2 refused a same-named site under a different client: ${JSON.stringify(second)}`)
      const duplicate = await a2.probeDuplicateSiteName(adminPage, { client: clientA, nameAr: sharedSiteName }, {
        config, evidence: 'shot', evidenceKey: 'codes-a2-same-client-site-name-refusal',
      })
      const payload = duplicate.payload as { code?: unknown; message_ar?: unknown } | null
      if (duplicate.status < 400 || payload?.code !== 'SiteNameExists' || !duplicate.fieldText.includes(String(payload.message_ar ?? ''))) {
        throw new Error(`A-2 same-client site refusal did not land on the site-name field: ${JSON.stringify(duplicate)}`)
      }
    } finally { await closeContext(admin) }
  },
  r1: async () => {
    const projectManager = await createContext(browser, { config, userId: 'U-140' })
    try {
      const projectManagerPage = await loginAs(projectManager, 'U-140', config)
      const shift = `QA L9 shift ${Date.now().toString(36)}`
      const created = await r1.createShiftType(projectManagerPage, { name: shift, start: '10:00', end: '18:00' }, { config, evidence: 'shot', evidenceKey: 'codes-r1-shift-created-without-code' })
      if (created.status < 200 || created.status >= 300) throw new Error('R-1 shift type create failed.')
      const fixture = readonlyQuery("SELECT st.name_ar || '|' || s.name_ar FROM shift_type st CROSS JOIN site s WHERE st.site_id IS NULL AND st.retired_at IS NULL AND s.archived_at IS NULL ORDER BY st.name_ar,s.name_ar LIMIT 1", { name: 'smoke-r1-catalogue-shift', config }).result.trim()
      const [catalogueShift, siteName] = fixture.split('|')
      if (!catalogueShift || !siteName) throw new HarnessError('CONFIGURATION', 'R-1 needs a live catalogue shift and site for its duplicate refusal.')
      try {
        const duplicate = await r1.createShiftType(projectManagerPage, { name: catalogueShift, start: '10:00', end: '18:00', site: siteName }, { config, evidence: 'shot', evidenceKey: 'codes-r1-catalogue-shift-duplicate-refusal' })
        throw new Error(`R-1 accepted site shift ${catalogueShift} where a catalogue shift already exists: ${JSON.stringify(duplicate)}`)
      } catch (error) {
        if (!(error instanceof ProductError) || (error.status ?? 0) < 400) throw error
      }
    } finally { await closeContext(projectManager) }
  },
  r2: async () => {
    const hr = await createContext(browser, { config, userId: 'U-133' })
    try {
      const hrPage = await loginAs(hr, 'U-133', config)
      const cycles = await r2.listCycles(hrPage, { config })
      if (!cycles.length) throw new HarnessError('CONFIGURATION', 'R-2 has no saved cycle for preview verification.')
      const projection = await r2.inspectCycleProjection(hrPage, { cycle: cycles[0]!.code }, { config, evidence: 'shot', evidenceKey: 'codes-r2-cycle-name-window-preview' })
      if (!projection.namedWindows.length) throw new Error(`R-2 preview did not display shift names with their windows: ${JSON.stringify(projection.projection)}`)
    } finally { await closeContext(hr) }
  },
  'a3-work-package': async () => {
    const gatePath = path.join(config.runDir, 'data/billing-config-gate.json')
    if (!existsSync(gatePath)) throw new HarnessError('CONFIGURATION', 'R04 A-3 smoke needs the A-1/A-4 billing setup gate.')
    const gate = JSON.parse(readFileSync(gatePath, 'utf8')) as {
      readback?: {
        priceList?: { name?: string }
        successor?: { id?: string; contractNumber?: string; validFrom?: string }
      }
    }
    const successor = gate.readback?.successor
    const priceListName = gate.readback?.priceList?.name
    if (!successor?.id || !successor.contractNumber || !successor.validFrom || !priceListName) {
      throw new HarnessError('CONFIGURATION', 'R04 A-3 smoke found incomplete A-1/A-4 successor evidence.')
    }
    const packageName = 'QA Phosphate July Work Package R04B'
    const existingSql = `SELECT json_build_object('id',wp.id,'status',wp.status,'validFrom',wp.valid_from,'validTo',wp.valid_to)
      FROM work_package wp WHERE wp.commercial_contract_id='${successor.id}' AND wp.name='${packageName}' LIMIT 1`
    let existingRaw = readonlyQuery(existingSql, { name: 'smoke-a3-existing-r04b-package', config }).result.trim()
    let actionStatus: number | 'already-exists' = 'already-exists'
    const owner = await createContext(browser, { config, userId: 'U-140' })
    try {
      const ownerPage = await loginAs(owner, 'U-140', config)
      if (!existingRaw) {
        const created = await a3.createWorkPackage(ownerPage, {
          clientName: 'شركة مناجم الفوسفات الأردنية', commercialContractLabel: successor.contractNumber,
          commercialContractValidFrom: successor.validFrom, name: packageName,
          poNumber: 'QA-PHX-R04B-JUL-01', validFrom: '2026-07-01', validTo: '2026-08-01', status: 'active',
        }, { config, evidence: 'full', evidenceKey: 'r04-a3-july-work-package' })
        actionStatus = created.status
        if (created.status < 200 || created.status >= 300) throw new Error(`A-3 work-package action returned HTTP ${created.status}.`)
        existingRaw = readonlyQuery(existingSql, { name: 'smoke-a3-created-r04b-package', config }).result.trim()
      } else process.stdout.write('SKIP a3.createWorkPackage reason=R04B July package already exists\n')
    } finally { await closeContext(owner) }
    if (!existingRaw) throw new Error('A-3 work-package action has no matching database read-back.')
    const packageRow = JSON.parse(existingRaw) as { id: string; status: string; validFrom: string; validTo: string }
    if (packageRow.status !== 'active' || packageRow.validFrom !== '2026-07-01' || packageRow.validTo !== '2026-08-01') {
      throw new Error(`A-3 work-package read-back differs from the July fixture: ${JSON.stringify(packageRow)}`)
    }
    const linkedRaw = readonlyQuery(`SELECT json_build_object('database',current_database(),'clientName',cl.name_ar,'commercialContractCode',cc.contract_number,'commercialValidFrom',cc.valid_from,'priceListName',pl.name_ar,'workPackage',wp.name,'status',wp.status,'validFrom',wp.valid_from,'validTo',wp.valid_to)
      FROM work_package wp JOIN client cl ON cl.id=wp.client_id JOIN commercial_contract cc ON cc.id=wp.commercial_contract_id LEFT JOIN price_list pl ON pl.id=cc.price_list_id
      WHERE wp.id='${packageRow.id}'`, { name: 'smoke-a3-r04b-package-commercial-readback', config }).result.trim()
    const linked = JSON.parse(linkedRaw) as { database: string; clientName: string; commercialContractCode: string; commercialValidFrom: string; priceListName: string; workPackage: string; status: string; validFrom: string; validTo: string }
    if (linked.clientName !== 'شركة مناجم الفوسفات الأردنية' || linked.commercialContractCode !== successor.contractNumber || linked.commercialValidFrom !== successor.validFrom || linked.priceListName !== priceListName) {
      throw new Error(`A-3 package is not attached to the A-1 successor/A-4 price list: ${JSON.stringify(linked)}`)
    }
    const safe = { actor: 'U-140/project_manager', action: 'a3.createWorkPackage', status: actionStatus, readback: linked }
    writeFileSync(path.join(config.runDir, 'data/action-smoke-a3-work-package.json'), `${JSON.stringify(safe, null, 2)}\n`, { mode: 0o600 })
    process.stdout.write('PASS a3-work-package active July package is attached to the A-1 successor and A-4 list\n')
  },
  a4: async () => {
    const admin = await createContext(browser, { config, userId: 'U-152' })
    try {
      const adminPage = await loginAs(admin, 'U-152', config)
      const clientCode = 'QA A4 Smoke Client'
      const clientName = 'QA A4 Smoke Client'
      const clientCount = Number(readonlyQuery(`SELECT count(*) FROM client WHERE name_ar='${clientCode}' AND archived_at IS NULL`, { name: 'smoke-a4-existing-client', config }).result.trim())
      if (!clientCount) {
        await a1.createClient(adminPage, { nameAr: clientName, nameEn: clientName }, { config })
      }
      const contractCode = 'QA-R03-SMOKE-A4-CC'
      const contractCount = Number(readonlyQuery(`SELECT count(*) FROM commercial_contract WHERE contract_number='${contractCode}'`, { name: 'smoke-a4-existing-contract', config }).result.trim())
      if (!contractCount) await a1.createCommercialContract(adminPage, { clientName: clientCode, contractNumber: contractCode, validFrom: '2026-01-01', validTo: '2026-12-31' }, { config })

      const titleName = 'QA A4 Smoke Billing'
      const titleCount = Number(readonlyQuery(`SELECT count(*) FROM job_title WHERE name_ar='${titleName.replaceAll("'", "''")}'`, { name: 'smoke-a4-existing-title', config }).result.trim())
      if (!titleCount) await a5.createJobTitle(adminPage, { nameAr: titleName, nameEn: titleName, billing: true }, { config })
      const listName = 'QA A4 Smoke Price List'
      const listCount = Number(readonlyQuery(`SELECT count(*) FROM price_list WHERE name_ar='${listName}'`, { name: 'smoke-a4-existing-price-list', config }).result.trim())
      if (!listCount) {
        const created = await a4.createPriceList(adminPage, { client: clientName, contract: contractCode, name: listName, validFrom: '2026-01-01', validTo: '2026-12-31' }, { config })
        if (created.status < 200 || created.status >= 300) throw new Error('A-4 price-list smoke create failed')
      }
      const allGradeCount = Number(readonlyQuery(`SELECT count(*) FROM price_list_item i JOIN price_list pl ON pl.id=i.price_list_id WHERE pl.name_ar='${listName}' AND i.grade_id IS NULL AND i.archived_at IS NULL`, { name: 'smoke-a4-existing-all-grades-cell', config }).result.trim())
      if (!allGradeCount) {
        const saved = await a4.setPriceListRates(adminPage, { client: clientName, contract: contractCode, priceList: listName, rows: [{ billingTitle: titleName, grade: null, rates: { 'أساسي': '1.00' } }] }, { config })
        if (saved.status < 200 || saved.status >= 300) throw new Error('A-4 price-rate smoke save failed')
      } else process.stdout.write('SKIP a4.setPriceListRates reason=all-grades smoke cell already exists\n')
      const allGradeReadback = Number(readonlyQuery(`SELECT count(*) FROM price_list_item i JOIN price_list pl ON pl.id=i.price_list_id WHERE pl.name_ar='${listName}' AND i.grade_id IS NULL AND i.archived_at IS NULL AND i.hour_class='regular'`, { name: 'smoke-a4-all-grades-readback', config }).result.trim())
      if (allGradeReadback !== 1) throw new Error('A-4 all-grades cell was not persisted exactly once')

      const status = readonlyQuery(`SELECT status FROM price_list WHERE name_ar='${listName}'`, { name: 'smoke-a4-price-list-status', config }).result.trim()
      if (status === 'draft') {
        const activated = await a4.activatePriceList(adminPage, { client: clientName, contract: contractCode, priceList: listName }, { config })
        if (activated.status < 200 || activated.status >= 300) throw new Error('A-4 price-list activation smoke failed')
      } else if (status !== 'active') throw new Error(`A-4 smoke price-list status ${status || '(missing)'} is not activatable`)
      const activeCount = Number(readonlyQuery(`SELECT count(*) FROM price_list WHERE name_ar='${listName}' AND status='active'`, { name: 'smoke-a4-price-list-active-readback', config }).result.trim())
      if (activeCount !== 1) throw new Error('A-4 activation smoke did not leave the QA list active')

      const base = JSON.parse(readonlyQuery(
        `SELECT json_build_object('id',id,'seriesId',series_id,'status',status,'validTo',valid_to::text) FROM price_list WHERE name_ar='${listName}' AND valid_from=DATE '2026-01-01' ORDER BY created_at LIMIT 1`,
        { name: 'smoke-a4-base-version', config },
      ).result.trim()) as { id: string; seriesId: string; status: string; validTo: string | null }
      if (!base.id || !base.seriesId) throw new HarnessError('CONFIGURATION', 'A-4 price-list series read-back is missing the base version.')

      let clonedVersionCount = Number(readonlyQuery(
        `SELECT count(*) FROM price_list WHERE cloned_from_id='${base.id}' AND valid_from=DATE '2026-10-12'`,
        { name: 'smoke-a4-cloned-version-exists', config },
      ).result.trim())
      if (!clonedVersionCount) {
        try {
          await a4.clonePriceListVersion(adminPage, {
            client: clientName, contract: contractCode, sourceList: listName, sourceValidFrom: '2026-01-01', validFrom: '2026-10-12',
          }, { config, evidence: 'shot', evidenceKey: 'codes-a4-price-list-version-created' })
        } catch (error) {
          if (!(error instanceof ProductError) || error.status !== 500) throw error
          const payload = error.payload as { code?: unknown; message_en?: unknown; message_ar?: unknown; trace_id?: unknown } | null
          if (payload?.code !== 'InternalServerError' || !String(payload.message_en ?? '').includes('price_list_item')) throw error
          writeFileSync(path.join(config.runDir, 'data/codes-a4-clone-product-defect.json'), `${JSON.stringify({
            actor: 'U-152/admin', action: 'a4.clonePriceListVersion', httpStatus: error.status, payload,
            sourceList: listName, sourceHasAllGradesRow: true,
            repro: 'A-4 → select contract and active list → «نسخ إلى قائمة جديدة بتاريخ سريان» → 12/10/2026 → «إنشاء النسخة»',
          }, null, 2)}\n`, { mode: 0o600 })
        }
        clonedVersionCount = Number(readonlyQuery(
          `SELECT count(*) FROM price_list WHERE cloned_from_id='${base.id}' AND valid_from=DATE '2026-10-12'`,
          { name: 'smoke-a4-cloned-version-created-readback', config },
        ).result.trim())
      }
      let versionName = listName
      if (!clonedVersionCount) {
        versionName = 'QA A4 Smoke Series Successor'
        const existingVersion = Number(readonlyQuery(
          `SELECT count(*) FROM price_list WHERE series_id='${base.seriesId}' AND name_ar='${versionName}' AND valid_from=DATE '2026-10-12'`,
          { name: 'smoke-a4-series-successor-exists', config },
        ).result.trim())
        if (!existingVersion) {
          await a4.createPriceList(adminPage, {
            client: clientName, contract: contractCode, name: versionName, versionOf: base.seriesId, validFrom: '2026-10-12',
          }, { config, evidence: 'shot', evidenceKey: 'codes-a4-price-list-version-created' })
        }
      }
      const version = JSON.parse(readonlyQuery(
        `SELECT json_build_object('id',id,'seriesId',series_id,'status',status) FROM price_list WHERE series_id='${base.seriesId}' AND valid_from=DATE '2026-10-12' ORDER BY created_at DESC LIMIT 1`,
        { name: 'smoke-a4-successor-version-state', config },
      ).result.trim()) as { id: string; seriesId: string; status: string }
      if (!version.id || version.seriesId !== base.seriesId) throw new Error('A-4 new version did not keep the source price-list series.')
      const copiedRateCount = Number(readonlyQuery(
        `SELECT count(*) FROM price_list_item WHERE price_list_id='${version.id}' AND archived_at IS NULL`,
        { name: 'smoke-a4-successor-rate-rows', config },
      ).result.trim())
      if (!copiedRateCount) {
        const saved = await a4.setPriceListRates(adminPage, {
          client: clientName, contract: contractCode, priceList: versionName,
          rows: [{ billingTitle: titleName, grade: null, rates: { 'أساسي': '1.00' } }],
        }, { config })
        if (saved.status < 200 || saved.status >= 300) throw new Error('A-4 series successor rates did not save.')
      }
      if (version.status === 'draft') {
        const activated = await a4.activatePriceList(adminPage, {
          client: clientName, contract: contractCode, priceList: versionName, validFrom: '2026-10-12',
        }, { config, evidence: 'shot', evidenceKey: 'codes-a4-successor-activation' })
        if (activated.status < 200 || activated.status >= 300) throw new Error('A-4 successor price-list activation failed.')
      }
      const predecessorState = JSON.parse(readonlyQuery(
        `SELECT json_build_object('status',status,'validTo',valid_to::text) FROM price_list WHERE id='${base.id}'`,
        { name: 'smoke-a4-predecessor-closed-readback', config },
      ).result.trim()) as { status: string; validTo: string | null }
      if (predecessorState.status !== 'superseded' || predecessorState.validTo !== '2026-10-12') {
        throw new Error(`A-4 successor activation did not close its predecessor: ${JSON.stringify(predecessorState)}`)
      }

      const backdatedName = 'QA A4 Smoke Backdated Version'
      let backdatedCount = Number(readonlyQuery(
        `SELECT count(*) FROM price_list WHERE series_id='${base.seriesId}' AND name_ar='${backdatedName}' AND valid_from=DATE '2026-10-10'`,
        { name: 'smoke-a4-backdated-version-exists', config },
      ).result.trim())
      if (!backdatedCount) {
        await a4.createPriceList(adminPage, {
          client: clientName, contract: contractCode, name: backdatedName, versionOf: base.seriesId, validFrom: '2026-10-10',
        }, { config, evidence: 'shot', evidenceKey: 'codes-a4-backdated-draft-created' })
        backdatedCount = Number(readonlyQuery(
          `SELECT count(*) FROM price_list WHERE series_id='${base.seriesId}' AND name_ar='${backdatedName}' AND valid_from=DATE '2026-10-10'`,
          { name: 'smoke-a4-backdated-version-created-readback', config },
        ).result.trim())
      }
      if (backdatedCount !== 1) throw new Error('A-4 backdated draft was not created for the activation refusal probe.')
      const backdatedStatus = readonlyQuery(
        `SELECT status FROM price_list WHERE series_id='${base.seriesId}' AND name_ar='${backdatedName}' AND valid_from=DATE '2026-10-10'`,
        { name: 'smoke-a4-backdated-version-status', config },
      ).result.trim()
      if (backdatedStatus === 'draft') {
        const draftItemCount = Number(readonlyQuery(
          `SELECT count(*) FROM price_list_item i JOIN price_list p ON p.id=i.price_list_id WHERE p.series_id='${base.seriesId}' AND p.name_ar='${backdatedName}' AND p.valid_from=DATE '2026-10-10' AND i.archived_at IS NULL`,
          { name: 'smoke-a4-backdated-draft-has-rate', config },
        ).result.trim())
        if (!draftItemCount) {
          await a4.setPriceListRates(adminPage, {
            client: clientName, contract: contractCode, priceList: backdatedName,
            rows: [{ billingTitle: titleName, grade: null, rates: { 'أساسي': '1.00' } }],
          }, { config })
        }
        const refusal = await a4.probeBackdatedPriceListActivation(adminPage, {
          client: clientName, contract: contractCode, priceList: backdatedName, validFrom: '2026-10-10',
        }, { config, evidence: 'shot', evidenceKey: 'codes-a4-backdated-activation-refusal' })
        if (refusal.status < 400 || !refusal.dialogText.includes('رفض')) {
          throw new Error(`A-4 accepted the back-dated activation or did not render its refusal: ${JSON.stringify(refusal)}`)
        }
      } else process.stdout.write(`SKIP a4.backdatedActivation reason=price-list status is ${backdatedStatus}\n`)
    }
    finally { await closeContext(admin) }
  },
  'a4-grade-picker': async () => {
    const admin = await createContext(browser, { config, userId: 'U-152' })
    try {
      const adminPage = await loginAs(admin, 'U-152', config)
      const result = await a4.inspectPriceListGradeOptions(adminPage, {
        client: requiredSmokeEnv('TAJWAL_E2E_A4_CLIENT'),
        contract: requiredSmokeEnv('TAJWAL_E2E_A4_CONTRACT'),
        priceList: requiredSmokeEnv('TAJWAL_E2E_A4_PRICE_LIST'),
        billingTitle: requiredSmokeEnv('TAJWAL_E2E_A4_BILLING_TITLE'),
      }, { config, evidence: 'shot', evidenceKey: 'r04c-a4-grade-picker' })
      const selectableGrades = result.gradeOptions.filter(option => option.value !== '')
      if (!selectableGrades.length) throw new Error('A-4 grade-picker inspection found no selectable grade options')
      const noGradeChoiceAvailable = selectableGrades.some(option => /بدون\s*درجة|no\s*grade|ungraded/i.test(option.text))
      const safe = {
        actor: 'U-152/admin',
        action: 'a4.inspectPriceListGradeOptions',
        gradeOptions: result.gradeOptions,
        noGradeChoiceAvailable,
        addRowDisabledWithoutGrade: result.addRowDisabled,
      }
      writeFileSync(path.join(config.runDir, 'data/action-smoke-a4-grade-picker.json'), `${JSON.stringify(safe, null, 2)}\n`, { mode: 0o600 })
      process.stdout.write(`PASS a4-grade-picker inspected ${selectableGrades.length} selectable grades; no-grade option=${noGradeChoiceAvailable}\n`)
    }
    finally { await closeContext(admin) }
  },
  a5: async () => {
    const admin = await createContext(browser, { config, userId: 'U-152' })
    try {
      const adminPage = await loginAs(admin, 'U-152', config)
      const suffix = Date.now().toString(36)
      const titleName = `QA L9 title ${suffix}`
      const gradeCode = 'L'
      const title = await a5.createJobTitle(adminPage, { nameAr: titleName, nameEn: `QA L9 ${suffix}` }, {
        config, evidence: 'shot', evidenceKey: 'codes-a5-job-title-without-code',
      })
      if (title.status < 200 || title.status >= 300 || title.form.codeFieldCount !== 0
        || title.form.visibleLabels.some((label) => /رمز|كود|code/i.test(label))) {
        throw new Error(`A-5 job-title form exposed a code field or failed to create: ${JSON.stringify(title.form)}`)
      }
      const grade = await a5.createGrade(adminPage, { titleName, code: gradeCode, nameAr: 'درجة L' }, {
        config, evidence: 'shot', evidenceKey: 'codes-a5-grade-letter-required',
      })
      if (grade.status < 200 || grade.status >= 300 || !grade.form.codeVisible || !grade.form.requiredMarkerVisible) {
        throw new Error(`A-5 grade letter was not visible and marked required: ${JSON.stringify(grade.form)}`)
      }
      const readbackRaw = readonlyQuery(
        `SELECT json_build_object('title',jt.name_ar,'gradeName',g.name_ar,'gradeCode',g.code)
         FROM job_title jt JOIN grade g ON g.job_title_id=jt.id
         WHERE jt.name_ar='${titleName.replaceAll("'", "''")}' AND g.code='${gradeCode}' AND jt.archived_at IS NULL AND g.archived_at IS NULL LIMIT 1`,
        { name: 'smoke-a5-no-title-code-grade-letter-readback', config },
      ).result.trim()
      if (!readbackRaw) throw new Error('A-5 title and letter-grade were not found in the read-back.')
      writeFileSync(path.join(config.runDir, 'data/codes-a5-title-grade-code-field.json'), `${JSON.stringify({
        actor: 'U-152', titleName, titleForm: title.form, gradeForm: grade.form, readback: JSON.parse(readbackRaw),
      }, null, 2)}\n`, { mode: 0o600 })
    }
    finally { await closeContext(admin) }
  },
  a8: async () => {
    const admin = await createContext(browser, { config, userId: 'U-152' })
    let hr: Awaited<ReturnType<typeof createContext>> | undefined
    let pm: Awaited<ReturnType<typeof createContext>> | undefined
    try {
      const adminPage = await loginAs(admin, 'U-152', config)
      const clientCode = 'QA A8 Smoke Client'
      const clientName = 'QA A8 Smoke Client'
      const clientCount = Number(readonlyQuery(`SELECT count(*) FROM client WHERE name_ar='${clientName.replaceAll("'", "''")}' AND archived_at IS NULL`, { name: 'smoke-a8-existing-client', config }).result.trim())
      if (clientCount > 1) throw new Error('A-8 smoke has duplicate clients with the fixture name')
      if (!clientCount) {
        await a1.createClient(adminPage, { nameAr: clientName, nameEn: clientName }, { config })
      }
      const contractCode = 'QA-R03-SMOKE-A8-CC'
      const contractCount = Number(readonlyQuery(`SELECT count(*) FROM commercial_contract WHERE contract_number='${contractCode}'`, { name: 'smoke-a8-existing-contract', config }).result.trim())
      if (!contractCount) await a1.createCommercialContract(adminPage, { clientName: clientCode, contractNumber: contractCode, validFrom: '2026-01-01', validTo: '2026-12-31' }, { config })

      const ensureLegalEntityScope = async (login: string) => {
        const scopeCount = Number(readonlyQuery(`SELECT count(*) FROM data_scope ds JOIN user_account u ON u.id=ds.user_account_id WHERE u.login='${login}' AND ds.scope_kind='legal_entity' AND ds.withdrawn_at IS NULL AND ds.valid_from<=CURRENT_DATE AND (ds.valid_to IS NULL OR ds.valid_to>CURRENT_DATE)`, { name: `smoke-a8-${login}-legal-scope`, config }).result.trim())
        if (scopeCount > 1) throw new Error(`A-8 smoke found overlapping legal-entity scopes for ${login}`)
        if (!scopeCount) {
          const granted = await a13.grantScope(adminPage, { login, scopeKind: 'legal_entity', validFrom: '2026-01-01', reason: 'A-8 shared-action smoke: enable HR and project-manager annual calendar access.' }, { config })
          if (granted.status < 200 || granted.status >= 300) throw new Error(`A-8 smoke legal-entity scope grant failed for ${login}`)
        }
      }
      await ensureLegalEntityScope('U-133')
      await ensureLegalEntityScope('U-140')
      hr = await createContext(browser, { config, userId: 'U-133' })
      const hrPage = await loginAs(hr, 'U-133', config)
      pm = await createContext(browser, { config, userId: 'U-140' })
      const pmPage = await loginAs(pm, 'U-140', config)

      const holidayName = 'QA-R03 Smoke PH Block'
      const holidayDate = '2026-11-11'
      const holidayDays = 5
      const holidayDates = Array.from({ length: holidayDays }, (_, offset) => {
        const date = new Date(`${holidayDate}T00:00:00.000Z`)
        date.setUTCDate(date.getUTCDate() + offset)
        return date.toISOString().slice(0, 10)
      })
      const calendarCount = Number(readonlyQuery(`SELECT count(*) FROM holiday_calendar WHERE year=2026`, { name: 'smoke-a8-existing-calendar', config }).result.trim())
      if (calendarCount > 1) throw new Error('A-8 smoke has duplicate holiday calendars for 2026')
      if (!calendarCount) {
        const calendar = await a8.createHolidayCalendar(hrPage, { year: 2026 }, { config })
        if (calendar.status < 200 || calendar.status >= 300) throw new Error('A-8 holiday calendar smoke create failed')
      }
      const holidayRows = () => JSON.parse(readonlyQuery(`SELECT coalesce(json_agg(json_build_object('id',id,'date',date::text,'name',name_ar,
        'blockId',block_id,'lengthDays',length_days,'dayIndex',day_index,'confirmed',confirmed_at IS NOT NULL) ORDER BY date),'[]'::json)::text
        FROM holiday WHERE date BETWEEN '${holidayDates[0]}' AND '${holidayDates.at(-1)}' AND archived_at IS NULL`, { name: 'smoke-a8-holiday-block-readback', config }).result.trim()) as Array<{ id: string; date: string; name: string; blockId: string | null; lengthDays: number; dayIndex: number; confirmed: boolean }>
      let rows = holidayRows()
      if (rows.length && (rows.length !== holidayDays || rows.some((row, index) => row.name !== holidayName
        || row.date !== holidayDates[index] || !row.blockId || Number(row.lengthDays) !== holidayDays || Number(row.dayIndex) !== index + 1))) {
        throw new Error('A-8 smoke block dates are occupied by another holiday or an incomplete block')
      }
      if (!rows.length) {
        const created = await a8.addHoliday(hrPage, { calendarYear: 2026, date: holidayDate, name: holidayName, days: holidayDays }, { config })
        if (created.status < 200 || created.status >= 300) throw new Error('A-8 holiday smoke create failed')
        rows = holidayRows()
        if (rows.length !== holidayDays || rows.some((row, index) => row.date !== holidayDates[index] || row.name !== holidayName
          || !row.blockId || Number(row.lengthDays) !== holidayDays || Number(row.dayIndex) !== index + 1)) {
          throw new Error(`A-8 addHoliday returned before all five rows of the smoke block were saved: ${JSON.stringify(rows)}`)
        }
      }
      if (rows.some((row) => !row.confirmed)) await a8.confirmHoliday(hrPage, { holiday: holidayName }, { config })
      rows = holidayRows()
      if (rows.length !== holidayDays || rows.some((row) => !row.confirmed)) throw new Error('A-8 smoke block confirmation did not cover all five dates')
      const recognitionName = 'QA-R03 Smoke PH Recognition'
      const recognitionDate = '2026-11-16'
      const recognitionPrior = readonlyQuery(`SELECT json_build_object('id',id,'name',name_ar,'confirmed',confirmed_at IS NOT NULL)
        FROM holiday WHERE date='${recognitionDate}' AND archived_at IS NULL LIMIT 1`, { name: 'smoke-a8-recognition-date', config }).result.trim()
      if (recognitionPrior) {
        const row = JSON.parse(recognitionPrior) as { id: string; name: string; confirmed: boolean }
        if (row.name !== recognitionName) throw new Error('A-8 smoke recognition date is occupied by another holiday')
        if (!row.confirmed) await a8.confirmHoliday(hrPage, { holidayId: row.id }, { config })
      } else {
        const created = await a8.addHoliday(hrPage, { calendarYear: 2026, date: recognitionDate, name: recognitionName, days: 1 }, { config })
        if (created.status < 200 || created.status >= 300) throw new Error('A-8 recognition holiday create failed')
        const id = readonlyQuery(`SELECT id FROM holiday WHERE date='${recognitionDate}' AND archived_at IS NULL`, { name: 'smoke-a8-recognition-id', config }).result.trim()
        if (!id) throw new Error('A-8 smoke could not read the exact recognition holiday id')
        await a8.confirmHoliday(hrPage, { holidayId: id }, { config })
      }
      await a8.setClientRecognition(pmPage, { holiday: recognitionName, client: clientName, recognised: true }, { config })
      const archivedBlock = await a8.archiveHoliday(hrPage, { holidayId: rows[0]!.id }, { config })
      if (archivedBlock.status < 200 || archivedBlock.status >= 300) throw new Error('A-8 exact-row block archive smoke failed')
      const activeAfterArchive = holidayRows()
      const archivedAfterArchive = JSON.parse(readonlyQuery(`SELECT coalesce(json_agg(json_build_object('date',date::text,'name',name_ar,
        'blockId',block_id,'lengthDays',length_days,'dayIndex',day_index) ORDER BY date),'[]'::json)::text
        FROM holiday WHERE date BETWEEN '${holidayDates[0]}' AND '${holidayDates.at(-1)}' AND archived_at IS NOT NULL`, { name: 'smoke-a8-holiday-block-archive-readback', config }).result.trim()) as Array<{ date: string; name: string; blockId: string | null; lengthDays: number; dayIndex: number }>
      if (activeAfterArchive.length !== 0 || archivedAfterArchive.length !== holidayDays
        || archivedAfterArchive.some((row, index) => row.date !== holidayDates[index] || row.name !== holidayName
          || !row.blockId || Number(row.lengthDays) !== holidayDays || Number(row.dayIndex) !== index + 1)) {
        throw new Error('A-8 archive by exact block row did not archive all five smoke dates')
      }
      await a8.listHolidays(hrPage, { year: 2026, archived: 'all' }, { config })
    } finally {
      if (pm) await closeContext(pm)
      if (hr) await closeContext(hr)
      await closeContext(admin)
    }
  },
  a11: async () => {
    const admin = await createContext(browser, { config, userId: 'U-152' })
    const owner = await createContext(browser, { config, userId: 'U-104' })
    try {
      const adminPage = await loginAs(admin, 'U-152', config)
      const ownerPage = await loginAs(owner, 'U-104', config)
      const clientCode = 'QA A11 Smoke Client'
      const clientName = 'QA A11 Smoke Client'
      const clientCount = Number(readonlyQuery(`SELECT count(*) FROM client WHERE name_ar='${clientCode.replaceAll("'", "''")}' AND archived_at IS NULL`, { name: 'smoke-a11-existing-client', config }).result.trim())
      if (!clientCount) {
        await a1.createClient(adminPage, { nameAr: clientName, nameEn: clientName }, { config })
      }
      const siteName = 'QA A11 Smoke Site'
      const siteCount = Number(readonlyQuery(`SELECT count(*) FROM site WHERE name_ar='${siteName}'`, { name: 'smoke-a11-existing-site', config }).result.trim())
      if (!siteCount) await a2.createSite(adminPage, { client: clientCode, nameAr: siteName, nameEn: 'QA A11 Smoke Site' }, { config })
      const assigned = Number(readonlyQuery(`SELECT count(*) FROM site WHERE name_ar='${siteName}' AND profile_id IS NOT NULL`, { name: 'smoke-a11-profile-assignment', config }).result.trim())
      if (!assigned) {
        const profiles = await a11.readProfiles(ownerPage, { config })
        const profile = 'الفوسفات — شفتات'
        if (!profiles.some((row) => row.text.includes(profile))) throw new Error('A-11 has no available site profile for the smoke application')
        const applied = await a11.applyProfileToSite(ownerPage, { profile, site: siteName, reason: 'A-11 shared action smoke' }, { config })
        if (applied.status < 200 || applied.status >= 300) throw new Error('A-11 profile-application smoke failed')
      } else process.stdout.write('SKIP a11.applyProfileToSite reason=smoke site already has a profile\n')
      const verified = Number(readonlyQuery(`SELECT count(*) FROM site WHERE name_ar='${siteName}' AND profile_id IS NOT NULL`, { name: 'smoke-a11-profile-assignment-readback', config }).result.trim())
      if (verified !== 1) throw new Error('A-11 profile-application read-back failed')
      const profile = 'الفوسفات — شفتات'
      const siteOptions = await a11.inspectApplySiteOptions(ownerPage, { profile }, { config, evidence: 'shot', evidenceKey: 'codes-a11-apply-site-picker-client-labels' })
      if (siteOptions.length === 0 || siteOptions.some((option) => !option.text.includes(' · '))) throw new Error('A-11 apply-site picker omitted the client name.')
      const firstClone = await a11.cloneProfileUsingProposal(ownerPage, { profile }, { config })
      const secondClone = await a11.cloneProfileUsingProposal(ownerPage, { profile }, { config })
      if (firstClone.proposedName === secondClone.proposedName) throw new Error(`A-11 proposed clone names collided: ${firstClone.proposedName}`)
      const collision = await a11.probeCloneNameCollision(ownerPage, { profile, name: firstClone.proposedName }, { config, evidence: 'shot', evidenceKey: 'codes-a11-clone-collision-in-dialog' })
      if (collision.status < 400 || !collision.dialogText.includes('تعذّر الاستنساخ')) throw new Error(`A-11 collision was not shown inside the clone dialog: ${JSON.stringify(collision)}`)
      mkdirSync(path.join(config.runDir, 'data'), { recursive: true, mode: 0o700 })
      writeFileSync(path.join(config.runDir, 'data/codes-a11-clone-proposals.json'), `${JSON.stringify({
        actor: 'U-104', profile,
        proposals: [firstClone.proposedName, secondClone.proposedName],
        collision: { status: collision.status, dialogText: collision.dialogText, payload: collision.payload },
      }, null, 2)}\n`, { mode: 0o600 })
    } finally {
      await closeContext(admin)
      await closeContext(owner)
    }
  },
  't5-timesheet-reason-names': async () => {
    const fixtureRaw = readonlyQuery(
      `WITH target AS (SELECT CURRENT_DATE + 1 AS entry_date),
       actor AS (SELECT id FROM user_account WHERE login='U-140'),
       reason AS (
         SELECT name_ar FROM reason_code
          WHERE domain='attendance_correction' AND retired_at IS NULL AND requires_note=false
          ORDER BY name_ar,id LIMIT 1
       ),
       default_reason AS (
         SELECT name_ar FROM reason_code
          WHERE domain='attendance_correction' AND retired_at IS NULL AND requires_note=true
          ORDER BY name_ar,id LIMIT 1
       ),
       candidates AS (
         SELECT DISTINCT ON (p.id)
           p.master_job_number, ec.id AS contract_id, ec.department_id, d.name_ar AS department_name,
           s.name_ar AS site_name, c.name_ar AS client_name, target.entry_date,
           reason.name_ar AS reason_name, default_reason.name_ar AS default_reason_name,
           count(*) OVER (PARTITION BY p.id) AS active_contract_count
         FROM target
         JOIN employment_contract ec ON ec.effective_from <= target.entry_date
           AND (ec.effective_to IS NULL OR target.entry_date < ec.effective_to)
           AND ec.status <> 'suspended'
         JOIN person p ON p.id=ec.person_id
         JOIN department d ON d.id=ec.department_id
         JOIN site s ON s.id=d.site_id
         JOIN client c ON c.id=s.client_id
         JOIN actor ON true
         JOIN data_scope ds ON ds.user_account_id=actor.id AND ds.withdrawn_at IS NULL
           AND ds.valid_from <= target.entry_date AND (ds.valid_to IS NULL OR target.entry_date < ds.valid_to)
           AND ds.scope_kind='client' AND ds.scope_ref=c.id
         JOIN reason ON true
         JOIN default_reason ON true
         WHERE p.master_job_number IS NOT NULL
           AND NOT EXISTS (SELECT 1 FROM attendance_record ar
             WHERE ar.employment_contract_id=ec.id AND ar.entry_date=target.entry_date AND NOT ar.voided_by_reattribution)
           AND NOT EXISTS (SELECT 1 FROM accounting_period ap
             WHERE ap.department_id=d.id AND ap.year_month=to_char(target.entry_date,'YYYY-MM') AND ap.status IN ('proposed','closed'))
         ORDER BY p.id,ec.id
       )
       SELECT json_build_object('employeeNumber',master_job_number,'entryDate',entry_date::text,
         'reasonName',reason_name,'defaultReasonName',default_reason_name)
         FROM candidates WHERE active_contract_count=1 ORDER BY master_job_number LIMIT 1`,
      { name: 'smoke-t5-timesheet-reason-fixture', config },
    ).result.trim()
    if (!fixtureRaw) throw new HarnessError('CONFIGURATION', 'T-5 timesheet reason smoke needs an in-scope employee with an effective contract and an open day tomorrow.')
    const fixture = JSON.parse(fixtureRaw) as {
      employeeNumber: string; entryDate: string; reasonName: string; defaultReasonName: string
    }
    const directory = path.join(config.runDir, 'data', 'imports')
    mkdirSync(directory, { recursive: true, mode: 0o700 })
    const suffix = Date.now().toString(36)
    const headers = ['رقم الموظف', 'التاريخ', 'دخول', 'خروج', 'السبب']
    const makeCsv = (reason: string) => `${headers.join(',')}\n${[fixture.employeeNumber, fixture.entryDate, '08:00', '16:00', reason]
      .map(value => `"${value.replaceAll('"', '""')}"`).join(',')}\n`
    const acceptedFile = path.join(directory, `codes-t5-reason-name-${suffix}.csv`)
    const oldCodeFile = path.join(directory, `codes-t5-legacy-code-${suffix}.csv`)
    writeFileSync(acceptedFile, makeCsv(fixture.reasonName), { encoding: 'utf8', mode: 0o600 })
    writeFileSync(oldCodeFile, makeCsv('RC-03'), { encoding: 'utf8', mode: 0o600 })

    const manager = await createContext(browser, { config, userId: 'U-140' })
    try {
      const managerPage = await loginAs(manager, 'U-140', config)
      const mapping = {
        employee_number: headers[0]!, date: headers[1]!, in: headers[2]!, out: headers[3]!, reason_code: headers[4]!,
      }
      const oldCode = await t5.uploadTimesheetReasonPreview(managerPage, {
        filePath: oldCodeFile, defaultReasonName: fixture.defaultReasonName, mapping,
      }, { config, evidence: 'shot', evidenceKey: 'codes-t5-legacy-code-refused' })
      const refusedRow = oldCode.rows[0]
      if (oldCode.previewHttpStatus !== 200 || oldCode.counts.rows !== 1 || oldCode.counts.reject !== 1
        || refusedRow?.verdict !== 'reject' || !refusedRow.errorCodes.includes('reason_invalid')
        || refusedRow.errorMessageAr !== 'اكتب اسم السبب كما يظهر في القائمة') {
        throw new Error(`T-5 did not refuse legacy RC-03 with the plain name-required message: ${JSON.stringify(oldCode)}`)
      }
      const accepted = await t5.uploadTimesheetReasonPreview(managerPage, {
        filePath: acceptedFile, defaultReasonName: fixture.defaultReasonName, mapping,
      }, { config, evidence: 'shot', evidenceKey: 'codes-t5-reason-name-accepted' })
      const acceptedRow = accepted.rows[0]
      if (accepted.previewHttpStatus !== 200 || accepted.counts.rows !== 1 || accepted.counts.create !== 1
        || accepted.counts.reject !== 0 || acceptedRow?.verdict !== 'create' || acceptedRow.errorCodes.length !== 0) {
        throw new Error(`T-5 rejected a row whose reason column held its Arabic catalogue name: ${JSON.stringify(accepted)}`)
      }
      const confirmed = await t5.confirmTimesheetImport(managerPage, {
        config, evidence: 'shot', evidenceKey: 'codes-t5-reason-name-confirmed',
      })
      const importedRow = confirmed.rows[0]
      if (confirmed.httpStatus !== 200 || confirmed.status !== 'confirmed' || confirmed.counts.created !== 1
        || confirmed.counts.rejected !== 0 || confirmed.counts.failed !== 0
        || importedRow?.outcome !== 'created' || !importedRow.attendanceRecordId
        || importedRow.entryDate !== fixture.entryDate || !confirmed.importId) {
        throw new Error(`T-5 did not create the accepted Arabic-name row: ${JSON.stringify(confirmed)}`)
      }
      if (!/^[A-Za-z0-9_-]+$/.test(confirmed.importId) || !/^[A-Za-z0-9_-]+$/.test(importedRow.attendanceRecordId)) {
        throw new HarnessError('CONFIGURATION', 'T-5 returned an unexpected identifier format for readback.')
      }
      const readbackRaw = readonlyQuery(
        `SELECT json_build_object(
           'importStatus', ti.status,
           'previewVerdict', tir.verdict,
           'resultOutcome', tir.result_outcome,
           'attendanceRecordId', ar.id,
           'employeeNumber', p.master_job_number,
           'entryDate', ar.entry_date::text,
           'source', ar.source_flag,
           'reasonCell', tir.raw->'display'->>'السبب',
           'defaultReasonName', default_reason.name_ar
         )
         FROM timesheet_import ti
         JOIN timesheet_import_row tir ON tir.import_id=ti.id AND tir.result_record_id IS NOT NULL
         JOIN attendance_record ar ON ar.id=tir.result_record_id
         JOIN person p ON p.id=ar.person_id
         JOIN reason_code default_reason ON default_reason.id=ti.default_reason_code_id
         WHERE ti.id='${confirmed.importId}'`,
        { name: 'smoke-t5-confirmed-name-readback', config },
      ).result.trim()
      const readback = readbackRaw ? JSON.parse(readbackRaw) as Record<string, unknown> : null
      if (!readback || readback.importStatus !== 'confirmed' || readback.previewVerdict !== 'create'
        || readback.resultOutcome !== 'created' || readback.attendanceRecordId !== importedRow.attendanceRecordId
        || readback.employeeNumber !== fixture.employeeNumber || readback.entryDate !== fixture.entryDate
        || readback.source !== 'يدوي' || readback.reasonCell !== fixture.reasonName
        || readback.defaultReasonName !== fixture.defaultReasonName
        || readback.defaultReasonName === readback.reasonCell) {
        throw new Error(`T-5 confirmation readback did not retain the Arabic row reason and created record: ${JSON.stringify(readback)}`)
      }
      writeFileSync(path.join(config.runDir, 'data/codes-t5-timesheet-reason-import.json'), `${JSON.stringify({
        actor: 'U-140', fixture, oldCode, accepted, confirmed, readback,
      }, null, 2)}\n`, { encoding: 'utf8', mode: 0o600 })
    } finally { await closeContext(manager) }
  },
  a6: async () => {
    const hr = await createContext(browser, { config, userId: 'U-133' })
    try {
      const hrPage = await loginAs(hr, 'U-133', config)
      const nationality = await a6.inspectNationalityCodeConstraints(hrPage, {}, { config, evidence: 'shot', evidenceKey: 'codes-a6-nationality-code-readonly-edit' })
      if (!nationality.create.requiredMarker || nationality.create.value !== '' || !nationality.edit.readOnly || !nationality.edit.value) {
        throw new Error(`A-6 nationality ISO code constraints did not match create/edit expectations: ${JSON.stringify(nationality)}`)
      }

      const missingIsoName = `QA L9 nationality missing ISO ${Date.now().toString(36)}`
      try {
        await a6.createLookup(hrPage, { domain: 'nationalities', label: 'الجنسيات', nameLabel: 'الجنسية', nameAr: missingIsoName }, {
          config, evidence: 'shot', evidenceKey: 'codes-a6-nationality-missing-iso-refusal',
        })
        throw new Error('A-6 accepted a nationality without its ISO code.')
      } catch (error) {
        if (!(error instanceof ProductError) || (error.status ?? 0) < 400) throw error
      }
      await a6.cancelLookupEditor(hrPage, {}, { config })

      const suffix = Date.now().toString(36)
      const bankName = `QA L9 bank ${suffix}`
      const bank = await a6.createLookup(hrPage, { domain: 'banks', label: 'البنوك', nameLabel: 'البنك', nameAr: bankName }, {
        config, evidence: 'shot', evidenceKey: 'codes-a6-bank-created-without-code',
      })
      if (bank.status < 200 || bank.status >= 300) throw new Error('A-6 bank create without a code failed.')
      const bankRows = await a6.readLookup(hrPage, { domain: 'banks', label: 'البنوك' }, { config })
      if (!bankRows.some(row => Object.values(row).includes(bankName))) throw new Error('A-6 bank without a code was not visible after create.')
      const duplicateBank = await a6.probeDuplicateLookupName(hrPage, {
        domain: 'banks', label: 'البنوك', nameLabel: 'البنك', nameAr: bankName,
      }, { config, evidence: 'shot', evidenceKey: 'codes-a6-duplicate-bank-refusal' })
      if (duplicateBank.status < 400) throw new Error(`A-6 accepted a duplicate bank name: ${JSON.stringify(duplicateBank)}`)
      await a6.cancelLookupEditor(hrPage, {}, { config })

      const exchangeName = `QA L9 exchange house ${suffix}`
      const exchange = await a6.createLookup(hrPage, {
        domain: 'exchange-houses', label: 'شركات الصرافة', nameLabel: 'شركة الصرافة', nameAr: exchangeName,
      }, { config, evidence: 'shot', evidenceKey: 'codes-a6-exchange-house-created-without-code' })
      if (exchange.status < 200 || exchange.status >= 300) throw new Error('A-6 exchange-house create without a code failed.')
      const exchangeRows = await a6.readLookup(hrPage, { domain: 'exchange-houses', label: 'شركات الصرافة' }, { config })
      if (!exchangeRows.some(row => Object.values(row).includes(exchangeName))) throw new Error('A-6 exchange house without a code was not visible after create.')
      const duplicateExchange = await a6.probeDuplicateLookupName(hrPage, {
        domain: 'exchange-houses', label: 'شركات الصرافة', nameLabel: 'شركة الصرافة', nameAr: exchangeName,
      }, { config, evidence: 'shot', evidenceKey: 'codes-a6-duplicate-exchange-house-refusal' })
      if (duplicateExchange.status < 400) throw new Error(`A-6 accepted a duplicate exchange-house name: ${JSON.stringify(duplicateExchange)}`)
    } finally { await closeContext(hr) }
  },
  a7: async () => {
    const hr = await createContext(browser, { config, userId: 'U-133' })
    try {
      const hrPage = await loginAs(hr, 'U-133', config)
      const name = `QA L9 leave type ${Date.now().toString(36)}`
      const created = await a7.createType(hrPage, { kind: 'other', name }, {
        config, evidence: 'shot', evidenceKey: 'codes-a7-type-created-without-code',
      })
      if (created.status < 200 || created.status >= 300 || !created.typeId) throw new Error(`A-7 leave type create with a semantic kind failed: ${JSON.stringify(created)}`)
      const kindReadback = Number(readonlyQuery(
        `SELECT count(*) FROM leave_type WHERE id='${created.typeId}' AND kind='other' AND archived_at IS NULL`,
        { name: 'smoke-a7-kind-readback', config },
      ).result.trim())
      if (kindReadback !== 1) throw new Error('A-7 leave type kind did not persist.')
      const liveKinds = readonlyQuery(
        "SELECT COALESCE(string_agg(DISTINCT kind, ',' ORDER BY kind), '') FROM leave_type WHERE archived_at IS NULL",
        { name: 'smoke-a7-live-kinds', config },
      ).result.trim().split(',').filter(Boolean)
      const inspection = await a7.inspectTypeKindConstraints(hrPage, { typeName: name }, {
        config, evidence: 'shot', evidenceKey: 'codes-a7-kind-readonly-and-unused-options',
      })
      const offeredKinds = inspection.kindOptions.map(option => option.value)
      const alreadyUsedKinds = offeredKinds.filter(kind => liveKinds.includes(kind) && kind !== 'other')
      if (alreadyUsedKinds.length || !offeredKinds.includes('other')) {
        throw new Error(`A-7 create options included a used kind or omitted the repeatable «other» kind: ${JSON.stringify({ offeredKinds, liveKinds })}`)
      }
      if (!inspection.kindLabel || inspection.kindTag !== 'span' || inspection.editableControlsInKindField !== 0) {
        throw new Error(`A-7 kind was not rendered as read-only selected detail: ${JSON.stringify(inspection)}`)
      }
      if (inspection.fieldLabels.some(label => /رمز|كود/i.test(label))) throw new Error('A-7 leave type form still exposes a code field.')
    } finally { await closeContext(hr) }
  },
  'a7-kind-inspection': async () => {
    const hr = await createContext(browser, { config, userId: 'U-133' })
    try {
      const hrPage = await loginAs(hr, 'U-133', config)
      const existingName = readonlyQuery(
        "SELECT name_ar FROM leave_type WHERE archived_at IS NULL ORDER BY name_ar LIMIT 1",
        { name: 'smoke-a7-existing-type', config },
      ).result.trim()
      if (!existingName) throw new HarnessError('CONFIGURATION', 'The QA clone has no live leave type for the A-7 read-only kind check.')
      const inspection = await a7.inspectTypeKindConstraints(hrPage, { typeName: existingName }, {
        config, evidence: 'shot', evidenceKey: 'codes-a7-kind-readonly-and-unused-options',
      })
      const liveKinds = readonlyQuery(
        "SELECT COALESCE(string_agg(DISTINCT kind, ',' ORDER BY kind), '') FROM leave_type WHERE archived_at IS NULL",
        { name: 'smoke-a7-live-kinds', config },
      ).result.trim().split(',').filter(Boolean)
      const offeredKinds = inspection.kindOptions.map(option => option.value)
      if (offeredKinds.some(kind => kind !== 'other' && liveKinds.includes(kind)) || !offeredKinds.includes('other') || !inspection.kindLabel || inspection.kindTag !== 'span' || inspection.editableControlsInKindField !== 0) {
        throw new Error(`A-7 kind options or read-only detail did not match expectations: ${JSON.stringify({ inspection, liveKinds })}`)
      }
      if (inspection.fieldLabels.some(label => /رمز|كود/i.test(label))) throw new Error('A-7 create form still exposes a code field.')
    } finally { await closeContext(hr) }
  },
  'a7-set-accrual-rule': async () => {
    const hr = await createContext(browser, { config, userId: 'U-133' })
    try {
      const page = await loginAs(hr, 'U-133', config)
      const type = JSON.parse(readonlyQuery(
        `SELECT json_build_object('id', id, 'name', name_ar, 'rule', accrual_rule)
           FROM leave_type WHERE kind='annual' AND archived_at IS NULL ORDER BY id LIMIT 1`,
        { name: 'smoke-a7-annual-accrual-type', config },
      ).result.trim()) as { id?: string; name?: string; rule?: string }
      if (!type.id || !type.name || !type.rule) throw new HarnessError('CONFIGURATION', 'A-7 policy smoke needs an existing annual leave type.')
      const originalRule = type.rule as NonNullable<a7.LeaveTypeDraft['accrualRule']>
      try {
        const changed = await a7.setAccrualRule(page, {
          typeName: type.name,
          typeId: type.id,
          accrualRule: 'annual_grant_prorated_first_year',
        }, { config, evidence: 'shot', evidenceKey: 'g84-a7-first-year-proration-policy' })
        if (changed.status < 200 || changed.status >= 300) throw new Error(`A-7 accrual-policy save returned HTTP ${changed.status}.`)
        const saved = readonlyQuery(
          `SELECT accrual_rule FROM leave_type WHERE id='${type.id}' AND archived_at IS NULL`,
          { name: 'smoke-a7-first-year-policy-readback', config },
        ).result.trim()
        if (saved !== 'annual_grant_prorated_first_year') throw new Error(`A-7 did not persist the selected annual proration policy: ${saved}`)
        process.stdout.write(`PASS a7.setAccrualRule ${JSON.stringify({ actor: 'U-133', typeName: type.name, accrualRule: saved })}\n`)
      } finally {
        if (originalRule !== 'annual_grant_prorated_first_year') {
          await a7.setAccrualRule(page, { typeName: type.name, typeId: type.id, accrualRule: originalRule }, { config })
        }
      }
    } finally { await closeContext(hr) }
  },
  'a7-create': async () => {
    const hr = await createContext(browser, { config, userId: 'U-133' })
    try {
      const page = await loginAs(hr, 'U-133', config)
      const name = `نوع اختبار بلا أجر ${Date.now().toString().slice(-6)}`
      const availableKind = JSON.parse(readonlyQuery(
        `SELECT COALESCE(json_agg(k.kind ORDER BY k.position), '[]'::json) FROM (VALUES ('annual',1),('sick',2),('bereavement',3),('unpaid',4),('other',5)) AS k(kind,position) WHERE NOT EXISTS (SELECT 1 FROM leave_type lt WHERE lt.kind=k.kind)`,
        { name: 'smoke-a7-available-kinds', config },
      ).result.trim() || '[]') as string[]
      const kind = availableKind[0]
      if (!kind) throw new HarnessError('CONFIGURATION', 'A-7 smoke requires one unused leave kind in the lane DB.')
      const created = await a7.createType(page, {
        kind: kind as 'annual' | 'sick' | 'bereavement' | 'unpaid' | 'other',
        name,
        annualEntitlement: '0.00',
        accrualRule: 'none',
        windowKind: 'per_contract_year',
        carriesOver: false,
        expiresWithContractYear: false,
        balanceCap: null,
        requiresDocument: false,
        directGrant: false,
        countsTowardRest: false,
        tiers: [{ fromDay: 1, toDay: null, percentage: '0.00', conditionKind: 'none', evidenceRequired: false }],
      }, { config })
      if (created.status !== 201) throw new Error(`A-7 create returned HTTP ${created.status}; expected 201.`)
      const readback = await a7.readTypeTiers(page, { typeName: name }, {
        config, evidence: 'shot', evidenceKey: 'R02-A7-zero-tier-readback',
      })
      if (!readback.tiers.some((tier) => tier.percentage === '0.00' && tier.fromDay === 1 && tier.toDay === null)) {
        throw new Error(`A-7 saved tier readback did not contain the explicit 0.00% tier: ${JSON.stringify(readback)}`)
      }
      const safe = { action: 'a7.createType', actor: 'U-133', status: created.status, tierCount: readback.tiers.length, percentage: '0.00' }
      writeFileSync(path.join(config.runDir, 'data', 'action-smoke-a7-create.json'), `${JSON.stringify(safe, null, 2)}\n`, { mode: 0o600 })
      process.stdout.write(`PASS a7.createType ${JSON.stringify(safe)}\n`)
    } finally { await closeContext(hr) }
  },
  'b2-e20-unpaired': async () => {
    const employeesPath = path.join(config.worktree, 'docs/self-learning/cohorts/phosphate-2026-07/reference/employees.json')
    const employeeDoc = JSON.parse(readFileSync(employeesPath, 'utf8')) as { employees?: Array<{ alias?: { value?: string }; name?: { value?: string } }> }
    const employee = employeeDoc.employees?.find((row) => row.alias?.value === 'E20')
    const sourceName = employee?.name?.value
    if (!sourceName) throw new HarnessError('CONFIGURATION', 'T-7 smoke cannot resolve alias E20 from the reference cohort.')
    const escapedName = sourceName.replaceAll("'", "''")
    const siteRaw = readonlyQuery(
      `SELECT json_build_object('id', s.id, 'name', s.name_ar)
         FROM person p
         JOIN employment_contract ec ON ec.person_id = p.id
         JOIN site s ON s.id = ec.site_id
        WHERE p.name_ar = '${escapedName}' AND ec.effective_from <= DATE '2026-07-10'
          AND (ec.effective_to IS NULL OR ec.effective_to > DATE '2026-07-10')
        ORDER BY ec.effective_from DESC LIMIT 1`,
      { name: 'r02-b2-e20-site-alias', config },
    ).result.trim()
    if (!siteRaw) throw new HarnessError('CONFIGURATION', 'T-7 smoke could not resolve E20 employment site in the guarded clone.')
    const site = JSON.parse(siteRaw) as { id?: string; name?: string }
    if (!site.id || !site.name) throw new HarnessError('CONFIGURATION', 'T-7 smoke resolved an incomplete employment site.')

    const owner = await createContext(browser, { config, userId: 'U-140' })
    try {
      const page = await loginAs(owner, 'U-140', config)
      const unfiltered = await t7.listQueueByKind(page, { kind: 'unpaired_punch' }, {
        config, evidence: 'none',
      })
      const scoped = await t7.listQueueByKind(page, { kind: 'unpaired_punch', siteName: site.name }, {
        config, evidence: 'none',
      })
      const datesForAlias = (rows: Array<{ person_name_ar?: string; entry_date_label?: string }>) => rows
        .filter((row) => row.person_name_ar === sourceName)
        .map((row) => {
          const label = String(row.entry_date_label ?? '').trim()
          const match = label.match(/(\d{2})\/(\d{2})\/(\d{4})/)
          return match ? `${match[3]}-${match[2]}-${match[1]}` : label
        })
        .sort()
      const allDates = datesForAlias(unfiltered.rows)
      const scopedDates = datesForAlias(scoped.rows)
      const expected = ['2026-07-10', '2026-07-12', '2026-07-23']
      if (JSON.stringify(allDates) !== JSON.stringify(expected) || JSON.stringify(scopedDates) !== JSON.stringify(expected)) {
        throw new Error(`T-7 E20 rows were not present in both lists: ${JSON.stringify({ unfilteredCount: unfiltered.rows.length, allDates, scopedCount: scoped.rows.length, scopedDates })}`)
      }
      const safe = {
        actor: 'U-140', kind: 'unpaired_punch', alias: 'E20',
        unfilteredTotal: unfiltered.rows.length, unfilteredAliasDates: allDates,
        siteFilteredTotal: scoped.rows.length, siteFilteredAliasDates: scopedDates,
      }
      writeFileSync(path.join(config.runDir, 'data', 'b2-t7-after.json'), `${JSON.stringify(safe, null, 2)}\n`, { mode: 0o600 })
      process.stdout.write(`PASS t7.listQueueByKind ${JSON.stringify(safe)}\n`)
    } finally { await closeContext(owner) }
  },
  'b1-e12-jul29': async () => {
    const employeesPath = path.join(config.worktree, 'docs/self-learning/cohorts/phosphate-2026-07/reference/employees.json')
    const employeeDoc = JSON.parse(readFileSync(employeesPath, 'utf8')) as { employees?: Array<{ alias?: { value?: string }; name?: { value?: string } }> }
    const employee = employeeDoc.employees?.find((row) => row.alias?.value === 'E12')
    const sourceName = employee?.name?.value
    if (!sourceName) throw new HarnessError('CONFIGURATION', 'T-2 clock smoke cannot resolve alias E12 from the reference cohort.')
    const escapedName = sourceName.replaceAll("'", "''")
    const scopeRaw = readonlyQuery(
      `SELECT json_build_object('site', s.name_ar, 'department', d.name_ar)
         FROM person p
         JOIN employment_contract ec ON ec.person_id = p.id
         JOIN site s ON s.id = ec.site_id
         JOIN department d ON d.id = ec.department_id
        WHERE p.name_ar = '${escapedName}' AND ec.effective_from <= DATE '2026-07-29'
          AND (ec.effective_to IS NULL OR ec.effective_to > DATE '2026-07-29')
        ORDER BY ec.effective_from DESC LIMIT 1`,
      { name: 'r02-b1-e12-t2-scope', config },
    ).result.trim()
    if (!scopeRaw) throw new HarnessError('CONFIGURATION', 'T-2 clock smoke could not resolve E12 employment scope in the OC clone.')
    const scope = JSON.parse(scopeRaw) as { site?: string; department?: string }
    if (!scope.site || !scope.department) throw new HarnessError('CONFIGURATION', 'T-2 clock smoke resolved an incomplete employment scope.')

    const owner = await createContext(browser, { config, userId: 'U-140' })
    try {
      const page = await loginAs(owner, 'U-140', config)
      const cell = await t2.readDailySheetGridCell(page, {
        date: '2026-07-29', site: scope.site, department: scope.department, worker: sourceName,
      }, { config, evidence: 'none' })
      const toAmmanClock = (value: string) => {
        const instant = new Date(value)
        if (Number.isNaN(instant.valueOf())) return value.match(/T(\d{2}:\d{2})/)?.[1] ?? value
        return new Intl.DateTimeFormat('en-GB', { timeZone: 'Asia/Amman', hour: '2-digit', minute: '2-digit', hourCycle: 'h23' }).format(instant)
      }
      const segments = cell.segments.map((segment) => ({ in: toAmmanClock(String(segment.in_at ?? '')), out: toAmmanClock(String(segment.out_at ?? '')), origin: segment.origin }))
      const expected = [{ in: '05:31', out: '18:38', origin: 'device' }, { in: '19:00', out: '20:00', origin: 'supervisor_typed' }]
      if (cell.segmentCount !== 2 || JSON.stringify(segments) !== JSON.stringify(expected)) {
        throw new Error(`T-2 E12 July 29 clocks differed from PD-712 expectations: ${JSON.stringify({ segmentCount: cell.segmentCount, segments })}`)
      }
      const safe = { actor: 'U-140', screen: 'T-2', alias: 'E12', date: cell.date, recordPresent: cell.recordPresent, segmentCount: cell.segmentCount, localSegments: segments }
      writeFileSync(path.join(config.runDir, 'data', 'b1-t2-e12-jul29.json'), `${JSON.stringify(safe, null, 2)}\n`, { mode: 0o600 })
      process.stdout.write(`PASS t2.readDailySheetGridCell ${JSON.stringify(safe)}\n`)
    } finally { await closeContext(owner) }
  },
  'p7-add': async () => {
    const targetPeriod = requiredSmokeEnv('TAJWAL_E2E_P7_TARGET_PERIOD', /^\d{4}-(?:0[1-9]|1[0-2])$/)
    const employeesPath = path.join(config.worktree, 'docs/self-learning/cohorts/phosphate-2026-07/reference/employees.json')
    const employeeDoc = JSON.parse(readFileSync(employeesPath, 'utf8')) as { employees?: Array<{ alias?: { value?: string }; name?: { value?: string } }> }
    const e12 = employeeDoc.employees?.find((row) => row.alias?.value === 'E12')
    const sourceName = e12?.name?.value
    if (!sourceName) throw new HarnessError('CONFIGURATION', 'P-7 action smoke cannot resolve alias E12 from the reference cohort.')
    const escapedName = sourceName.replaceAll("'", "''")
    const personSearch = readonlyQuery(
      `SELECT master_job_number FROM person WHERE name_ar='${escapedName}' ORDER BY master_job_number LIMIT 1`,
      { name: 'r02-p7-smoke-person-alias', config },
    ).result.trim()
    if (!personSearch) throw new HarnessError('CONFIGURATION', 'P-7 action smoke alias E12 is missing from this QA clone.')

    const suffix = Date.now().toString().slice(-6)
    const categoryLabel = `استقطاع اختبار ${suffix}`
    const admin = await createContext(browser, { config, userId: 'U-152' })
    try {
      const adminPage = await loginAs(admin, 'U-152', config)
      const category = await a6.createLookup(adminPage, {
        domain: 'settlement-categories', label: 'فئات التسويات', nameLabel: 'الفئة',
        nameAr: categoryLabel, sign: -1,
      }, { config })
      if (category.status !== 201) throw new Error(`A-6 negative-category create returned HTTP ${category.status}; expected 201.`)
    } finally { await closeContext(admin) }

    const payroll = await createContext(browser, { config, userId: 'U-104' })
    try {
      const page = await loginAs(payroll, 'U-104', config)
      const created = await p7.addComponent(page, {
        personSearch, categoryLabel, sign: -1, amount: '0.01', targetPeriod,
        reason: 'Reusable P-7 action smoke',
      }, { config })
      if (created.status !== 201) throw new Error(`P-7 action returned HTTP ${created.status}; expected 201.`)
      const slip = await p4.readPayslip(page, { person: personSearch, month: targetPeriod }, {
        config, evidence: 'none',
      })
      const line = slip.lines.find((candidate) => candidate.id === created.id)
      if (!line) throw new Error('P-4 readback did not show the P-7 component on the target payslip.')
      const safe = {
        action: 'p7.addComponent', actor: 'U-104', alias: 'E12', status: created.status,
        categorySign: -1, amount: '-0.0100', targetPeriod, readbackLineType: line.type,
      }
      writeFileSync(path.join(config.runDir, 'data', 'action-smoke-p7-add.json'), `${JSON.stringify(safe, null, 2)}\n`, { mode: 0o600 })
      process.stdout.write(`PASS p7.addComponent ${JSON.stringify(safe)}\n`)
    } finally { await closeContext(payroll) }
  },
  'b5-c16-p7': async () => {
    const targetPeriod = '2026-07'
    const employeesPath = path.join(config.worktree, 'docs/self-learning/cohorts/phosphate-2026-07/reference/employees.json')
    const employeeDoc = JSON.parse(readFileSync(employeesPath, 'utf8')) as { employees?: Array<{ alias?: { value?: string }; name?: { value?: string } }> }
    const c16 = employeeDoc.employees?.find((row) => row.alias?.value === 'E20')
    const sourceName = c16?.name?.value
    if (!sourceName) throw new HarnessError('CONFIGURATION', 'C16 smoke cannot resolve alias E20 from the reference cohort.')
    const escapedName = sourceName.replaceAll("'", "''")
    const subjectRaw = readonlyQuery(
      `SELECT json_build_object(
         'scope', d.name_ar,
         'sequence', r.sequence,
         'status', r.status,
         'frozen', r.frozen,
         'period', trim(ap.year_month::text)
       )
         FROM person p
         JOIN employment_contract ec ON ec.person_id = p.id
         JOIN payslip s ON s.person_id = p.id AND s.employment_contract_id = ec.id
         JOIN payroll_run r ON r.id = s.payroll_run_id
         JOIN accounting_period ap ON ap.id = r.accounting_period_id
         JOIN department d ON d.id = ap.department_id
        WHERE p.name_ar = '${escapedName}'
          AND trim(ap.year_month::text) = '2026-07'
          AND r.version_kind = 'payment'
          AND s.is_person_primary
        ORDER BY r.sequence DESC LIMIT 1`,
      { name: 'r02-b5-c16-july-run', config },
    ).result.trim()
    if (!subjectRaw) throw new HarnessError('CONFIGURATION', 'P-7 C16 smoke found no July primary payslip on the phosrun clone.')
    const subject = JSON.parse(subjectRaw) as { scope?: string; sequence?: number; status?: string; frozen?: boolean; period?: string }
    if (!subject.scope || subject.period !== targetPeriod) throw new HarnessError('CONFIGURATION', 'P-7 C16 smoke resolved an incomplete July payroll subject.')

    const suffix = Date.now().toString().slice(-6)
    const categoryLabel = `استقطاع آخر ${suffix}`
    const admin = await createContext(browser, { config, userId: 'U-152' })
    let categoryId = ''
    try {
      const adminPage = await loginAs(admin, 'U-152', config)
      const category = await a6.createLookup(adminPage, {
        domain: 'settlement-categories', label: 'فئات التسويات', nameLabel: 'الفئة',
        nameAr: categoryLabel, sign: -1,
      }, { config })
      if (category.status !== 201) throw new Error(`A-6 C16 negative-category create returned HTTP ${category.status}; expected 201.`)
      const body = category.json as { id?: string }
      if (!body.id) throw new Error('A-6 C16 category create response has no id.')
      categoryId = body.id
    } finally { await closeContext(admin) }

    const payroll = await createContext(browser, { config, userId: 'U-104' })
    try {
      const page = await loginAs(payroll, 'U-104', config)
      const before = await p4.readPayslip(page, { person: sourceName, month: targetPeriod }, { config, evidence: 'none' })
      const created = await p7.addComponent(page, {
        personSearch: sourceName, categoryLabel, sign: -1, amount: '102.0000',
        targetPeriod, reason: 'C16 July other deduction · run-02 verification',
      }, { config })
      if (created.status !== 201) throw new Error(`P-7 C16 line returned HTTP ${created.status}; expected 201.`)
      const after = await p4.readPayslip(page, { person: sourceName, month: targetPeriod }, { config, evidence: 'none' })
      const createdLine = after.lines.find((line) => line.id === created.id)
      const normalizeAmount = (value: string) => value.replace(/[\s,]/g, '').replaceAll('−', '-')
      const toMoneyUnits = (value: string): bigint | null => {
        const normalized = value.replaceAll(',', '').replaceAll('−', '-').replace(/[^\d.-]/g, '')
        const match = normalized.match(/-?\d+(?:\.\d{1,4})?/)
        if (!match) return null
        const negative = match[0].startsWith('-')
        const [whole = '0', fractional = ''] = match[0].replace(/^-/, '').split('.')
        const units = BigInt(whole) * 10000n + BigInt(`${fractional}0000`.slice(0, 4))
        return negative ? -units : units
      }
      const netBefore = toMoneyUnits(before.net)
      const netAfter = toMoneyUnits(after.net)
      if (!createdLine || normalizeAmount(createdLine.amount) !== '-102.0000' || netBefore === null || netAfter === null || netAfter - netBefore !== -1020000n) {
        throw new Error(`P-4 did not show the C16 -102.0000 component and exact net change: ${JSON.stringify({ linePresent: Boolean(createdLine), lineAmount: createdLine?.amount, beforeNet: before.net, afterNet: after.net })}`)
      }

      const recomputed = await p2.runPayroll(page, { month: targetPeriod, scope: subject.scope, stage: 'payment' }, { config, evidence: 'none' })
      const runId = String(recomputed.id ?? '')
      if (!/^[A-Z0-9]{20,}$/.test(runId)) throw new Error('P-2 recompute response did not include a stable run id.')
      const runLineRaw = readonlyQuery(
        `SELECT json_build_object(
           'sequence', r.sequence,
           'runStatus', r.status,
           'frozen', r.frozen,
           'matchingComponentCount', count(pl.id),
           'matchingAmount', max(pl.amount)::text,
           'payslipNet', max(s.net)::text
         )
           FROM payroll_run r
           JOIN payslip s ON s.payroll_run_id = r.id AND s.is_person_primary
           JOIN person p ON p.id = s.person_id
           LEFT JOIN payslip_line pl ON pl.payslip_id = s.id
             AND pl.line_type = 'settlement_component'
             AND pl.settlement_category_id = '${categoryId}'
             AND pl.amount = -102.0000
          WHERE r.id = '${runId}' AND p.name_ar = '${escapedName}'
          GROUP BY r.sequence, r.status, r.frozen`,
        { name: 'r02-b5-c16-carry-readback', config },
      ).result.trim()
      if (!runLineRaw) throw new HarnessError('DATABASE', 'P-2 recompute has no primary payslip readback for C16.')
      const runLine = JSON.parse(runLineRaw) as { sequence?: number; runStatus?: string; frozen?: boolean; matchingComponentCount?: number; matchingAmount?: string | null; payslipNet?: string | null }
      const latestSlip = await p4.readPayslip(page, { person: sourceName, month: targetPeriod }, { config, evidence: 'none' })
      const p4Carry = latestSlip.lines.some((line) => normalizeAmount(line.amount) === '-102.0000')
      const carry = { sequence: runLine.sequence, status: runLine.runStatus, p4LinePresent: p4Carry, sqlLineCount: runLine.matchingComponentCount ?? 0, amount: runLine.matchingAmount ?? null, net: runLine.payslipNet ?? null }

      let frozenRefusal: { status: number; code: string | null } | null = null
      if (runLine.runStatus === 'completed') {
        await p2.freezeRun(page, { runId, sequence: Number(runLine.sequence), month: targetPeriod, scope: subject.scope, reason: 'Run-02 frozen settlement refusal check' }, { config, evidence: 'none' })
        try {
          await p7.addComponent(page, {
          personSearch: sourceName, categoryLabel, sign: -1, amount: '1.0000',
            targetPeriod, reason: 'Frozen run refusal check',
          }, { config })
          throw new Error('P-7 accepted a component after the payment run was frozen.')
        } catch (error) {
          if (!(error instanceof ProductError) || error.kind !== 'API_NON_2XX' || error.status !== 409) throw error
          const payload = error.payload as { code?: unknown } | null
          frozenRefusal = { status: error.status, code: typeof payload?.code === 'string' ? payload.code : null }
        }
      }

      const safe = {
        alias: 'E20', workItem: 'C16', actor: 'U-104', targetPeriod,
        initialRun: { sequence: subject.sequence, status: subject.status, frozen: subject.frozen },
        categorySign: -1, createStatus: created.status,
        p4BeforeNet: `${(Number(netBefore) / 10000).toFixed(4)}`,
        p4AfterNet: `${(Number(netAfter) / 10000).toFixed(4)}`,
        p4NetDelta: '-102.0000', p4CreatedLinePresent: true,
        recompute: carry, frozenRunRefusal: frozenRefusal,
      }
      writeFileSync(path.join(config.runDir, 'data', 'b5-c16-p7.json'), `${JSON.stringify(safe, null, 2)}\n`, { mode: 0o600 })
      process.stdout.write(`PASS b5-c16-p7 ${JSON.stringify(safe)}\n`)
    } finally { await closeContext(payroll) }
  },
  'a6-negative-category': async () => {
    const admin = await createContext(browser, { config, userId: 'U-152' })
    const name = `اختبار فئة استقطاع ${Date.now()}`
    try {
      const adminPage = await loginAs(admin, 'U-152', config)
      const result = await a6.createLookup(adminPage, {
        domain: 'settlement-categories', label: 'فئات التسويات', nameLabel: 'الفئة',
        nameAr: name, sign: '-1',
      }, { config })
      if (result.status < 200 || result.status >= 300) throw new Error('A-6 negative category action failed')
      const escapedName = name.replaceAll("'", "''")
      const sign = readonlyQuery(`SELECT sign FROM settlement_category WHERE name_ar='${escapedName}'`, { name: 'smoke-a6-negative-category-readback', config }).result.trim()
      if (sign !== '-1') throw new Error('A-6 negative category sign read-back failed')
    } finally { await closeContext(admin) }
  },
  'a7-create-scheduled-type': async () => {
    const hr = await createContext(browser, { config, userId: 'U-133' })
    const name = 'QA إجازة اختبار A7 مجدولة'
    try {
      const hrPage = await loginAs(hr, 'U-133', config)
      const existing = Number(readonlyQuery(`SELECT count(*) FROM leave_type WHERE name_ar='${name}' AND archived_at IS NULL`, { name: 'smoke-a7-existing-type', config }).result.trim())
      if (!existing) {
        const availableKind = JSON.parse(readonlyQuery(
          `SELECT COALESCE(json_agg(k.kind ORDER BY k.position), '[]'::json) FROM (VALUES ('annual',1),('sick',2),('bereavement',3),('unpaid',4),('other',5)) AS k(kind,position) WHERE NOT EXISTS (SELECT 1 FROM leave_type lt WHERE lt.kind=k.kind)`,
          { name: 'smoke-a7-available-kinds-scheduled', config },
        ).result.trim() || '[]') as string[]
        const kind = availableKind[0]
        if (!kind) throw new HarnessError('CONFIGURATION', 'A-7 scheduled smoke requires one unused leave kind in the lane DB.')
        const created = await a7.createType(hrPage, {
          kind: kind as 'annual' | 'sick' | 'bereavement' | 'unpaid' | 'other', name, annualEntitlement: '1', accrualRule: 'annual_grant',
          windowKind: 'per_contract_year', carriesOver: false, requiresDocument: false,
          tiers: [{ fromDay: 1, toDay: null, percentage: '100.00', conditionKind: 'none', evidenceRequired: false }],
        }, { config })
        if (created.status < 200 || created.status >= 300) throw new Error('A-7 scheduled create action failed')
      }
      const schedule = await a7.readTypeTiers(hrPage, { typeName: name }, { config })
      if (schedule.tiers.length !== 1 || schedule.tiers[0]?.fromDay !== 1 || schedule.tiers[0]?.toDay !== null || schedule.tiers[0]?.percentage !== '100.00' || schedule.tiers[0]?.conditionKind !== 'none' || schedule.tiers[0]?.evidenceRequired !== false) {
        throw new Error('A-7 scheduled create read-back did not match the requested tier')
      }
      const readback = Number(readonlyQuery(`SELECT count(*) FROM leave_type lt JOIN leave_tier t ON t.leave_type_id=lt.id WHERE lt.name_ar='${name}' AND t.from_day=1 AND t.to_day IS NULL AND t.pay_percentage='100.00' AND t.condition_kind='none' AND t.condition_evidence_required=false`, { name: 'smoke-a7-scheduled-type-readback', config }).result.trim())
      if (readback !== 1) throw new Error('A-7 scheduled type SQL read-back failed')
      writeFileSync(path.join(config.runDir, 'data/action-smoke-a7-scheduled-type.json'), `${JSON.stringify({ actor: 'U-133', action: 'a7.createType + readTypeTiers', typeName: name, tiers: schedule.tiers }, null, 2)}\n`, { mode: 0o600 })
    } finally { await closeContext(hr) }
  },
  a9: async () => {
    const ruleSet = 'QA-R03-PHOSPHATE-SHIFTS'
    const authorContext = await createContext(browser, { config, userId: 'U-140' })
    try {
      const authorPage = await loginAs(authorContext, 'U-140', config)
      const dryRun = await a9.dryRun(authorPage, { ruleSet, period: '2026-07' }, { config })
      const ruleSetId = String((dryRun.json as { ruleSetId?: string }).ruleSetId ?? '')
      if (!ruleSetId) throw new Error('A-9 dry-run response has no rule-set identity')
      await a9.runCompleteness(authorPage, { ruleSetId }, { config })
      const preview = await a9.previewActivation(authorPage, { ruleSet, effectiveFrom: '2026-07-01' }, { config })
      if (preview.allowed || !preview.confirmDisabled || !preview.message.includes('مقفل')) throw new Error('A-9 did not refuse the July backdate through its UI preview')
    } finally { await closeContext(authorContext) }
  },
  'a9-fork': async () => {
    const sourceRuleSetId = readonlyQuery(
      `SELECT id FROM rule_set WHERE kind='system' AND status='active' ORDER BY version DESC LIMIT 1`,
      { name: 'amco-a9-active-system-source', config },
    ).result.trim()
    if (!sourceRuleSetId) throw new HarnessError('CONFIGURATION', 'A-9 fork smoke could not identify the active system rule set.')
    const priorPath = path.join(config.runDir, 'data/billing-rule-set.json')
    let forkId = ''
    if (existsSync(priorPath)) {
      try {
        const prior = JSON.parse(readFileSync(priorPath, 'utf8')) as { ruleSetId?: string }
        if (prior.ruleSetId) {
          const stillDraft = Number(readonlyQuery(
            `SELECT count(*) FROM rule_set WHERE id='${prior.ruleSetId}' AND kind='system' AND status='draft' AND forked_from_id='${sourceRuleSetId}'`,
            { name: 'amco-a9-fork-prior-readback', config },
          ).result.trim())
          if (stillDraft === 1) forkId = prior.ruleSetId
        }
      } catch { /* A partial prior output is replaced after a successful UI read-back. */ }
    }
    if (!forkId) {
      const sourceName = readonlyQuery(`SELECT name FROM rule_set WHERE id='${sourceRuleSetId}'`, { name: 'amco-a9-source-name', config }).result.trim()
      const created = await a9.forkRuleSet(page, { ruleSet: sourceName, ruleSetId: sourceRuleSetId }, { config, evidence: 'shot', evidenceKey: 'amco-a9-rule-set-fork' })
      if (created.status < 200 || created.status >= 300) throw new Error(`A-9 fork smoke returned HTTP ${created.status}`)
      forkId = readonlyQuery(
        `SELECT id FROM rule_set WHERE kind='system' AND status='draft' AND forked_from_id='${sourceRuleSetId}' ORDER BY created_at DESC LIMIT 1`,
        { name: 'amco-a9-fork-created-readback', config },
      ).result.trim()
    }
    const readback = JSON.parse(readonlyQuery(
      `SELECT json_build_object('id', id, 'name', name, 'status', status, 'forkedFromId', forked_from_id)::text FROM rule_set WHERE id='${forkId}'`,
      { name: 'amco-a9-fork-final-readback', config },
    ).result.trim()) as { id: string; name: string; status: string; forkedFromId: string }
    if (readback.status !== 'draft' || readback.forkedFromId !== sourceRuleSetId) throw new Error(`A-9 fork read-back failed: ${JSON.stringify(readback)}`)
    writeFileSync(priorPath, `${JSON.stringify({ actor: 'U-104', action: 'a9.forkRuleSet', sourceRuleSetId, ...readback }, null, 2)}\n`, { mode: 0o600 })
  },
  'a9-activation-preview': async () => {
    const ruleSetPath = path.join(config.runDir, 'data/billing-rule-set.json')
    if (!existsSync(ruleSetPath)) throw new HarnessError('CONFIGURATION', 'A-9 activation-preview smoke requires the A-9 fork smoke output.')
    const ruleSetId = String((JSON.parse(readFileSync(ruleSetPath, 'utf8')) as { id?: string }).id ?? '')
    const owner = await createContext(browser, { config, userId: 'U-140' })
    try {
      const page = await loginAs(owner, 'U-140', config)
      const dryRun = await a9.dryRun(page, { ruleSet: ruleSetId, ruleSetId, period: '2026-07' }, { config })
      if (dryRun.status < 200 || dryRun.status >= 300) throw new Error(`A-9 activation-preview smoke dry-run returned HTTP ${dryRun.status}`)
      await a9.runCompleteness(page, { ruleSetId }, { config })
      const preview = await a9.previewActivation(page, {
        ruleSet: ruleSetId, ruleSetId, effectiveFrom: '2026-07-01', reason: 'A-9 preview smoke; no activation is confirmed',
      }, { config, evidence: 'shot', evidenceKey: 'amco-a9-activation-preview-smoke' })
      if (!preview.allowed || preview.confirmDisabled) throw new Error(`A-9 allowed backdate preview was not confirmable after its reason was supplied: ${JSON.stringify(preview)}`)
      writeFileSync(path.join(config.runDir, 'data/action-smoke-a9-activation-preview.json'), `${JSON.stringify({ actor: 'U-140', action: 'a9.previewActivation', ruleSetId, preview }, null, 2)}\n`, { mode: 0o600 })
    } finally { await closeContext(owner) }
  },
  'a10-array-parameters': async () => {
    const ruleSetPath = path.join(config.runDir, 'data/billing-rule-set.json')
    if (!existsSync(ruleSetPath)) throw new HarnessError('CONFIGURATION', 'A-10 array smoke requires the A-9 fork smoke output in data/billing-rule-set.json.')
    const ruleSetId = String((JSON.parse(readFileSync(ruleSetPath, 'utf8')) as { id?: string; ruleSetId?: string }).id
      ?? (JSON.parse(readFileSync(ruleSetPath, 'utf8')) as { ruleSetId?: string }).ruleSetId ?? '')
    if (!ruleSetId) throw new HarnessError('CONFIGURATION', 'A-10 array smoke could not identify the forked rule set.')
    const contractCode = requiredSmokeEnv('TAJWAL_E2E_A10_CONTRACT_CODE')
    const notes = 'AMCO-UI stage 2 reusable A-10 array editor smoke'
    const priorRaw = readonlyQuery(
      `SELECT json_build_object('id', id, 'parameters', parameters)::text FROM rule WHERE rule_set_id='${ruleSetId}' AND kind='classification_source' AND notes='${notes}' AND archived_at IS NULL`,
      { name: 'amco-a10-array-smoke-existing', config },
    ).result.trim()
    if (!priorRaw) {
      const created = await a10.createRule(page, {
        kind: 'classification_source',
        template: 'default · v3',
        ruleSetId,
        priority: 20,
        targeting: { attribute: 'commercial_contract', operator: 'eq', value: contractCode },
        parameters: {
          enabled: true,
          source: 'checkout_threshold',
          standard_day_hours: '10',
          checkout_bands: [{ at: '19:00', ot_hours: '2' }, { at: '20:00', ot_hours: '3' }],
          night_bands: [{ from: '20:00', to: '07:00', ot_hours: '2' }, { from: '20:00', to: '08:00', ot_hours: '3' }],
          regular_hours: '8',
          calendar_base: 'roster_comparison',
          date_overrides: [],
          partial_hour_unit: '0.1',
          time_parsing: 'hh:mm',
        },
        notes,
      }, { config, evidence: 'shot', evidenceKey: 'amco-a10-object-array-smoke' })
      if (created.status < 200 || created.status >= 300) throw new Error(`A-10 array editor smoke returned HTTP ${created.status}`)
    }
    const readbackRaw = readonlyQuery(
      `SELECT json_build_object('id', id, 'parameters', parameters, 'targeting', targeting)::text FROM rule WHERE rule_set_id='${ruleSetId}' AND kind='classification_source' AND notes='${notes}' AND archived_at IS NULL`,
      { name: 'amco-a10-array-smoke-readback', config },
    ).result.trim()
    const readback = JSON.parse(readbackRaw) as { id: string; parameters: Record<string, unknown>; targeting: unknown }
    const checkout = readback.parameters.checkout_bands as Array<Record<string, string>>
    const night = readback.parameters.night_bands as Array<Record<string, string>>
    if (!readback.id || checkout?.length !== 2 || checkout[0]?.at !== '19:00' || checkout[0]?.ot_hours !== '2'
      || checkout[1]?.at !== '20:00' || checkout[1]?.ot_hours !== '3'
      || night?.length !== 2 || night[0]?.from !== '20:00' || night[0]?.to !== '07:00' || night[0]?.ot_hours !== '2'
      || night[1]?.from !== '20:00' || night[1]?.to !== '08:00' || night[1]?.ot_hours !== '3'
      || readback.parameters.regular_hours !== '8' || readback.parameters.time_parsing !== 'hh:mm') {
      throw new Error(`A-10 object-array parameters failed read-back: ${JSON.stringify(readback)}`)
    }
    const evidence = { actor: 'U-104', action: 'a10.createRule', ruleSetId, contractCode, ruleId: readback.id, parameters: readback.parameters, targeting: readback.targeting }
    writeFileSync(path.join(config.runDir, 'data/action-smoke-a10-array-parameters.json'), `${JSON.stringify(evidence, null, 2)}\n`, { mode: 0o600 })
  },
  'a10-targeting-conjunction': async () => {
    const sourceProfile = 'الصيانة — يوميات'
    const smokeId = Date.now().toString(36)
    const profileName = `QA A10 conjunction smoke ${smokeId}`
    const clientName = `عميل فحص A-10 ${smokeId}`
    const siteName = `موقع فحص A-10 ${smokeId}`
    const admin = await createContext(browser, { config, userId: 'U-152' })
    try {
      const adminPage = await loginAs(admin, 'U-152', config)
      const clientCreated = await a1.createClient(adminPage, { nameAr: clientName, nameEn: `A10 conjunction ${smokeId}` }, { config })
      if (clientCreated.status < 200 || clientCreated.status >= 300) throw new Error(`A-10 conjunction smoke client create returned ${clientCreated.status}.`)
      const siteCreated = await a2.createSite(adminPage, { client: clientName, nameAr: siteName }, { config })
      if (siteCreated.status < 200 || siteCreated.status >= 300) throw new Error(`A-10 conjunction smoke site create returned ${siteCreated.status}.`)
    } finally { await closeContext(admin) }
    const cloned = await a11.cloneProfile(page, {
      profile: sourceProfile,
      name: profileName,
      note: 'Disposable A-10 targeting conjunction smoke; profile is removed with the smoke database.',
    }, { config })
    if (cloned.status < 200 || cloned.status >= 300) throw new Error(`A-10 conjunction smoke could not clone its draft profile (${cloned.status}).`)
    const escapedName = profileName.replaceAll("'", "''")
    const profileRaw = readonlyQuery(
      `SELECT json_build_object('profileId',sp.id,'ruleSetId',sp.rule_set_id)::text FROM site_profile sp WHERE sp.name_ar='${escapedName}'`,
      { name: 'smoke-a10-conjunction-profile', config },
    ).result.trim()
    if (!profileRaw) throw new HarnessError('CONFIGURATION', 'A-10 conjunction smoke profile was not persisted.')
    const profile = JSON.parse(profileRaw) as { profileId: string; ruleSetId: string }
    const siteRaw = readonlyQuery(
      `SELECT json_build_object('id',id,'name',name_ar)::text FROM site WHERE name_ar='${siteName.replaceAll("'", "''")}' ORDER BY id LIMIT 1`,
      { name: 'smoke-a10-conjunction-site', config },
    ).result.trim()
    if (!siteRaw) throw new HarnessError('CONFIGURATION', 'A-10 conjunction smoke needs one active site.')
    const site = JSON.parse(siteRaw) as { id: string; name: string }
    const sourceRuleRaw = readonlyQuery(
      `SELECT json_build_object('id',r.id,'kind',r.kind,'priority',r.priority,'parameters',r.parameters,'targeting',r.targeting,'template',rt.code||' · v'||rt.template_version)::text
       FROM rule r JOIN rule_template rt ON rt.id=r.template_id WHERE r.rule_set_id='${profile.ruleSetId.replaceAll("'", "''")}' AND r.kind='pay_model' AND r.archived_at IS NULL ORDER BY r.priority,r.id LIMIT 1`,
      { name: 'smoke-a10-conjunction-source-rule', config },
    ).result.trim()
    if (!sourceRuleRaw) throw new HarnessError('CONFIGURATION', 'A-10 conjunction smoke profile has no pay-model rule.')
    const sourceRule = JSON.parse(sourceRuleRaw) as { id: string; kind: string; priority: number; parameters: Record<string, unknown>; targeting: { all?: Array<{ attr?: string; op?: string; value?: unknown }> }; template: string }
    const appendNote = 'A-10 conjunction smoke: preserve profile placeholder and append attendance type.'
    const appended = await a10.editRule(page, {
      ruleId: sourceRule.id, kind: sourceRule.kind, template: sourceRule.template, ruleSetId: profile.ruleSetId,
      priority: sourceRule.priority, targeting: { appendConditions: [{ attribute: 'attendance_type', operator: 'eq', value: 'شهري' }] },
      parameters: {}, notes: appendNote,
    }, { config })
    if (appended.status < 200 || appended.status >= 300) throw new Error(`A-10 append-condition smoke returned HTTP ${appended.status}.`)
    const appendedRaw = readonlyQuery(
      `SELECT targeting::text FROM rule WHERE id='${sourceRule.id.replaceAll("'", "''")}' AND rule_set_id='${profile.ruleSetId.replaceAll("'", "''")}' AND archived_at IS NULL`,
      { name: 'smoke-a10-conjunction-append-readback', config },
    ).result.trim()
    const appendedTarget = JSON.parse(appendedRaw) as { all?: Array<{ attr?: string; op?: string; value?: unknown }> }
    const preservedPlaceholder = (appendedTarget.all ?? []).some((item) => item.attr === 'site' && item.op === 'not_in' && Array.isArray(item.value) && item.value.includes('$PROFILE'))
    const appendedAttendance = (appendedTarget.all ?? []).some((item) => item.attr === 'attendance_type' && item.op === 'eq' && item.value === 'شهري')
    if (!preservedPlaceholder || !appendedAttendance) throw new Error(`A-10 append-condition readback failed: ${appendedRaw}`)

    const createNote = 'A-10 conjunction smoke: create explicit site and attendance scope.'
    const created = await a10.createRule(page, {
      kind: 'rest_day_multiplier', template: 'default · v1', ruleSetId: profile.ruleSetId, priority: 9901,
      targeting: { conditions: [
        { attribute: 'site', operator: 'eq', value: site.id },
        { attribute: 'attendance_type', operator: 'eq', value: 'يوميات' },
      ] },
      parameters: { enabled: true, multiplier: '1.0000' }, notes: createNote,
    }, { config })
    if (created.status < 200 || created.status >= 300) throw new Error(`A-10 create-condition smoke returned HTTP ${created.status}.`)
    const createReadbackRaw = readonlyQuery(
      `SELECT json_build_object('id',id,'targeting',targeting,'scopeLevel',scope_level)::text FROM rule WHERE rule_set_id='${profile.ruleSetId.replaceAll("'", "''")}' AND notes='${createNote.replaceAll("'", "''")}' AND archived_at IS NULL`,
      { name: 'smoke-a10-conjunction-create-readback', config },
    ).result.trim()
    if (!createReadbackRaw) throw new Error('A-10 conjunction smoke rule did not persist.')
    const createReadback = JSON.parse(createReadbackRaw) as { id: string; targeting: { all?: Array<{ attr?: string; op?: string; value?: unknown }> }; scopeLevel: number }
    const createdSite = (createReadback.targeting.all ?? []).some((item) => item.attr === 'site' && item.op === 'eq' && item.value === site.id)
    const createdAttendance = (createReadback.targeting.all ?? []).some((item) => item.attr === 'attendance_type' && item.op === 'eq' && item.value === 'يوميات')
    if (!createdSite || !createdAttendance || createReadback.scopeLevel !== 3) throw new Error(`A-10 conjunction create readback failed: ${createReadbackRaw}`)
    writeFileSync(path.join(config.runDir, 'data/action-smoke-a10-targeting-conjunction.json'), `${JSON.stringify({ actor: 'U-104', action: 'a10.createRule/editRule targeting conjunction', profileName, profileId: profile.profileId, ruleSetId: profile.ruleSetId, placeholderPreserved: true, site: site.name, appendedTarget: appendedTarget, createdRule: createReadback }, null, 2)}\n`, { mode: 0o600 })
  },
  'a10-scalar-array-roundtrip': async () => {
    const ruleSetPath = path.join(config.runDir, 'data/billing-rule-set.json')
    if (!existsSync(ruleSetPath)) throw new HarnessError('CONFIGURATION', 'A-10 scalar-array roundtrip smoke requires the A-9 fork smoke output.')
    const fork = JSON.parse(readFileSync(ruleSetPath, 'utf8')) as { id?: string; ruleSetId?: string }
    const ruleSetId = String(fork.id ?? fork.ruleSetId ?? '')
    if (!ruleSetId) throw new HarnessError('CONFIGURATION', 'A-10 scalar-array roundtrip smoke could not identify its draft rule set.')
    const site = JSON.parse(readonlyQuery(
      `SELECT json_build_object('id',id,'name',name_ar)::text FROM site WHERE name_ar='تضامن' ORDER BY id LIMIT 1`,
      { name: 'tadamon-a10-array-site-fixture', config },
    ).result.trim()) as { id: string; name: string }
    if (!site.id) throw new HarnessError('CONFIGURATION', 'A-10 scalar-array roundtrip smoke needs the Tadamon site fixture.')
    const notes = 'Tadamon A-10 weekday scalar-array roundtrip smoke'
    const priorCount = Number(readonlyQuery(
      `SELECT count(*) FROM rule WHERE rule_set_id='${ruleSetId}' AND kind='classification_source' AND notes='${notes}' AND archived_at IS NULL`,
      { name: 'tadamon-a10-array-roundtrip-precheck', config },
    ).result.trim())
    if (priorCount) throw new HarnessError('CONFIGURATION', 'The A-10 scalar-array roundtrip smoke found a persisted rule from a prior attempt.')
    const created = await a10.createRule(page, {
      kind: 'classification_source',
      template: 'default · v3',
      ruleSetId,
      priority: 30,
      targeting: { attribute: 'site', operator: 'eq', value: site.id },
      parameters: {
        enabled: true,
        source: 'roster_comparison',
        standard_day_hours: '10',
        calendar_base: 'roster_comparison',
        date_overrides: [],
        partial_hour_unit: '0.1',
        time_parsing: 'hh:mm',
        weekday_as_holiday: [5, 6],
      },
      notes,
    }, { config, evidence: 'shot', evidenceKey: 'tadamon-a10-weekday-array-roundtrip' })
    if (created.status < 200 || created.status >= 300) throw new Error(`A-10 scalar-array save returned HTTP ${created.status}`)
    const readbackRaw = readonlyQuery(
      `SELECT json_build_object('id',id,'parameters',parameters)::text FROM rule WHERE rule_set_id='${ruleSetId}' AND kind='classification_source' AND notes='${notes}' AND archived_at IS NULL`,
      { name: 'tadamon-a10-array-roundtrip-readback', config },
    ).result.trim()
    const readback = JSON.parse(readbackRaw) as { id: string; parameters: Record<string, unknown> }
    const weekdays = readback.parameters.weekday_as_holiday
    if (!readback.id || !Array.isArray(weekdays) || JSON.stringify(weekdays) !== '[5,6]' || !weekdays.every(day => typeof day === 'number')) {
      throw new Error(`A-10 weekday array did not round-trip as JSON numbers: ${readbackRaw}`)
    }
    const evidence = { actor: 'U-104', action: 'a10.createRule', ruleSetId, site, ruleId: readback.id, weekday_as_holiday: weekdays }
    writeFileSync(path.join(config.runDir, 'data/a10-weekday-scalar-array-roundtrip.json'), `${JSON.stringify(evidence, null, 2)}\n`, { mode: 0o600 })
  },
  a12: async () => {
    const admin = await createContext(browser, { config, userId: 'U-152' })
    try { await a12.readCompleteness(await loginAs(admin, 'U-152', config), {}, { config }) }
    finally { await closeContext(admin) }
  },
  a13: async () => {
    const admin = await createContext(browser, { config, userId: 'U-152' })
    try {
      const adminPage = await loginAs(admin, 'U-152', config)
      await a13.readRoleCatalog(adminPage, { config })
      const login = 'QA-R03-SMOKE-A13'
      const existingRaw = readonlyQuery(`SELECT json_build_object('id',id,'status',status) FROM user_account WHERE login='${login}'`, { name: 'smoke-a13-existing-user', config }).result.trim()
      let invitation: { json: unknown } | undefined
      if (!existingRaw) {
        invitation = await a13.inviteUser(adminPage, {
          displayName: 'QA R03 Smoke A13', login, email: 'qa-r03-smoke-a13@example.invalid', includeInvitationToken: true,
        }, { config })
      } else {
        const existingUser = JSON.parse(existingRaw) as { id: string; status: string }
        if (existingUser.status === 'invited') invitation = await a13.resendInvitation(adminPage, { login, includeInvitationToken: true }, { config })
      }
      if (invitation) {
        const invited = invitation.json as { id?: string; invitationToken?: string }
        if (!invited.id || !invited.invitationToken) throw new Error('A-13 invitation smoke lacks an in-memory acceptance credential')
        const passwordFile = process.env.TAJWAL_QA_INVITED_PASSWORD_FILE
        const password = process.env.TAJWAL_QA_INVITED_PASSWORD ?? (passwordFile ? readFileSync(passwordFile, 'utf8').trim() : undefined)
        if (!password || password.length < 12) throw new Error('A 12-character private QA invitation password is required for the invitation smoke')
        const accepted = await a13.acceptInvitation(adminPage, { userId: invited.id, token: invited.invitationToken, password }, { config })
        if (accepted.status < 200 || accepted.status >= 300) throw new Error('A-13 invitation acceptance smoke failed')
      }
      const roleCount = Number(readonlyQuery(`SELECT count(*) FROM user_role ur JOIN user_account ua ON ua.id=ur.user_account_id JOIN role r ON r.id=ur.role_id WHERE ua.login='${login}' AND r.code='project_manager' AND ur.withdrawn_at IS NULL AND ur.valid_from <= CURRENT_DATE AND (ur.valid_to IS NULL OR ur.valid_to > CURRENT_DATE)`, { name: 'smoke-a13-project-manager-role', config }).result.trim())
      if (!roleCount) {
        const role = await a13.grantRole(adminPage, { login, role: 'project_manager', validFrom: '2026-01-01', validTo: '2027-01-01', reason: 'A-13 shared action smoke' }, { config })
        if (role.status < 200 || role.status >= 300) throw new Error('A-13 role-grant smoke failed')
      }
      const scopeCount = Number(readonlyQuery(`SELECT count(*) FROM data_scope ds JOIN user_account ua ON ua.id=ds.user_account_id WHERE ua.login='${login}' AND ds.scope_kind='legal_entity' AND ds.withdrawn_at IS NULL AND ds.valid_from <= CURRENT_DATE AND (ds.valid_to IS NULL OR ds.valid_to > CURRENT_DATE)`, { name: 'smoke-a13-legal-entity-scope', config }).result.trim())
      if (!scopeCount) {
        const scope = await a13.grantScope(adminPage, { login, scopeKind: 'legal_entity', validFrom: '2026-01-01', validTo: '2027-01-01', reason: 'A-13 shared action smoke' }, { config })
        if (scope.status < 200 || scope.status >= 300) throw new Error('A-13 data-scope smoke failed')
      }
      process.stdout.write('PASS a13 invitation lifecycle and active role/scope read-back\n')
    }
    finally { await closeContext(admin) }
  },
  'a18-invite': async () => {
    const login = process.env.TAJWAL_E2E_A18_LOGIN?.trim()
    if (!login || !/^[A-Za-z0-9_-]+$/.test(login)) throw new HarnessError('CONFIGURATION', 'Set TAJWAL_E2E_A18_LOGIN to an unused QA alias for the A-18 invitation smoke.')
    const passwordFile = process.env.TAJWAL_QA_INVITED_PASSWORD_FILE
    const password = process.env.TAJWAL_QA_INVITED_PASSWORD ?? (passwordFile ? readFileSync(passwordFile, 'utf8').trim() : '')
    if (password.length < 12) throw new HarnessError('CONFIGURATION', 'A private QA invitation password is required for the A-18 invitation smoke.')
    const existing = readonlyQuery(`SELECT count(*) FROM user_account WHERE login='${login}'`, { name: 'smoke-a18-existing-login', config }).result.trim()
    if (existing !== '0') throw new HarnessError('CONFIGURATION', 'A-18 invitation smoke requires a fresh login alias.')
    const client = JSON.parse(readonlyQuery("SELECT json_build_object('id',id,'nameAr',name_ar) FROM client WHERE name_ar='شركة مناجم الفوسفات الأردنية' AND status='active' LIMIT 1", { name: 'smoke-a18-phosphate-client', config }).result.trim()) as { id: string; nameAr: string }
    const admin = await createContext(browser, { config, userId: 'U-152' })
    try {
      const adminPage = await loginAs(admin, 'U-152', config)
      const invited = await a18.inviteClientRepresentative(adminPage, {
        client: client.nameAr,
        displayName: `QA ${login}`,
        email: `${login}@qa.invalid`,
        includeInvitationToken: true,
      }, { config })
      if (invited.status !== 201 || invited.accountStatus !== 'invited' || !invited.userId || !invited.invitationToken) throw new Error('A-18 did not issue the client-linked invitation as invited.')
      const accepted = await a13.acceptInvitation(adminPage, { userId: invited.userId, token: invited.invitationToken, password }, { config })
      if (accepted.status < 200 || accepted.status >= 300) throw new Error('A-18 external-representative activation failed.')
      const state = JSON.parse(readonlyQuery(`SELECT json_build_object('active',ua.status='active','external',ua.realm='external','linkedClient',el.client_id='${client.id}','clientScope',EXISTS(SELECT 1 FROM data_scope ds WHERE ds.user_account_id=ua.id AND ds.scope_kind='client' AND ds.scope_ref='${client.id}' AND ds.withdrawn_at IS NULL),'role',EXISTS(SELECT 1 FROM user_role ur JOIN role r ON r.id=ur.role_id WHERE ur.user_account_id=ua.id AND r.code='external_client_rep' AND ur.withdrawn_at IS NULL)) FROM user_account ua LEFT JOIN external_user_link el ON el.user_account_id=ua.id WHERE ua.login='${login}'`, { name: 'smoke-a18-active-link-scope-role', config }).result.trim()) as Record<string, boolean>
      if (!state.active || !state.external || !state.linkedClient || !state.clientScope || !state.role) throw new Error('A-18 invite did not read back as an active, linked client representative with client scope.')
      process.stdout.write('PASS a18 client-representative invite, activation, link and scope\n')
    } finally { await closeContext(admin) }
  },
  'a13-deactivate-user': async () => {
    const login = requiredSmokeEnv('TAJWAL_E2E_A13_DEACTIVATE_LOGIN', /^QA-[A-Za-z0-9_-]+$/)
    const escapedLogin = login.replaceAll("'", "''")
    const candidate = JSON.parse(readonlyQuery(
      `SELECT json_build_object(
         'count', count(*)::int,
         'createdByQaSeed', coalesce(bool_and(ua.created_by='qa-seed'), false),
         'active', coalesce(bool_and(ua.status='active'), false)
       ) FROM user_account ua WHERE ua.login='${escapedLogin}'`,
      { name: 'smoke-a13-deactivation-seed-guard', config },
    ).result.trim()) as { count: number; createdByQaSeed: boolean; active: boolean }
    if (candidate.count !== 1 || !candidate.createdByQaSeed || !candidate.active) {
      throw new HarnessError('CONFIGURATION', 'A-13 deactivation smoke requires exactly one active pre-provisioned qa-seed account.')
    }

    const hrContext = await createContext(browser, { config, userId: 'U-133' })
    try {
      const hrPage = await loginAs(hrContext, 'U-133', config)
      const deactivated = await a13.deactivateUser(hrPage, { login, reason: 'QA shared action smoke' }, { config })
      if (deactivated.status < 200 || deactivated.status >= 300) throw new Error('A-13 deactivation action did not succeed.')
      const readback = JSON.parse(readonlyQuery(
        `SELECT json_build_object(
           'deactivated', status='deactivated',
           'createdByQaSeed', created_by='qa-seed'
         ) FROM user_account WHERE login='${escapedLogin}'`,
        { name: 'smoke-a13-deactivation-status', config },
      ).result.trim()) as { deactivated: boolean; createdByQaSeed: boolean }
      if (!readback.deactivated || !readback.createdByQaSeed) throw new Error('A-13 deactivation action read-back was not deactivated.')
      process.stdout.write('PASS a13.deactivateUser deactivated the pre-provisioned QA-seed account as HR\n')
    } finally { await closeContext(hrContext) }
  },
  'a18-offboard-client-representative': async () => {
    const fixtureDb = requiredSmokeEnv('TAJWAL_E2E_A18_OFFBOARD_DB', /^tajwal_qa_gx_b2_noholder$/)
    if (config.expectedDb !== fixtureDb) {
      throw new HarnessError('CONFIGURATION', 'A-18 offboarding smoke requires its dedicated no-holder fixture database to match the configured expected database.')
    }
    const login = requiredSmokeEnv('TAJWAL_E2E_A18_OFFBOARD_LOGIN', /^QA-[A-Za-z0-9_-]+$/)
    const eligible = Number(readonlyQuery(
      `SELECT count(*) FROM user_account ua
       JOIN external_user_link link ON link.user_account_id=ua.id
       WHERE ua.login='${login.replaceAll("'", "''")}' AND ua.realm='external' AND ua.status='active'
         AND link.offboarded_at IS NULL
         AND EXISTS (SELECT 1 FROM data_scope ds WHERE ds.user_account_id=ua.id AND ds.scope_kind='client'
           AND ds.withdrawn_at IS NULL AND ds.valid_from < CURRENT_DATE)`,
      { name: 'smoke-a18-offboard-old-linked-rep', config },
    ).result.trim())
    if (eligible !== 1) throw new HarnessError('CONFIGURATION', 'A-18 offboarding smoke requires one active synthetic linked rep whose client scope started before today.')
    const reason = 'QA shared action smoke offboarding'
    const ownerContext = await createContext(browser, { config, userId: 'U-140' })
    try {
      const ownerPage = await loginAs(ownerContext, 'U-140', config)
      const offboarded = await a18.offboardClientRepresentative(ownerPage, { login, reason }, { config })
      if (offboarded.status < 200 || offboarded.status >= 300) throw new Error('A-18 representative-offboarding action did not succeed.')
      const readback = JSON.parse(readonlyQuery(
        `SELECT json_build_object('accountDeactivated',ua.status='deactivated',
           'linkOffboarded',link.offboarded_at IS NOT NULL,'reasonRecorded',link.offboarded_reason='${reason.replaceAll("'", "''")}')
         FROM user_account ua JOIN external_user_link link ON link.user_account_id=ua.id
         WHERE ua.login='${login.replaceAll("'", "''")}'`,
        { name: 'smoke-a18-offboard-readback', config },
      ).result.trim()) as { accountDeactivated: boolean; linkOffboarded: boolean; reasonRecorded: boolean }
      if (!readback.accountDeactivated || !readback.linkOffboarded || !readback.reasonRecorded) {
        throw new Error('A-18 offboarding read-back did not confirm the reasoned closed lifecycle.')
      }
      process.stdout.write('PASS a18.offboardClientRepresentative closed the linked account\n')
    } finally { await closeContext(ownerContext) }
  },
  // QA-A (13 Oct) same-day offboard repro: a representative invited, activated and offboarded on the
  // same day; records whether the offboard POST still fails with HTTP 500 and the account stays active.
  'a18-offboard-same-day': async () => {
    const login = requiredSmokeEnv('TAJWAL_E2E_A18_LOGIN', /^[A-Za-z0-9_-]+$/)
    const passwordFile = process.env.TAJWAL_QA_INVITED_PASSWORD_FILE
    const password = process.env.TAJWAL_QA_INVITED_PASSWORD ?? (passwordFile ? readFileSync(passwordFile, 'utf8').trim() : '')
    if (password.length < 12) throw new HarnessError('CONFIGURATION', 'A separate private QA password is required for the same-day A-18 offboard repro.')
    const existing = Number(readonlyQuery(`SELECT count(*) FROM user_account WHERE login='${login}'`, { name: 'smoke-a18-same-day-existing-login', config }).result.trim())
    if (existing) throw new HarnessError('CONFIGURATION', 'A-18 same-day repro requires a fresh QA login alias.')
    const client = JSON.parse(readonlyQuery("SELECT json_build_object('id',id,'nameAr',name_ar) FROM client WHERE name_ar='شركة مناجم الفوسفات الأردنية' AND status='active' LIMIT 1", { name: 'smoke-a18-same-day-client', config }).result.trim()) as { id: string; nameAr: string }
    const owner = await createContext(browser, { config, userId: 'U-140' })
    try {
      const ownerPage = await loginAs(owner, 'U-140', config)
      const invited = await a18.inviteClientRepresentative(ownerPage, {
        client: client.nameAr,
        displayName: `QA ${login}`,
        email: `${login}@qa.invalid`,
        includeInvitationToken: true,
      }, { config })
      if (invited.status !== 201 || invited.accountStatus !== 'invited' || !invited.userId || !invited.invitationToken) {
        throw new Error('A-18 same-day repro could not issue a client-linked invitation.')
      }
      const accepted = await a13.acceptInvitation(ownerPage, { userId: invited.userId, token: invited.invitationToken, password }, { config })
      if (accepted.status < 200 || accepted.status >= 300) throw new Error('A-18 same-day repro could not activate the QA representative.')
      try {
        const offboarded = await a18.offboardClientRepresentative(ownerPage, { login, reason: 'QA same-day offboard repro' }, { config, evidence: 'full', evidenceKey: 'a18-same-day-offboard-repro' })
        if (offboarded.status < 200 || offboarded.status >= 300) {
          throw new Error('A-18 same-day offboard returned an unexpected non-success result.')
        }
        process.stdout.write('NO_PRODUCT_REPRO a18 same-day offboard completed\n')
      } catch (error) {
        if (!(error instanceof ProductError) || error.kind !== 'API_NON_2XX' || error.status !== 500) throw error
        const state = JSON.parse(readonlyQuery(`SELECT json_build_object('status',ua.status,'offboarded',l.offboarded_at IS NOT NULL,'scopeStartsToday',EXISTS(SELECT 1 FROM data_scope ds WHERE ds.user_account_id=ua.id AND ds.scope_kind='client' AND ds.valid_from=CURRENT_DATE)) FROM user_account ua JOIN external_user_link l ON l.user_account_id=ua.id WHERE ua.login='${login}'`, { name: 'smoke-a18-same-day-postfailure-readback', config }).result.trim()) as { status: string; offboarded: boolean; scopeStartsToday: boolean }
        if (state.status !== 'active' || state.offboarded || !state.scopeStartsToday) throw new Error('A-18 same-day 500 did not leave the exact QA account active with an unchanged same-day scope.')
        process.stdout.write('PRODUCT_REPRO a18 same-day offboard HTTP 500; account remained active; SQL confirmed current-day scope\n')
      }
    } finally { await closeContext(owner) }
  },
  't2-noholder-warning': async () => {
    const date = requiredSmokeEnv('TAJWAL_E2E_NOHOLDER_DATE', /^\d{4}-\d{2}-\d{2}$/)
    const site = requiredSmokeEnv('TAJWAL_E2E_NOHOLDER_SITE')
    const department = requiredSmokeEnv('TAJWAL_E2E_NOHOLDER_DEPARTMENT')
    const allowEmpty = process.env.TAJWAL_E2E_NOHOLDER_ALLOW_EMPTY?.trim() === '1'
    const route = requiredSmokeEnv('TAJWAL_E2E_NOHOLDER_ROUTE')
    const actor = process.env.TAJWAL_E2E_NOHOLDER_ACTOR?.trim() || 'U-121'
    if (!/^[A-Za-z0-9_-]+$/.test(actor)) throw new HarnessError('CONFIGURATION', 'TAJWAL_E2E_NOHOLDER_ACTOR has an invalid login value.')
    useInvitedQaPassword(actor)
    const supervisorContext = await createContext(browser, { config, userId: actor })
    try {
      const supervisor = await loginAs(supervisorContext, actor, config)
      const warning = await t2.inspectUnstaffedClientStationWarning(supervisor, { date, site, department, allowEmpty, route: [route] }, { config })
      if (!warning.pageWarningVisible || !warning.dialogWarningVisible || !warning.sendEnabled) {
        throw new Error('T-2 no-holder warning or allowed send control did not match the expected state.')
      }
      process.stdout.write('PASS t2 no-holder warnings appeared on the sheet and send dialog; send remained enabled\n')
    } finally { await closeContext(supervisorContext) }
  },
  a15: async () => {
    const admin = await createContext(browser, { config, userId: 'U-152' })
    try {
      const adminPage = await loginAs(admin, 'U-152', config)
      const serial = 'QA-PHX-R03-D1'
      const existing = Number(readonlyQuery(`SELECT count(*) FROM device WHERE serial='${serial}' AND retired_at IS NULL`, { name: 'smoke-a15-existing-device', config }).result.trim())
      if (!existing) {
        const result = await a15.createDevice(adminPage, {
          serial, name: 'QA Phoenix BioTime Device R03', model: 'BioTime', site: 'QA Phosphate R03 Site', location: 'QA R03 entrance', source: 'device', pollMinutes: 15,
        }, { config })
        if (result.status < 200 || result.status >= 300) throw new Error('A-15 device-create smoke failed')
      } else process.stdout.write('SKIP a15.createDevice reason=target smoke device already exists\n')
      const rows = await a15.readDevices(adminPage, { config })
      if (!rows.some(row => Object.values(row).some(value => value.includes(serial)))) throw new Error('A-15 device UI read-back failed')
    }
    finally { await closeContext(admin) }
  },
  'a17-department-period': async () => {
    const actorLogin = process.env.TAJWAL_E2E_A17_ACTOR_LOGIN?.trim() || 'U-152'
    const siteName = requiredSmokeEnv('TAJWAL_E2E_A17_SITE_NAME')
    const departmentName = requiredSmokeEnv('TAJWAL_E2E_A17_DEPARTMENT_NAME')
    const fromDate = requiredSmokeEnv('TAJWAL_E2E_A17_FROM_DATE', /^\d{4}-\d{2}-\d{2}$/)
    const toDate = requiredSmokeEnv('TAJWAL_E2E_A17_TO_DATE', /^\d{4}-\d{2}-\d{2}$/)
    const hoursCeiling = requiredSmokeEnv('TAJWAL_E2E_A17_HOURS_CEILING', /^\d+(?:\.\d{1,2})?$/)
    const reasonText = requiredSmokeEnv('TAJWAL_E2E_A17_REASON_TEXT')
    const requesterLogin = requiredSmokeEnv('TAJWAL_E2E_A17_REQUESTER_LOGIN')
    const note = requiredSmokeEnv('TAJWAL_E2E_A17_NOTE')
    const attachmentPath = requiredSmokeEnv('TAJWAL_E2E_A17_ATTACHMENT_PATH')
    const sqlText = (value: string) => value.replaceAll("'", "''")
    const requesterId = readonlyQuery(
      `SELECT id FROM user_account WHERE login='${sqlText(requesterLogin)}' AND status='active' ORDER BY id LIMIT 1`,
      { name: 'smoke-a17-requester-id', config },
    ).result.trim()
    if (!requesterId) throw new HarnessError('CONFIGURATION', `A-17 requester ${requesterLogin} is not an active staff account.`)

    const existingRaw = readonlyQuery(
      `SELECT json_build_object('id', oa.id, 'scope_kind', oa.scope_kind, 'scope_ref', oa.scope_ref,
                'from_date', oa.from_date::text, 'to_date', oa.to_date::text,
                'hours_ceiling', oa.hours_ceiling::text, 'status', oa.status,
                'department_id', d.id, 'site_id', s.id,
                'requested_by_login', requester.login, 'authorised_by_login', authoriser.login,
                'has_document', oa.document_key IS NOT NULL)
         FROM overtime_authorization oa
         JOIN department d ON d.id=oa.department_id
         JOIN site s ON s.id=d.site_id
         LEFT JOIN user_account requester ON requester.id=oa.requested_by
         LEFT JOIN user_account authoriser ON authoriser.id=oa.authorised_by
        WHERE oa.note='${sqlText(note)}'
        ORDER BY oa.authorised_at DESC LIMIT 1`,
      { name: 'smoke-a17-existing-department-period', config },
    ).result.trim()
    let authorizationId = ''
    let createdStatus = 'existing'
    const admin = await createContext(browser, { config, userId: 'U-152' })
    try {
      const adminPage = await loginAs(admin, 'U-152', config)
      const reasonExists = Number(readonlyQuery(
        `SELECT count(*) FROM reason_code WHERE domain='overtime_authorization' AND name_ar='${sqlText(reasonText)}' AND retired_at IS NULL`,
        { name: 'smoke-a17-reason-name-exists', config },
      ).result.trim())
      if (!reasonExists) {
        const reasonResult = await a21.addReasonCode(adminPage, {
          domain: 'overtime_authorization', nameAr: reasonText,
          nameEn: 'AMCO July 2026 client-countersigned overtime', requiresNote: true,
        }, { config })
        if (reasonResult.status < 200 || reasonResult.status >= 300) throw new Error(`A-21 overtime reason-code create returned HTTP ${reasonResult.status}.`)
      }
      if (existingRaw) {
        authorizationId = String((JSON.parse(existingRaw) as Record<string, unknown>).id ?? '')
      } else {
        const authorizer = await createContext(browser, { config, userId: actorLogin })
        try {
          const authorizerPage = await loginAs(authorizer, actorLogin, config)
          const created = await a17.createDepartmentPeriodAuthorization(authorizerPage, {
            siteName, departmentName, fromDate, toDate, hoursCeiling, reasonText,
            requesterId, note, attachmentPath,
          }, { config, evidence: 'shot', evidenceKey: 'stage2-a17-department-period' })
          if (created.status < 200 || created.status >= 300 || !created.id) throw new Error(`A-17 department-period create returned HTTP ${created.status}.`)
          authorizationId = created.id
          createdStatus = String(created.status)
        } finally { await closeContext(authorizer) }
      }
    } finally { await closeContext(admin) }

    const readbackRaw = readonlyQuery(
      `SELECT json_build_object('id', oa.id, 'scope_kind', oa.scope_kind, 'from_date', oa.from_date::text,
                'to_date', oa.to_date::text, 'hours_ceiling', oa.hours_ceiling::text, 'status', oa.status,
                'department_id', d.id, 'site_id', s.id,
                'requested_by_login', requester.login, 'authorised_by_login', authoriser.login,
                'has_document', oa.document_key IS NOT NULL)
         FROM overtime_authorization oa
         JOIN department d ON d.id=oa.department_id
         JOIN site s ON s.id=d.site_id
         LEFT JOIN user_account requester ON requester.id=oa.requested_by
         LEFT JOIN user_account authoriser ON authoriser.id=oa.authorised_by
        WHERE oa.id='${sqlText(authorizationId)}'`,
      { name: 'smoke-a17-department-period-readback', config },
    ).result.trim()
    if (!readbackRaw) throw new Error('A-17 department-period action did not persist a read-back row.')
    const readback = JSON.parse(readbackRaw) as Record<string, unknown>
    if (readback.scope_kind !== 'department_period' || readback.status !== 'authorised' || !readback.has_document
      || readback.from_date !== fromDate || readback.to_date !== toDate || readback.requested_by_login !== requesterLogin
      || readback.authorised_by_login !== actorLogin) {
      throw new Error(`A-17 department-period SQL read-back mismatch: ${JSON.stringify(readback)}`)
    }
    const safe = { action: 'a17.createDepartmentPeriodAuthorization', actor: actorLogin, requester: requesterLogin, status: createdStatus, ...readback }
    writeFileSync(path.join(config.runDir, 'data', 'action-smoke-a17-department-period.json'), `${JSON.stringify(safe, null, 2)}\n`, { mode: 0o600 })
    process.stdout.write(`PASS a17.createDepartmentPeriodAuthorization ${JSON.stringify(safe)}\n`)
  },
  a21: async () => {
    const admin = await createContext(browser, { config, userId: 'U-152' })
    try {
      const adminPage = await loginAs(admin, 'U-152', config)
      await a21.listReasonCodes(adminPage, { domain: 'overtime_authorization' }, { config })
      const form = await a21.inspectReasonCreateForm(adminPage, {}, { config })
      if (form.labels.some(label => /رمز|كود/i.test(label)) || form.controls.some(control => /code/i.test(control.name) || /code/i.test(control.testId ?? ''))) {
        throw new Error(`A-21 create form still exposes a user-entered code: ${JSON.stringify(form)}`)
      }
      const nameAr = `QA L9 reason ${Date.now().toString(36)}`
      const result = await a21.addReasonCode(adminPage, {
        domain: 'overtime_authorization', nameAr, requiresNote: true, requiresApproval: true,
      }, { config, evidence: 'shot', evidenceKey: 'codes-a21-reason-created-without-code' })
      if (result.status < 200 || result.status >= 300) throw new Error('A-21 create reason-code smoke failed')
      const rows = await a21.listReasonCodes(adminPage, { domain: 'overtime_authorization' }, { config })
      if (!rows.some(row => Object.values(row).includes(nameAr))) throw new Error(`A-21 reason-code UI read-back failed for ${nameAr}`)
    } finally { await closeContext(admin) }
  },
  'a6-reserved-reason': async () => {
    const admin = await createContext(browser, { config, userId: 'U-152' })
    try {
      const adminPage = await loginAs(admin, 'U-152', config)
      const reservedRaw = readonlyQuery(
        "SELECT json_build_object('id', id, 'name_ar', name_ar) FROM reason_code WHERE system_key='payroll.classification_override' AND retired_at IS NULL ORDER BY legal_entity_id LIMIT 1",
        { name: 'smoke-a6-reserved-reason-before', config },
      ).result.trim()
      if (!reservedRaw) throw new HarnessError('CONFIGURATION', 'The QA clone has no active reserved payroll reason to probe.')
      const reserved = JSON.parse(reservedRaw) as { id: string; name_ar: string }
      const refusal = await a6.probeDirectArchiveReservedReason(adminPage, { reasonId: reserved.id }, { config })
      writeFileSync(path.join(config.runDir, 'data/codes-a6-reserved-reason-refusal.json'), `${JSON.stringify({ reason: reserved.name_ar, ...refusal }, null, 2)}\n`, { mode: 0o600 })
      const payload = refusal.payload as { message_ar?: string; messageAr?: string } | null
      const message = payload?.message_ar ?? payload?.messageAr ?? ''
      if (refusal.status !== 409 || !message.includes('سبب يستخدمه النظام ولا يمكن إيقافه')) {
        throw new Error(`A-6 accepted a reserved reason archive or omitted its Arabic refusal: ${JSON.stringify(refusal)}`)
      }
      const stillActive = Number(readonlyQuery(
        `SELECT count(*) FROM reason_code WHERE id='${reserved.id}' AND retired_at IS NULL`,
        { name: 'smoke-a6-reserved-reason-after', config },
      ).result.trim())
      if (stillActive !== 1) throw new Error('A-6 reserved reason refusal changed the active reason row.')
    } finally { await closeContext(admin) }
  },
  p1: async () => {
    const result = await p1.readCycleDashboard(page, { month: '2026-08' }, { config, evidence: 'shot', evidenceKey: 'smoke-p1' })
    if (!result.rows.length) throw new Error('P-1 has no August rows')
    if (!existsSync(path.join(config.runDir, 'screenshots', 'smoke-p1.png'))) throw new Error('P-1 shot evidence was not saved')
  },
  p2: async () => {
    const selected = await p2.selectPeriod(page, { month: '2026-08', scope: department }, { config })
    if (!selected.value.endsWith('|2026-08')) throw new Error('P-2 selected another month')
    const runs = await p2.readRuns(page, {}, { config })
    if (!runs.length) throw new Error('P-2 has no payroll runs')
    await p2.readBlockers(page)
    const priorAuditRun = Number(readonlyQuery("SELECT count(*) FROM payroll_run r JOIN accounting_period ap ON ap.id=r.accounting_period_id JOIN department d ON d.id=ap.department_id WHERE ap.year_month='2026-08' AND d.name_ar='الصيانة الميكانيكية' AND r.version_kind='audit'", { name: 'smoke-existing-audit-run', config }).result.trim())
    if (priorAuditRun) {
      process.stdout.write('SKIP p2.runPayroll reason=August audit run already exists\n')
      return
    }
    const run = await p2.runPayroll(page, { month: '2026-08', scope: department, stage: 'audit' }, { config })
    if (!run.id || !run.status) throw new Error('P-2 audit run lacks identity/status')
  },
  'p2-freeze': async () => {
    const candidateRaw = readonlyQuery(
      `SELECT json_build_object('run_id', r.id, 'sequence', r.sequence, 'month', ap.year_month, 'scope', ap.department_id)::text
         FROM payroll_run r JOIN accounting_period ap ON ap.id=r.accounting_period_id
        WHERE r.version_kind='payment' AND r.status='completed' AND r.frozen=false
          AND NOT EXISTS (
            SELECT 1 FROM payroll_run newer
             WHERE newer.accounting_period_id=r.accounting_period_id
               AND newer.pay_cycle_id IS NOT DISTINCT FROM r.pay_cycle_id
               AND newer.legal_entity_id=r.legal_entity_id
               AND newer.version_kind='payment' AND newer.status<>'failed'
               AND newer.sequence>r.sequence
          )
        ORDER BY r.started_at DESC, r.sequence DESC LIMIT 1`,
      { name: 'smoke-p2-freeze-candidate', config },
    ).result.trim()
    if (!candidateRaw) {
      process.stdout.write('SKIP p2.freezeRun reason=no-latest-completed-unfrozen-payment-run\n')
      return
    }
    const candidate = JSON.parse(candidateRaw) as { run_id: string; sequence: number; month: string; scope: string }
    const result = await p2.freezeRun(page, {
      runId: candidate.run_id,
      sequence: candidate.sequence,
      month: candidate.month,
      scope: candidate.scope,
      reason: 'فحص إجراء التجميد من شاشة تشغيل الرواتب',
    }, { config, evidence: 'shot', evidenceKey: 'smoke-p2-freeze' })
    if (result.status !== 'frozen') throw new Error('P-2 freeze action did not read back frozen status')
  },
  p3: async () => {
    let comparison: Awaited<ReturnType<typeof p3.readComparison>>
    try {
      comparison = await p3.readComparison(page, {
        before: { kind: 'audit', sequence: 1 },
        after: { kind: 'post_audit', sequence: 1 },
      }, { config })
    } catch (error) {
      if (!(error instanceof HarnessError) || error.kind !== 'SELECTOR_AMBIGUOUS') throw error
      const labels = await page.getByTestId('p3-before-version').locator('option').allTextContents()
      const auditChoices = labels.filter((label) => label.includes('تدقيق') && label.includes('#1'))
      if (auditChoices.length < 2) throw error
      process.stdout.write(`EXPECTED p3 safe refusal reason=duplicate visible labels count=${auditChoices.length}\n`)
      return
    }
    if (comparison.before.kind !== 'audit' || comparison.after.kind !== 'post_audit' ||
        !('before' in comparison.totals) || !('after' in comparison.totals) || !('delta' in comparison.totals)) {
      throw new Error('P-3 comparison did not return the selected versions and server totals')
    }
  },
  p4: async () => {
    const result = await p4.readPayslip(page, { person: C1.job, month: '2026-08' }, { config })
    if (!result.lines.length || !result.net) throw new Error('P-4 lacks C1 lines/net')
    await p4.openPayslip(page, { person: C1.job, month: '2026-08', version: result.version || undefined }, { config })
    await p4.readLineTrace(page, { person: C1.job, month: '2026-08', version: result.version || undefined, line: result.lines[0]!.id }, { config })
    if (await page.getByTestId('p4-override').first().isEnabled()) {
      const priorOverride = readonlyQuery(`SELECT status FROM "override" WHERE subject_ref->>'payslip_line'='${result.lines[0]!.id}' ORDER BY proposed_at DESC LIMIT 1`, { name: 'smoke-existing-p4-override', config }).result.trim()
      if (priorOverride) {
        process.stdout.write(`SKIP p4.override reason=line already has ${priorOverride} override\n`)
        return
      }
      const proposal = await p4.proposeOverride(page, { person: C1.job, month: '2026-08', version: result.version || undefined, line: result.lines[0]!.id, appliedValue: '1', reason: 'تعليق صرف — موقف', note: 'فحص مكتبة الإجراءات' }, { config })
      if (proposal.status < 200 || proposal.status >= 300) throw new Error('P-4 override proposal failed')
      const override = (proposal.json as { id?: string; override?: { id?: string } }).id ?? (proposal.json as { override?: { id?: string } }).override?.id
      if (!override) throw new Error(`P-4 override id missing: ${JSON.stringify(proposal.json)}`)
      const approver = await createContext(browser, { config, userId: 'U-152' })
      try {
        const approverPage = await loginAs(approver, 'U-152', config)
        await p4.approveOverride(approverPage, { person: C1.job, month: '2026-08', version: result.version || undefined, line: result.lines[0]!.id, override }, { config })
      } finally { await closeContext(approver) }
      await p4.applyOverride(page, { person: C1.job, month: '2026-08', version: result.version || undefined, line: result.lines[0]!.id, override, reason: 'فحص تطبيق التجاوز' }, { config })
    }
  },
  'p4-negative-net': async () => {
    const fixture = readonlyQuery(
      `SELECT p.master_job_number || '|' || s.period_ref FROM payslip s JOIN person p ON p.id=s.person_id WHERE s.status='halted' AND s.halt_reason='negative_net' AND s.net < 0 AND NOT EXISTS (SELECT 1 FROM "override" o WHERE o.subject_ref @> jsonb_build_object('person_id', p.id, 'period_ref', s.period_ref) AND o.status IN ('proposed','approved')) ORDER BY s.period_ref DESC, s.net LIMIT 1`,
      { name: 'smoke-p4-negative-net-fixture', config },
    ).result.trim()
    const [person, month] = fixture.split('|')
    if (!person || !month) throw new HarnessError('CONFIGURATION', 'No seeded negative-net payslip is available for P-4.')
    const result = await p4.inspectNegativeNetDecision(page, { person, month }, { config, evidence: 'shot', evidenceKey: 'codes-p4-negative-net-no-choice' })
    if (result.selectedDecision !== '') throw new Error(`P-4 decision was preselected: ${result.selectedDecision}`)
  },
  p10: async () => {
    if (config.expectedDb !== 'tajwal_qa_e2e_r03') throw new HarnessError('CONFIGURATION', 'P-10 Run 03 smoke needs the dedicated synthetic July settlement.')
    const invitedPasswordFile = process.env.TAJWAL_QA_INVITED_PASSWORD_FILE
    const invitedPassword = process.env.TAJWAL_QA_INVITED_PASSWORD ?? (invitedPasswordFile ? readFileSync(invitedPasswordFile, 'utf8').trim() : '')
    if (invitedPassword.length < 12) throw new HarnessError('CONFIGURATION', 'A private QA invitation password is required for the Run 03 P-10 smoke')
    process.env.SEED_DEFAULT_PASSWORD = invitedPassword

    const scope = '2026-07'
    const alias = 'QA-E01'
    const bankRows = await p10.readInstructions(page, { scope, channel: 'bank' }, { config })
    const cashRows = await p10.readInstructions(page, { scope, channel: 'cash' }, { config })
    if (bankRows.rows.length !== 0) throw new Error(`Expected no real-bank Run 03 instructions, found ${bankRows.rows.length}.`)
    if (cashRows.rows.length !== 1) throw new Error(`Expected exactly one July cash instruction, found ${cashRows.rows.length}.`)

    const cashierId = readonlyQuery("SELECT id FROM user_account WHERE login='QA-R03-PAYMENT-HOLD' AND status='active' LIMIT 1", { name: 'smoke-r03-synthetic-cashier', config }).result.trim()
    if (!cashierId) throw new HarnessError('CONFIGURATION', 'The synthetic QA cashier account is missing.')
    const reason = readonlyQuery("SELECT name_ar FROM reason_code WHERE domain='payroll' ORDER BY name_ar LIMIT 1", { name: 'smoke-r03-p10-void-reason', config }).result.trim()
    const synthetic = {
      voucher_no: 'SYNTHETIC-R03-2026-07-QA-E01',
      cashier_id: cashierId,
      signature_key: 'SYNTHETIC-R03-ONLY-NO-REAL-SIGNATURE',
    }
    const holder = await createContext(browser, { config, userId: 'QA-R03-PAYMENT-HOLD' })
    let releaseActor: Awaited<ReturnType<typeof createContext>> | undefined
    try {
      const holderPage = await loginAs(holder, 'QA-R03-PAYMENT-HOLD', config)
      const channelUpdate = await p10.fillChannelData(holderPage, { scope, channel: 'cash', instruction: alias, fields: synthetic }, { config, evidence: 'shot', evidenceKey: 'C-P10-cash-synthetic-fields' })
      const generated = await p10.generateFile(holderPage, { scope, channel: 'cash' }, { config, evidence: 'shot', evidenceKey: 'C-P10-synthetic-file-generated' })
      if (generated.status < 200 || generated.status >= 300) throw new Error('P-10 synthetic cash file generation failed.')
      const download = await p10.downloadFile(holderPage, { scope, channel: 'cash' }, { config })
      if (!download.rows.length) throw new Error('P-10 synthetic cash download contains no rows.')
      const voided = await p10.voidFile(holderPage, { scope, channel: 'cash', reason }, { config, evidence: 'shot', evidenceKey: 'C-P10-synthetic-file-voided' })
      const held = await p10.hold(holderPage, { scope, channel: 'cash', instruction: alias, reason: 'تعليق صرف — موقف' }, { config, evidence: 'shot', evidenceKey: 'C-P10-synthetic-instruction-held' })

      releaseActor = await createContext(browser, { config, userId: 'QA-R03-PAYMENT-RELEASE' })
      const releasePage = await loginAs(releaseActor, 'QA-R03-PAYMENT-RELEASE', config)
      const released = await p10.releaseInstruction(releasePage, { scope, channel: 'cash', instruction: alias }, { config, evidence: 'shot', evidenceKey: 'C-P10-synthetic-instruction-released' })
      const finalRows = await p10.readInstructions(releasePage, { scope, channel: 'cash' }, { config })
      const result = {
        database: config.expectedDb,
        period: scope,
        alias,
        channel: 'cash',
        coordinates: { kind: 'synthetic-only', voucher_no: synthetic.voucher_no, cashier: 'QA-R03-PAYMENT-HOLD', signature_key: synthetic.signature_key },
        actors: { holder: 'QA-R03-PAYMENT-HOLD', releaser: 'QA-R03-PAYMENT-RELEASE' },
        instructionCount: cashRows.rows.length,
        channelUpdateHttpStatus: channelUpdate.status,
        generatedHttpStatus: generated.status,
        downloadRows: download.rows.length,
        voidHttpStatus: voided.status,
        holdHttpStatus: held.status,
        releaseHttpStatus: released.status,
        finalVisibleRows: finalRows.rows.length,
      }
      writeFileSync(path.join(config.runDir, 'data', 'c-p10-hold-release-smoke.json'), `${JSON.stringify(result, null, 2)}\n`, { mode: 0o600 })
      if (finalRows.rows.length !== 1 || held.status < 200 || held.status >= 300 || released.status < 200 || released.status >= 300) {
        throw new Error(`P-10 synthetic hold/release did not complete: ${JSON.stringify(result)}`)
      }
    } finally {
      if (releaseActor) await closeContext(releaseActor)
      await closeContext(holder)
    }
  },
  p11: async () => {
    const result = await p11.readReadiness(page, { month: '2026-08', scope: department }, { config })
    if (!result.status) throw new Error('P-11 status missing')
    try { await p11.propose(page, { month: '2026-08', scope: department }, { config }) }
    catch (error) { if ((error as { kind?: string; status?: number }).kind === 'API_NON_2XX' && (error as { status?: number }).status === 409) return; throw error }
    throw new Error('P-11 unexpectedly proposed a blocked period')
  },
  'p11-reopen': async () => {
    const target = readonlyQuery(
      `SELECT json_build_object('status', ap.status, 'reopenedCount', ap.reopened_count, 'periodId', ap.id)
       FROM accounting_period ap JOIN department d ON d.id=ap.department_id JOIN site s ON s.id=d.site_id
       WHERE s.name_ar='التضامن' AND d.name_ar='الجودة' AND daterange(d.opened_on,d.closed_on,'[)') @> DATE '2026-09-01' AND ap.year_month='2026-09'`,
      { name: 'b-env-reopen-target-before', config },
    ).result.trim()
    if (!target) throw new Error('P-11 seed fixture target TAD-D03 2026-09 is missing')
    const before = JSON.parse(target) as { status: string; reopenedCount: number; periodId: string }
    if (before.status === 'reopened') {
      process.stdout.write('SKIP p11-reopen reason=target period already reopened\n')
      return
    }
    if (before.status !== 'closed') throw new Error(`P-11 seed fixture period is ${before.status}, expected closed`)
    const seedDepartment = readonlyQuery("SELECT d.name_ar FROM department d JOIN site s ON s.id=d.site_id WHERE s.name_ar='التضامن' AND d.name_ar='الجودة' AND daterange(d.opened_on,d.closed_on,'[)') @> DATE '2026-09-01' ORDER BY d.opened_on DESC,d.id LIMIT 1", { name: 'b-env-reopen-department', config }).result.trim()
    if (!seedDepartment) throw new Error('TAD-D03 department label was not found')
    const projectManager = await createContext(browser, { config, userId: 'U-140' })
    try {
      const projectManagerPage = await loginAs(projectManager, 'U-140', config)
      await p11.reopen(projectManagerPage, {
        month: '2026-09',
        scope: seedDepartment,
        reason: 'إعادة فتح شهر مقفل',
        note: 'تهيئة بيئة اختبار Run 03 لإزالة حاجز seed التجريبي وفق PD-582؛ لا توجد تسوية أو دفعة سابقة لهذه الفترة.',
      }, { config, evidence: 'full', evidenceKey: 'B-ENV-REOPEN-TAD-D03-2026-09' })
    } finally { await closeContext(projectManager) }
    const after = JSON.parse(readonlyQuery(
      `SELECT json_build_object('status', ap.status, 'reopenedCount', ap.reopened_count, 'reopenedBy', ap.reopened_by, 'periodId', ap.id)
       FROM accounting_period ap JOIN department d ON d.id=ap.department_id JOIN site s ON s.id=d.site_id
       WHERE s.name_ar='التضامن' AND d.name_ar='الجودة' AND daterange(d.opened_on,d.closed_on,'[)') @> DATE '2026-09-01' AND ap.year_month='2026-09'`,
      { name: 'b-env-reopen-target-after', config },
    ).result.trim()) as { status: string; reopenedCount: number; reopenedBy: string | null; periodId: string }
    if (after.periodId !== before.periodId || after.status !== 'reopened' || after.reopenedCount <= before.reopenedCount || !after.reopenedBy) {
      throw new Error('P-11 reopen read-back did not confirm the expected state transition')
    }
  },
  r7: async () => {
    const result = await r7.readMatloub(page, { month: '2026-08', person: C1.job }, { config })
    if (!result.contracts.length) throw new Error('R-7 has no C1 contracts')
  },
  e2: async () => {
    const hr = await createContext(browser, { config, userId: 'U-133' })
    try {
      const hrPage = await loginAs(hr, 'U-133', config)
      const stateSql = `SELECT json_build_object('enrolled', ss_enrolled, 'wage', ss_registered_wage::text,
  'future_cash_profile', EXISTS (SELECT 1 FROM person_disbursement_profile dp WHERE dp.person_id=person.id AND dp.channel='cash' AND dp.valid_from >= DATE '2026-10-01'))
FROM person WHERE id='${C1.id}'`
      const state = JSON.parse(readonlyQuery(stateSql, { name: 'smoke-e2-current-state', config }).result) as { enrolled: boolean; wage: string | null; future_cash_profile: boolean }
      if (state.enrolled && Number(state.wage) === 357.76) {
        process.stdout.write('SKIP e2.setSsEnrolment reason=target enrolment and wage already present\n')
      } else {
        const result = await e2.setSsEnrolment(hrPage, { person: C1.job, personId: C1.id, enrolled: true, enrolledFrom: '2022-04-01', registeredWage: '357.76', reason: 'فحص مكتبة الإجراءات' }, { config })
        if (result.status < 200 || result.status >= 300) throw new Error('E-2 SS save failed')
      }
      if (state.future_cash_profile) {
        process.stdout.write('SKIP e2.setDisbursement reason=cash profile from October 2026 already present\n')
      } else {
        const channel = await e2.setDisbursement(hrPage, { person: C1.job, personId: C1.id, channel: 'cash', validFrom: '2026-10-01' }, { config })
        if (channel.status < 200 || channel.status >= 300) throw new Error('E-2 disbursement save failed')
      }
    } finally { await closeContext(hr) }
  },
  'e2-hire-date': async () => {
    const hr = await createContext(browser, { config, userId: 'U-133' })
    try {
      const hrPage = await loginAs(hr, 'U-133', config)
      const personId = readonlyQuery("SELECT id FROM person WHERE name_ar='موظف اختبار E18' ORDER BY created_at DESC LIMIT 1", { name: 'smoke-e2-hire-date-person', config }).result.trim()
      if (!personId) throw new Error('E-2 hire-date smoke could not find the active E18 alias.')
      const result = await e2.setHireDate(hrPage, {
        person: 'E18', personId, hireDate: '2026-07-02', reason: 'QA action smoke on disposable clone.',
      }, { config })
      if (result.status < 200 || result.status >= 300) throw new Error('E-2 hire-date action failed')
      const verified = Number(readonlyQuery(`SELECT count(*) FROM person WHERE id='${personId}' AND hire_date=DATE '2026-07-02'`, { name: 'smoke-e2-hire-date-readback', config }).result.trim())
      if (verified !== 1) throw new Error('E-2 hire-date read-back failed')
    } finally { await closeContext(hr) }
  },
  e3: async () => {
    const result = await e3.readContracts(page, { person: C1.job, personId: C1.id, asOf: '2026-08-20' }, { config })
    if (!result.contracts.length) throw new Error('E-3 has no C1 contract')
    const hr = await createContext(browser, { config, userId: 'U-133' })
    try {
      const hrPage = await loginAs(hr, 'U-133', config)
      const alias = 'SMOKE-CONTRACT-LIFECYCLE'
      const priorDraft = Number(readonlyQuery(`SELECT count(*) FROM onboarding_draft od JOIN person p ON p.id=od.person_id WHERE p.name_ar='موظف اختبار ${alias}'`, { name: 'smoke-existing-contract-draft', config }).result.trim())
      if (priorDraft) {
        process.stdout.write('SKIP e3 mutations reason=contract lifecycle smoke person already onboarded\n')
        return
      }
      const draft = await e7.createDraft(hrPage, { alias, site, hireDate: '2026-09-01' }, { config })
      await e7.submit(hrPage, { draftId: draft.id }, { config })
      const approval = await e7.approve(hrPage, { draftId: draft.id }, { config })
      const person = (approval.json as { masterJobNumber: string; personId: string }).masterJobNumber
      const personId = (approval.json as { personId: string }).personId
      const picker = await e3.inspectWorkPackagePicker(hrPage, { person, personId, site, effectiveFrom: '2026-09-02' }, { config })
      if (picker.error !== 0 || !picker.options.includes('بدون حزمة عمل') || !picker.emptyHint?.includes('لن يُفوتر هذا العقد')) {
        throw new Error('E-3 narrow work-package picker smoke failed')
      }
      const gradeCode = readonlyQuery("SELECT g.code FROM grade g JOIN job_title jt ON jt.id=g.job_title_id WHERE jt.name_ar='عامل عام' AND g.archived_at IS NULL ORDER BY g.sort_order, g.code LIMIT 1", { name: 'smoke-e3-grade-option', config }).result.trim()
      const created = await e3.createContract(hrPage, { person, personId, site, department, jobTitle: 'عامل عام', grade: gradeCode || null, attendanceType: 'شفتات', payRate: '325', effectiveFrom: '2026-09-01', isPrimary: true }, { config })
      if (created.status < 200 || created.status >= 300) throw new Error('E-3 contract create failed')
      const contract = (created.json as { contract?: { id?: string } }).contract?.id
      if (!contract) throw new Error(`E-3 contract id missing: ${JSON.stringify(created.json)}`)
      const primary = readonlyQuery(`SELECT is_primary FROM employment_contract WHERE id='${contract}'`, { name: 'smoke-e3-created-primary-contract', config }).result.trim()
      if (primary !== 't') throw new Error('E-3 create action did not persist the requested primary-contract flag')
      const corrected = await e3.amendContract(hrPage, {
        person,
        personId,
        contract,
        newRate: '326',
        effectiveFrom: '2026-09-01',
        correctionFromStart: true,
        reason: 'فحص تصحيح الأجر من بداية العقد',
        asOf: '2026-09-10',
      }, { config })
      const correctionBody = corrected.json as { kind?: string; corrected?: { id?: string; effective_from?: string } }
      if (corrected.status < 200 || corrected.status >= 300 || correctionBody.kind !== 'correction'
        || correctionBody.corrected?.id !== contract || correctionBody.corrected.effective_from !== '2026-09-01') {
        throw new Error(`E-3 first-day correction action failed: ${JSON.stringify(corrected.json)}`)
      }
      const correctedRate = readonlyQuery(`SELECT pay_rate::text FROM employment_contract WHERE id='${contract}'`, { name: 'smoke-e3-first-day-rate', config }).result.trim()
      if (correctedRate !== '326.0000') throw new Error(`E-3 first-day correction stored ${correctedRate}, expected 326.0000`)
      const gradeBefore = readonlyQuery(`SELECT grade_id FROM employment_contract WHERE id='${contract}'`, { name: 'smoke-e3-created-grade', config }).result.trim()
      const allowance = await e3.addAllowance(hrPage, { person, personId, contract, scope: 'personal', amount: '10', validFrom: '2026-09-01', reason: 'فحص المكتبة' }, { config })
      const allowanceId = (allowance.json as { id?: string; allowance?: { id?: string } }).allowance?.id ?? (allowance.json as { id?: string }).id
      if (!allowanceId) throw new Error(`E-3 allowance id missing: ${JSON.stringify(allowance.json)}`)
      const amendedAllowance = await e3.amendAllowance(hrPage, { person, personId, contract, allowance: allowanceId, amount: '12', effectiveFrom: '2026-09-15', reason: 'فحص تعديل البدل', asOf: '2026-09-10' }, { config })
      const successorId = (amendedAllowance.json as { successor?: { id?: string }; newAllowance?: { id?: string }; id?: string }).successor?.id ?? (amendedAllowance.json as { newAllowance?: { id?: string } }).newAllowance?.id ?? (amendedAllowance.json as { id?: string }).id
      if (!successorId) throw new Error(`E-3 allowance successor id missing: ${JSON.stringify(amendedAllowance.json)}`)
      await e3.endAllowance(hrPage, { person, personId, contract, allowance: successorId, effectiveTo: '2026-09-25', reason: 'فحص إنهاء البدل', asOf: '2026-09-20' }, { config })
      const amendedContract = await e3.amendContract(hrPage, { person, personId, contract, newRate: '330', effectiveFrom: '2026-09-16', reason: 'فحص تعديل العقد', asOf: '2026-09-10' }, { config })
      const contractSuccessor = (amendedContract.json as { successor?: { id?: string }; newContract?: { id?: string }; id?: string }).successor?.id ?? (amendedContract.json as { newContract?: { id?: string } }).newContract?.id ?? (amendedContract.json as { id?: string }).id
      if (!contractSuccessor) throw new Error(`E-3 contract successor id missing: ${JSON.stringify(amendedContract.json)}`)
      const gradeAfter = readonlyQuery(`SELECT grade_id FROM employment_contract WHERE id='${contractSuccessor}'`, { name: 'smoke-e3-successor-grade', config }).result.trim()
      if ((gradeBefore || '') !== (gradeAfter || '')) throw new Error('E-3 successor did not inherit its predecessor grade')
      await e3.endContract(hrPage, { person, personId, contract: contractSuccessor, effectiveTo: '2026-09-28', reason: 'استقالة — RC-C2', asOf: '2026-09-20' }, { config })
    } finally { await closeContext(hr) }
  },
  'e3-primary': async () => {
    const invitePasswordFile = process.env.TAJWAL_QA_INVITED_PASSWORD_FILE
    const invitePassword = process.env.TAJWAL_QA_INVITED_PASSWORD ?? (invitePasswordFile ? readFileSync(invitePasswordFile, 'utf8').trim() : '')
    if (invitePassword.length < 12) throw new Error('A private QA invitation password is required for the E-3 primary-contract smoke')
    process.env.SEED_DEFAULT_PASSWORD = invitePassword
    const alias = 'QA-E04'
    const personRaw = readonlyQuery(`SELECT json_build_object('id',p.id) FROM person p WHERE p.name_ar='موظف اختبار ${alias}' ORDER BY p.created_at DESC LIMIT 1`, { name: 'smoke-e3-primary-person', config }).result.trim()
    if (!personRaw) throw new Error('E-3 primary smoke could not find the approved Run 03 alias')
    const personId = (JSON.parse(personRaw) as { id: string }).id
    const existingCount = Number(readonlyQuery(`SELECT count(*) FROM employment_contract WHERE person_id='${personId}'`, { name: 'smoke-e3-primary-existing', config }).result.trim())
    const hr = await createContext(browser, { config, userId: 'QA-R03-ONBOARD-APP' })
    try {
      const hrPage = await loginAs(hr, 'QA-R03-ONBOARD-APP', config)
      if (!existingCount) {
        const created = await e3.createContract(hrPage, { person: alias, personId, site: 'QA Phosphate R03 Site', department: 'QA Phosphate R03 Operations', jobTitle: 'QA Shift Attendant', attendanceType: 'شفتات', payRate: '1194.20', effectiveFrom: '2026-01-01', isPrimary: true }, { config })
        if (created.status < 200 || created.status >= 300) throw new Error('E-3 primary contract action failed')
      }
      const savedRaw = readonlyQuery(`SELECT json_build_object('isPrimary',ec.is_primary,'attendanceType',ec.attendance_type,'payRate',ec.pay_rate,'payRateKind',ec.pay_rate_kind) FROM employment_contract ec WHERE ec.person_id='${personId}' ORDER BY ec.created_at DESC LIMIT 1`, { name: 'smoke-e3-primary-postcheck', config }).result.trim()
      const saved = JSON.parse(savedRaw) as { isPrimary: boolean; attendanceType: string; payRate: string; payRateKind: string }
      if (!saved.isPrimary || saved.attendanceType !== 'شفتات' || String(saved.payRate) !== '1194.2000' && String(saved.payRate) !== '1194.2' || saved.payRateKind !== 'monthly') {
        throw new Error('E-3 primary smoke did not read back a primary monthly Shifts contract')
      }
      process.stdout.write('PASS e3-primary Run 03 alias has primary Shifts contract at monthly salary\n')
    } finally { await closeContext(hr) }
  },
  'e3-work-package': async () => {
    const personRaw = readonlyQuery("SELECT json_build_object('id',p.id) FROM person p WHERE p.name_ar='موظف اختبار QA-E04' ORDER BY p.created_at DESC LIMIT 1", { name: 'smoke-e3-work-package-person', config }).result.trim()
    if (!personRaw) throw new Error('E-3 work-package smoke could not find the approved QA-E04 alias')
    const personId = (JSON.parse(personRaw) as { id: string }).id
    const targetRaw = readonlyQuery(`SELECT json_build_object('id',ec.id) FROM employment_contract ec
      WHERE ec.person_id='${personId}' AND ec.effective_from <= DATE '2026-07-02'
        AND (ec.effective_to IS NULL OR ec.effective_to > DATE '2026-07-02') ORDER BY ec.effective_from DESC LIMIT 1`, { name: 'smoke-e3-work-package-target-contract', config }).result.trim()
    if (!targetRaw) throw new Error('E-3 work-package smoke could not find a contract active on 2026-07-02')
    const contractId = (JSON.parse(targetRaw) as { id: string }).id
    const expectedPackage = 'QA Phosphate July Work Package R04C'
    const hr = await createContext(browser, { config, userId: 'U-133' })
    let createOptions: string[] = []
    try {
      const hrPage = await loginAs(hr, 'U-133', config)
      const createPicker = await e3.inspectWorkPackagePicker(hrPage, {
        person: 'QA-E04', personId, site: 'QA Phosphate R04 Site', effectiveFrom: '2026-07-02', expectedWorkPackage: expectedPackage,
      }, { config, evidence: 'shot', evidenceKey: 'r04-e3-hr-create-work-package-selector' })
      if (createPicker.optionsApiStatus !== 200) throw new Error(`E-3 HR create options endpoint returned HTTP ${createPicker.optionsApiStatus}`)
      if (!createPicker.options.some((label) => label.includes(expectedPackage))) throw new Error('E-3 HR create selector did not expose the July package')
      if (!createPicker.options.some((label) => label.includes('بدون حزمة عمل'))) throw new Error('E-3 create picker has no empty option')
      if (!createPicker.emptyHint?.includes('بدون حزمة عمل لن يُفوتر هذا العقد')) throw new Error('E-3 empty-state billing hint is missing')
      createOptions = createPicker.options
    } finally { await closeContext(hr) }
    const hrSuccessor = await createContext(browser, { config, userId: 'U-133' })
    let successorOptions: string[] = []
    let selectedSuccessorWorkPackage: string | null = null
    try {
      const hrPage = await loginAs(hrSuccessor, 'U-133', config)
      const successorPicker = await e3.inspectAmendWorkPackagePicker(hrPage, {
        person: 'QA-E04', personId, contract: contractId, asOf: '2026-07-02', effectiveFrom: '2026-07-03',
        expectedWorkPackage: expectedPackage,
      }, { config, evidence: 'shot', evidenceKey: 'r04-e3-hr-successor-work-package-selector' })
      if (successorPicker.optionsApiStatus !== 200) throw new Error(`E-3 HR successor options endpoint returned HTTP ${successorPicker.optionsApiStatus}`)
      if (!successorPicker.options.some((label) => label.includes(expectedPackage))) throw new Error('E-3 HR successor selector did not expose the July package')
      if (!successorPicker.selectedWorkPackage?.includes(expectedPackage)) throw new Error('E-3 HR successor selector did not select the inherited July package')
      successorOptions = successorPicker.options
      selectedSuccessorWorkPackage = successorPicker.selectedWorkPackage
    } finally { await closeContext(hrSuccessor) }
    const safe = { actor: 'U-133/hr', permission: 'identity.contract.create/amend', expectedPackage, createOptions, successorOptions, selectedSuccessorWorkPackage }
    writeFileSync(path.join(config.runDir, 'data/action-smoke-e3-work-package.json'), `${JSON.stringify(safe, null, 2)}\n`, { mode: 0o600 })
    process.stdout.write('PASS e3-work-package U-133 create and successor selectors expose the active July package through the narrow options endpoint\n')
  },
  'e3-first-day-package': async () => {
    const person = requiredSmokeEnv('TAJWAL_E2E_E3_PERSON')
    const personId = requiredSmokeEnv('TAJWAL_E2E_E3_PERSON_ID', /^[A-Za-z0-9_-]+$/)
    const contract = requiredSmokeEnv('TAJWAL_E2E_E3_CONTRACT_ID', /^[A-Za-z0-9_-]+$/)
    const originalStart = requiredSmokeEnv('TAJWAL_E2E_E3_ORIGINAL_START', /^\d{4}-\d{2}-\d{2}$/)
    const asOf = process.env.TAJWAL_E2E_E3_AS_OF?.trim() || originalStart
    const beforeRaw = readonlyQuery(`SELECT json_build_object('id',id,'effective_from',effective_from::text,'effective_to',effective_to::text,'pay_rate',pay_rate::text,'work_package_id',work_package_id,'grade_id',grade_id)::text FROM employment_contract WHERE id='${contract}' AND person_id='${personId}'`, { name: 'smoke-e3-first-day-package-before', config }).result.trim()
    if (!beforeRaw) throw new Error('E-3 first-day package smoke could not find the configured contract/person pair')
    const before = JSON.parse(beforeRaw) as Record<string, unknown>
    if (before.effective_from !== originalStart) throw new Error(`E-3 first-day package smoke expected ${originalStart}, found ${String(before.effective_from)}`)
    const hr = await createContext(browser, { config, userId: 'U-133' })
    try {
      const hrPage = await loginAs(hr, 'U-133', config)
      const form = await e3.inspectFirstDayCorrectionMode(hrPage, { person, personId, contract, originalStart, asOf }, {
        config, evidence: 'shot', evidenceKey: 'e3-first-day-correction-package-controls',
      })
      if (!form.correctionChecked || form.effectiveFrom !== originalStart || !form.payRateVisible) {
        throw new Error(`E-3 first-day correction smoke expected the original effective date and visible rate control: ${JSON.stringify(form)}`)
      }
      const workPackage = readonlyQuery("SELECT wp.name FROM work_package wp JOIN commercial_contract cc ON cc.id=wp.commercial_contract_id WHERE cc.code='AMCO-2026-07' AND wp.status='active' ORDER BY wp.valid_from DESC LIMIT 1", { name: 'smoke-e3-first-day-package-name', config }).result.trim()
      if (!workPackage) throw new Error('E-3 first-day package smoke could not identify the active AMCO package')
      let amendment: Record<string, unknown>
      if (form.workPackageVisible) {
        const result = await e3.amendContract(hrPage, {
          person, personId, contract, newRate: String(before.pay_rate), effectiveFrom: originalStart,
          asOf, reason: 'QA capability probe: first-day package correction', workPackage, correctionFromStart: true,
        }, { config, evidence: 'shot', evidenceKey: 'e3-first-day-package-amend' })
        amendment = { outcome: 'applied', response_status: result.status }
      } else {
        let refusal: HarnessError | null = null
        try {
          await e3.amendContract(hrPage, {
            person, personId, contract, newRate: String(before.pay_rate), effectiveFrom: originalStart,
            asOf, reason: 'QA capability probe: first-day package correction', workPackage, correctionFromStart: true,
          }, { config, evidence: 'shot', evidenceKey: 'e3-first-day-package-amend-refusal' })
        } catch (error) {
          if (error instanceof HarnessError && error.kind === 'CONFIGURATION' && error.message.includes('pay rate only')) refusal = error
          else throw error
        }
        if (!refusal) throw new Error('E-3 first-day package action unexpectedly submitted without a visible package control')
        amendment = { outcome: 'not_available_in_first_day_form', action_message: refusal.message }
      }
      const afterRaw = readonlyQuery(`SELECT json_build_object('id',id,'effective_from',effective_from::text,'effective_to',effective_to::text,'pay_rate',pay_rate::text,'work_package_id',work_package_id,'grade_id',grade_id)::text FROM employment_contract WHERE id='${contract}' AND person_id='${personId}'`, { name: 'smoke-e3-first-day-package-after', config }).result.trim()
      const after = JSON.parse(afterRaw) as Record<string, unknown>
      if (!form.workPackageVisible && JSON.stringify(before) !== JSON.stringify(after)) throw new Error('E-3 first-day package refusal changed the contract row')
      if (form.workPackageVisible && after.work_package_id !== before.work_package_id) {
        const selectedPackage = readonlyQuery(`SELECT name FROM work_package WHERE id='${String(after.work_package_id).replaceAll("'", "''")}'`, { name: 'smoke-e3-first-day-package-applied-readback', config }).result.trim()
        if (selectedPackage !== workPackage) throw new Error('E-3 first-day correction saved a different work package than the selected AMCO package')
      }
      const safe = { database: config.expectedDb, actor: 'U-133 / HR', form, amendment, contract_before: before, contract_after: after, saved: amendment.outcome === 'applied' }
      writeFileSync(path.join(config.runDir, 'data', 'e3-first-day-correction-package-smoke.json'), `${JSON.stringify(safe, null, 2)}\n`, { mode: 0o600 })
      process.stdout.write(`${JSON.stringify(safe)}\n`)
    } finally { await closeContext(hr) }
  },
  'r03-roster': async () => {
    const invitedPasswordFile = process.env.TAJWAL_QA_INVITED_PASSWORD_FILE
    const invitedPassword = process.env.TAJWAL_QA_INVITED_PASSWORD ?? (invitedPasswordFile ? readFileSync(invitedPasswordFile, 'utf8').trim() : '')
    if (invitedPassword.length < 12) throw new Error('A private QA invitation password is required for the Run 03 roster smoke')
    process.env.SEED_DEFAULT_PASSWORD = invitedPassword
    const authConfig = { ...config, runDir: '/Users/montaser/projects/corex-customers/tajwal-qa-work/private-r03' }
    const hr = await createContext(browser, { config: authConfig, userId: 'QA-R03-OT-AUTH' })
    const patterns = {
      A1: [
        { shift: '', days: 4 }, { shift: 'QA-R03-06E', days: 1 }, { shift: 'QA-R03-12D', days: 6 }, { shift: 'QA-R03-06D', days: 1 },
        { shift: '', days: 6 }, { shift: 'QA-R03-06E', days: 1 }, { shift: 'QA-R03-12D', days: 6 }, { shift: 'QA-R03-06D', days: 1 }, { shift: '', days: 5 },
      ],
      A2: [{ shift: '', days: 4 }, { shift: 'QA-R03-12N', days: 7 }, { shift: '', days: 7 }, { shift: 'QA-R03-12N', days: 7 }, { shift: '', days: 6 }],
      B4: [
        { shift: 'QA-R03-12D', days: 4 }, { shift: 'QA-R03-06D', days: 1 }, { shift: '', days: 6 }, { shift: 'QA-R03-12N', days: 7 },
        { shift: '', days: 7 }, { shift: 'QA-R03-06E', days: 1 }, { shift: 'QA-R03-12D', days: 5 },
      ],
    } as const
    const hrPage = await loginAs(hr, 'QA-R03-OT-AUTH', authConfig)
    const payroll = await createContext(browser, { config: authConfig, userId: 'QA-R03-PAYROLL-PROP' })
    const payrollPage = await loginAs(payroll, 'QA-R03-PAYROLL-PROP', authConfig)
    try {
      const shiftTypes = [
        { name: 'QA-R03-12D', start: '06:00', end: '18:00', handover: '12:00' },
        { name: 'QA-R03-12N', start: '17:30', end: '05:30', handover: '23:30' },
        { name: 'QA-R03-06D', start: '06:00', end: '12:00', handover: null },
        { name: 'QA-R03-06E', start: '12:00', end: '18:00', handover: null },
      ]
      for (const shift of shiftTypes) {
        const existingShiftRaw = readonlyQuery(
          `SELECT json_build_object('start',st.window_start::text,'end',st.window_end::text,'handover',st.handover_moment::text,'site',s.name_ar) FROM shift_type st LEFT JOIN site s ON s.id=st.site_id WHERE st.name_ar='${shift.name.replaceAll("'", "''")}' AND st.retired_at IS NULL ORDER BY st.created_at DESC LIMIT 1`,
          { name: `smoke-r1-existing-${shift.name}`, config },
        ).result.trim()
        if (existingShiftRaw) {
          const existingShift = JSON.parse(existingShiftRaw) as { start: string; end: string; handover: string | null; site: string | null }
          const exact = existingShift.start.slice(0, 5) === shift.start && existingShift.end.slice(0, 5) === shift.end
            && (existingShift.handover?.slice(0, 5) ?? null) === shift.handover && existingShift.site === 'QA Phosphate R03 Site'
          if (!exact) {
            const updated = await r1.updateShiftType(hrPage, { ...shift, site: 'QA Phosphate R03 Site' }, { config, evidence: 'shot', evidenceKey: `B-r1-update-${shift.name}` })
            if (updated.status < 200 || updated.status >= 300) throw new Error(`R-1 failed to update ${shift.name}`)
          }
          continue
        }
        const created = await r1.createShiftType(hrPage, { ...shift, site: 'QA Phosphate R03 Site' }, { config, evidence: 'shot', evidenceKey: `B-r1-${shift.name}` })
        if (created.status < 200 || created.status >= 300) throw new Error(`R-1 failed to create ${shift.name}`)
        process.stdout.write(`R-1 action endpoint ${new URL(created.url).pathname}\n`)
      }

      let cycleRows = await r2.listCycles(hrPage, { config })
      for (const cycle of ['A1', 'A2', 'B4'] as const) {
        const code = `QA-R03-${cycle}`
        if (!cycleRows.some((row) => row.code === code)) {
          const created = await r2.createCycle(hrPage, {
            code,
            name: `${code} July source window`,
            site: 'QA Phosphate R03 Site',
            department: 'QA Phosphate R03 Operations',
            lengthDays: 31,
            anchorDate: '2026-07-01',
            segments: [...patterns[cycle]],
          }, { config, evidence: 'shot', evidenceKey: `B-r2-cycle-${cycle}` })
          if (created.status < 200 || created.status >= 300) throw new Error(`R-2 failed to create ${code}`)
          cycleRows = await r2.listCycles(hrPage, { config })
        }
        const patternCode = `${code}-2026-07`
        const existingPattern = Number(readonlyQuery(`SELECT count(*) FROM roster_pattern WHERE code='${patternCode}' AND period_start='2026-07-01' AND period_end='2026-07-31' AND retired_at IS NULL`, { name: `smoke-r2-existing-pattern-${cycle}`, config }).result.trim())
        if (!existingPattern) {
          const generated = await r2.generatePatterns(hrPage, { cycle: code, from: '2026-07-01', to: '2026-07-31', periodKind: 'monthly_slice', patternCode }, { config, evidence: 'shot', evidenceKey: `B-r2-pattern-${cycle}` })
          if (generated.status < 200 || generated.status >= 300) throw new Error(`R-2 failed to generate the July pattern for ${cycle}`)
        }
      }

      const results: Array<{ alias: string; pattern: string; rosterHours: number; requiredHours: number }> = []
      const cohort = [
        // Roster hours include the DERIVED 10 Jul holiday; required hours exclude it per PRD §5.2.3.
        { alias: 'QA-E01', pattern: 'QA-R03-A2-2026-07', roster: 168, required: 156 },
        { alias: 'QA-E02', pattern: 'QA-R03-B4-2026-07', roster: 204, required: 204 },
        { alias: 'QA-E03', pattern: 'QA-R03-A1-2026-07', roster: 168, required: 156 },
        { alias: 'QA-E04', pattern: 'QA-R03-A1-2026-07', roster: 168, required: 156 },
      ]
      for (const employee of cohort) {
        const personId = readonlyQuery(`SELECT id FROM person WHERE name_ar='موظف اختبار ${employee.alias}' ORDER BY created_at DESC LIMIT 1`, { name: `smoke-r5-person-${employee.alias}`, config }).result.trim()
        if (!personId) throw new Error(`R-5 could not find the approved alias ${employee.alias}`)
        const prior = JSON.parse(readonlyQuery(
          `SELECT COALESCE(json_agg(json_build_object('pattern',rp.code,'validFrom',pa.valid_from::text)),'[]'::json) FROM pattern_assignment pa JOIN roster_pattern rp ON rp.id=pa.roster_pattern_id WHERE pa.person_id='${personId}' AND pa.valid_from='2026-07-01'`,
          { name: `smoke-r5-prior-${employee.alias}`, config },
        ).result.trim()) as Array<{ pattern: string; validFrom: string }>
        if (!prior.length) {
          const assigned = await r5.assign(hrPage, { person: employee.alias, validFrom: '2026-07-01', pattern: employee.pattern }, { config, evidence: 'shot', evidenceKey: `B-r5-${employee.alias}` })
          if (assigned.status < 200 || assigned.status >= 300) throw new Error(`R-5 failed to assign ${employee.alias}`)
        } else if (prior.length !== 1 || (prior[0]!.pattern !== employee.pattern && prior[0]!.pattern !== employee.pattern.replace(/-\d{4}-\d{2}$/, ''))) {
          throw new Error(`R-5 prior assignment does not match the selected July source pattern for ${employee.alias}`)
        }
        const required = await r7.readMatloub(payrollPage, { month: '2026-07', person: employee.alias }, { config, evidence: 'shot', evidenceKey: `B-r7-${employee.alias}` })
        const row = required.contracts[0]
        if (!row) throw new Error(`R-7 did not return July hours for ${employee.alias}`)
        const hours = (value: string) => {
          const matched = value.match(/-?\d+(?:\.\d+)?/)
          return matched ? Number(matched[0]) : Number.NaN
        }
        const rosterHours = hours(row.rosterHours)
        const requiredHours = hours(row.requiredHours)
        process.stdout.write(`R-7 ${employee.alias} roster="${row.rosterHours}" required="${row.requiredHours}" expected=${employee.roster}/${employee.required}\n`)
        if (rosterHours !== employee.roster || requiredHours !== employee.required) throw new Error(`R-7 July hours differ from the derived-holiday schedule for ${employee.alias}`)
        results.push({ alias: employee.alias, pattern: employee.pattern, rosterHours, requiredHours })
      }

      // Mutation smoke for the R-5 split action: the source cycle phase is prepared
      // through the same R-1/R-2 actions, then one July assignment is split at the
      // first real source/generated divergence. This is also the Run 03 C0 correction.
      const sourceNightName = 'QA-R03-12NE'
      const sourceCycleCode = 'QA-R03-C0-A2'
      const sourcePatternCode = 'QA-R03-C0-A2-2026-07'
      const sourceShiftExists = Number(readonlyQuery(
        `SELECT count(*)::text FROM shift_type st WHERE st.name_ar='${sourceNightName}' AND st.retired_at IS NULL AND (st.site_id=(SELECT id FROM site WHERE name_ar='QA Phosphate R03 Site' AND archived_at IS NULL) OR st.site_id IS NULL)`,
        { name: 'smoke-c0-edge-night-exists', config },
      ).result.trim()) > 0
      if (!sourceShiftExists) {
        const createdShift = await r1.createShiftType(hrPage, {
          name: sourceNightName, start: '17:30', end: '05:30', handover: '17:30', site: 'QA Phosphate R03 Site',
        }, { config, evidence: 'shot', evidenceKey: 'C-smoke-r1-edge-night' })
        if (createdShift.status < 200 || createdShift.status >= 300) throw new Error('R-1 failed to create the C0 whole-transfer night shift smoke prerequisite')
      }
      let sourceCycles = await r2.listCycles(hrPage, { config })
      if (!sourceCycles.some(row => row.code === sourceCycleCode)) {
        const createdCycle = await r2.createCycle(hrPage, {
          code: sourceCycleCode, name: 'QA-R03-C0-A2 source phase', site: 'QA Phosphate R03 Site', department: 'QA Phosphate R03 Operations',
          lengthDays: 14, anchorDate: '2026-01-04', segments: [{ shift: sourceNightName, days: 7 }, { shift: '', days: 7 }],
        }, { config, evidence: 'shot', evidenceKey: 'C-smoke-r2-source-cycle' })
        if (createdCycle.status < 200 || createdCycle.status >= 300) throw new Error('R-2 failed to create the C0 source cycle smoke prerequisite')
        sourceCycles = await r2.listCycles(hrPage, { config })
      }
      if (!sourceCycles.some(row => row.code === sourceCycleCode)) throw new Error('R-2 did not return the C0 source cycle after saving it')
      const sourcePatternExists = Number(readonlyQuery(
        `SELECT count(*)::text FROM roster_pattern WHERE code='${sourcePatternCode}' AND period_start='2026-07-01' AND period_end='2026-07-31' AND generated_from_cycle_id=(SELECT id FROM cycle_definition WHERE code='${sourceCycleCode}' AND retired_at IS NULL) AND retired_at IS NULL`,
        { name: 'smoke-c0-source-pattern-exists', config },
      ).result.trim()) > 0
      if (!sourcePatternExists) {
        const generated = await r2.generatePatterns(hrPage, {
          cycle: sourceCycleCode, from: '2026-07-01', to: '2026-07-31', periodKind: 'monthly_slice', patternCode: sourcePatternCode,
        }, { config, evidence: 'shot', evidenceKey: 'C-smoke-r2-source-pattern' })
        if (generated.status < 200 || generated.status >= 300) throw new Error('R-2 failed to generate the C0 July source pattern smoke prerequisite')
      }
      const currentPattern = () => readonlyQuery(
        `SELECT rp.code FROM pattern_assignment pa JOIN person p ON p.id=pa.person_id JOIN roster_pattern rp ON rp.id=pa.roster_pattern_id WHERE p.name_ar LIKE '%QA-E01' AND pa.valid_from <= '2026-07-05'::date AND (pa.valid_to IS NULL OR '2026-07-05'::date < pa.valid_to) ORDER BY pa.valid_from DESC LIMIT 1`,
        { name: 'smoke-c0-e01-pattern-at-boundary', config },
      ).result.trim()
      const beforePattern = currentPattern()
      if (beforePattern === 'QA-R03-A2') {
        const split = await r5.splitAssignment(hrPage, {
          person: 'QA-E01', pattern: 'QA-R03-A2', validFrom: '2026-07-01', date: '2026-07-05', newPattern: sourcePatternCode,
        }, { config, evidence: 'shot', evidenceKey: 'C-smoke-r5-split-e01' })
        if (split.status < 200 || split.status >= 300) throw new Error('R-5 splitAssignment mutation smoke failed')
      } else if (beforePattern !== sourceCycleCode) {
        throw new Error(`R-5 splitAssignment smoke found unexpected QA-E01 roster ${beforePattern || '(none)'}`)
      }
      if (currentPattern() !== sourceCycleCode) throw new Error('R-5 splitAssignment smoke did not assign the source cycle on 2026-07-05')
      process.stdout.write('PASS r5.splitAssignment C0 source-pattern mutation smoke\n')
      process.stdout.write(`PASS r03-roster ${results.length} aliases assigned; R-1/R-2/R-5 and R-7 verified\n`)
    } finally {
      await closeContext(hr)
      await closeContext(payroll)
    }
  },
  e7: async () => {
    const alias = 'QA-E01'
    const invitedPasswordFile = process.env.TAJWAL_QA_INVITED_PASSWORD_FILE
    const invitedPassword = process.env.TAJWAL_QA_INVITED_PASSWORD ?? (invitedPasswordFile ? readFileSync(invitedPasswordFile, 'utf8').trim() : '')
    if (invitedPassword.length < 12) throw new Error('A 12-character private QA invitation password is required for the E-7 owner-role smoke')
    process.env.SEED_DEFAULT_PASSWORD = invitedPassword
    const requester = await createContext(browser, { config, userId: 'QA-R03-ONBOARD-REQ' })
    const approver = await createContext(browser, { config, userId: 'QA-R03-ONBOARD-APP' })
    try {
      const requesterPage = await loginAs(requester, 'QA-R03-ONBOARD-REQ', config)
      const approverPage = await loginAs(approver, 'QA-R03-ONBOARD-APP', config)
      const existingRaw = readonlyQuery(`SELECT json_build_object('id',od.id,'status',od.status) FROM onboarding_draft od JOIN person p ON p.id=od.person_id WHERE p.name_ar='موظف اختبار ${alias}' ORDER BY od.created_at DESC LIMIT 1`, { name: 'smoke-existing-onboarding-draft', config }).result.trim()
      let draftId: string | undefined
      if (existingRaw) {
        const existing = JSON.parse(existingRaw) as { id: string; status: string }
        if (existing.status === 'approved') {
          process.stdout.write('SKIP e7 cohort onboarding reason=QA-E01 already approved\n')
          return
        }
        if (existing.status !== 'in_progress') throw new Error(`E-7 smoke found QA-E01 in ${existing.status}; preserving the existing UI state for review`)
        draftId = existing.id
      }
      if (!draftId) {
        const draft = await e7.createDraft(requesterPage, { alias, site: 'QA Phosphate R03 Site', hireDate: '2026-01-01' }, { config })
        draftId = draft.id
      }
      if (!draftId) throw new Error('E-7 draft id missing')
      if (!existingRaw) {
        const existingAfterCreate = readonlyQuery(`SELECT count(*) FROM onboarding_draft od JOIN person p ON p.id=od.person_id WHERE p.name_ar='موظف اختبار ${alias}' AND od.id='${draftId}'`, { name: 'smoke-e7-draft-created', config }).result.trim()
        if (Number(existingAfterCreate) !== 1) throw new Error('E-7 created draft read-back failed')
      }
      const submitted = await e7.submit(requesterPage, { draftId, alias }, { config, evidence: 'shot', evidenceKey: 'B-e7-QA-E01-smoke-submitted' })
      if ((submitted.json as { status?: string }).status !== 'submitted') throw new Error('E-7 did not submit')
      const approved = await e7.approve(approverPage, { draftId }, { config, evidence: 'shot', evidenceKey: 'B-e7-QA-E01-smoke-approved' })
      if (!(approved.json as { masterJobNumber?: string }).masterJobNumber) throw new Error('E-7 approval lacks job number')
    } finally {
      await closeContext(requester)
      await closeContext(approver)
    }
  },
  'e3-contract-form': async () => {
    const personRaw = readonlyQuery("SELECT json_build_object('personId', id, 'jobNumber', master_job_number) FROM person WHERE archived_at IS NULL ORDER BY created_at LIMIT 1", { name: 'smoke-e3-contract-form-person', config }).result.trim()
    if (!personRaw) throw new HarnessError('CONFIGURATION', 'E-3 contract-form smoke requires one registered person.')
    const person = JSON.parse(personRaw) as { personId: string; jobNumber: string }
    const hr = await createContext(browser, { config, userId: 'U-133' })
    try {
      const hrPage = await loginAs(hr, 'U-133', config)
      const result = await e3.inspectCreateContractForm(hrPage, { person: person.jobNumber, personId: person.personId }, { config, evidence: 'shot', evidenceKey: 'e3-contract-form-requirements' })
      const lumpSum = result.payModel.requirementsByModel.find((model) => model.value === 'مقطوع')
      const lumpSumUnit = lumpSum?.rateUnit as { visible?: boolean; requiredByLabel?: boolean; options?: unknown[] } | undefined
      if (result.payModel.options.length !== 4 || result.payModel.requiredByLabel !== true || result.rate.requiredByLabel !== true
        || !lumpSumUnit?.visible || lumpSumUnit.requiredByLabel !== true || lumpSumUnit.options?.length !== 3) {
        throw new Error('E-3 contract form did not expose all pay models, the required rate, and the conditional lump-sum rate-unit choices')
      }
      process.stdout.write(`PASS e3-contract-form payModels=${result.payModel.options.length} rateRequired=${result.rate.requiredByLabel} lumpSumUnitOptions=${lumpSumUnit.options.length}\n`)
    } finally { await closeContext(hr) }
  },
  'e7-name': async () => {
    const alias = 'SMOKE-E7-NAME'
    const nameAr = 'موظف اختبار E7 بالاسم المخصص'
    const siteName = readonlyQuery('SELECT name_ar FROM site WHERE archived_at IS NULL ORDER BY code LIMIT 1', { name: 'smoke-e7-name-site', config }).result.trim()
    if (!siteName) throw new HarnessError('CONFIGURATION', 'E-7 name smoke requires a visible site.')
    const hr = await createContext(browser, { config, userId: 'U-133' })
    try {
      const hrPage = await loginAs(hr, 'U-133', config)
      const escapedName = nameAr.replaceAll("'", "''")
      const existingRaw = readonlyQuery(`SELECT json_build_object('id', od.id, 'status', od.status) FROM onboarding_draft od JOIN person p ON p.id=od.person_id WHERE p.name_ar='${escapedName}' ORDER BY od.created_at DESC LIMIT 1`, { name: 'smoke-e7-name-existing', config }).result.trim()
      let draftId = ''
      let status = ''
      if (existingRaw) {
        const existing = JSON.parse(existingRaw) as { id: string; status: string }
        draftId = existing.id
        status = existing.status
      } else {
        const draft = await e7.createDraft(hrPage, { alias, nameAr, site: siteName, hireDate: '2026-07-01' }, { config })
        draftId = draft.id
        status = 'in_progress'
      }
      if (status === 'in_progress') await e7.submit(hrPage, { draftId, alias, nameAr }, { config })
      const currentStatus = readonlyQuery(`SELECT status FROM onboarding_draft WHERE id='${draftId}'`, { name: 'smoke-e7-name-submitted', config }).result.trim()
      if (currentStatus === 'submitted') await e7.approve(hrPage, { draftId }, { config })
      else if (currentStatus !== 'approved') throw new Error(`E-7 custom-name smoke found unexpected onboarding status ${currentStatus}`)
      const verified = Number(readonlyQuery(`SELECT count(*) FROM person p JOIN onboarding_draft od ON od.person_id=p.id WHERE od.id='${draftId}' AND p.name_ar='${escapedName}' AND od.status='approved'`, { name: 'smoke-e7-name-readback', config }).result.trim())
      if (verified !== 1) throw new Error('E-7 custom-name approval did not read back the supplied name')
      process.stdout.write('PASS e7-name create, submit, and HR approval preserve the supplied Arabic name\n')
    } finally { await closeContext(hr) }
  },
  'e8-device-work-code': async () => {
    const fixtureRaw = readonlyQuery(
      `SELECT json_build_object(
         'site', s.name_ar,
         'jobTitle', (SELECT jt.name_ar FROM job_title jt WHERE jt.legal_entity_id=s.legal_entity_id AND jt.archived_at IS NULL ORDER BY jt.name_ar,jt.id LIMIT 1),
         'workPackage', (SELECT wp.name || ' — ' || COALESCE(wp.po_number,'—') FROM work_package wp WHERE wp.client_id=s.client_id AND wp.status='active' ORDER BY wp.valid_from DESC,wp.id LIMIT 1)
       )
       FROM site s WHERE s.archived_at IS NULL ORDER BY s.name_ar,s.id LIMIT 1`,
      { name: 'smoke-e8-device-work-code-fixture', config },
    ).result.trim()
    if (!fixtureRaw) throw new HarnessError('CONFIGURATION', 'E-8 smoke requires an active site in the QA clone.')
    const fixture = JSON.parse(fixtureRaw) as { site?: string; jobTitle?: string; workPackage?: string | null }
    if (!fixture.site || !fixture.jobTitle) throw new HarnessError('CONFIGURATION', 'E-8 smoke requires an active site and job title.')
    const dateParts = Object.fromEntries(new Intl.DateTimeFormat('en-CA', {
      timeZone: 'Asia/Amman', year: 'numeric', month: '2-digit', day: '2-digit',
    }).formatToParts(new Date()).map((part) => [part.type, part.value]))
    const today = `${dateParts.year}-${dateParts.month}-${dateParts.day}`
    const suffix = String(Date.now() % 1_000_000_000).padStart(9, '0')
    const nationalId = `9${suffix}`
    const code = `QA-E8-${suffix}`
    const name = `عامل اختبار E8 ${suffix}`
    const hr = await createContext(browser, { config, userId: 'U-133' })
    try {
      const hrPage = await loginAs(hr, 'U-133', config)
      const result = await e8.createAndCommitMobilizationBatch(hrPage, {
        site: fixture.site,
        ...(fixture.workPackage ? { workPackage: fixture.workPackage } : {}),
        attendanceType: 'يوميات', sheetDate: today,
        name, nationalId, idOrPassport: `QA-E8-${suffix}`,
        jobTitle: fixture.jobTitle, deviceWorkCode: code,
        dailyRate: '42.2500', startDate: today,
      }, { config, evidence: 'shot', evidenceKey: 'action-smoke-e8-device-work-code' })
      const commit = result.commit.row
      if (result.preview.status !== 201 || result.commit.status < 200 || result.commit.status >= 300
        || result.preview.row.outcome !== 'new_person' || commit.outcome !== 'new_person'
        || !commit.committed || !commit.contractId) {
        throw new Error(`E-8 smoke did not create and commit the new worker: ${JSON.stringify(result)}`)
      }
      const escapedNationalId = nationalId.replaceAll("'", "''")
      const escapedContractId = commit.contractId.replaceAll("'", "''")
      const readbackRaw = readonlyQuery(
        `SELECT json_build_object('database',current_database(),'contractId',ec.id,'deviceWorkCode',ec.device_work_code,'effectiveFrom',ec.effective_from,'payRate',ec.pay_rate::text,'attendanceType',ec.attendance_type)
           FROM employment_contract ec JOIN person p ON p.id=ec.person_id
          WHERE ec.id='${escapedContractId}' AND p.national_id='${escapedNationalId}'`,
        { name: 'smoke-e8-device-work-code-readback', config },
      ).result.trim()
      if (!readbackRaw) throw new Error('E-8 committed contract did not read back for the generated national ID.')
      const readback = JSON.parse(readbackRaw) as { database: string; contractId: string; deviceWorkCode: string; effectiveFrom: string; payRate: string; attendanceType: string }
      if (readback.deviceWorkCode !== code || readback.payRate !== '42.2500' || readback.effectiveFrom !== today
        || readback.attendanceType !== 'يوميات') {
        throw new Error(`E-8 contract readback differed from the selected sheet row: ${JSON.stringify(readback)}`)
      }
      const safe = { actor: 'U-133', status: result.commit.status, site: fixture.site, workPackage: fixture.workPackage ?? null, deviceWorkCode: code, preview: result.preview.counts, committed: commit.committed, readback }
      writeFileSync(path.join(config.runDir, 'data', 'action-smoke-e8-device-work-code.json'), `${JSON.stringify(safe, null, 2)}\n`, { mode: 0o600 })
      process.stdout.write(`PASS e8-device-work-code ${JSON.stringify(safe)}\n`)
    } finally { await closeContext(hr) }
  },
  p12: async () => {
    const candidate = readonlyQuery("SELECT p.master_job_number FROM payslip s JOIN payroll_run r ON r.id=s.payroll_run_id JOIN accounting_period ap ON ap.id=r.accounting_period_id JOIN person p ON p.id=s.person_id WHERE ap.year_month='2026-05' AND r.version_kind='payment' AND r.status IN ('completed','frozen') ORDER BY p.master_job_number LIMIT 1", { name: 'smoke-deterministic-may-slip', config }).result.trim()
    if (candidate) {
      const priorMaySettlement = Number(readonlyQuery("SELECT count(*) FROM settlement WHERE period_ref='2026-05' AND status='settled'", { name: 'smoke-existing-may-settlement', config }).result.trim())
      if (!priorMaySettlement) {
        const settled = await p12.settle(page, { month: '2026-05', aliases: [candidate] }, { config })
        if (settled.length !== 1 || !settled[0]?.instruction) throw new Error('P-12 positive settlement lacks instruction')
        return
      }
      process.stdout.write('SKIP p12 positive settlement reason=May already has a settled slip\n')
    }
    // C1 is already settled in this snapshot. A real UI call must report the
    // product's 409 rather than silently pretending to create a second instruction.
    try { await p12.settle(page, { month: '2026-08', aliases: [C1.job] }, { config }) }
    catch (error) { if ((error as { kind?: string }).kind === 'API_NON_2XX') return; throw error }
    throw new Error('P-12 unexpectedly settled an already settled C1 slip')
  },
  't1-segments': async () => {
    const actorLogin = segmentActionActor()
    useInvitedQaPassword(actorLogin)
    const fixture = {
      alias: requiredSmokeEnv('TAJWAL_E2E_T1_ALIAS', /^[A-Za-z0-9_-]+$/),
      date: requiredSmokeEnv('TAJWAL_E2E_T1_DATE', /^\d{4}-\d{2}-\d{2}$/),
      siteName: requiredSmokeEnv('TAJWAL_E2E_T1_SITE'),
      departmentName: requiredSmokeEnv('TAJWAL_E2E_T1_DEPARTMENT'),
      clockIn: requiredSmokeEnv('TAJWAL_E2E_T1_CLOCK_IN', /^\d{2}:\d{2}$/),
      clockOut: requiredSmokeEnv('TAJWAL_E2E_T1_CLOCK_OUT', /^\d{2}:\d{2}$/),
      reasonCode: requiredSmokeEnv('TAJWAL_E2E_T1_REASON'),
      note: requiredSmokeEnv('TAJWAL_E2E_T1_NOTE'),
    }
    const owner = await createContext(browser, { config, userId: actorLogin })
    try {
      const ownerPage = await loginAs(owner, actorLogin, config)
      const targetContractRaw = readonlyQuery(
        `SELECT ec.id FROM employment_contract ec JOIN person p ON p.id=ec.person_id
         WHERE p.master_job_number='${fixture.alias}' AND ec.effective_from <= DATE '${fixture.date}'
           AND (ec.effective_to IS NULL OR ec.effective_to > DATE '${fixture.date}')
         ORDER BY ec.effective_from DESC LIMIT 1`,
        { name: 'r04-t1-segment-create-target-contract', config },
      ).result.trim()
      if (!targetContractRaw) throw new HarnessError('CONFIGURATION', 'T-1 segment smoke could not identify an effective contract for its configured day.')
      const contractId = targetContractRaw
      const result = await t1.createManualEntry(ownerPage, { ...fixture, contractId }, { config, evidence: 'full', evidenceKey: 'R04-T1-segment-create-before-import' })
      const readbackRaw = readonlyQuery(
        `SELECT json_build_object('database',current_database(),'recordId',ar.id,'pairId',pp.id,'origin',pp.origin,'sourceFlag',ar.source_flag,'inAt',pp.in_at,'outAt',pp.out_at,'seconds',extract(epoch FROM (pp.out_at-pp.in_at))::integer)
         FROM attendance_record ar JOIN person p ON p.id=ar.person_id JOIN punch_pair pp ON pp.id=ar.punch_pair_id
         WHERE p.master_job_number='${fixture.alias}' AND ar.entry_date=DATE '${fixture.date}' AND pp.origin='supervisor_typed'
           AND pp.superseded_by_pair_id IS NULL AND pp.held_by_item_id IS NULL LIMIT 1`,
        { name: 'r04-t1-segment-create-readback', config },
      ).result.trim()
      if (!readbackRaw) throw new Error('T-1 create smoke did not read back a supervisor-typed segment.')
      const safe = { actor: actorLogin, httpStatus: result.status, readback: JSON.parse(readbackRaw) }
      writeFileSync(path.join(config.runDir, 'data', 'action-smoke-t1-segment-create.json'), `${JSON.stringify(safe, null, 2)}\n`, { mode: 0o600 })
      process.stdout.write(`${JSON.stringify(safe)}\n`)
    } finally { await closeContext(owner) }
  },
  't1-device-hours-adjustment': async () => {
    const actorLogin = segmentActionActor()
    useInvitedQaPassword(actorLogin)
    const fixture = {
      alias: requiredSmokeEnv('TAJWAL_E2E_T1_HOURS_ALIAS', /^[A-Za-z0-9_-]+$/),
      date: requiredSmokeEnv('TAJWAL_E2E_T1_HOURS_DATE', /^\d{4}-\d{2}-\d{2}$/),
      siteName: requiredSmokeEnv('TAJWAL_E2E_T1_HOURS_SITE'),
      departmentName: requiredSmokeEnv('TAJWAL_E2E_T1_HOURS_DEPARTMENT'),
      reasonCode: requiredSmokeEnv('TAJWAL_E2E_T1_HOURS_REASON'),
      note: requiredSmokeEnv('TAJWAL_E2E_T1_HOURS_NOTE'),
    }
    const targetRaw = readonlyQuery(
      `SELECT json_build_object('recordId',ar.id,'contractId',ec.id,'payableSeconds',ar.payable_seconds)
         FROM attendance_record ar JOIN employment_contract ec ON ec.id=ar.employment_contract_id
         JOIN person p ON p.id=ar.person_id
        WHERE p.master_job_number='${fixture.alias}' AND ar.entry_date=DATE '${fixture.date}'
          AND ar.payable_seconds > 0 AND ar.payable_seconds=ar.device_seconds
          AND NOT EXISTS (SELECT 1 FROM attendance_adjustment aa WHERE aa.attendance_record_id=ar.id)
          AND EXISTS (SELECT 1 FROM punch_pair pp WHERE pp.person_id=ar.person_id
            AND pp.employment_contract_id=ar.employment_contract_id AND pp.entry_date=ar.entry_date
            AND pp.origin='device' AND pp.superseded_by_pair_id IS NULL AND pp.held_by_item_id IS NULL)
        ORDER BY ec.effective_from DESC LIMIT 1`,
      { name: 'g93-t1-device-hours-target', config },
    ).result.trim()
    if (!targetRaw) throw new HarnessError('CONFIGURATION', 'T-1 device-hours smoke needs an open, positive-payable device-origin record on the configured date.')
    const target = JSON.parse(targetRaw) as { recordId: string; contractId: string; payableSeconds: number }
    const owner = await createContext(browser, { config, userId: actorLogin })
    try {
      const ownerPage = await loginAs(owner, actorLogin, config)
      const result = await t1.adjustHours(ownerPage, {
        ...fixture,
        contractId: target.contractId,
        hours: '0',
        kind: 'approved_reduction',
        reasonText: fixture.reasonCode,
        requireDeviceEvidence: true,
      }, { config, evidence: 'full', evidenceKey: 'G93-T1-device-hours-adjustment' })
      const readbackRaw = readonlyQuery(
        `SELECT json_build_object(
          'deviceSeconds',ar.device_seconds,'payableSeconds',ar.payable_seconds,
          'devicePairs',(SELECT count(*)::int FROM punch_pair pp WHERE pp.person_id=ar.person_id
            AND pp.employment_contract_id=ar.employment_contract_id AND pp.entry_date=ar.entry_date
            AND pp.origin='device' AND pp.superseded_by_pair_id IS NULL),
          'punchEvents',(SELECT count(*)::int FROM punch_event pe WHERE pe.id IN
            (SELECT pp.in_event_id FROM punch_pair pp WHERE pp.person_id=ar.person_id
              AND pp.employment_contract_id=ar.employment_contract_id AND pp.entry_date=ar.entry_date
              AND pp.origin='device' AND pp.superseded_by_pair_id IS NULL
             UNION SELECT pp.out_event_id FROM punch_pair pp WHERE pp.person_id=ar.person_id
              AND pp.employment_contract_id=ar.employment_contract_id AND pp.entry_date=ar.entry_date
              AND pp.origin='device' AND pp.superseded_by_pair_id IS NULL)),
          'adjustments',(SELECT count(*)::int FROM attendance_adjustment aa
            WHERE aa.attendance_record_id=ar.id AND aa.kind='approved_reduction' AND aa.to_seconds=0),
          'auditRows',(SELECT count(*)::int FROM audit_event ae WHERE ae.entity_type='attendance_adjustment'
            AND ae.action='create' AND ae.entity_id IN (SELECT aa.id FROM attendance_adjustment aa
              WHERE aa.attendance_record_id=ar.id AND aa.kind='approved_reduction' AND aa.to_seconds=0)))
         FROM attendance_record ar WHERE ar.id='${target.recordId}'`,
        { name: 'g93-t1-device-hours-readback', config },
      ).result.trim()
      if (!readbackRaw) throw new Error('T-1 device-hours adjustment produced no record readback.')
      const readback = JSON.parse(readbackRaw) as {
        deviceSeconds: number; payableSeconds: number; devicePairs: number; punchEvents: number; adjustments: number; auditRows: number
      }
      if (readback.payableSeconds !== 0 || readback.deviceSeconds !== target.payableSeconds
        || readback.devicePairs !== 1 || readback.punchEvents !== 2 || readback.adjustments !== 1 || readback.auditRows !== 1
        || !result.deviceEvidenceReadOnly) {
        throw new Error(`T-1 device-hours adjustment failed its retained-evidence/audit readback: ${JSON.stringify({ readback, deviceEvidenceReadOnly: result.deviceEvidenceReadOnly })}`)
      }
      const safe = { actor: actorLogin, httpStatus: result.status, readback, deviceEvidenceReadOnly: result.deviceEvidenceReadOnly }
      writeFileSync(path.join(config.runDir, 'data', 'action-smoke-t1-device-hours-adjustment.json'), `${JSON.stringify(safe, null, 2)}\n`, { mode: 0o600 })
      process.stdout.write(`${JSON.stringify(safe)}\n`)
    } finally { await closeContext(owner) }
  },
  't1-out-of-roster': async () => {
    if (config.expectedDb === 'tajwal_qa_amco_202607') {
      const peoplePath = path.join(config.runDir, 'data', 'people.json')
      const registeredPath = path.join(config.runDir, 'data', 'registered-people.json')
      const people = JSON.parse(readFileSync(peoplePath, 'utf8')) as { people: Array<{ alias: string; category: string }> }
      const registered = JSON.parse(readFileSync(registeredPath, 'utf8')) as Array<{ alias: string; personId: string }>
      const target = people.people.find(person => person.alias === 'A01')
      const personId = registered.find(person => person.alias === 'A01')?.personId
      if (!target || !personId) throw new HarnessError('CONFIGURATION', 'AMCO T-2 smoke fixture A01 was not registered.')
      const departmentCode = ({ 'Expact Housekeeping': 'AMCO-D-EXP', Housekeeping: 'AMCO-D-HK', SV: 'AMCO-D-SV' } as Record<string, string>)[target.category]
      if (!departmentCode) throw new HarnessError('CONFIGURATION', `AMCO T-2 smoke has no department mapping for ${target.category}.`)
      const departmentName = readonlyQuery(`SELECT name_ar FROM department WHERE code='${departmentCode}'`, { name: 'amco-t1-smoke-department', config }).result.trim()
      const siteName = readonlyQuery(`SELECT s.name_ar FROM site s JOIN department d ON d.site_id=s.id WHERE d.code='${departmentCode}'`, { name: 'amco-t1-smoke-site', config }).result.trim()
      const contractRaw = readonlyQuery(
        `SELECT ec.id FROM employment_contract ec WHERE ec.person_id='${personId}' AND ec.effective_from<=DATE '2026-07-03' AND (ec.effective_to IS NULL OR ec.effective_to>DATE '2026-07-03') ORDER BY ec.effective_from DESC LIMIT 1`,
        { name: 'amco-t1-smoke-contract', config },
      ).result.trim()
      if (!departmentName || !siteName || !contractRaw) throw new HarnessError('CONFIGURATION', 'AMCO T-2 smoke could not resolve its scoped department, site, or effective contract.')
      const owner = await createContext(browser, { config, userId: 'U-121' })
      try {
        const ownerPage = await loginAs(owner, 'U-121', config)
        const fixture = { personId, contractId: contractRaw, date: '2026-07-03', siteName, departmentName, departmentCode }
        const priorRaw = readonlyQuery(
          `SELECT json_build_object('acceptedByLogin',ua.login,'acceptedAt',ar.out_of_roster_accepted_at) FROM attendance_record ar LEFT JOIN user_account ua ON ua.id=ar.out_of_roster_accepted_by WHERE ar.person_id='${personId}' AND ar.entry_date=DATE '2026-07-03' AND ar.out_of_roster ORDER BY ar.created_at DESC LIMIT 1`,
          { name: 'amco-t1-friday-acceptance-precheck', config },
        ).result.trim()
        const prior = priorRaw ? JSON.parse(priorRaw) as { acceptedByLogin: string | null; acceptedAt: string | null } : null
        const result = prior?.acceptedAt && prior.acceptedByLogin === 'U-121'
          ? { status: 200, acceptedVisible: true, contractId: contractRaw, alreadyAcceptedBySmoke: true }
          : await t1.acceptOutOfRosterViaDailySheet(ownerPage, fixture, { config, evidence: 'shot', evidenceKey: 'stage2-t1-friday-acceptance-smoke' })
        const readbackRaw = readonlyQuery(
          `SELECT json_build_object('database',current_database(),'recordId',ar.id,'contractId',ar.employment_contract_id,'entryDate',ar.entry_date,'outOfRoster',ar.out_of_roster,'acceptedBy',ar.out_of_roster_accepted_by,'acceptedByLogin',ua.login,'acceptedAt',ar.out_of_roster_accepted_at,'deviceSeconds',ar.device_seconds) FROM attendance_record ar LEFT JOIN user_account ua ON ua.id=ar.out_of_roster_accepted_by WHERE ar.person_id='${personId}' AND ar.entry_date=DATE '2026-07-03' AND ar.out_of_roster ORDER BY ar.created_at DESC LIMIT 1`,
          { name: 'amco-t1-friday-acceptance-readback', config },
        ).result.trim()
        const readback = readbackRaw ? JSON.parse(readbackRaw) as { database: string; recordId: string; contractId: string; acceptedBy: string | null; acceptedByLogin: string | null; acceptedAt: string | null } : null
        if (result.status < 200 || result.status >= 300 || !result.acceptedVisible || readback?.database !== config.expectedDb || readback.acceptedByLogin !== 'U-121' || !readback.acceptedAt || readback.contractId !== contractRaw) {
          throw new Error(`AMCO T-2 out-of-roster smoke did not persist acceptance through U-121: ${JSON.stringify({ result, readback })}`)
        }
        const safe = { actor: 'U-121/site supervisor', fixture: { alias: 'A01', date: fixture.date, departmentCode }, httpStatus: result.status, acceptedVisible: result.acceptedVisible, readback }
        writeFileSync(path.join(config.runDir, 'data', 'action-smoke-t1-out-of-roster-amco.json'), `${JSON.stringify(safe, null, 2)}\n`, { mode: 0o600 })
        process.stdout.write(`${JSON.stringify(safe)}\n`)
      } finally { await closeContext(owner) }
      return
    }
    if (config.expectedDb !== 'tajwal_qa_e2e_r04b') throw new HarnessError('CONFIGURATION', 'T-2 out-of-roster smoke requires AMCO stage 2 or the dedicated R04b replay database.')
    const owner = await createContext(browser, { config, userId: 'U-140' })
    try {
      const ownerPage = await loginAs(owner, 'U-140', config)
      const fixture = {
        alias: 'QA-E03', date: '2026-07-13',
        siteName: 'QA Phosphate R04 Site', departmentName: 'QA Phosphate R04 Operations',
      }
      const result = await t1.acceptOutOfRosterViaDailySheet(ownerPage, fixture, {
        config, evidence: 'shot', evidenceKey: 'R04-T2-out-of-roster-accepted',
      })
      const readbackRaw = readonlyQuery(
        `SELECT json_build_object('database',current_database(),'recordId',ar.id,'contractId',ar.employment_contract_id,
           'entryDate',ar.entry_date,'outOfRoster',ar.out_of_roster,'acceptedBy',ar.out_of_roster_accepted_by,
           'acceptedAt',ar.out_of_roster_accepted_at,'deviceSeconds',ar.device_seconds)
         FROM attendance_record ar JOIN person p ON p.id=ar.person_id
         WHERE p.name_ar='موظف اختبار QA-E03' AND ar.entry_date=DATE '2026-07-13' AND ar.out_of_roster
         ORDER BY ar.created_at DESC LIMIT 1`,
        { name: 'r04-t2-out-of-roster-acceptance-readback', config },
      ).result.trim()
      const readback = readbackRaw ? JSON.parse(readbackRaw) as { database: string; recordId: string; contractId: string; outOfRoster: boolean; acceptedBy: string | null; acceptedAt: string | null } : null
      if (result.status < 200 || result.status >= 300 || !result.acceptedVisible || !readback?.acceptedAt || readback.contractId !== result.contractId) {
        throw new Error(`R04 T-2 out-of-roster acceptance did not persist on its enabled contract row: ${JSON.stringify({ result, readback })}`)
      }
      const safe = { actor: 'U-140/project_manager', fixture, httpStatus: result.status, acceptedVisible: result.acceptedVisible, resolvedContractId: result.contractId, readback }
      writeFileSync(path.join(config.runDir, 'data', 'action-smoke-t1-out-of-roster.json'), `${JSON.stringify(safe, null, 2)}\n`, { mode: 0o600 })
      process.stdout.write(`${JSON.stringify(safe)}\n`)
    } finally { await closeContext(owner) }
  },
  't2-amco-department-name': async () => {
    if (config.expectedDb !== 'tajwal_qa_amco_202607') throw new HarnessError('CONFIGURATION', 'AMCO T-2 department-code smoke requires the guarded AMCO stage-2 database.')
    const rosterPath = path.join(config.runDir, 'data', 'roster.json')
    const roster = JSON.parse(readFileSync(rosterPath, 'utf8')) as { assignments: Array<{ alias: string; department_code: string }> }
    const assignment = roster.assignments.find(row => row.alias === 'A01')
    if (!assignment) throw new HarnessError('CONFIGURATION', 'AMCO T-2 smoke fixture A01 has no roster assignment.')
      const departmentName = readonlyQuery(`SELECT name_ar FROM department WHERE code='${assignment.department_code}'`, { name: 'amco-t2-smoke-department', config }).result.trim()
      const siteName = readonlyQuery(`SELECT s.name_ar FROM site s JOIN department d ON d.site_id=s.id WHERE d.code='${assignment.department_code}'`, { name: 'amco-t2-smoke-site', config }).result.trim()
      if (!departmentName || !siteName) throw new HarnessError('CONFIGURATION', 'AMCO T-2 smoke could not resolve the rostered department and site.')
      const svDepartmentName = readonlyQuery(`SELECT name_ar FROM department WHERE code='AMCO-D-SV'`, { name: 'amco-t2-smoke-sv-department', config }).result.trim()
      if (!svDepartmentName) throw new HarnessError('CONFIGURATION', 'AMCO T-2 smoke could not resolve the SV department.')
      const owner = await createContext(browser, { config, userId: 'U-121' })
      try {
        const ownerPage = await loginAs(owner, 'U-121', config)
        const result = await t2.readDailySheet(ownerPage, { date: '2026-07-01', site: siteName, department: departmentName }, { config, evidence: 'shot', evidenceKey: 'stage2-t2-department-name-smoke' })
        const materialised = await t2.materialiseDailySheetFromT2(ownerPage, { date: '2026-07-01', site: siteName, department: svDepartmentName }, { config, evidence: 'shot', evidenceKey: 'stage2-t2-materialise-readiness-smoke' })
      const safe = { actor: 'U-121/site supervisor', fixture: { alias: 'A01', date: '2026-07-01' }, visibleRows: result.rows.length, selectedDepartment: departmentName, materialised: materialised.status, signEnabled: materialised.signEnabled }
      writeFileSync(path.join(config.runDir, 'data', 'action-smoke-t2-amco-department-name.json'), `${JSON.stringify(safe, null, 2)}\n`, { mode: 0o600 })
      process.stdout.write(`${JSON.stringify(safe)}\n`)
    } finally { await closeContext(owner) }
  },
  'c1-amco-pending-read': async () => {
    if (config.expectedDb !== 'tajwal_qa_amco_202607') throw new HarnessError('CONFIGURATION', 'AMCO C-1 pending-sheet read smoke requires the guarded AMCO stage-2 database.')
    const originalPassword = process.env.SEED_DEFAULT_PASSWORD ?? ''
    if (!originalPassword) throw new HarnessError('CONFIGURATION', 'The QA seeded-account password is unavailable for AMCO C-1 smoke.')
    process.env.SEED_DEFAULT_PASSWORD = process.env.TAJWAL_QA_INVITED_PASSWORD ?? `${originalPassword}-AMCO`
    const external = await createContext(browser, { config, userId: 'qa-amco-july-client-rep' })
    try {
      const externalPage = await loginAs(external, 'qa-amco-july-client-rep', config, 'external')
      const result = await c1.readClientSheets(externalPage, { date: '2026-07-29', department: 'Housekeeping' }, { config, evidence: 'shot', evidenceKey: 'stage2-c1-pending-housekeeping-read' })
      const safe = { actor: 'qa-amco-july-client-rep/external_client_rep', date: '2026-07-29', sheetCount: result.count, approvalControls: result.rows.filter(row => row.hasApprove).length }
      if (result.count !== 1 || safe.approvalControls !== 1) throw new Error(`AMCO C-1 department selector did not expose the pending Housekeeping approval: ${JSON.stringify(safe)}`)
      writeFileSync(path.join(config.runDir, 'data', 'action-smoke-c1-amco-pending-read.json'), `${JSON.stringify(safe, null, 2)}\n`, { mode: 0o600 })
      process.stdout.write(`${JSON.stringify(safe)}\n`)
    } finally {
      process.env.SEED_DEFAULT_PASSWORD = originalPassword
      await closeContext(external)
    }
  },
  't2-suggestion': async () => {
    const actorLogin = segmentActionActor()
    useInvitedQaPassword(actorLogin)
    const fixture = {
      worker: requiredSmokeEnv('TAJWAL_E2E_T2_SUGGESTION_ALIAS', /^[A-Za-z0-9_-]+$/),
      date: requiredSmokeEnv('TAJWAL_E2E_T2_SUGGESTION_DATE', /^\d{4}-\d{2}-\d{2}$/),
      site: requiredSmokeEnv('TAJWAL_E2E_T2_SUGGESTION_SITE'),
      department: requiredSmokeEnv('TAJWAL_E2E_T2_SUGGESTION_DEPARTMENT'),
      ...(process.env.TAJWAL_E2E_T2_SUGGESTION_CONTRACT_ID ? { contractId: requiredSmokeEnv('TAJWAL_E2E_T2_SUGGESTION_CONTRACT_ID') } : {}),
    }
    const owner = await createContext(browser, { config, userId: actorLogin })
    try {
      const ownerPage = await loginAs(owner, actorLogin, config)
      const expectedRefusalCode = process.env.TAJWAL_E2E_T2_SUGGESTION_EXPECT_REFUSAL?.trim()
      if (expectedRefusalCode) {
        let refusal: { status: number; code: string } | null = null
        try {
          await t2.acceptRosterSuggestion(ownerPage, fixture, { config, evidence: 'full', evidenceKey: 'delta2-g60-e04-t2-overlap-refusal' })
        } catch (error) {
          const candidate = error as { status?: unknown; payload?: { code?: unknown } }
          if (candidate.status !== 409 || candidate.payload?.code !== expectedRefusalCode) throw error
          refusal = { status: 409, code: expectedRefusalCode }
        }
        if (!refusal) throw new Error('T-2 suggestion smoke expected a refusal, but the suggestion was accepted.')
        const acceptedCount = readonlyQuery(
          `SELECT count(*)::int FROM attendance_record ar JOIN person p ON p.id=ar.person_id JOIN punch_pair pp ON pp.id=ar.punch_pair_id
           WHERE p.master_job_number='${fixture.worker}' AND ar.entry_date=DATE '${fixture.date}' AND pp.origin='roster_suggestion_accepted'
             AND pp.superseded_by_pair_id IS NULL AND pp.held_by_item_id IS NULL`,
          { name: 'delta2-g60-t2-refusal-no-acceptance-readback', config },
        ).result.trim()
        if (acceptedCount !== '0') throw new Error('T-2 refused a conflicting suggestion but an accepted roster-suggestion row was found.')
        const safe = { actor: actorLogin, expectedRefusal: refusal, acceptedSuggestionRows: Number(acceptedCount), contractDisambiguation: Boolean(fixture.contractId) }
        writeFileSync(path.join(config.runDir, 'data', 'action-smoke-t2-roster-suggestion-refusal.json'), `${JSON.stringify(safe, null, 2)}\n`, { mode: 0o600 })
        process.stdout.write(`${JSON.stringify(safe)}\n`)
        return
      }
      const result = await t2.acceptRosterSuggestion(ownerPage, fixture, { config, evidence: 'shot', evidenceKey: 'R04-T2-roster-suggestion-accepted' })
      const readbackRaw = readonlyQuery(
        `SELECT json_build_object('database',current_database(),'recordId',ar.id,'sourceFlag',ar.source_flag,'origin',pp.origin,'inAt',pp.in_at,'outAt',pp.out_at,'acceptedAt',pp.accepted_at)
         FROM attendance_record ar JOIN person p ON p.id=ar.person_id JOIN punch_pair pp ON pp.id=ar.punch_pair_id
         WHERE p.master_job_number='${fixture.worker}' AND ar.entry_date=DATE '${fixture.date}' AND pp.origin='roster_suggestion_accepted'
           AND pp.superseded_by_pair_id IS NULL AND pp.held_by_item_id IS NULL LIMIT 1`,
        { name: 'r04-t2-roster-suggestion-readback', config },
      ).result.trim()
      if (!readbackRaw) throw new Error('T-2 suggestion smoke did not read back a roster-suggestion segment.')
      const safe = { actor: actorLogin, httpStatus: result.status, clocks: result.clocks, readback: JSON.parse(readbackRaw) }
      writeFileSync(path.join(config.runDir, 'data', 'action-smoke-t2-roster-suggestion.json'), `${JSON.stringify(safe, null, 2)}\n`, { mode: 0o600 })
      process.stdout.write(`${JSON.stringify(safe)}\n`)
    } finally { await closeContext(owner) }
  },
  't3-segments': async () => {
    const actorLogin = segmentActionActor()
    useInvitedQaPassword(actorLogin)
    const fixture = {
      worker: requiredSmokeEnv('TAJWAL_E2E_T3_ALIAS', /^[A-Za-z0-9_-]+$/),
      date: requiredSmokeEnv('TAJWAL_E2E_T3_DATE', /^\d{4}-\d{2}-\d{2}$/),
      siteName: requiredSmokeEnv('TAJWAL_E2E_T3_SITE'),
      departmentName: requiredSmokeEnv('TAJWAL_E2E_T3_DEPARTMENT'),
      clockIn: requiredSmokeEnv('TAJWAL_E2E_T3_CLOCK_IN', /^\d{2}:\d{2}$/),
      clockOut: requiredSmokeEnv('TAJWAL_E2E_T3_CLOCK_OUT', /^\d{2}:\d{2}$/),
      reasonCode: requiredSmokeEnv('TAJWAL_E2E_T3_REASON'),
      note: requiredSmokeEnv('TAJWAL_E2E_T3_NOTE'),
    }
    const owner = await createContext(browser, { config, userId: actorLogin })
    try {
      const ownerPage = await loginAs(owner, actorLogin, config)
      const before = await t3.readPersonDay(ownerPage, fixture, { config })
      if (!before.recordId) throw new HarnessError('CONFIGURATION', 'T-3 segment smoke requires an existing typed record on its configured business day.')
      const result = await t3.writeManualSegments(ownerPage, { ...fixture }, { config, evidence: 'shot', evidenceKey: 'R04-T3-segment-replacement' })
      const after = await t3.readPersonDay(ownerPage, fixture, { config })
      const readbackRaw = readonlyQuery(
        `SELECT json_build_object('database',current_database(),'recordId',ar.id,'segmentId',pp.id,'origin',pp.origin,'inAt',pp.in_at,'outAt',pp.out_at,'seconds',extract(epoch FROM (pp.out_at-pp.in_at))::integer)
         FROM attendance_record ar JOIN person p ON p.id=ar.person_id
         JOIN punch_pair pp ON pp.person_id=ar.person_id AND pp.employment_contract_id=ar.employment_contract_id AND pp.entry_date=ar.entry_date
           AND pp.superseded_by_pair_id IS NULL AND pp.held_by_item_id IS NULL
         WHERE p.master_job_number='${fixture.worker}' AND ar.entry_date=DATE '${fixture.date}' AND pp.origin='supervisor_typed'
         ORDER BY pp.in_at LIMIT 1`,
        { name: 'r04-t3-segment-replacement-readback', config },
      ).result.trim()
      if (!readbackRaw || after.recordId !== before.recordId) throw new Error('T-3 segment smoke did not preserve and read back its attendance record.')
      const safe = { actor: actorLogin, httpStatus: result.status, recordId: after.recordId, text: after.text, readback: JSON.parse(readbackRaw) }
      writeFileSync(path.join(config.runDir, 'data', 'action-smoke-t3-segment-write.json'), `${JSON.stringify(safe, null, 2)}\n`, { mode: 0o600 })
      process.stdout.write(`${JSON.stringify(safe)}\n`)
    } finally { await closeContext(owner) }
  },
  t6: async () => {
    const supervisor = await createContext(browser, { config, userId: 'U-140' })
    try {
      const supervisorPage = await loginAs(supervisor, 'U-140', config)
      const day = await t6.readPunchesForPersonDay(supervisorPage, { alias: C1.job, date: '2026-08-18' }, { config })
      if (day.alias !== C1.job || day.date !== '2026-08-18') throw new Error('T-6 person/day read lost its business key')
      process.stdout.write('SKIP t6.repairPair reason=no verified safe unmatched overnight pair in the QA snapshot\n')
    } finally { await closeContext(supervisor) }
  },
  't6-conflict-resolution': async () => {
    const fixture = {
      alias: requiredSmokeEnv('TAJWAL_E2E_T6_CONFLICT_ALIAS', /^[A-Za-z0-9_-]+$/),
      date: requiredSmokeEnv('TAJWAL_E2E_T6_CONFLICT_DATE', /^\d{4}-\d{2}-\d{2}$/),
      reasonText: requiredSmokeEnv('TAJWAL_E2E_T6_CONFLICT_REASON'),
      note: requiredSmokeEnv('TAJWAL_E2E_T6_CONFLICT_NOTE'),
      resolution: requiredSmokeEnv('TAJWAL_E2E_T6_CONFLICT_RESOLUTION', /^(adopt_device|keep_approved|edited)$/) as t6.SegmentConflictChoice,
      ...(process.env.TAJWAL_E2E_T6_CONFLICT_CLOCK_IN ? { clockIn: process.env.TAJWAL_E2E_T6_CONFLICT_CLOCK_IN } : {}),
      ...(process.env.TAJWAL_E2E_T6_CONFLICT_CLOCK_OUT ? { clockOut: process.env.TAJWAL_E2E_T6_CONFLICT_CLOCK_OUT } : {}),
    }
    const supervisor = await createContext(browser, { config, userId: 'U-140' })
    try {
      const ownerPage = await loginAs(supervisor, 'U-140', config)
      const result = await t6.resolveOpenSegmentConflict(ownerPage, fixture, { config, evidence: 'full', evidenceKey: 'R04-T6-segment-conflict-resolution' })
      const payload = result.json as { queue_item_id?: string; segment?: { punch_pair_id?: string }; record?: { id?: string } }
      if (!payload.queue_item_id || !payload.segment?.punch_pair_id || !payload.record?.id) throw new Error('T-6 conflict result omitted its queue, segment, or record identity.')
      const readbackRaw = readonlyQuery(
        `SELECT json_build_object('database',current_database(),'kind',q.kind,'queueStatus',q.status,'resolution',q.resolution_kind,'pairId',pp.id,'origin',pp.origin,'heldBy',pp.held_by_item_id,'recordId',ar.id,'recordSource',ar.source_flag,'deviceSeconds',ar.device_seconds,'payableSeconds',ar.payable_seconds)
         FROM review_queue_item q JOIN punch_pair pp ON pp.id='${payload.segment.punch_pair_id}'
         JOIN attendance_record ar ON ar.id='${payload.record.id}' AND ar.person_id=pp.person_id AND ar.entry_date=pp.entry_date
         WHERE q.id='${payload.queue_item_id}'`,
        { name: 'r04-t6-segment-conflict-resolution-readback', config },
      ).result.trim()
      if (!readbackRaw) throw new Error('T-6 conflict SQL readback was empty.')
      const readback = JSON.parse(readbackRaw) as { kind: string; queueStatus: string; resolution: string; heldBy: string | null }
      if (readback.kind !== 'segment_conflict' || readback.queueStatus !== 'resolved' || readback.resolution !== fixture.resolution || readback.heldBy !== null) {
        throw new Error(`T-6 conflict resolution readback mismatch: ${readbackRaw}`)
      }
      const safe = { database: config.expectedDb, actor: 'U-140/project_manager', fixture, result, readback }
      writeFileSync(path.join(config.runDir, 'data', 'action-smoke-t6-conflict-resolution.json'), `${JSON.stringify(safe, null, 2)}\n`, { mode: 0o600 })
      process.stdout.write(`${JSON.stringify(safe)}\n`)
    } finally { await closeContext(supervisor) }
  },
  'r03-t7-site-filter': async () => {
    if (config.expectedDb !== 'tajwal_qa_e2e_r03') throw new HarnessError('CONFIGURATION', 'Run 03 T-7 smoke needs the dedicated R03 database.')
    const owner = await createContext(browser, { config, userId: 'U-140' })
    try {
      const ownerPage = await loginAs(owner, 'U-140', config)
      const queue = await t7.listQueueByKind(ownerPage, {
        kind: 'unpaired_punch', siteName: 'QA Phosphate R03 Site',
      }, { config })
      if (!queue.site || queue.rows.length !== 1) {
        throw new Error(`T-7 R03 site filter expected its one outstanding orphan row: ${JSON.stringify({ site: queue.site, count: queue.rows.length })}`)
      }
    } finally { await closeContext(owner) }
  },
  'r03-t2-accepted-status': async () => {
    if (config.expectedDb !== 'tajwal_qa_e2e_r03') throw new HarnessError('CONFIGURATION', 'Run 03 T-2 smoke needs the dedicated R03 database.')
    const invitedPasswordFile = process.env.TAJWAL_QA_INVITED_PASSWORD_FILE
    const invitedPassword = process.env.TAJWAL_QA_INVITED_PASSWORD ?? (invitedPasswordFile ? readFileSync(invitedPasswordFile, 'utf8').trim() : '')
    if (invitedPassword.length < 12) throw new HarnessError('CONFIGURATION', 'A private QA invitation password is required for the R03 owner-role smoke')
    process.env.SEED_DEFAULT_PASSWORD = invitedPassword
    const owner = await createContext(browser, { config, userId: 'QA-R03-OT-AUTH' })
    try {
      const ownerPage = await loginAs(owner, 'QA-R03-OT-AUTH', config)
      const sheet = await t2.readDailySheet(ownerPage, {
        date: '2026-07-13', site: 'QA Phosphate R03 Site', department: 'QA Phosphate R03 Operations',
      }, { config })
      const accepted = sheet.rows.find(row => Object.values(row).some(value => value.includes('QA-E03')))
      if (!accepted || !Object.values(accepted).some(value => value.includes('مقبول'))) {
        throw new Error('T-2 R03 read smoke expected QA-E03 July 13 to show the accepted marker')
      }
    } finally { await closeContext(owner) }
  },
  'r03-t5-duplicate-confirm-guard': async () => {
    if (config.expectedDb !== 'tajwal_qa_e2e_r03') throw new HarnessError('CONFIGURATION', 'Run 03 duplicate-import smoke needs the dedicated R03 database.')
    const invitedPasswordFile = process.env.TAJWAL_QA_INVITED_PASSWORD_FILE
    const invitedPassword = process.env.TAJWAL_QA_INVITED_PASSWORD ?? (invitedPasswordFile ? readFileSync(invitedPasswordFile, 'utf8').trim() : '')
    if (invitedPassword.length < 12) throw new HarnessError('CONFIGURATION', 'A private QA invitation password is required for the R03 duplicate-import smoke')
    process.env.SEED_DEFAULT_PASSWORD = invitedPassword
    const owner = await createContext(browser, { config, userId: 'QA-R03-OT-AUTH' })
    try {
      const ownerPage = await loginAs(owner, 'QA-R03-OT-AUTH', config)
      const runDir = '/Users/montaser/projects/corex-customers/tajwal/qa/full-lifecycle-runs/2026-09-30-run-03'
      const filePath = `${runDir}/data/imports/QA-PHX-R03-2026-07-transactions.xlsx`
      const result = await t5.probeDuplicateRefusal(ownerPage, { filePath, deviceSerial: 'QA-PHX-R03-D1' }, {
        config, evidence: 'full', evidenceKey: 'B-T5-duplicate-confirm-guard',
      })
      const batchReadback = JSON.parse(readonlyQuery(
        `SELECT json_build_object('database',current_database(),'count',count(*),'batchIds',COALESCE(json_agg(id ORDER BY imported_at),'[]'::json)) FROM import_batch WHERE source_file_name='QA-PHX-R03-2026-07-transactions.xlsx'`,
        { name: 'b-t5-r03-duplicate-confirm-postcheck', config },
      ).result.trim()) as { database: string; count: number; batchIds: string[] }
      const safe = {
        actor: 'QA-R03-OT-AUTH',
        attemptedThrough: '@tajwal/e2e/actions t5.probeDuplicateRefusal; confirmation control exercised when enabled',
        preview: { httpStatus: result.preview.httpStatus, rows: result.preview.summary.rows, duplicateWarning: result.preview.duplicateWarning, duplicateOfBatchId: result.preview.duplicateOfBatchId, canConfirm: result.preview.summary.canConfirm },
        refusedAtPreview: result.refusedAtPreview,
        refusedAtConfirm: result.refusedAtConfirm,
        duplicateReusedExisting: result.duplicateReusedExisting,
        refusalHttpStatus: result.refusalHttpStatus,
        confirmation: result.confirmation ? { httpStatus: result.confirmation.httpStatus, batchId: result.confirmation.batchId, result: result.confirmation.result, insertedCount: result.confirmation.insertedCount } : null,
        matchingBatchReadback: batchReadback,
      }
      writeFileSync(`${runDir}/data/t5-duplicate-probe.json`, `${JSON.stringify(safe, null, 2)}\n`, { mode: 0o600 })
      if (!result.refusedAtPreview && !result.refusedAtConfirm && !result.duplicateReusedExisting) throw new Error(`Duplicate T-5 preview did not refuse or reuse the existing batch: ${JSON.stringify(safe)}`)
      if (batchReadback.count !== 1) throw new Error(`Duplicate T-5 probe changed the number of same-file batches: ${JSON.stringify(safe)}`)
    } finally { await closeContext(owner) }
  },
  a16: async () => {
    const admin = await createContext(browser, { config, userId: 'U-152' })
    try {
      const adminPage = await loginAs(admin, 'U-152', config)
      const readinessTag = 'QA L9 readiness tag'
      const existing = Number(readonlyQuery(`SELECT count(*) FROM tag WHERE name_ar='${readinessTag}' AND retired_at IS NULL`, { name: 'smoke-a16-existing-readiness-tag', config }).result.trim())
      if (!existing) {
        await a16.createTag(adminPage, { name: readinessTag, appliesTo: 'contract', readinessKind: 'ready_safety' }, {
          config, evidence: 'shot', evidenceKey: 'codes-a16-tag-created',
        })
      }
      const stored = Number(readonlyQuery(`SELECT count(*) FROM tag WHERE name_ar='${readinessTag}' AND system_kind='ready_safety' AND retired_at IS NULL`, { name: 'smoke-a16-readiness-tag-readback', config }).result.trim())
      if (stored !== 1) throw new Error('A-16 readiness tag was not stored with ready_safety.')
      const duplicate = await a16.probeDuplicateReadinessKind(adminPage, {
        name: `QA L9 duplicate readiness ${Date.now().toString(36)}`,
        appliesTo: 'contract', readinessKind: 'ready_safety',
      }, { config, evidence: 'shot', evidenceKey: 'codes-a16-duplicate-readiness-refusal' })
      if (duplicate.status < 400) throw new Error(`A-16 duplicate readiness kind was accepted: ${JSON.stringify(duplicate)}`)
    } finally { await closeContext(admin) }
  },
  b3: async () => {
    const contract = 'CNT-2026-021'
    const workPackage = 'أعمال تشغيل وصيانة'
    const item = 'QA L9 non-lab unit item'
    const itemCount = Number(readonlyQuery(
      `SELECT count(*) FROM non_labor_item nli JOIN non_labor_item_series s ON s.id=nli.series_id WHERE s.commercial_contract_id=(SELECT id FROM commercial_contract WHERE contract_number='${contract}' AND valid_from <= DATE '2026-10-11' ORDER BY valid_from DESC LIMIT 1) AND nli.description_ar='${item}'`,
      { name: 'smoke-b3-existing-item', config },
    ).result.trim())
    const billing = await createContext(browser, { config, userId: 'U-140' })
    try {
      const billingPage = await loginAs(billing, 'U-140', config)
      if (!itemCount) {
        await b3.createNonLaborItem(billingPage, {
          contract, kind: 'مواد', description: item, uom: 'unit', unitRate: '3.25', validFrom: '2026-10-11',
        }, { config, evidence: 'shot', evidenceKey: 'codes-b3-item-created' })
      }
      const listed = await b3.readNonLaborItems(billingPage, { contract }, { config })
      if (!listed.some((row) => Object.values(row).includes(item))) throw new Error('B-3 item was not visible in its contract catalogue.')
      const usageCount = Number(readonlyQuery(
        `SELECT count(*) FROM non_labor_usage nlu JOIN non_labor_item nli ON nli.id=nlu.non_labor_item_id WHERE nli.description_ar='${item}' AND nlu.used_on=DATE '2026-10-11'`,
        { name: 'smoke-b3-existing-usage', config },
      ).result.trim())
      if (!usageCount) {
        const usage = await b3.recordNonLaborUsage(billingPage, { contract, item, workPackage, usedOn: '2026-10-11', quantity: '2' }, {
          config, evidence: 'shot', evidenceKey: 'codes-b3-usage-rate',
        })
        if (!usage.rateText.includes('3.25')) throw new Error(`B-3 usage form did not show the expected in-force rate: ${usage.rateText}`)
      }
    } finally { await closeContext(billing) }
  },
  'b2-template-default': async () => {
    const scopeRaw = readonlyQuery(
      `SELECT json_build_object(
        'contract', COALESCE(NULLIF(btrim(cc.contract_number), ''), cl.name_ar || ' — من ' || to_char(cc.valid_from, 'DD/MM/YYYY')),
        'templateName', chosen.name_ar
      )
      FROM commercial_contract cc
      JOIN client cl ON cl.id=cc.client_id
      JOIN invoice_template linked ON linked.id=cc.invoice_template_id
      JOIN LATERAL (
        SELECT version.name_ar FROM invoice_template version
        WHERE version.series_id=linked.series_id
          AND version.valid_from <= DATE '2026-08-01'
          AND (version.valid_to IS NULL OR version.valid_to > DATE '2026-08-01')
        ORDER BY version.valid_from DESC, version.id
        LIMIT 1
      ) chosen ON true
      WHERE cc.valid_from <= DATE '2026-08-01'
        AND (cc.valid_to IS NULL OR cc.valid_to >= DATE '2026-08-01')
      ORDER BY cc.valid_from DESC, cc.id
      LIMIT 1`,
      { name: 'smoke-b2-linked-template-scope', config },
    ).result.trim()
    if (!scopeRaw) throw new HarnessError('CONFIGURATION', 'The QA clone has no active contract with a linked invoice-template version for August 2026.')
    const scope = JSON.parse(scopeRaw) as { contract: string; templateName: string }
    const billing = await createContext(browser, { config, userId: 'U-104' })
    try {
      const billingPage = await loginAs(billing, 'U-104', config)
      const result = await b2.inspectDefaultTemplate(billingPage, {
        contract: scope.contract, period: '2026-08', expectedTemplateName: scope.templateName,
      }, { config, evidence: 'shot', evidenceKey: 'codes-b2-linked-template-default' })
      writeFileSync(path.join(config.runDir, 'data/codes-b2-linked-template-default.json'), `${JSON.stringify({ scope, result }, null, 2)}\n`, { mode: 0o600 })
      if ((result.selectorAvailable && result.selectorValue !== '')
        || result.previewRequestBody.template_id != null
        || (!result.templateVisible && !result.defaultMessageVisible)
        || !result.previewVisible) {
        throw new Error(`B-2 did not preview with the linked template as its default: ${JSON.stringify({ scope, result })}`)
      }
    } finally { await closeContext(billing) }
  },
  b4: async () => {
    const options = await b4.inspectSiteScopeOptions(page, {}, { config, evidence: 'shot', evidenceKey: 'codes-b4-site-picker-client-labels' })
    if (options.length === 0 || options.some((label) => !label.includes(' · '))) throw new Error('B-4 site picker did not show sites with client names.')
  },
  'a13-site-picker': async () => {
    const duplicateSite = readonlyQuery("SELECT name_ar FROM site WHERE name_ar LIKE 'QA L9 shared site %' GROUP BY name_ar HAVING count(DISTINCT client_id) >= 2 ORDER BY name_ar DESC LIMIT 1", { name: 'smoke-a13-duplicate-site', config }).result.trim()
    if (!duplicateSite) throw new HarnessError('CONFIGURATION', 'A-13 site picker smoke needs the A-2 same-name-across-clients fixture.')
    const admin = await createContext(browser, { config, userId: 'U-152' })
    try {
      const result = await a13.inspectSiteScopePicker(await loginAs(admin, 'U-152', config), { login: 'U-104', searchText: duplicateSite }, { config, evidence: 'shot', evidenceKey: 'codes-a13-site-scope-picker-client-labels' })
      if (result.length < 2 || result.some((option) => !option.includes('QA L9 site scope'))) throw new Error(`A-13 site-scope picker did not distinguish same-named sites by client: ${JSON.stringify(result)}`)
    } finally { await closeContext(admin) }
  },
  'e3-site-picker': async () => {
    const duplicateSite = readonlyQuery("SELECT name_ar FROM site WHERE name_ar LIKE 'QA L9 shared site %' GROUP BY name_ar HAVING count(DISTINCT client_id) >= 2 ORDER BY name_ar DESC LIMIT 1", { name: 'smoke-e3-duplicate-site', config }).result.trim()
    const jobNo = readonlyQuery("SELECT master_job_number FROM person WHERE status <> 'draft' AND master_job_number IS NOT NULL ORDER BY master_job_number LIMIT 1", { name: 'smoke-e3-site-picker-person', config }).result.trim()
    if (!duplicateSite || !jobNo) throw new HarnessError('CONFIGURATION', 'E-3 site picker smoke needs the A-2 duplicate-site fixture and one employee.')
    const hr = await createContext(browser, { config, userId: 'U-133' })
    try {
      const result = await e3.inspectContractSitePicker(await loginAs(hr, 'U-133', config), { person: jobNo, searchText: duplicateSite }, { config, evidence: 'shot', evidenceKey: 'codes-e3-contract-site-picker-client-labels' })
      if (result.length < 2 || result.some((option) => !option.includes('QA L9 site scope'))) throw new Error(`E-3 site picker did not distinguish same-named sites by client: ${JSON.stringify(result)}`)
    } finally { await closeContext(hr) }
  },
  't7-site-picker': async () => {
    const duplicateSite = readonlyQuery("SELECT name_ar FROM site WHERE name_ar LIKE 'QA L9 shared site %' GROUP BY name_ar HAVING count(DISTINCT client_id) >= 2 ORDER BY name_ar DESC LIMIT 1", { name: 'smoke-t7-duplicate-site', config }).result.trim()
    if (!duplicateSite) throw new HarnessError('CONFIGURATION', 'T-7 site picker smoke needs the A-2 same-name-across-clients fixture.')
    const pm = await createContext(browser, { config, userId: 'U-140' })
    try {
      const options = await t7.inspectSiteFilterOptions(await loginAs(pm, 'U-140', config), {}, { config, evidence: 'shot', evidenceKey: 'codes-t7-site-filter-client-labels' })
      const matching = options.filter((option) => option.text.startsWith(`${duplicateSite} · `))
      if (matching.length < 2) throw new Error(`T-7 site filter did not distinguish same-named sites by client: ${JSON.stringify(matching)}`)
    } finally { await closeContext(pm) }
  },
  e1: async () => {
    const fixture = readonlyQuery(
      `SELECT t.name_ar || chr(9) || p.master_job_number FROM tag_membership tm JOIN tag t ON t.id=tm.tag_id JOIN employment_contract ec ON tm.subject_kind='contract' AND ec.id=tm.subject_ref JOIN person p ON p.id=ec.person_id WHERE tm.subject_kind='contract' AND daterange(tm.valid_from,tm.valid_to,'[)') @> DATE '2026-10-11' AND daterange(ec.effective_from,ec.effective_to,'[)') @> DATE '2026-10-11' AND p.status <> 'draft' AND t.retired_at IS NULL ORDER BY t.name_ar,p.master_job_number LIMIT 1`,
      { name: 'smoke-e1-tag-fixture', config },
    ).result.trim()
    const [tag, jobNo] = fixture.split('\t')
    if (!tag || !jobNo) throw new HarnessError('CONFIGURATION', 'No active E-1 tag membership exists in the QA clone.')
    const hr = await createContext(browser, { config, userId: 'U-133' })
    try {
      const hrPage = await loginAs(hr, 'U-133', config)
      const result = await e1.filterEmployeesByTag(hrPage, { tag }, { config, evidence: 'shot', evidenceKey: 'codes-e1-tag-filter' })
      if (!result.rows.some((row) => Object.values(row).some((value) => value.includes(jobNo)))) throw new Error(`E-1 tag filter did not return its tagged employee ${jobNo}.`)
    } finally { await closeContext(hr) }
  },
  t10: async () => {
    const tablet = await createContext(browser, { config, userId: 'U-140' })
    try {
      const tabletPage = await loginAs(tablet, 'U-140', config)
      const result = await t10.inspectUnprovisionedCapture(tabletPage, {}, { config, evidence: 'shot', evidenceKey: 'codes-t10-unprovisioned-site-gate' })
      if (!result.callout.includes('اختر موقع هذا الجهاز') || result.requests.some((request) => request.site)) {
        throw new Error(`T-10 unprovisioned tablet did not wait for a site without sending a site code: ${JSON.stringify(result)}`)
      }
    } finally { await closeContext(tablet) }
  },
  t11: async () => {
    const tablet = await createContext(browser, { config, userId: 'U-140' })
    try {
      const tabletPage = await loginAs(tablet, 'U-140', config)
      const result = await t11.inspectUnprovisionedSyncStatus(tabletPage, {}, { config, evidence: 'shot', evidenceKey: 'codes-t11-unprovisioned-request-gate' })
      if (!result.placeholderVisible || result.gatedRequests.length > 0) throw new Error(`T-11 unprovisioned tablet did not wait for a site: ${JSON.stringify(result)}`)
      const siteOptions = await t11.inspectSitePicker(tabletPage, {}, { config, evidence: 'shot', evidenceKey: 'codes-t11-site-picker-client-labels' })
      const pickerPlaceholder = '— اختر موقع هذا الجهاز —'
      const siteLabels = siteOptions.filter((label) => label !== pickerPlaceholder)
      const sameNameSites = siteLabels.filter((label) => label.startsWith('QA L9 shared site '))
      if (!siteOptions.includes(pickerPlaceholder) || siteLabels.some((label) => !label.includes(' · ')) || sameNameSites.length < 2) {
        throw new Error(`T-11 picker did not show its placeholder and distinguish same-named sites by client: ${JSON.stringify(siteOptions)}`)
      }
    } finally { await closeContext(tablet) }
  },
}

try {
  const tokens = only ? [only] : Object.keys(cases)
  for (const token of tokens) {
    const run = cases[token]
    if (!run) throw new HarnessError('CONFIGURATION', `Unknown smoke token ${token}.`)
    const started = Date.now()
    await run()
    process.stdout.write(`PASS ${token} ${Date.now() - started}ms\n`)
  }
  process.stdout.write(`SUMMARY ${tokens.length}/${tokens.length} PASS\n`)
} finally {
  await closeContext(context)
  await browser.close()
}
