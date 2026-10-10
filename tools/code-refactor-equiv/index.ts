import { execFileSync } from 'node:child_process'
import { mkdir, readFile, writeFile } from 'node:fs/promises'
import { dirname, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'

const root = resolve(dirname(fileURLToPath(import.meta.url)), '../..')
const outDefault = resolve(root, '../L0-equiv/out')
const json = (value: unknown) => JSON.stringify(value, null, 2) + '\n'

function run(command: string, args: string[], env: NodeJS.ProcessEnv = process.env): string {
  return execFileSync(command, args, { cwd: root, env, encoding: 'utf8', stdio: ['ignore', 'pipe', 'inherit'] })
}

function dbUrl(name: string): string {
  const url = new URL(process.env.DATABASE_URL ?? '')
  url.pathname = `/${name}`
  return url.toString()
}

function psql(name: string, sql: string): string {
  return run('psql', [dbUrl(name), '-X', '-A', '-t', '-v', 'ON_ERROR_STOP=1', '-c', sql]).trim()
}

async function buildBase(): Promise<void> {
  const base = 'tajwal_eq_base'
  const template = 'tajwal_eq_base_tpl'
  const maintenance = new URL(dbUrl(base)); maintenance.pathname = '/postgres'
  for (const sql of [
    `SELECT pg_terminate_backend(pid) FROM pg_stat_activity WHERE datname IN ('${base}','${template}') AND pid <> pg_backend_pid()`,
    `DROP DATABASE IF EXISTS ${base} WITH (FORCE)`,
    `DROP DATABASE IF EXISTS ${template} WITH (FORCE)`,
    `CREATE DATABASE ${base}`,
  ]) run('psql', [maintenance.toString(), '-X', '-v', 'ON_ERROR_STOP=1', '-c', sql])
  const url = dbUrl(base)
  const began = Date.now()
  run('pnpm', ['-C', 'api', 'db:migrate'], { ...process.env, DATABASE_URL: url })
  const migratedAt = Date.now()
  run('pnpm', ['-C', 'api', 'db:seed'], { ...process.env, DATABASE_URL: url })
  const seededAt = Date.now()
  const head = psql(base, `SELECT COALESCE(max(name), 'none') FROM schema_migration`)
  run('psql', [maintenance.toString(), '-X', '-v', 'ON_ERROR_STOP=1', '-c', `CREATE DATABASE ${template} TEMPLATE ${base}`])
  const record = { database: base, template, migrationHead: head, migrationMilliseconds: migratedAt - began, seedMilliseconds: seededAt - migratedAt }
  await mkdir(resolve(outDefault, 'base'), { recursive: true })
  await writeFile(resolve(outDefault, 'base/build.json'), json(record))
  console.log(json(record))
}

async function clone(name: string): Promise<void> {
  if (!/^tajwal_eq_[a-z0-9_]+$/.test(name)) throw new Error('clone names must begin tajwal_eq_')
  const maintenance = new URL(dbUrl(name)); maintenance.pathname = '/postgres'
  run('psql', [maintenance.toString(), '-X', '-v', 'ON_ERROR_STOP=1', '-c', `CREATE DATABASE ${name} TEMPLATE tajwal_eq_base_tpl`])
}

function option(args: string[], name: string): string {
  const index = args.indexOf(name)
  if (index < 0 || !args[index + 1]) throw new Error(`missing ${name}`)
  return args[index + 1]!
}

async function capture(args: string[]): Promise<void> {
  const db = option(args, '--db')
  const api = option(args, '--api').replace(/\/$/, '')
  const out = resolve(option(args, '--out'))
  const login = process.env.EQUIV_LOGIN ?? 'U-152'
  const password = process.env.SEED_DEFAULT_PASSWORD
  if (!password) throw new Error('SEED_DEFAULT_PASSWORD must be set in .env')
  await mkdir(out, { recursive: true })
  const session = await fetch(`${api}/api/auth/login`, {
    method: 'POST', headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ realm: 'staff', login, password }),
  })
  if (!session.ok) throw new Error(`login failed: ${session.status} ${await session.text()}`)
  const cookies = session.headers.getSetCookie().map((value) => value.split(';')[0]).join('; ')
  let requestIndex = 0
  const get = async (path: string): Promise<any> => {
    const response = await fetch(`${api}/api/${path}`, { headers: { cookie: cookies } })
    if (!response.ok) throw new Error(`GET ${path} failed: ${response.status} ${await response.text()}`)
    return response.json()
  }
  const getAll = async (path: string): Promise<any> => {
    const rows: any[] = []
    let first: any
    for (let page = 1; page <= 100; page++) {
      const response = await get(`${path}${path.includes('?') ? '&' : '?'}page=${page}&limit=100`)
      first ??= response
      rows.push(...(response.rows ?? []))
      if (rows.length >= (response.total_row_count ?? rows.length) || (response.rows ?? []).length === 0) return { ...first, rows }
    }
    throw new Error(`pagination exceeded 100 pages for ${path}`)
  }
  const post = async (path: string, body: unknown): Promise<any> => {
    const response = await fetch(`${api}/api/${path}`, {
      method: 'POST', headers: { cookie: cookies, 'content-type': 'application/json', 'idempotency-key': `equiv-${db}-${Date.now()}-${++requestIndex}` },
      body: JSON.stringify(body),
    })
    if (!response.ok) throw new Error(`POST ${path} failed: ${response.status} ${await response.text()}`)
    return response.json()
  }
  const errorSummary = (error: unknown): { status?: number; code?: string; message?: string } => {
    const text = error instanceof Error ? error.message : String(error)
    const match = text.match(/failed: (\d+) (\{.*\})$/s)
    if (match) {
      try {
        const body = JSON.parse(match[2]!)
        return { status: Number(match[1]), code: body.code, message: body.message_en ?? body.message_ar }
      } catch { /* keep a request-id-free message for non-JSON failures */ }
    }
    return { message: text.replace(/01[A-Z0-9]{24}/g, '[request]') }
  }
  const scrub = (value: any): any => {
    if (Array.isArray(value)) return value.map(scrub).sort((a, b) => JSON.stringify(a).localeCompare(JSON.stringify(b)))
    if (!value || typeof value !== 'object') return value
    return Object.fromEntries(Object.entries(value)
      .filter(([key]) => !/(^id$|_id$|^code$|_at$|timestamp|trace_id|snapshot_id|run_id|job_id|computed_by|version|hash|^sequence$)/i.test(key))
      .map(([key, item]) => [key, scrub(item)]))
  }
  const data: Record<string, unknown> = {}
  const contracts = await getAll('commercial-contracts')
  const clients = await getAll('clients')
  const sites = await getAll('sites')
  const people = await getAll('persons?include_drafts=false')
  const jobTitles = await getAll('job-titles')
  const templates = await getAll('invoice-templates')
  const departments = await getAll('departments')
  const leaveTypes = await getAll('leave-types')
  const clientName = new Map((clients.rows ?? []).map((client: any) => [client.id, client.name_ar]))
  const siteClientName = new Map((sites.rows ?? []).map((site: any) => [site.id, clientName.get(site.client_id)]))
  const employeeNumber = new Map((people.rows ?? []).map((person: any) => [person.id, person.master_job_number]))
  const titleName = new Map((jobTitles.rows ?? []).map((title: any) => [title.id, title.name_ar]))
  const gradeLetter = new Map<string, string>()
  for (const title of jobTitles.rows ?? []) {
    const grades = await getAll(`job-titles/${title.id}/grades`)
    for (const grade of grades.rows ?? []) gradeLetter.set(grade.id, grade.code ?? grade.name_ar)
  }
  const rawLeaveTypes = leaveTypes.rows ?? []
  const leaveTypeName = new Map(rawLeaveTypes.map((type: any) => [type.id, type.name_ar]))
  const nonLaborName = new Map<string, string>()
  const nonLaborByContract = new Map<string, any>()
  for (const contract of contracts.rows ?? []) {
    try {
      const items = await getAll(`non-labor-items?contract=${contract.id}`)
      nonLaborByContract.set(contract.id, items)
      for (const item of items.rows ?? []) nonLaborName.set(item.id, item.description_ar)
    } catch (error) {
      nonLaborByContract.set(contract.id, { error: errorSummary(error) })
    }
  }
  // Fresh audit runs use the same compute function as payment runs without finalising payroll.
  const payroll: unknown[] = []
  const employeeIds = new Set<string>()
  const siteName = new Map((sites.rows ?? []).map((site: any) => [site.id, site.name_ar]))
  const departmentKey = (d: any) => `${siteClientName.get(d.site_id) ?? ''}|${siteName.get(d.site_id) ?? ''}|${d.name_ar}|${d.opened_on ?? ''}`
  const orderedDepartments = [...(departments.rows ?? [])].sort((a: any, b: any) => departmentKey(a).localeCompare(departmentKey(b)))
  for (const department of orderedDepartments) {
    const period = '2026-08'
    try {
      const started = await post('payroll/runs', { department_id: department.id, year_month: period, version_kind: 'audit' })
      let runResult: any
      // Wait for a terminal state: a run still computing when the next one starts races on classification.
      for (let attempt = 0; ; attempt++) {
        runResult = await get(`payroll/runs/${started.run_id}`)
        if (runResult.run?.status !== 'queued' && runResult.run?.status !== 'running') break
        if (attempt > 1800) throw new Error(`payroll run ${started.run_id} still ${runResult.run?.status} after 30 min`)
        await new Promise((done) => setTimeout(done, 1000))
      }
      if (runResult.run?.status === 'failed') throw new Error(JSON.stringify(runResult.halts ?? runResult))
      const slips = await getAll(`payroll/runs/${started.run_id}/payslips`)
      const shapedSlips: unknown[] = []
      for (const slip of slips.rows ?? []) {
        employeeIds.add(slip.person_id)
        const detail = await get(`payslips/${slip.id}`)
        shapedSlips.push({
          employee: slip.master_job_number,
          contract: {
            client: siteClientName.get(slip.site_id) ?? slip.site_name_ar,
            start_date: slip.start_date,
          },
          payslip: {
            gross: detail.payslip?.gross,
            deductions: detail.payslip?.deductions,
            net: detail.payslip?.net,
            status: detail.payslip?.status,
            lines: (detail.lines ?? []).map((line: any) => ({
              kind: line.line_type,
              leave_type: leaveTypeName.get(line.leave_type_id) ?? null,
              hour_class: line.hour_class,
              quantity: line.quantity,
              quantity_seconds: line.quantity_seconds,
              rate: line.unit_rate,
              amount: line.amount,
              payable: line.payable,
              source_status: line.source_status,
            })).sort((a: any, b: any) => JSON.stringify(a).localeCompare(JSON.stringify(b))),
          },
        })
      }
      payroll.push({ period, department: `${siteName.get(department.site_id) ?? "?"} / ${department.name_ar} / ${department.opened_on ?? ""}`, run: scrub(runResult), payslips: shapedSlips.sort((a: any, b: any) => `${a.employee}:${a.contract.client}:${a.contract.start_date}`.localeCompare(`${b.employee}:${b.contract.client}:${b.contract.start_date}`)) })
    } catch (error) { payroll.push({ period, department: `${siteName.get(department.site_id) ?? "?"} / ${department.name_ar} / ${department.opened_on ?? ""}`, error: errorSummary(error) }) }
  }
  data.payroll = payroll

  // Billing run POST recomputes the contract/month snapshot; lines are read with B-1's route.
  const billing: unknown[] = []
  const orderedContracts = [...(contracts.rows ?? [])].sort((a: any, b: any) => `${clientName.get(a.client_id)}|${a.valid_from}`.localeCompare(`${clientName.get(b.client_id)}|${b.valid_from}`))
  for (const contract of orderedContracts) {
    for (const period of ['2026-08']) {
      try {
        const started = await post('billing/runs', { scope: { commercial_contract_id: contract.id }, period })
        let runResult: any
        for (let attempt = 0; ; attempt++) {
          runResult = await get(`billing/runs/${started.run_id}`)
          if (runResult.status !== 'queued' && runResult.status !== 'running') break
          if (attempt > 1800) throw new Error(`billing run ${started.run_id} still ${runResult.status} after 30 min`)
          await new Promise((done) => setTimeout(done, 1000))
        }
        const lines = await getAll(`billing/lines?contract=${contract.id}&period=${period}`)
        billing.push({
          contract: clientName.get(contract.client_id) ?? 'unknown client',
          valid_from: contract.valid_from,
          period,
          run: scrub(runResult),
          lines: {
            total_row_count: lines.total_row_count,
            totals: scrub(lines.totals),
            rows: (lines.rows ?? []).map((line: any) => ({
              title: line.billing_title_id ? titleName.get(line.billing_title_id) ?? null : null,
              grade: line.grade_id ? gradeLetter.get(line.grade_id) ?? null : null,
              non_labor_item: line.non_labor_item_id ? nonLaborName.get(line.non_labor_item_id) ?? null : null,
              person: line.person_name_ar,
              source_kind: line.source_kind,
              entry_date: line.entry_date,
              period: line.period_of_work,
              hour_class: line.hour_class,
              quantity: line.quantity,
              quantity_seconds: line.quantity_seconds,
              rate: line.unit_rate,
              amount: line.amount,
              billable: line.billable,
              hold_reason: line.hold_reason,
              status: line.status,
              rate_source: line.rate_source,
              uom: line.uom,
            })).sort((a: any, b: any) => JSON.stringify(a).localeCompare(JSON.stringify(b))),
          },
        })
      } catch (error) { billing.push({ contract: clientName.get(contract.client_id) ?? 'unknown client', valid_from: contract.valid_from, period, error: errorSummary(error) }) }
    }
  }
  data.billing = billing
  data.contracts = (contracts.rows ?? []).map((contract: any) => ({
    client: clientName.get(contract.client_id) ?? null,
    valid_from: contract.valid_from,
    valid_to: contract.valid_to,
    status: contract.status,
    billing_invoice_basis: contract.billing_invoice_basis,
    billing_class_multipliers: contract.billing_class_multipliers,
  })).sort((a: any, b: any) => `${a.client}:${a.valid_from}`.localeCompare(`${b.client}:${b.valid_from}`))
  const contractTimeline: unknown[] = []
  for (const contract of contracts.rows ?? []) {
    const versions = await getAll(`commercial-contracts/${contract.id}/versions`)
    contractTimeline.push({
      client: clientName.get(contract.client_id) ?? null,
      versions: (versions.rows ?? []).map((version: any) => ({
        contract_number: version.contract_number ?? version.code ?? version.valid_from,
        valid_from: version.valid_from,
        valid_to: version.valid_to,
      })).sort((a: any, b: any) => a.valid_from.localeCompare(b.valid_from)),
    })
  }
  data.contractTimeline = contractTimeline
  const templateRows = templates.rows ?? []
  const templateById = new Map(templateRows.map((template: any) => [template.id, template]))
  const templateSeries = (template: any) => template.series_id ?? template.code ?? template.id
  data.invoiceTemplates = templateRows.map((template: any) => ({ name: template.name_ar, valid_from: template.valid_from, valid_to: template.valid_to, layout: template.layout })).sort((a: any, b: any) => `${a.name}:${a.valid_from}`.localeCompare(`${b.name}:${b.valid_from}`))
  data.chosenInvoiceTemplates = (contracts.rows ?? []).map((contract: any) => ({
    client: clientName.get(contract.client_id) ?? null,
    contract_valid_from: contract.valid_from,
    period: '2026-08',
    chosen: (() => {
      const pointer = templateById.get(contract.invoice_template_id)
      if (!pointer) return null
      const firstDay = '2026-08-01'
      const inForce = templateRows.filter((item: any) => templateSeries(item) === templateSeries(pointer)
        && item.valid_from <= firstDay && (item.valid_to === null || item.valid_to > firstDay))
        .toSorted((a: any, b: any) => b.valid_from.localeCompare(a.valid_from))[0]
      const selected = inForce ?? pointer
      return { name: selected.name_ar, valid_from: selected.valid_from, layout: selected.layout }
    })(),
  })).sort((a: any, b: any) => `${a.client}:${a.contract_valid_from}`.localeCompare(`${b.client}:${b.contract_valid_from}`))
  const priceLists: any[] = []
  const priceListVersions: any[] = []
  const rateMatrices: unknown[] = []
  for (const contract of contracts.rows ?? []) {
    const lists = await getAll(`price-lists?contract=${contract.id}`)
    for (const list of lists.rows ?? []) {
      priceLists.push({ client: clientName.get(contract.client_id) ?? null, contract_valid_from: contract.valid_from, name: list.name_ar, valid_from: list.valid_from, valid_to: list.valid_to })
      priceListVersions.push(list)
      const items = await getAll(`price-lists/${list.id}/items`)
      rateMatrices.push({
        client: clientName.get(contract.client_id) ?? null,
        contract_valid_from: contract.valid_from,
        list_name: list.name_ar,
        list_valid_from: list.valid_from,
        items: {
          total_row_count: items.total_row_count,
          rows: (items.rows ?? []).map((item: any) => ({
            title: titleName.get(item.billing_title_id) ?? null,
            grade: gradeLetter.get(item.grade_id) ?? null,
            employee: employeeNumber.get(item.person_id) ?? null,
            hour_class: item.hour_class,
            rate: item.unit_rate,
            uom: item.uom,
          })).sort((a: any, b: any) => `${a.title}:${a.grade}:${a.employee}:${a.hour_class}`.localeCompare(`${b.title}:${b.grade}:${b.employee}:${b.hour_class}`)),
        },
      })
    }
  }
  data.rateMatrices = rateMatrices
  const priceListById = new Map(priceListVersions.map((list: any) => [list.id, list]))
  data.chosenPriceLists = (contracts.rows ?? []).map((contract: any) => {
    const pointer = priceListById.get(contract.price_list_id)
    if (!pointer) return { client: clientName.get(contract.client_id) ?? null, contract_valid_from: contract.valid_from, period: '2026-08', chosen: null }
    const token = (list: any) => list.series_id ?? list.code ?? list.id
    const selected = priceListVersions.filter((list: any) => list.commercial_contract_id === contract.id
      && token(list) === token(pointer) && list.valid_from <= '2026-08-01'
      && (list.valid_to === null || list.valid_to > '2026-08-01'))
      .toSorted((a: any, b: any) => b.valid_from.localeCompare(a.valid_from))[0] ?? pointer
    return { client: clientName.get(contract.client_id) ?? null, contract_valid_from: contract.valid_from, period: '2026-08', chosen: { name: selected.name_ar, valid_from: selected.valid_from } }
  }).sort((a: any, b: any) => `${a.client}:${a.contract_valid_from}`.localeCompare(`${b.client}:${b.contract_valid_from}`))
  data.nonLaborItems = []
  for (const contract of contracts.rows ?? []) {
    const dataForContract = nonLaborByContract.get(contract.id)
    ;(data.nonLaborItems as unknown[]).push({
      client: clientName.get(contract.client_id) ?? null,
      contract_valid_from: contract.valid_from,
      items: dataForContract?.rows ? scrub(dataForContract) : dataForContract,
      in_force_2026_08: (dataForContract?.rows ?? []).filter((item: any) => item.valid_from <= '2026-08-01' && (item.valid_to === null || item.valid_to > '2026-08-01')).map((item: any) => ({ description: item.description_ar, valid_from: item.valid_from, valid_to: item.valid_to, quantity: item.unit_rate, uom: item.uom })).sort((a: any, b: any) => a.description.localeCompare(b.description)),
    })
  }
  data.departments = (departments.rows ?? []).map((department: any) => ({
    name: department.name_ar,
    site: (sites.rows ?? []).find((site: any) => site.id === department.site_id)?.name_ar ?? null,
    opened_on: department.opened_on,
    closed_on: department.closed_on,
  })).sort((a: any, b: any) => `${a.site}:${a.name}:${a.opened_on}`.localeCompare(`${b.site}:${b.name}:${b.opened_on}`))
  data.leaveTypes = [...(leaveTypes.rows ?? [])].sort((a: any, b: any) => String(a.name_ar).localeCompare(String(b.name_ar))).map((type: any) => ({ name: type.name_ar, annual_entitlement_days: type.annual_entitlement_days, accrual_rule: type.accrual_rule, counts_toward_rest_week: type.counts_toward_rest_week, tiers: type.tiers }))
  const balances: unknown[] = []
  for (const asOf of ['2026-06-30', '2026-07-31', '2026-08-31']) {
    const rows: unknown[] = []
    const errors: unknown[] = []
    for (const personId of employeeIds) {
      try {
        const response = await getAll(`leave-balances?person=${personId}&as_of=${asOf}`)
        for (const row of response.rows ?? []) rows.push({ employee: employeeNumber.get(row.person_id) ?? null, leave_type: leaveTypeName.get(row.leave_type_id) ?? null, as_of: row.as_of, opening_days: row.opening_days, accrued: row.accrued, taken: row.taken, adjusted: row.adjusted, available: row.available, contract_year_anchor: row.contract_year_anchor })
      } catch (error) { errors.push(errorSummary(error)) }
    }
    balances.push({ asOf, total_row_count: rows.length, rows: rows.sort((a: any, b: any) => `${a.employee}:${a.leave_type}:${a.as_of}`.localeCompare(`${b.employee}:${b.leave_type}:${b.as_of}`)), errors })
  }
  data.leaveBalances = balances
  const ruleSets = await getAll('rule-sets?kind=system')
  const systemRule = (ruleSets.rows ?? []).find((row: any) => row.status === 'active' && row.completeness_report_id)
  data.completeness = systemRule?.completeness_report_id
    ? await get(`completeness-reports/${systemRule.completeness_report_id}`).then((report) => ({ cohort_count: report.cohort_count, error_count: report.error_count, warning_count: report.warning_count })).catch((error) => ({ gap: errorSummary(error) }))
    : { gap: 'no active system completeness report exposed' }
  const overrideRows = await getAll('overrides').catch((error) => ({ gap: errorSummary(error), rows: [] }))
  data.overrides = 'gap' in overrideRows ? overrideRows : (() => {
    const counts = new Map<string, number>()
    for (const row of overrideRows.rows ?? []) {
      const kind = row.decision ?? row.kind ?? row.subject_ref?.decision ?? row.subject_ref?.kind ?? 'unspecified'
      const key = `${kind}:${row.status ?? 'unspecified'}`
      counts.set(key, (counts.get(key) ?? 0) + 1)
    }
    return [...counts.entries()].map(([key, count]) => ({ kind_and_status: key, count })).sort((a, b) => a.kind_and_status.localeCompare(b.kind_and_status))
  })()
  const tags = await getAll('tags')
  data.tagMemberships = (tags.rows ?? []).map((tag: any) => ({ name: tag.name_ar, people: tag.person_tag_count, contracts: tag.contract_tag_count })).sort((a: any, b: any) => a.name.localeCompare(b.name))
  data.priceLists = scrub(priceLists)
  data.capture = { periods: ['2026-06', '2026-07', '2026-08'], contractRecords: contracts.rows?.length ?? 0, departmentRecords: departments.rows?.length ?? 0 }
  await writeFile(resolve(out, 'capture.json'), json(data))
  console.log(`wrote ${resolve(out, 'capture.json')}`)
}

