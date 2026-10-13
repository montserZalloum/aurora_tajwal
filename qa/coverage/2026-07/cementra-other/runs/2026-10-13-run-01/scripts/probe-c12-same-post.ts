import { mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import path from 'node:path'
import { e3 } from '../../../../../../../tools/e2e/actions/index.js'
import { closeContext, createContext, launchBrowser } from '../../../../../../../tools/e2e/browser.js'
import { assertGuardedDatabase, loadConfig } from '../../../../../../../tools/e2e/config.js'
import { HarnessError, ProductError } from '../../../../../../../tools/e2e/errors.js'
import { loginAs } from '../../../../../../../tools/e2e/auth.js'
import { readonlyQuery } from '../../../../../../../tools/e2e/sql.js'

type ContractInput = { contractKey: string; alias: string; salaryRow: number; role: 'primary' | 'second'; jobTitle: string; attendanceType: string; payRateJodPerHour: string }
type RegisteredPerson = { alias: string; jobNumber: string; personId: string }
type ContractRow = { id: string; jobTitle: string; payRate: string; payRateKind: string; attendanceType: string; isPrimary: boolean; effectiveFrom: string }
const config = loadConfig()
assertGuardedDatabase(config)
const db = 'tajwal_qa_cemo_202607'
const site = 'سمنترا — الأقسام الأخرى'
const department = 'الراجحي-اقسام'
const start = '2026-07-01'
if (config.expectedDb !== db || config.apiPort !== 3590 || config.appPort !== 4763) throw new HarnessError('CONFIGURATION', 'C12 same-post probe requires DB tajwal_qa_cemo_202607 and ports 3590/4763.')
const map = JSON.parse(readFileSync(path.join(config.runDir, 'data/cemo-setup-map.json'), 'utf8')) as { people: Array<{ alias: string; contracts: ContractInput[] }> }
const registered = JSON.parse(readFileSync(path.join(config.runDir, 'data/registered-people.json'), 'utf8')) as RegisteredPerson[]
const person = registered.find((row) => row.alias === 'C12')
const input = map.people.find((row) => row.alias === 'C12')
const primary = input?.contracts.find((row) => row.role === 'primary')
const second = input?.contracts.find((row) => row.role === 'second')
if (!person?.jobNumber || !person.personId || !primary || !second || primary.jobTitle !== second.jobTitle) throw new HarnessError('CONFIGURATION', 'C12 must have a registered identity and two source rows with the same post title.')
const esc = (value: string) => value.replaceAll("'", "''")
const query = (sql: string, name: string) => readonlyQuery(sql, { name: `cemo-c12-probe-${name}`, config }).result.trim()
const readContracts = (): ContractRow[] => JSON.parse(query(`
 SELECT coalesce(json_agg(json_build_object('id',ec.id,'jobTitle',jt.name_ar,'payRate',ec.pay_rate::text,'payRateKind',ec.pay_rate_kind,
   'attendanceType',ec.attendance_type,'isPrimary',ec.is_primary,'effectiveFrom',ec.effective_from::text) ORDER BY ec.is_primary DESC,ec.created_at),'[]'::json)::text
 FROM employment_contract ec JOIN person p ON p.id=ec.person_id JOIN site s ON s.id=ec.site_id
 JOIN department d ON d.id=ec.department_id JOIN job_title jt ON jt.id=ec.job_title_id
 WHERE p.master_job_number='${esc(person.jobNumber)}' AND s.name_ar='${esc(site)}' AND d.name_ar='${esc(department)}'
   AND ec.effective_from=DATE '${start}' AND ec.status='active'
`, 'contracts')) as ContractRow[]
const matches = (row: ContractRow, source: ContractInput) => row.jobTitle === source.jobTitle
  && Number(row.payRate) === Number(source.payRateJodPerHour) && row.attendanceType === source.attendanceType
  && row.effectiveFrom === start && row.isPrimary === (source.role === 'primary')
const browser = await launchBrowser(config)
const context = await createContext(browser, { config, userId: 'U-133' })
let output: Record<string, unknown>
try {
  const hr = await loginAs(context, 'U-133', config)
  let rows = readContracts()
  if (!rows.some((row) => matches(row, primary))) {
    const created = await e3.createContract(hr, {
      person: person.jobNumber, personId: person.personId, site, department, jobTitle: primary.jobTitle,
      attendanceType: primary.attendanceType, payRate: primary.payRateJodPerHour, effectiveFrom: start, isPrimary: true,
    }, { config, evidence: 'shot', evidenceKey: 'stage1-e3-c12-primary-same-post-probe' })
    if (created.status < 200 || created.status >= 300) throw new ProductError('API_NON_2XX', `E-3 C12 primary contract returned HTTP ${created.status}.`, { status: created.status, payload: created.json })
    rows = readContracts()
  }
  const primarySaved = rows.find((row) => matches(row, primary))
  if (!primarySaved) throw new HarnessError('DATABASE_GUARD', 'C12 primary did not read back from E-3.')
  let attempted: Record<string, unknown> | null = null
  let dialogText = ''
  let alerts: string[] = []
  if (!rows.some((row) => matches(row, second))) {
    try {
      const response = await e3.createContract(hr, {
        person: person.jobNumber, personId: person.personId, site, department, jobTitle: second.jobTitle,
        attendanceType: second.attendanceType, payRate: second.payRateJodPerHour, effectiveFrom: start, isPrimary: false,
      }, { config, evidence: 'shot', evidenceKey: 'stage1-e3-c12-second-same-post-probe' })
      attempted = { status: response.status, json: response.json }
    } catch (error) {
      if (!(error instanceof ProductError) || error.status !== 409) throw error
      attempted = { status: error.status, json: error.payload }
    }
    const dialog = hr.getByTestId('dialog-add-contract')
    if (await dialog.isVisible().catch(() => false)) dialogText = (await dialog.innerText()).replace(/\s+/g, ' ').trim()
    alerts = (await hr.locator('[role="alert"]').allInnerTexts()).map((text) => text.replace(/\s+/g, ' ').trim()).filter(Boolean)
    rows = readContracts()
  }
  const secondSaved = rows.find((row) => matches(row, second))
  output = {
    database: db, actor: 'U-133 / HR owning role',
    sourceRows: { primary: primary.salaryRow, second: second.salaryRow },
    condition: 'Same person, site, department, job title, attendance type, and effective date; primary then non-primary contract.',
    primary: primarySaved, secondAttempt: attempted, second: secondSaved ?? null,
    allowed: Boolean(secondSaved),
    refusal: secondSaved ? null : {
      exactVisibleMessage: [dialogText, ...alerts].filter(Boolean).join(' | '),
      alertTexts: alerts,
      apiPayload: attempted?.json ?? null,
      pathNamedBySystem: null,
      followUp: 'The E-3 refusal names no alternative path; no E-3 rate-correction path applies to a second concurrent same-post contract. Use the ruled one-primary-contract fallback for C12 only.',
    },
  }
} finally {
  await closeContext(context)
  await browser.close()
}
const outputPath = path.join(config.runDir, 'data/c12-same-post-probe.json')
mkdirSync(path.dirname(outputPath), { recursive: true, mode: 0o700 })
writeFileSync(outputPath, `${JSON.stringify(output, null, 2)}\n`, { mode: 0o600 })
process.stdout.write(`${JSON.stringify(output, null, 2)}\n`)
