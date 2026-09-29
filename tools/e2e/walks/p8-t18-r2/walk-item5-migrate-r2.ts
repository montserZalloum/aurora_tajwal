import { mkdir, readFile, writeFile } from 'node:fs/promises'
import { join, resolve } from 'node:path'
import { closeContext, createContext, gotoScreen, launchBrowser, loadConfig, loginAs, step } from '../../index.js'

const RUN_DIR = '/Users/montaser/projects/corex-customers/tajwal-p8-work/runs/t18-walk/r2'
const ROOT = resolve(import.meta.dirname, '../../../..')
const MAP_FILE = join(RUN_DIR, 'sql', 'item5-seed-person-map.out')

type DevPerson = { job_number: string; person_id: string; employment_contract_id: string }
type RegisterRow = Record<string, unknown>

function config() {
  return loadConfig({ HOME: process.env.HOME, PATH: process.env.PATH, SEED_DEFAULT_PASSWORD: process.env.SEED_DEFAULT_PASSWORD,
    TAJWAL_E2E_WORKTREE: ROOT, TAJWAL_E2E_API_PORT: '3001', TAJWAL_E2E_APP_PORT: '5174',
    TAJWAL_E2E_EXPECTED_DB: 'tajwal_qa_t18walk', TAJWAL_E2E_RUN_DIR: RUN_DIR, TAJWAL_E2E_TIMEOUT_MS: '30000' })
}

function parseReadOnlyMap(output: string): { people: DevPerson[]; reasons: Map<string, string> } {
  const lines = output.split(/\r?\n/)
  const people = lines.flatMap((line) => {
    const parts = line.split('|')
    if (!/^\d+$/.test(parts[0] ?? '') || !/^[a-f0-9]{26}$/.test(parts[1] ?? '') || !/^[a-f0-9]{26}$/.test(parts[4] ?? '')) return []
    return [{ job_number: parts[0] as string, person_id: parts[1] as string, employment_contract_id: parts[4] as string }]
  })
  const reasons = new Map<string, string>()
  for (const line of lines) {
    const match = /^(MIG-[A-Z-]+)\|([a-f0-9]{26})$/.exec(line)
    if (match) reasons.set(match[1] as string, match[2] as string)
  }
  if (people.length !== 40) throw new Error(`Read-only seed map must contain 40 active monthly employees; found ${people.length}.`)
  if (new Set(people.map((row) => row.person_id)).size !== 40) throw new Error('Read-only seed map contains duplicate persons.')
  return { people, reasons }
}

