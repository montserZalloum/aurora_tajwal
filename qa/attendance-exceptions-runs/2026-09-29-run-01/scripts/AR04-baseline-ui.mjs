import { gotoScreen } from '/Users/montaser/projects/corex-customers/tajwal-qa-work/wt-qp1/tools/e2e/dist/index.js'
import { config, openSession, uiStep, writeData } from './AR-lib.mjs'
import { loadPrivateMap } from './AR-private-map.mjs'

const { people, instructionToAlias } = loadPrivateMap()
const aliases = ['A2', 'B2', 'C7', 'C4', 'C1', 'B4']
const output = { build: 'e4e84ab0', month: '2026-08', candidates: {}, p2Departments: {}, p10Channels: {}, r7Departments: {} }
let stageNumber = 8
const nextStage = () => `AR${String(stageNumber++).padStart(2, '0')}`
const candidate = (alias) => {
  const value = people.get(alias)
  if (!value?.jn || !value.personId) throw new Error(`Private alias map is incomplete for ${alias}.`)
  return value
}
const compact = (value) => String(value ?? '').replace(/\s+/g, ' ').trim()

async function openE3Person(page, jn) {
  await gotoScreen(page, 'E-1', {}, { config })
  const search = page.getByTestId('e1-search')
  await search.waitFor({ state: 'visible' })
  await search.fill(String(jn))
  const row = page.getByTestId('e1-row').filter({ hasText: String(jn) }).first()
  await row.waitFor({ state: 'visible' })
  await row.click()
  await page.getByTestId('e1-manage-contracts').click()
  await page.waitForURL((url) => url.pathname === '/employee/contracts', { timeout: 15000 })
  await page.getByTestId('e3-as-of').fill('2026-08-15')
  await page.getByTestId('e3-row').first().waitFor({ state: 'visible' })
}

async function choosePerson(page, inputTestId, optionTestId, jn) {
  const input = page.getByTestId(inputTestId)
  await input.waitFor({ state: 'visible' })
  await input.fill(String(jn))
  const option = page.getByTestId(optionTestId).filter({ hasText: String(jn) }).first()
  await option.waitFor({ state: 'visible', timeout: 20000 })
  await option.click()
}

async function setMonthPicker(page, testId, month) {
  await page.getByTestId(`${testId}-month`).selectOption(month)
}

async function readE3(actor, alias) {
  const p = candidate(alias)
  const stage = nextStage()
  const result = await uiStep(actor, stage, 'E-3', '/employee/contracts?person=<alias>', `Read contracts and allowance badges for ${alias} as of 2026-08-15.`, 'The contract list shows each contract’s attendance type, rate, effective range, status, primary flag, and recurring allowance badge.', async () => {
    await openE3Person(actor.page, p.jn)
    const rows = await actor.page.getByTestId('e3-row').evaluateAll((elements) => elements.map((row) => {
      const cell = (key) => row.querySelector(`[data-col-key="${key}"]`)?.innerText?.replace(/\s+/g, ' ').trim() ?? ''
      return {
        attendanceType: cell('att'),
        rate: cell('rate'),
        effectiveRange: cell('range'),
        status: cell('id').includes('منتهٍ') ? 'ended' : 'active',
        primary: row.querySelector('[data-testid="e3-primary"]')?.getAttribute('aria-pressed') === 'true',
        allowanceBadge: cell('allowances'),
      }
    }))
    return { alias, asOf: '2026-08-15', contracts: rows }
  }, (value) => JSON.stringify(value))
  output.candidates[alias] ??= {}
  output.candidates[alias].e3 = result
}

