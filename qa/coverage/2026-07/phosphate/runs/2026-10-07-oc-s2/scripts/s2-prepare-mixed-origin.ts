import { execFileSync } from 'node:child_process'
import { mkdirSync, writeFileSync } from 'node:fs'
import path from 'node:path'
import { closeContext, createContext, launchBrowser } from '/Users/montaser/projects/corex-customers/tajwal-qa-work/wt-oc-s2/tools/e2e/browser.js'
import { loadConfig } from '/Users/montaser/projects/corex-customers/tajwal-qa-work/wt-oc-s2/tools/e2e/config.js'
import { readonlyQuery } from '/Users/montaser/projects/corex-customers/tajwal-qa-work/wt-oc-s2/tools/e2e/sql.js'
import { HarnessError, ProductError } from '/Users/montaser/projects/corex-customers/tajwal-qa-work/wt-oc-s2/tools/e2e/errors.js'
import { loginAs } from '/Users/montaser/projects/corex-customers/tajwal-qa-work/wt-oc-s2/tools/e2e/auth.js'
import * as t1 from '/Users/montaser/projects/corex-customers/tajwal-qa-work/wt-oc-s2/tools/e2e/actions/t1.js'
import * as t16 from '/Users/montaser/projects/corex-customers/tajwal-qa-work/wt-oc-s2/tools/e2e/actions/t16.js'

const config = loadConfig()
if (config.expectedDb !== 'tajwal_qa_oc_s2') throw new HarnessError('DATABASE', 'S2 target preparation requires tajwal_qa_oc_s2.')
const date = '2026-07-29'
const site = 'الفوسفات — الشيدية'
const department = 'الفوسفات'
const client = 'شركة مناجم الفوسفات الأردنية'
const aliases = ['E12', 'E18', 'E04', 'E25', 'E37', 'E39']
const cohort = '/Users/montaser/projects/corex-customers/tajwal/qa/coverage/2026-07/phosphate/runs/2026-10-04-run-01/calc/ui-cohort.json'
const inventory = '/Users/montaser/projects/corex-customers/tajwal/docs/self-learning/cohorts/phosphate-2026-07/inventory.yaml'
const ruby = "require 'json';require 'yaml';c=JSON.parse(File.read(ARGV[0]));e=YAML.load_file(ARGV[1])['employees'];puts JSON.generate(c['employees'].map{|x|y=e.find{|r|r['row']==x['salary_row']||r['dowam_sheet_row']==x['salary_row']};[x['alias'],y['name']]} .to_h)"
const names = JSON.parse(execFileSync('ruby', ['-e', ruby, cohort, inventory], { encoding: 'utf8' })) as Record<string, string>

type SegmentRow = { origin: string; in_at: string; out_at: string; crosses_midnight: boolean; effective: boolean; duration_seconds: number }
function readSegments(recordId: string, name: string): SegmentRow[] {
  const safeRecordId = recordId.replaceAll("'", "''")
  const sql = `SELECT pp.origin || E'\\t' || to_char(pp.in_at AT TIME ZONE 'Asia/Amman', 'HH24:MI') || E'\\t' ||
      to_char(pp.out_at AT TIME ZONE 'Asia/Amman', 'HH24:MI') || E'\\t' || pp.crosses_midnight::text || E'\\t' ||
      (pp.superseded_by_pair_id IS NULL)::text || E'\\t' || pp.duration_seconds::text
    FROM attendance_record ar
    JOIN punch_pair pp ON pp.person_id=ar.person_id
      AND pp.employment_contract_id=ar.employment_contract_id AND pp.entry_date=ar.entry_date
    WHERE ar.id='${safeRecordId}' AND pp.entry_date=DATE '2026-07-29'
    ORDER BY pp.in_at`
  const raw = readonlyQuery(sql, { name, config }).result.trim()
  if (!raw) return []
  return raw.split(/\r?\n/).map((line) => {
    const [origin, in_at, out_at, crosses_midnight, effective, duration_seconds] = line.split('\t')
    if (!origin || !in_at || !out_at || !duration_seconds) throw new HarnessError('CONFIGURATION', 'The target segment readback was not tab-delimited as expected.')
    return { origin, in_at, out_at, crosses_midnight: crosses_midnight === 'true', effective: effective === 'true', duration_seconds: Number(duration_seconds) }
  })
}

function mins(clock: string): number {
  const match = /^(\d{2}):(\d{2})$/.exec(clock)
  if (!match) throw new HarnessError('CONFIGURATION', 'Target SQL returned a non-clock value.')
  return Number(match[1]) * 60 + Number(match[2])
}

