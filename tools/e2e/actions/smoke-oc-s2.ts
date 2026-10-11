import { execFileSync } from 'node:child_process'
import { mkdirSync, writeFileSync } from 'node:fs'
import path from 'node:path'
import { closeContext, createContext, launchBrowser } from '../browser.js'
import { loadConfig } from '../config.js'
import { HarnessError, ProductError } from '../errors.js'
import { loginAs } from '../auth.js'
import { readonlyQuery } from '../sql.js'
import * as t1 from './t1.js'
import * as t2 from './t2.js'
import * as t16 from './t16.js'

type Token = 't2-out-of-roster' | 't16-returned-segment-edit'

const RUN01 = '/Users/montaser/projects/corex-customers/tajwal/qa/coverage/2026-07/phosphate/runs/2026-10-04-run-01'
const COHORT = `${RUN01}/calc/ui-cohort.json`
const INVENTORY = '/Users/montaser/projects/corex-customers/tajwal/docs/self-learning/cohorts/phosphate-2026-07/inventory.yaml'

function required(name: string, pattern?: RegExp): string {
  const value = process.env[name]?.trim()
  if (!value) throw new HarnessError('CONFIGURATION', `Set ${name} for the oc-s2 action smoke.`)
  if (pattern && !pattern.test(value)) throw new HarnessError('CONFIGURATION', `${name} has an invalid value.`)
  return value
}

function workerName(alias: string): string {
  const script = "require 'json';require 'yaml';c=JSON.parse(File.read(ARGV[0]));e=YAML.load_file(ARGV[1])['employees'];x=c['employees'].find{|v|v['alias']==ARGV[2]};raise 'alias absent' unless x;y=e.find{|r|r['row']==x['salary_row']||r['dowam_sheet_row']==x['salary_row']};raise 'inventory row absent' unless y;puts y['name']"
  try {
    return execFileSync('ruby', ['-e', script, COHORT, INVENTORY, alias], { encoding: 'utf8' }).trim()
  } catch {
    throw new HarnessError('CONFIGURATION', `Could not resolve the configured business alias ${alias} from the QA cohort.`)
  }
}

function minutes(clock: string): number {
  const match = /^(\d{2}):(\d{2})$/.exec(clock)
  if (!match) throw new HarnessError('CONFIGURATION', 'A returned-cell segment did not contain a valid local clock.')
  return Number(match[1]) * 60 + Number(match[2])
}

function addMinute(clock: string): string {
  const next = minutes(clock) + 1
  if (next > 23 * 60 + 59) throw new HarnessError('CONFIGURATION', 'The returned-cell smoke cannot move a segment that starts at the end of the day.')
  return `${String(Math.floor(next / 60)).padStart(2, '0')}:${String(next % 60).padStart(2, '0')}`
}

function overlapsDevice(input: { in_at: string; out_at: string; ends_next_day?: boolean }, device: PersistedSegment): boolean {
  const inAt = minutes(input.in_at)
  const outAt = minutes(input.out_at) + (input.ends_next_day ? 1440 : 0)
  const deviceIn = minutes(device.in_at)
  const deviceOut = minutes(device.out_at) + (device.crosses_midnight ? 1440 : 0)
  return inAt < deviceOut && deviceIn < outAt
}

type PersistedSegment = {
  origin: string
  in_at: string
  out_at: string
  crosses_midnight: boolean
  effective: boolean
}

