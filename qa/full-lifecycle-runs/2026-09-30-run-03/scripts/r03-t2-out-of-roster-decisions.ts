import { readFileSync, writeFileSync } from 'node:fs'
import { closeContext, createContext, launchBrowser } from '/Users/montaser/projects/corex-customers/tajwal-qa-work/wt-r03/tools/e2e/browser.js'
import { loadConfig } from '/Users/montaser/projects/corex-customers/tajwal-qa-work/wt-r03/tools/e2e/config.js'
import { loginAs } from '/Users/montaser/projects/corex-customers/tajwal-qa-work/wt-r03/tools/e2e/auth.js'
import { readonlyQuery } from '/Users/montaser/projects/corex-customers/tajwal-qa-work/wt-r03/tools/e2e/sql.js'
import { t1 } from '/Users/montaser/projects/corex-customers/tajwal-qa-work/wt-r03/tools/e2e/actions/index.js'

const runDir = '/Users/montaser/projects/corex-customers/tajwal/qa/full-lifecycle-runs/2026-09-30-run-03'
const config = loadConfig()
if (config.expectedDb !== 'tajwal_qa_e2e_r03') throw new Error('T-2 decision runner refuses a non-R03 database.')
process.env.SEED_DEFAULT_PASSWORD = readFileSync('/Users/montaser/projects/corex-customers/tajwal-qa-work/private-r03/qa-user-password', 'utf8').trim()

const cases = [
  { alias: 'QA-E01', date: '2026-07-10', basis: 'DERIVED synthetic public holiday; real source punches' },
  { alias: 'QA-E03', date: '2026-07-10', basis: 'DERIVED synthetic public holiday; real source punches' },
  { alias: 'QA-E03', date: '2026-07-13', basis: 'REAL source work on rest day' },
  { alias: 'QA-E03', date: '2026-07-14', basis: 'REAL source work on rest day' },
  { alias: 'QA-E03', date: '2026-07-27', basis: 'REAL source work on rest day' },
  { alias: 'QA-E03', date: '2026-07-28', basis: 'REAL source work on rest day' },
  { alias: 'QA-E04', date: '2026-07-10', basis: 'DERIVED synthetic public holiday; real source punches' },
] as const

function readback(alias: string, date: string) {
  const raw = readonlyQuery(`SELECT json_build_object('recordCount',count(ar.id),'outOfRoster',bool_or(ar.out_of_roster),'accepted',bool_or(ar.out_of_roster_accepted_by IS NOT NULL),'deviceSeconds',max(ar.device_seconds),'payableSeconds',max(ar.payable_seconds),'rosterDayKind',max(dc.roster_day_kind),'basicSeconds',max(dc.basic_seconds),'authorisedOtSeconds',max(dc.authorised_overtime_seconds),'unauthorisedOtSeconds',max(dc.unauthorised_overtime_seconds),'restSeconds',max(dc.rest_day_seconds),'holidaySeconds',max(dc.holiday_seconds)) FROM attendance_record ar JOIN person p ON p.id=ar.person_id LEFT JOIN day_classification dc ON dc.attendance_record_id=ar.id WHERE ar.site_id=(SELECT id FROM site WHERE code='QA-PHX-R03-S1') AND p.name_ar='موظف اختبار ${alias}' AND ar.entry_date=DATE '${date}'`, { name: 'b-t2-out-of-roster-postcheck', config }).result.trim()
  return raw ? JSON.parse(raw) as Record<string, unknown> : null
}

const browser = await launchBrowser(config)
const context = await createContext(browser, { config, userId: 'QA-R03-OT-AUTH' })
try {
  const page = await loginAs(context, 'QA-R03-OT-AUTH', config)
  const decisions: Array<Record<string, unknown>> = []
  for (const item of cases) {
    const before = readback(item.alias, item.date)
    if (!before || Number(before.recordCount) !== 1 || before.outOfRoster !== true) {
      decisions.push({ ...item, result: 'skipped_unexpected_precondition', readback: before })
      break
    }
    if (before.accepted === true) {
      decisions.push({ ...item, result: 'already_accepted', readback: before })
      continue
    }
    try {
      const result = await t1.acceptOutOfRosterViaDailySheet(page, {
        alias: item.alias,
        date: item.date,
        siteName: 'QA Phosphate R03 Site',
        departmentName: 'QA Phosphate R03 Operations',
      }, { config, evidence: 'full', evidenceKey: `B-T2-${item.alias}-${item.date}-accept-out-of-roster` })
      const after = readback(item.alias, item.date)
      decisions.push({ ...item, result: result.status >= 200 && result.status < 300 && after?.accepted === true ? 'accepted' : 'unexpected_postcheck', httpStatus: result.status, acceptedVisible: result.acceptedVisible, readback: after })
      if (result.status < 200 || result.status >= 300 || after?.accepted !== true) break
    } catch (error) {
      const after = readback(item.alias, item.date)
      decisions.push({ ...item, result: after?.accepted === true ? 'accepted_response_capture_failed' : 'action_failed', error: error instanceof Error ? `${error.name}: ${error.message}` : String(error), readback: after })
      if (after?.accepted !== true) break
    }
    writeFileSync(`${runDir}/data/t2-out-of-roster-decisions.json`, `${JSON.stringify({ actor: 'QA-R03-OT-AUTH', decisions }, null, 2)}\n`, { mode: 0o600 })
  }
  const safe = { actor: 'QA-R03-OT-AUTH', decisions }
  writeFileSync(`${runDir}/data/t2-out-of-roster-decisions.json`, `${JSON.stringify(safe, null, 2)}\n`, { mode: 0o600 })
  process.stdout.write(`${JSON.stringify(safe, null, 2)}\n`)
} finally {
  await closeContext(context)
  await browser.close()
}