function overlaps(candidate: { in_at: string; out_at: string }, segment: SegmentRow): boolean {
  const starts = mins(segment.in_at)
  const ends = mins(segment.out_at) + (segment.crosses_midnight ? 1440 : 0)
  const inAt = mins(candidate.in_at)
  const outAt = mins(candidate.out_at)
  return inAt < ends && starts < outAt
}

const browser = await launchBrowser(config)
const headContext = await createContext(browser, { config, userId: 'U-112' })
const pmContext = await createContext(browser, { config, userId: 'U-140' })
const out: Record<string, unknown> = {
  buildCommit: execFileSync('git', ['rev-parse', 'HEAD'], { cwd: config.worktree, encoding: 'utf8' }).trim(),
  database: config.expectedDb, date, selectedBeforeRouting: true,
}
try {
  const head = await loginAs(headContext, 'U-112', config)
  const sheet = await t16.openSheet(head, { date, site, department, client }, { config })
  const mapped = sheet.workers.flatMap((row) => {
    const alias = aliases.find((candidate) => names[candidate] && t1.normalizeT2WorkerText(row.text).includes(t1.normalizeT2WorkerText(names[candidate]!)))
    return alias ? [{ alias, recordId: row.key, segments: readSegments(row.key, `oc-s2-origin-${alias}`) }] : []
  })
  if (mapped.length !== aliases.length) throw new HarnessError('SELECTOR_NOT_FOUND', `Expected ${aliases.length} July 29 workers mapped to cohort aliases; found ${mapped.length}.`)

  let target = mapped.find((worker) => worker.segments.some((segment) => segment.effective && segment.origin === 'supervisor_typed'))
  let plan: { in_at: string; out_at: string } | null = null
  if (!target) {
    target = mapped.find((worker) => worker.alias === 'E12')
    if (!target) throw new HarnessError('SELECTOR_NOT_FOUND', 'E12 is absent from the July 29 department sheet.')
    const device = target.segments.filter((segment) => segment.effective && (segment.origin === 'device' || segment.origin === 'device_repaired'))
    if (!device.length) throw new HarnessError('CONFIGURATION', 'The E12 mixed-origin plan needs existing device evidence.')
    plan = { in_at: '19:00', out_at: '20:00' }
    if (device.some((segment) => overlaps(plan!, segment))) throw new HarnessError('CONFIGURATION', 'The planned typed segment overlaps E12 device evidence.')
  }

  const selected = target
  const selectedDeviceSegments = selected.segments.filter((segment) =>
    segment.effective && (segment.origin === 'device' || segment.origin === 'device_repaired'),
  )
  out.originCheck = mapped.map((worker) => ({ alias: worker.alias, effectiveSegments: worker.segments.filter((segment) => segment.effective) }))
  out.target = {
    alias: selected.alias,
    reason: plan
      ? `No July 29 department worker had a supervisor_typed segment before routing; ${selected.alias} was selected and a non-overlapping 19:00–20:00 typed segment was planned outside these Asia/Amman device intervals: ${selectedDeviceSegments.map((segment) => `${segment.in_at}–${segment.out_at}`).join(', ')}.`
      : 'Selected an existing July 29 supervisor_typed segment before routing.',
    deviceSegmentsBefore: selectedDeviceSegments,
    typedPlan: plan,
    executionPlan: plan
      ? 'After the C-1 return, U-133 will use t16.editReturnedSegments to submit only this non-overlapping typed segment; the device interval remains untouched.'
      : 'After the C-1 return, U-133 will use t16.editReturnedSegments on the selected existing typed segment set.',
  }
  const workerName = names[selected.alias]
  if (!workerName) throw new HarnessError('CONFIGURATION', `The ${selected.alias} cohort worker mapping is missing.`)
  const pm = await loginAs(pmContext, 'U-140', config)
  const t1Day = await t1.openPersonDay(pm, { alias: workerName, date, siteName: site, departmentName: department }, { config })
  const t1Cell = t1Day.gridCell as { locked?: boolean; record_id?: string | null } | null
  out.t1PrestageReadback = { cellLocked: Boolean(t1Cell?.locked), recordPresent: Boolean(t1Day.recordId), writeAttempted: false }
  const workerTable = head.getByTestId('dialog-t16-sheet').locator('table').last()
  const workerIdentities = await workerTable.locator('tbody tr td:first-child').all()
  await workerTable.screenshot({
    path: path.join(config.runDir, 'screenshots/s2-target-selected-before-routing.png'),
    animations: 'disabled',
    mask: workerIdentities,
  })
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
  writeFileSync(path.join(config.runDir, 'data/s2-target-selection.json'), `${JSON.stringify(out, null, 2)}\n`, { mode: 0o600 })
  await closeContext(headContext)
  await closeContext(pmContext)
  await browser.close()
  process.stdout.write(`${JSON.stringify(out)}\n`)
}