function readPersistedSegments(recordKey: string, config: ReturnType<typeof loadConfig>): PersistedSegment[] {
  const safeRecordKey = recordKey.replaceAll("'", "''")
  const sql = `SELECT pp.origin || E'\\t' || to_char(pp.in_at AT TIME ZONE 'Asia/Amman', 'HH24:MI') || E'\\t' ||
      to_char(pp.out_at AT TIME ZONE 'Asia/Amman', 'HH24:MI') || E'\\t' || pp.crosses_midnight::text || E'\\t' ||
      (pp.superseded_by_pair_id IS NULL)::text
    FROM attendance_record ar
    JOIN punch_pair pp ON pp.person_id=ar.person_id
      AND pp.employment_contract_id=ar.employment_contract_id AND pp.entry_date=ar.entry_date
    WHERE ar.id='${safeRecordKey}'
    ORDER BY pp.in_at, pp.created_at`
  const raw = readonlyQuery(sql, { name: 'oc-s2-t16-smoke-origin-readback', config }).result.trim()
  if (!raw) return []
  return raw.split(/\r?\n/).map((line) => {
    const [origin, in_at, out_at, crosses_midnight, effective] = line.split('\t')
    if (!origin || !in_at || !out_at) throw new HarnessError('CONFIGURATION', 'The T-16 smoke origin readback was not tab-delimited as expected.')
    return { origin, in_at, out_at, crosses_midnight: crosses_midnight === 'true', effective: effective === 'true' }
  })
}