function fixtureRegister(people: DevPerson[], reasons: Map<string, string>): RegisterRow[] {
  const rows: RegisterRow[] = []
  const ruleKinds = ['rest_day_multiplier', 'ph_multiplier', 'ot_rule', 'holiday_allowance'] as const
  const push = (subjectIndex: number, reasonCode: string, options: { unexplained?: boolean; manualPot?: boolean; ruleKind?: typeof ruleKinds[number]; followUp?: boolean } = {}) => {
    const number = rows.length
    const subject = people[subjectIndex]
    if (!subject) throw new Error(`No seeded dev employee at fixture index ${subjectIndex}.`)
    const unexplained = options.unexplained === true
    const code = unexplained ? 'MIG-UNEXPLAINED' : reasonCode
    const sourcePath = options.manualPot
      ? 'verification-scripts/05/manual-pots'
      : unexplained
        ? 'verification-scripts/05/unexplained-anchors'
        : ({
            'MIG-PERSONAL-RATE': 'verification-scripts/07/personal-rates',
            'MIG-SS-POT': 'verification-scripts/07/manual-ss-pots',
            'MIG-HOLD': 'verification-scripts/05/held-statuses',
            'MIG-EXEMPT': 'verification-scripts/07/exempt-lists',
            'MIG-INFLIGHT': 'verification-scripts/05/in-flight',
          } as Record<string, string>)[reasonCode]
    if (!sourcePath) throw new Error(`No fixture source path for ${reasonCode}.`)
    const row: RegisterRow = {
      person_id: subject.person_id,
      employment_contract_id: subject.employment_contract_id,
      job_number: subject.job_number,
      reason_code: code,
      reason_code_id: reasons.get(code),
      computed_value: number % 2 === 0 ? '40.0000' : '1.2500',
      applied_value: number % 2 === 0 ? '45.0000' : '1.5000',
      money_effect: unexplained ? null : '5.0000',
      source_ref: `SYNTHETIC/${sourcePath}/${subject.job_number}!${String.fromCharCode(65 + (number % 20))}${number + 2}`,
      note: unexplained ? null : 'Synthetic standing decision copied from a documented pattern.',
      subject_ref: { person_id: subject.person_id, employment_contract_id: subject.employment_contract_id, migration: { kind: code } },
    }
    if (options.ruleKind) {
      row.rule_kind = options.ruleKind
      row.parameters = options.ruleKind === 'ot_rule'
        ? { variant: 'multiplier', multiplier: '1.5000' }
        : options.ruleKind === 'holiday_allowance'
          ? { bonus_multiplier: '1.5000' }
          : { multiplier: options.ruleKind === 'ph_multiplier' ? '1.2500' : '1.5000' }
    }
    if (options.followUp) row.follow_up = 'identity.contract.amend'
    rows.push(row)
  }

  for (let index = 0; index < 12; index += 1) {
    if (index === 11) push(index, 'MIG-PERSONAL-RATE', { followUp: true })
    else {
      const ruleKind = ruleKinds[index % ruleKinds.length]
      if (!ruleKind) throw new Error(`Missing fixture rule kind ${index}.`)
      push(index, 'MIG-PERSONAL-RATE', { ruleKind })
    }
  }
  for (let index = 0; index < 6; index += 1) push(12 + index, 'MIG-SS-POT')
  for (let index = 0; index < 5; index += 1) push(18 + index, 'MIG-HOLD')
  for (let index = 0; index < 5; index += 1) push(23 + index, 'MIG-EXEMPT')
  for (let index = 0; index < 6; index += 1) push(28 + index, 'MIG-INFLIGHT')
  for (let index = 0; index < 4; index += 1) push(34 + index, 'MIG-SS-POT', { unexplained: true })
  for (let index = 0; index < 2; index += 1) push(38 + index, 'MIG-SS-POT', { unexplained: true, manualPot: true })
  if (rows.length !== 40 || rows.filter((row) => row.reason_code === 'MIG-UNEXPLAINED').length !== 6) {
    throw new Error('Mapped fixture must preserve the 40 rows and six MIG-UNEXPLAINED anchors.')
  }
  if (rows.some((row) => typeof row.reason_code_id !== 'string')) throw new Error('A migration reason code is missing from tajwal_dev.')
  return rows
}

async function post(page: import('playwright-core').Page, path: string, body: unknown) {
  return page.evaluate(async ({ path, body }) => {
    const response = await fetch(path, { method: 'POST', credentials: 'include', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) })
    return { status: response.status, body: await response.json().catch(() => null) }
  }, { path, body })
}

async function get(page: import('playwright-core').Page, path: string) {
  return page.evaluate(async (url) => {
    const response = await fetch(url, { credentials: 'include' })
    return { status: response.status, body: await response.json().catch(() => null) }
  }, path)
}