function stable(value: any): string {
  if (Array.isArray(value)) return `[${value.map(stable).join(',')}]`
  if (!value || typeof value !== 'object') return JSON.stringify(value)
  return `{${Object.keys(value).sort().map((key) => `${JSON.stringify(key)}:${stable(value[key])}`).join(',')}}`
}

async function diff(dirA: string, dirB: string, focus?: string): Promise<void> {
  const a = JSON.parse(await readFile(resolve(dirA, 'capture.json'), 'utf8'))
  const b = JSON.parse(await readFile(resolve(dirB, 'capture.json'), 'utf8'))
  const expected = JSON.parse(await readFile(resolve(dirname(fileURLToPath(import.meta.url)), 'expected-diffs.json'), 'utf8')) as Array<{ path: string; reason: string }>
  const differences: Array<{ path: string; before: unknown; after: unknown }> = []
  const walk = (left: any, right: any, path: string) => {
    if (stable(left) === stable(right)) return
    if (Array.isArray(left) && Array.isArray(right)) {
      const keyOf = (item: any, index: number): string => {
        if (item && typeof item === 'object') {
          if (item.employee !== undefined && item.leave_type) return `employee=${item.employee}|leave=${item.leave_type}|date=${item.as_of ?? ''}`
          if (item.employee !== undefined && item.contract) return `employee=${item.employee}|client=${item.contract.client}|start=${item.contract.start_date}`
          if (item.contract_number !== undefined && item.valid_from) return `contract=${item.contract_number}|from=${item.valid_from}`
          if (item.client !== undefined && item.valid_from) return `client=${item.client}|from=${item.valid_from}`
          if (item.client !== undefined && item.contract_valid_from && item.list_name && item.list_valid_from) return `client=${item.client}|contract_from=${item.contract_valid_from}|list=${item.list_name}|list_from=${item.list_valid_from}`
          if (item.master_job_number !== undefined && item.reason) return `employee=${item.master_job_number}|reason=${item.reason}`
          if (item.kind !== undefined) return `kind=${item.kind}|leave=${item.leave_type ?? ''}|class=${item.hour_class ?? ''}`
          if (item.contract && item.period) return `client=${item.contract}|start=${item.valid_from ?? ''}|period=${item.period}`
          if (item.department && item.period) return `department=${item.department}|period=${item.period}`
          if (item.title !== undefined || item.non_labor_item !== undefined) return `line=${item.person ?? ''}|${item.title ?? ''}|${item.grade ?? ''}|${item.non_labor_item ?? ''}|${item.entry_date ?? ''}|${item.period ?? ''}|${item.hour_class ?? ''}|${item.source_kind ?? ''}`
          if (item.name && item.valid_from) return `name=${item.name}|from=${item.valid_from}`
          if (item.name && item.site) return `site=${item.site}|name=${item.name}|from=${item.opened_on ?? ''}`
          if (item.name && (item.people !== undefined || item.contracts !== undefined)) return `name=${item.name}`
          if (item.asOf) return `as_of=${item.asOf}`
        }
        return `row=${index}:${stable(item)}`
      }
      const indexed = (values: any[]) => {
        const result = new Map<string, any>()
        const counts = new Map<string, number>()
        values.forEach((item, index) => {
          const identity = keyOf(item, index)
          const occurrence = counts.get(identity) ?? 0
          counts.set(identity, occurrence + 1)
          result.set(`${identity}${occurrence ? `#${occurrence + 1}` : ''}`, item)
        })
        return result
      }
      const leftItems = indexed(left)
      const rightItems = indexed(right)
      for (const key of [...new Set([...leftItems.keys(), ...rightItems.keys()])].sort()) walk(leftItems.get(key), rightItems.get(key), `${path}[${key}]`)
      return
    }
    if (left && right && typeof left === 'object' && typeof right === 'object' && !Array.isArray(left) && !Array.isArray(right)) {
      for (const key of [...new Set([...Object.keys(left), ...Object.keys(right)])].sort()) walk(left[key], right[key], path ? `${path}.${key}` : key)
    } else differences.push({ path, before: left, after: right })
  }
  walk(a, b, '')
  const focused = focus ? differences.filter((difference) => difference.path.startsWith(focus)) : differences
  const unexpected = focused.filter((difference) => !expected.some((entry) => difference.path.startsWith(entry.path)))
  const areas = new Map<string, number>()
  for (const difference of focused) areas.set(difference.path.split('.')[0] ?? 'root', (areas.get(difference.path.split('.')[0] ?? 'root') ?? 0) + 1)
  console.log(`differences=${focused.length}${focus ? ` focused=${focus}` : ''}, expected=${focused.length - unexpected.length}, unexpected=${unexpected.length}`)
  for (const [area, count] of areas) console.log(`${area}: ${count}`)
  for (const difference of unexpected) console.log(json(difference).trim())
  if (unexpected.length) process.exitCode = 1
}

const [command, ...args] = process.argv.slice(2)
if (command === 'build-base') await buildBase()
else if (command === 'clone') await clone(args[0] ?? '')
else if (command === 'capture') await capture(args)
else if (command === 'diff') await diff(args[0] ?? '', args[1] ?? '', args[2] === '--focus' ? args[3] : undefined)
else throw new Error('usage: tsx index.ts build-base | clone <tajwal_eq_name> | capture --db <name> --api <url> --out <dir> | diff <dirA> <dirB>')