async function readT4(actor, alias) {
  const p = candidate(alias)
  const contractById = new Map(p.contracts.map((contract, index) => [contract.contractId, index]))
  const stage = nextStage()
  const result = await uiStep(actor, stage, 'T-4', '/attendance/employee-month?person=<alias>&period=2026-08', `Read August attendance strips and totals for ${alias}.`, 'Attendance days and hours are displayed on each contract row and the person-month totals are visible.', async () => {
    await gotoScreen(actor.page, 'T-4', {}, { config })
    await choosePerson(actor.page, 't4-person-search-input', 't4-person-search-option', p.jn)
    await setMonthPicker(actor.page, 't4-period', '2026-08')
    await actor.page.getByTestId('t4-month-totals').waitFor({ state: 'visible', timeout: 25000 })
    const contractRows = []
    for (const [contractId, contractIndex] of contractById) {
      const row = actor.page.locator(`[data-testid="t4-row"][data-row-key="${contractId}"]`).first()
      if (!await row.count()) continue
      const cells = await row.getByTestId('t4-cell').evaluateAll((buttons) => buttons.map((button) => ({ date: button.getAttribute('data-col-key'), hours: button.innerText.trim() })).filter((cell) => cell.hours !== ''))
      const hours = cells.reduce((sum, cell) => sum + Number(cell.hours.replace(',', '.')), 0)
      contractRows.push({ contractIndex, presentCellCount: cells.length, firstPresentDate: cells[0]?.date ?? null, lastPresentDate: cells.at(-1)?.date ?? null, displayedHours: hours.toFixed(2) })
    }
    const totals = compact(await actor.page.getByTestId('t4-month-totals').innerText())
    const attendance = compact(await actor.page.getByTestId('t4-attendance-totals').innerText())
    return { alias, period: '2026-08', contractRows, totals, attendance }
  }, (value) => JSON.stringify(value))
  output.candidates[alias] ??= {}
  output.candidates[alias].t4 = result
}

async function readP2(actor, departmentCode, departmentId) {
  const stage = nextStage()
  const result = await uiStep(actor, stage, 'P-2', '/payroll/run', `Read August run history for ${departmentCode}.`, 'The month and department controls select August 2026 and show the existing completed payment version before any new run.', async () => {
    await gotoScreen(actor.page, 'P-2', {}, { config })
    await actor.page.getByTestId('p2-month').selectOption('2026-08')
    const period = actor.page.getByTestId('p2-period')
    const value = `${departmentId}|2026-08`
    await actor.page.waitForFunction((expected) => {
      const select = document.querySelector('[data-testid="p2-period"]')
      return select instanceof HTMLSelectElement && Array.from(select.options).some((option) => option.value === expected)
    }, value, { timeout: 25000 })
    await period.selectOption(value)
    await actor.page.locator('table').first().waitFor({ state: 'visible' })
    const runRows = await actor.page.locator('table').first().getByTestId('p2-row').evaluateAll((rows) => rows.length)
    const selectedStatus = await actor.page.getByTestId('p2-run-status').count()
      ? compact(await actor.page.getByTestId('p2-run-status').innerText()) : 'not selected'
    return { departmentCode, period: '2026-08', visibleRunRows: runRows, selectedRunStatus: selectedStatus }
  }, (value) => JSON.stringify(value))
  output.p2Departments[departmentCode] = result
}

async function readP4(actor, alias) {
  const p = candidate(alias)
  const stage = nextStage()
  const result = await uiStep(actor, stage, 'P-4', '/payroll/payslip?person=<alias>&period=2026-08', `Read the current August slip lines for ${alias}.`, 'P-4 displays the current version’s contract slip lines and a “لماذا هذا الرقم؟” trace control on monetary lines.', async () => {
    await gotoScreen(actor.page, 'P-4', {}, { config })
    await setMonthPicker(actor.page, 'p4-period', '2026-08')
    await choosePerson(actor.page, 'p4-person-search-input', 'p4-person-search-option', p.jn)
    await actor.page.getByTestId('p4-status').waitFor({ state: 'visible', timeout: 30000 })
    const version = await actor.page.getByTestId('p4-version').count()
      ? compact(await actor.page.getByTestId('p4-version').locator('option:checked').innerText()) : 'single version'
    const lineRows = await actor.page.getByTestId('p4-row').evaluateAll((rows) => rows.filter((row) => row.querySelector('button[title="لماذا هذا الرقم؟"]')).map((row) => row.innerText.replace(/\s+/g, ' ').trim()))
    const whyControls = await actor.page.locator('button[title="لماذا هذا الرقم؟"]').count()
    return { alias, period: '2026-08', slipStatus: compact(await actor.page.getByTestId('p4-status').innerText()), version, slipTabCount: await actor.page.getByTestId('p4-tab').count(), lineRows, whyControls }
  }, (value) => JSON.stringify(value))
  output.candidates[alias] ??= {}
  output.candidates[alias].p4 = result
}