async function main() {
  await mkdir(join(RUN_DIR, 'evidence'), { recursive: true, mode: 0o700 })
  const { people, reasons } = parseReadOnlyMap(await readFile(MAP_FILE, 'utf8'))
  const rows = fixtureRegister(people, reasons)
  const payload = { rows, reason: 'ترحيل سجل التجاوزات الاصطناعي وفق مسار التحقق المرحلي P8-T18.' }
  await writeFile(join(RUN_DIR, 'evidence', 'item-5-migration-register-mapped.json'), JSON.stringify({ mappedPersonCount: people.length, people, payload }, null, 2), { mode: 0o600 })

  const cfg = config()
  const browser = await launchBrowser(cfg)
  const result: Record<string, unknown> = { mappedPersonCount: people.length, shape: 'seeded active persons with active current primary monthly contracts', fixtureRowCount: rows.length, fixtureUnexplainedCount: 6 }
  try {
    const proposerContext = await createContext(browser, { config: cfg, userId: 'U-104' })
    let migrationId = ''
    try {
      const page = await proposerContext.newPage()
      await loginAs(proposerContext, 'U-104', cfg)
      const migrationStep = await step(page, {
        name: 'P8-T18 item 5 R-16 migration register as payroll accountant', actor: 'U-104 payroll accountant', screen: 'E-9',
        action: 'POST the checked-in 40-row migration-world register through /api/overrides/migrate after mapping fixture people onto active seeded dev employees with current monthly primary contracts.',
        expected: 'The product API creates 40 proposed migrated overrides and reports six unexplained rows.',
      }, async () => {
        const response = await post(page, '/api/overrides/migrate', payload)
        result.migrationResponse = response
        if (response.status !== 201 && response.status !== 200) throw new Error(`Override migration returned ${response.status}: ${JSON.stringify(response.body)}`)
        const body = response.body as { migration_id?: string; created?: number; unexplained?: number }
        if (!body.migration_id) throw new Error('Migration API response did not contain migration_id.')
        migrationId = body.migration_id
        if (body.created !== 40 || body.unexplained !== 6) throw new Error(`Migration response counts were created=${body.created}, unexplained=${body.unexplained}.`)
        await gotoScreen(page, 'E-9', { panel: 'migrated-overrides' }, { config: cfg })
        await page.getByTestId('e9-migrated-overrides').waitFor({ state: 'visible' })
        const screenText = await page.locator('body').innerText()
        await page.screenshot({ path: join(RUN_DIR, 'screenshots', 'item-5-e9-proposed-migration.png'), fullPage: true })
        return { response, migrationId, screenText, firstPageRows: await page.getByTestId('e9-override-row').allInnerTexts() }
      }, cfg)
      result.migrationStep = migrationStep
    } finally { await closeContext(proposerContext) }

    if (!migrationId) throw new Error('Migration did not create an id; second-person approval was not attempted.')
    const approverContext = await createContext(browser, { config: cfg, userId: 'U-152' })
    try {
      const page = await approverContext.newPage()
      await loginAs(approverContext, 'U-152', cfg)
      result.approvalStep = await step(page, {
        name: 'P8-T18 item 5 R-16 second-hand migration approval', actor: 'U-152 permitted second verifier', screen: 'E-9',
        action: 'POST /api/overrides/migrate/{migration_id}/approve as U-152, a distinct user holding audit.override.approve.',
        expected: 'The independent user approves all 40 proposed overrides; applied state is visible through the product read API.',
      }, async () => {
        const response = await post(page, `/api/overrides/migrate/${migrationId}/approve`, { reason: 'اعتماد مستقل لسجل التجاوزات الاصطناعي بعد مراجعة سجل المصدر.' })
        if (response.status !== 200) throw new Error(`Second-person approval returned ${response.status}: ${JSON.stringify(response.body)}`)
        const read = await get(page, '/api/overrides?migrated=true&limit=50&page=1')
        const body = read.body as { rows?: Array<Record<string, unknown>>; total_row_count?: number }
        const migratedRows = body.rows ?? []
        const counts = migratedRows.reduce<Record<string, number>>((acc, row) => {
          const key = String(row.status)
          acc[key] = (acc[key] ?? 0) + 1
          return acc
        }, {})
        const migrationIds = [...new Set(migratedRows.map((row) => row.migration_id))]
        result.approvalResponse = response
        result.migratedRead = { status: read.status, total_row_count: body.total_row_count, pageRows: migratedRows.length, counts, migrationIds, unexplained: migratedRows.filter((row) => row.reason_code === 'MIG-UNEXPLAINED').length }
        await gotoScreen(page, 'E-9', { panel: 'migrated-overrides' }, { config: cfg })
        await page.getByTestId('e9-migrated-overrides').waitFor({ state: 'visible' })
        const screenText = await page.locator('body').innerText()
        await page.screenshot({ path: join(RUN_DIR, 'screenshots', 'item-5-e9-approved-migration.png'), fullPage: true })
        return { response, read, counts, migrationIds, screenText, firstPageRows: await page.getByTestId('e9-override-row').allInnerTexts() }
      }, cfg)
    } finally { await closeContext(approverContext) }
    await writeFile(join(RUN_DIR, 'evidence', 'item-5-migration-api.json'), JSON.stringify(result, null, 2), { mode: 0o600 })
    console.log(JSON.stringify(result, null, 2))
  } finally { await browser.close() }
}

main().catch((error: unknown) => {
  console.error(error instanceof Error ? error.stack ?? `${error.name}: ${error.message}` : String(error))
  process.exitCode = 1
})