export async function runOcS2ActionSmoke(token: Token): Promise<void> {
  const config = loadConfig()
  if (config.expectedDb !== 'tajwal_qa_oc_s2') {
    throw new HarnessError('CONFIGURATION', 'The oc-s2 action smoke is restricted to tajwal_qa_oc_s2.')
  }
  const browser = await launchBrowser(config)
  const userId = token === 't16-returned-segment-edit' ? 'U-133' : 'U-121'
  const context = await createContext(browser, { config, userId })
  try {
    const page = await loginAs(context, userId, config)
    if (token === 't2-out-of-roster') {
      const alias = required('TAJWAL_E2E_T2_OUT_OF_ROSTER_ALIAS', /^[A-Za-z0-9_-]+$/)
      const date = required('TAJWAL_E2E_T2_OUT_OF_ROSTER_DATE', /^\d{4}-\d{2}-\d{2}$/)
      const site = required('TAJWAL_E2E_T2_OUT_OF_ROSTER_SITE')
      const department = required('TAJWAL_E2E_T2_OUT_OF_ROSTER_DEPARTMENT')
      const name = workerName(alias)
      const result = await t1.acceptOutOfRosterViaDailySheet(page, {
        worker: name, date, siteName: site, departmentName: department,
      }, { config })
      const readiness = await t2.readDailySheetReadiness(page, { date, site, department }, { config })
      const blockerRemains = readiness.blockers.some((blocker) =>
        blocker.kind === 'out_of_roster_not_accepted' &&
        t1.normalizeT2WorkerText(blocker.employee.display_name) === t1.normalizeT2WorkerText(name),
      )
      if (result.status < 200 || result.status >= 300 || !result.acceptedVisible || blockerRemains) {
        throw new Error('T-2 out-of-roster action did not clear the selected worker blocker.')
      }
      const safe = { actor: 'U-121/preparer', alias, date, status: result.status, acceptedVisible: result.acceptedVisible, blockerRemains }
      mkdirSync(path.join(config.runDir, 'data'), { recursive: true, mode: 0o700 })
      writeFileSync(path.join(config.runDir, 'data/action-smoke-t2-out-of-roster.json'), `${JSON.stringify(safe, null, 2)}\n`, { mode: 0o600 })
      process.stdout.write(`${JSON.stringify(safe)}\n`)
      return
    }

    const alias = required('TAJWAL_E2E_T16_RETURNED_ALIAS', /^[A-Za-z0-9_-]+$/)
    const date = required('TAJWAL_E2E_T16_RETURNED_DATE', /^\d{4}-\d{2}-\d{2}$/)
    const site = required('TAJWAL_E2E_T16_RETURNED_SITE')
    const department = required('TAJWAL_E2E_T16_RETURNED_DEPARTMENT')
    const client = required('TAJWAL_E2E_T16_RETURNED_CLIENT')
    const note = required('TAJWAL_E2E_T16_RETURNED_NOTE')
    const correctionReason = readonlyQuery(
      "SELECT json_build_object('code', code, 'label', name_ar)::text FROM reason_code WHERE domain='attendance_correction' AND retired_at IS NULL AND requires_note=false ORDER BY code,id LIMIT 1",
      { name: 'oc-s2-t16-smoke-reason', config },
    ).result.trim()
    if (!correctionReason) throw new HarnessError('CONFIGURATION', 'No active attendance correction reason is available for the T-16 smoke.')
    const reason = JSON.parse(correctionReason) as { code: string; label: string }
    const name = workerName(alias)
    const scope = { date, site, department, client }
    const before = await t16.readReturnedSegments(page, { ...scope, worker: name }, { config })
    if (!before.segments.length) throw new HarnessError('CONFIGURATION', 'The T-16 returned-cell smoke needs a recorded segment.')
    const persistedBefore = readPersistedSegments(before.recordKey, config)
    const activeBefore = persistedBefore.filter((segment) => segment.effective)
    if (activeBefore.length !== before.segments.length) {
      throw new HarnessError('CONFIGURATION', `T-16 editor rows (${before.segments.length}) did not match the effective SQL segment count (${activeBefore.length}).`)
    }
    const typedBefore = activeBefore.flatMap((segment, index) =>
      segment.origin === 'supervisor_typed' || segment.origin === 'roster_suggestion_accepted'
        ? [{ ...before.segments[index]!, origin: segment.origin }]
        : [],
    )
    let segments: t16.ReturnedSegmentInput[]
    let targetIndex: number
    let beforeClock: string | null
    let expectedClock: string
    let mode: 'correct-typed-segment' | 'add-mixed-origin-typed-segment'
    if (typedBefore.length) {
      segments = typedBefore.map(({ origin: _origin, ...segment }) => ({ ...segment }))
      targetIndex = segments.findIndex((segment) => {
        if (segment.starts_next_day || segment.ends_next_day || segment.out_at <= segment.in_at) return false
        return minutes(addMinute(segment.in_at)) < minutes(segment.out_at)
      })
      if (targetIndex < 0) throw new HarnessError('CONFIGURATION', 'The returned-cell smoke needs one daytime typed segment with a one-minute adjustment window.')
      beforeClock = segments[targetIndex]!.in_at
      expectedClock = addMinute(beforeClock)
      segments[targetIndex]!.in_at = expectedClock
      mode = 'correct-typed-segment'
    } else {
      const plannedIn = required('TAJWAL_E2E_T16_RETURNED_PLAN_IN', /^([01]\d|2[0-3]):[0-5]\d$/)
      const plannedOut = required('TAJWAL_E2E_T16_RETURNED_PLAN_OUT', /^([01]\d|2[0-3]):[0-5]\d$/)
      if (minutes(plannedOut) <= minutes(plannedIn)) throw new HarnessError('CONFIGURATION', 'The mixed-origin plan must be a same-day segment with OUT after IN.')
      const deviceBefore = activeBefore.filter((segment) => segment.origin === 'device' || segment.origin === 'device_repaired')
      if (!deviceBefore.length) throw new HarnessError('CONFIGURATION', 'A new mixed-origin segment needs existing device evidence to leave untouched.')
      if (deviceBefore.some((segment) => overlapsDevice({ in_at: plannedIn, out_at: plannedOut }, segment))) {
        throw new HarnessError('CONFIGURATION', 'The planned typed segment overlaps device evidence; choose a different interval.')
      }
      segments = [{ in_at: plannedIn, out_at: plannedOut }]
      targetIndex = 0
      beforeClock = null
      expectedClock = plannedIn
      mode = 'add-mixed-origin-typed-segment'
    }

    let result: Awaited<ReturnType<typeof t16.editReturnedSegments>>
    try {
      result = await t16.editReturnedSegments(page, {
        ...scope, worker: name, segments, reason: reason.label, note,
      }, { config })
    } catch (error) {
      if (!(error instanceof ProductError)) throw error
      const payload = error.payload && typeof error.payload === 'object' ? error.payload as { code?: unknown } : {}
      const safeFailure = {
        actor: 'U-133/hr-reviewer', station: 'T-16 returned internal holder', alias, date,
        verdict: 'FAIL', class: 'harness', action: 'editReturnedSegments', mode, status: error.status ?? null,
        code: typeof payload.code === 'string' ? payload.code : '', beforeClock,
        expectedClock, reasonCode: reason.code,
        rootCause: 'The smoke write was refused; verify the selected target was typed or the planned typed interval did not touch device evidence.',
      }
      mkdirSync(path.join(config.runDir, 'data'), { recursive: true, mode: 0o700 })
      writeFileSync(path.join(config.runDir, 'data/action-smoke-t16-returned-segment-edit.json'), `${JSON.stringify(safeFailure, null, 2)}\n`, { mode: 0o600 })
      process.stdout.write(`${JSON.stringify(safeFailure)}\n`)
      throw error
    }
    const after = await t16.readReturnedSegments(page, { ...scope, worker: name }, { config })
    const persistedAfter = readPersistedSegments(after.recordKey, config)
    const activeAfter = persistedAfter.filter((segment) => segment.effective)
    const typedAfter = activeAfter.filter((segment) => segment.origin === 'supervisor_typed' || segment.origin === 'roster_suggestion_accepted')
    const afterClock = typedAfter[targetIndex]?.in_at ?? ''
    const expectedOut = segments[targetIndex]?.out_at ?? ''
    const afterOut = typedAfter[targetIndex]?.out_at ?? ''
    const beforeDevices = activeBefore.filter((segment) => segment.origin === 'device' || segment.origin === 'device_repaired')
    const afterDevices = activeAfter.filter((segment) => segment.origin === 'device' || segment.origin === 'device_repaired')
    const deviceEvidenceUnchanged = JSON.stringify(beforeDevices) === JSON.stringify(afterDevices)
    const persisted = afterClock === expectedClock && afterOut === expectedOut && typedAfter.length === segments.length && deviceEvidenceUnchanged
    if (result.status < 200 || result.status >= 300 || !persisted) {
      throw new HarnessError('CONFIGURATION', 'T-16 did not persist the typed segment correction while leaving device evidence unchanged.')
    }
    const changes = await t16.readChanges(page, scope, { config })
    const safe = {
      actor: 'U-133/hr-reviewer', station: 'T-16 returned internal holder', alias, date, status: result.status, segmentCount: segments.length, mode,
      beforeClock, expectedClock, afterClock, persisted, deviceEvidenceUnchanged, reasonCode: reason.code,
      typedSegmentsBefore: typedBefore.map(({ origin, ...segment }) => ({ origin, in_at: segment.in_at, out_at: segment.out_at })),
      expectedTypedSegments: segments,
      effectiveSegmentsAfter: activeAfter, supersededTypedSegmentCount: persistedAfter.filter((segment) =>
        !segment.effective && (segment.origin === 'supervisor_typed' || segment.origin === 'roster_suggestion_accepted'),
      ).length,
      changes: changes.changes,
    }
    const workerTable = page.getByTestId('dialog-t16-sheet').locator('table').last()
    const workerIdentities = await workerTable.locator('tbody tr td:first-child').all()
    await workerTable.screenshot({
      path: path.join(config.runDir, 'screenshots/s2-t16-returned-mixed-origin-after-edit.png'),
      animations: 'disabled',
      mask: workerIdentities,
    })
    mkdirSync(path.join(config.runDir, 'data'), { recursive: true, mode: 0o700 })
    writeFileSync(path.join(config.runDir, 'data/action-smoke-t16-returned-segment-edit.json'), `${JSON.stringify(safe, null, 2)}\n`, { mode: 0o600 })
    process.stdout.write(`${JSON.stringify(safe)}\n`)
  } finally {
    await closeContext(context)
    await browser.close()
  }
}
