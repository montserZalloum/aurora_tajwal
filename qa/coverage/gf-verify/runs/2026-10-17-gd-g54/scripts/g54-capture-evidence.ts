import { execFileSync } from 'node:child_process'
import { chmodSync, readFileSync, writeFileSync } from 'node:fs'
import path from 'node:path'
import { a9, a10, p4, r3, r5, t1, t2 } from '../../../../../../tools/e2e/actions/index.js'
import { closeContext, createContext, launchBrowser } from '../../../../../../tools/e2e/browser.js'
import { loginAs } from '../../../../../../tools/e2e/auth.js'
import { assertGuardedDatabase, loadConfig } from '../../../../../../tools/e2e/config.js'
import { HarnessError } from '../../../../../../tools/e2e/errors.js'

const config = loadConfig()
assertGuardedDatabase(config)
const expectedDb = 'tajwal_qa_gd_g54_jpmc07_browser3'
if (config.expectedDb !== expectedDb || config.apiPort !== 3745 || config.appPort !== 4945) {
  throw new HarnessError('CONFIGURATION', 'G-54 evidence capture requires the guarded migrated clone and ports 3745/4945.')
}
const runDir = config.runDir
const siteName = 'الأبيض'
const departmentName = 'Belt JPMC'
const clientLogin = 'qa-jpmc-clientrep'
const date = '2026-07-31'
const period = '2026-07'
const patternCode = 'G54-DERIVED-J01-20260731'
const sourcePath = path.join(config.worktree, 'qa/coverage/2026-07/jpmc-shadeeh/runs/2026-10-12-run-01/data/registered-people.json')
const source = JSON.parse(readFileSync(sourcePath, 'utf8')) as any
const rows: any[] = Array.isArray(source) ? source : source.people ?? source.rows ?? []
const jobNumber = (alias: string) => {
  const row = rows.find(item => item.alias === alias)
  const value = String(row?.jobNumber ?? row?.masterJobNumber ?? row?.master_job_number ?? '')
  if (!/^\d{5}$/.test(value)) throw new HarnessError('CONFIGURATION', 'A registered synthetic alias did not resolve to its fixture key.')
  return value
}
const targetJob = jobNumber('J01')
const controlJob = jobNumber('J03')
const quote = (value: string) => `'${value.replaceAll("'", "''")}'`
const lookupSql = `SELECT json_build_object(
  'target', (SELECT json_build_object('id', p.id, 'name', p.name_ar, 'contractId', ec.id)
    FROM person p JOIN employment_contract ec ON ec.id=p.primary_contract_id
    WHERE p.master_job_number=${quote(targetJob)} ORDER BY ec.effective_from DESC LIMIT 1),
  'control', (SELECT json_build_object('id', p.id, 'name', p.name_ar, 'contractId', ec.id)
    FROM person p JOIN employment_contract ec ON ec.id=p.primary_contract_id
    WHERE p.master_job_number=${quote(controlJob)} ORDER BY ec.effective_from DESC LIMIT 1),
  'siteId', (SELECT id FROM site WHERE name_ar=${quote(siteName)} AND archived_at IS NULL ORDER BY id LIMIT 1),
  'departmentId', (SELECT id FROM department WHERE name_ar=${quote(departmentName)}
    AND site_id=(SELECT id FROM site WHERE name_ar=${quote(siteName)} ORDER BY id LIMIT 1) ORDER BY id LIMIT 1),
  'rule', (SELECT json_build_object('id', r.id, 'ruleSetId', rs.id)
    FROM site s JOIN site_profile sp ON sp.id=s.profile_id JOIN rule_set rs ON rs.id=sp.rule_set_id
    JOIN rule r ON r.rule_set_id=rs.id
    WHERE s.name_ar=${quote(siteName)} AND r.kind='rest_day_multiplier' AND r.archived_at IS NULL
      AND r.targeting @> jsonb_build_object('all', jsonb_build_array(
        jsonb_build_object('op','eq','attr','site','value',s.id),
        jsonb_build_object('op','eq','attr','attendance_type','value','يوميات')))
    ORDER BY r.priority DESC LIMIT 1),
  'patternId', (SELECT id FROM roster_pattern WHERE code=${quote(patternCode)} ORDER BY id DESC LIMIT 1),
  'userNames', (SELECT COALESCE(json_agg(display_name), '[]'::json) FROM user_account
    WHERE login IN ('U-104','U-112','U-121','U-133','U-140',${quote(clientLogin)}))
)::text`
const privateOutput = execFileSync('psql', [process.env.DATABASE_URL!, '-X', '-A', '-t', '-v', 'ON_ERROR_STOP=1', '-c', lookupSql], {
  encoding: 'utf8', env: { ...process.env, PGOPTIONS: '-c default_transaction_read_only=on' },
}).trim()
const privateRows = JSON.parse(privateOutput) as Record<string, any>
if (!privateRows.target || !privateRows.control || !privateRows.rule || !privateRows.patternId) {
  throw new HarnessError('DATABASE', 'The private read-only screenshot lookup missed a required alias or rule.')
}
const privateTokens = new Set<string>([
  targetJob, controlJob, privateRows.target.name, privateRows.control.name,
  ...privateRows.userNames,
  privateRows.siteId, privateRows.departmentId,
  privateRows.target.id, privateRows.target.contractId,
  privateRows.control.id, privateRows.control.contractId,
  privateRows.rule.id, privateRows.rule.ruleSetId, privateRows.patternId,
].filter((value): value is string => typeof value === 'string' && value.length >= 4))
const writeJson = (file: string, value: unknown) => {
  const target = path.join(runDir, file)
  writeFileSync(target, `${JSON.stringify(value, null, 2)}\n`, { encoding: 'utf8', mode: 0o600 })
  chmodSync(target, 0o600)
}
const sidebarCss = 'aside > div:last-child{visibility:hidden!important} footer > div:first-child > span:first-child{visibility:hidden!important}'
const tableCss = `${sidebarCss} main table thead th:first-child,main table tbody td:first-child{visibility:hidden!important}`
const p4Css = `${sidebarCss} [data-testid="p4-person-search"],[data-testid="p4-person-search-input"],[data-testid="person-picker-input"]{color:transparent!important;text-shadow:none!important} [data-testid="p4-person-search-option"]{visibility:hidden!important}`
async function capture(page: import('playwright-core').Page, file: string, mode: 'sidebar' | 'tables' | 'p4') {
  await page.addStyleTag({ content: mode === 'tables' ? tableCss : mode === 'p4' ? p4Css : sidebarCss })
  await page.evaluate(`(tokens) => {
    const redact = value => {
      let safe = value
      for (const token of tokens) safe = safe.replaceAll(token, '[REDACTED]')
      return safe.replace(/(?<![A-Za-z0-9-])\\d{5,20}(?![A-Za-z0-9-])/g, '[ID]')
        .replace(/\\b[0-9A-HJKMNP-TV-Z]{24,32}\\b/gi, '[ID]')
    }
    const walker = document.createTreeWalker(document.body, NodeFilter.SHOW_TEXT)
    let node = null
    while ((node = walker.nextNode())) {
      const before = node.nodeValue ?? ''
      const after = redact(before)
      if (before !== after) node.nodeValue = after
    }
    for (const field of document.querySelectorAll('input,textarea')) {
      if (redact(field.value) !== field.value) field.value = '[REDACTED]'
    }
  }`, [...privateTokens].sort((a, b) => b.length - a.length))
  const target = path.join(runDir, 'screenshots', `${file}.png`)
  const clip = file === 'g54-t1-rest-day-attendance'
    ? { x: 0, y: 0, width: 940, height: 870 }
    : file === 'g54-t2-rest-day-accepted'
      ? { x: 0, y: 0, width: 1180, height: 650 }
      : file === 'g54-p4-target-payslip'
        ? { x: 405, y: 395, width: 775, height: 180 }
        : file === 'g54-p4-rest-day-line'
          ? { x: 490, y: 720, width: 425, height: 157 }
          : file === 'g54-a9-dry-run-blocked'
            ? { x: 0, y: 0, width: 1180, height: 310 }
          : undefined
  await page.screenshot({
    path: target,
    animations: 'disabled',
    ...(clip ? { clip } : { fullPage: true }),
    timeout: 15_000,
  })
  chmodSync(target, 0o600)
}
async function safeError(error: unknown): Promise<Record<string, unknown>> {
  const message = error instanceof Error ? error.message : String(error)
  let safe = message
  for (const token of [...privateTokens].sort((a, b) => b.length - a.length)) safe = safe.replaceAll(token, '[REDACTED]')
  return { message: safe.replace(/\b\d{5,20}\b/g, '[ID]').replace(/\b[0-9A-HJKMNP-TV-Z]{24,32}\b/gi, '[ID]') }
}