async function readP12(actor, alias) {
  const p = candidate(alias)
  const stage = nextStage()
  const result = await uiStep(actor, stage, 'P-12', '/payroll/settlement-assembly?person=<alias>&period=2026-08', `Read the August assembled-slip view for ${alias} without assembling or approving.`, 'The current person’s August slips and the assemble action are visible; no settlement or instruction is written during baseline.', async () => {
    await gotoScreen(actor.page, 'P-12', {}, { config })
    await actor.page.locator('[data-month-picker] select[aria-label="الشهر"]').first().selectOption('2026-08')
    await choosePerson(actor.page, 'person-picker-input', 'person-picker-option', p.jn)
    await actor.page.getByRole('button', { name: 'تجميع قسائم الشخص', exact: true }).waitFor({ state: 'visible', timeout: 30000 })
    const visibleSlipRows = await actor.page.locator('table tbody tr').count()
    return { alias, period: '2026-08', assembleButtonVisible: true, visibleSlipRows }
  }, (value) => JSON.stringify(value))
  output.candidates[alias] ??= {}
  output.candidates[alias].p12 = result
}

async function readP10Channels(actor) {
  const channels = new Map()
  for (const { alias, channel } of instructionToAlias.values()) if (!channels.has(channel)) channels.set(channel, [])
  const stage = nextStage()
  await uiStep(actor, stage, 'P-10', '/payroll/disbursement', 'Read August payment instruction scope and channel tabs.', 'The August scope control and channel tabs are visible before any export, release, or transmission.', async () => {
    await gotoScreen(actor.page, 'P-10', {}, { config })
    await actor.page.getByTestId('p10-scope').selectOption('2026-08')
    await actor.page.getByTestId('p10-channel-tab').first().waitFor({ state: 'visible' })
    for (const [channel, aliasesForChannel] of channels) {
      for (const [id, candidateValue] of instructionToAlias) if (candidateValue.channel === channel) aliasesForChannel.push({ alias: candidateValue.alias, id })
    }
    return { period: '2026-08', visibleTabs: (await actor.page.getByTestId('p10-channel-tab').allTextContents()).map(compact) }
  }, (value) => JSON.stringify(value))
  const labelHint = { bank: 'حوالة', cash: 'نقد', wallet: 'محفظة', exchange_house: 'صراف' }
  for (const [channel, channelCandidates] of channels) {
    const stageId = nextStage()
    const result = await uiStep(actor, stageId, 'P-10', '/payroll/disbursement?scope=2026-08', `Read ${channel} instruction rows and file card for its baseline candidates.`, 'The UI amounts/statuses correspond to the selected channel; generated/transmitted state remains unchanged.', async () => {
      const tab = actor.page.getByTestId('p10-channel-tab').filter({ hasText: labelHint[channel] }).first()
      await tab.waitFor({ state: 'visible' })
      await tab.click()
      await actor.page.getByTestId('p10-row').first().waitFor({ state: 'visible', timeout: 25000 }).catch(() => {})
      const expectedIds = new Map(channelCandidates.map((item) => [item.id, item.alias]))
      const rows = await actor.page.getByTestId('p10-row').evaluateAll((elements) => elements.map((row) => ({
        id: row.getAttribute('data-row-key'),
        amount: row.querySelector('[data-col-key="amount"]')?.innerText.replace(/\s+/g, ' ').trim() ?? '',
        status: row.querySelector('[data-col-key="status"]')?.innerText.replace(/\s+/g, ' ').trim() ?? '',
      })))
      const candidates = rows.filter((row) => expectedIds.has(row.id)).map((row) => ({ alias: expectedIds.get(row.id), amount: row.amount, status: row.status }))
      return { channel, candidates, staleFileCallout: await actor.page.getByTestId('p10-stale-file').count() > 0, fileCardVisible: await actor.page.getByTestId('p10-download').count() > 0 }
    }, (value) => JSON.stringify(value))
    output.p10Channels[channel] = result
  }
}

async function readR7Department(actor, departmentCode, groupAliases) {
  const first = candidate(groupAliases[0])
  const scope = first.contracts.find((item) => item.departmentCode === departmentCode)
  if (!scope?.departmentId || !scope.siteId || !scope.clientId) throw new Error(`Private roster scope is incomplete for ${departmentCode}.`)
  const stage = nextStage()
  const results = await uiStep(actor, stage, 'R-7', '/roster/matloub?period=2026-08', `Read August المطلوب and roster hours for ${departmentCode} candidates.`, 'R-7 shows PH-exclusive required hours and PH-inclusive roster hours for the selected department.', async () => {
    await gotoScreen(actor.page, 'R-7', {}, { config })
    await actor.page.locator('[data-month-picker] select[aria-label="الشهر"]').first().selectOption('2026-08')
    const client = actor.page.locator('select[aria-label="العميل"]')
    const site = actor.page.locator('select[aria-label="الموقع"]')
    const department = actor.page.locator('select[aria-label="القسم"]')
    await client.selectOption(scope.clientId)
    await actor.page.waitForFunction((expected) => Array.from(document.querySelector('select[aria-label="الموقع"]')?.options ?? []).some((option) => option.value === expected), scope.siteId, { timeout: 20000 })
    await site.selectOption(scope.siteId)
    await actor.page.waitForFunction((expected) => Array.from(document.querySelector('select[aria-label="القسم"]')?.options ?? []).some((option) => option.value === expected), scope.departmentId, { timeout: 20000 })
    await department.selectOption(scope.departmentId)
    await actor.page.locator('tbody tr').first().waitFor({ state: 'visible', timeout: 30000 })
    const values = []
    for (const alias of groupAliases) {
      const jn = candidate(alias).jn
      const row = actor.page.locator('tbody tr').filter({ hasText: String(jn) }).first()
      await row.waitFor({ state: 'visible', timeout: 20000 })
      const rows = await actor.page.locator('tbody tr').filter({ hasText: String(jn) }).evaluateAll((elements) => elements.map((element) => ({ key: element.getAttribute('data-row-key'), required: element.querySelector('[data-col-key="matloub"]')?.innerText ?? '', roster: element.querySelector('[data-col-key="roster"]')?.innerText ?? '' })))
      const contracts = candidate(alias).contracts
      values.push({ alias, contracts: rows.map((item) => ({ contractIndex: contracts.findIndex((contract) => contract.contractId === item.key), required: compact(item.required), roster: compact(item.roster) })) })
    }
    return { departmentCode, period: '2026-08', candidates: values }
  }, (value) => JSON.stringify(value))
  output.r7Departments[departmentCode] = results
}

const hr = await openSession('U-133')
const payroll = await openSession('U-104')
try {
  await hr.login(nextStage())
  await payroll.login(nextStage())
  for (const alias of aliases) await readE3(hr, alias)
  for (const alias of aliases) await readT4(payroll, alias)
  const deptCandidates = new Map()
  for (const alias of aliases) {
    const department = candidate(alias).contracts.find((item) => ['CEM-D02', 'CEM-D03', 'CEM-D04'].includes(item.departmentCode))
    if (department && !deptCandidates.has(department.departmentCode)) deptCandidates.set(department.departmentCode, { departmentId: department.departmentId, aliases: [] })
    if (department) deptCandidates.get(department.departmentCode).aliases.push(alias)
  }
  for (const [departmentCode, item] of deptCandidates) await readP2(payroll, departmentCode, item.departmentId)
  for (const alias of aliases) await readP4(payroll, alias)
  for (const alias of aliases) await readP12(payroll, alias)
  await readP10Channels(payroll)
  for (const [departmentCode, item] of deptCandidates) await readR7Department(payroll, departmentCode, item.aliases)
  writeData('AR04-baseline-ui.json', output)
  console.log(JSON.stringify({ aliases, p2Departments: Object.keys(output.p2Departments), p10Channels: Object.keys(output.p10Channels), r7Departments: Object.keys(output.r7Departments) }, null, 2))
} finally {
  await hr.close()
  await payroll.close()
}