const browser = await launchBrowser(config)
const contexts: Array<Awaited<ReturnType<typeof createContext>>> = []
async function pageFor(login: string) {
  const context = await createContext(browser, { config })
  contexts.push(context)
  return loginAs(context, login, config, login === clientLogin ? 'external' : 'staff')
}
let safeA9: Record<string, unknown> | null = null
try {
  const planner = await pageFor('U-140')
  const preparer = await pageFor('U-121')
  const payroll = await pageFor('U-104')

  await r3.readPatternDays(planner, { pattern: patternCode, period }, { config })
  await capture(planner, 'g54-roster-rest-day', 'tables')
  await r5.readAssignments(planner, { config })
  await capture(planner, 'g54-roster-assignment', 'tables')
  await a10.readRuleEditor(payroll, { ruleSetId: String(privateRows.rule.ruleSetId), ruleId: String(privateRows.rule.id) }, { config })
  await capture(payroll, 'g54-a10-flat-rest-rule', 'sidebar')
  await t1.openPersonDay(preparer, {
    alias: targetJob, contractId: String(privateRows.target.contractId), date, siteName, departmentName,
  }, { config })
  await capture(preparer, 'g54-t1-rest-day-attendance', 'tables')
  await t2.readDailySheet(preparer, { date, site: siteName, department: departmentName }, { config })
  await capture(preparer, 'g54-t2-rest-day-accepted', 'tables')
  const targetSlip = await p4.readPayslip(payroll, { person: targetJob, month: period }, { config })
  await capture(payroll, 'g54-p4-target-payslip', 'p4')
  const restLine = targetSlip.lines.find((line: any) => /راحة|rest.?day/i.test(`${line.type} ${line.text}`))
  if (!restLine?.id) throw new HarnessError('SELECTOR_NOT_FOUND', 'P-4 did not expose the target rest-day line for screenshot capture.')
  await p4.readLineTrace(payroll, { person: targetJob, month: period, line: String(restLine.id) }, {
    config, evidence: 'shot', evidenceKey: 'g54-p4-rest-day-line',
  })
  await capture(payroll, 'g54-p4-rest-day-line', 'p4')

  const dryRun = await a9.dryRun(payroll, {
    ruleSet: String(privateRows.rule.ruleSetId), ruleSetId: String(privateRows.rule.ruleSetId), period,
  }, { config })
  const jobId = String((dryRun.json as any)?.job_id ?? '')
  let job: any = null
  if (dryRun.status === 202 && jobId) {
    job = await payroll.evaluate(async ({ ruleSetId, jobId }) => {
      for (let attempt = 0; attempt < 45; attempt += 1) {
        const response = await fetch(`/api/rule-sets/${ruleSetId}/dry-run-jobs/${jobId}`, { credentials: 'include' })
        const body = await response.json().catch(() => ({})) as any
        if (body.status === 'complete' || body.status === 'failed') return { httpStatus: response.status, ...body }
        await new Promise(resolve => setTimeout(resolve, 1000))
      }
      return { httpStatus: 0, status: 'timeout', error: null }
    }, { ruleSetId: String(privateRows.rule.ruleSetId), jobId })
  }
  await capture(payroll, 'g54-a9-dry-run-blocked', 'sidebar')
  const error = job?.error ?? {}
  const details = error.details ?? {}
  safeA9 = {
    requestStatus: dryRun.status,
    jobStatus: job?.status ?? 'unobserved',
    code: error.code ?? null,
    kind: details.kind ?? null,
    subjectDate: details.subject?.date ?? null,
    attendanceType: details.subject?.attendance_type ?? null,
    messageAr: details.message_ar ?? error.message_ar ?? null,
    messageEn: details.message_en ?? error.message_en ?? null,
  }
  writeJson('data/g54-a9-dry-run.json', safeA9)
  console.log(JSON.stringify({ a9: safeA9 }))
} catch (error) {
  const summary = await safeError(error)
  writeJson('data/g54-evidence-capture-error.json', summary)
  console.log(JSON.stringify({ captureError: summary }))
} finally {
  for (const context of contexts.reverse()) {
    try { await closeContext(context) } catch { /* close each private browser context */ }
  }
  await browser.close()
}
