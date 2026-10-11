import { mkdirSync, writeFileSync } from 'node:fs'
import { closeContext, createContext, launchBrowser } from '/Users/montaser/projects/corex-customers/tajwal-qa-work/wt-phos/tools/e2e/browser.js'
import { loadConfig } from '/Users/montaser/projects/corex-customers/tajwal-qa-work/wt-phos/tools/e2e/config.js'
import { loginAs } from '/Users/montaser/projects/corex-customers/tajwal-qa-work/wt-phos/tools/e2e/auth.js'
import { c1, t2, t16 } from '/Users/montaser/projects/corex-customers/tajwal-qa-work/wt-phos/tools/e2e/actions/index.js'
const runDir = '/Users/montaser/projects/corex-customers/tajwal/qa/coverage/2026-07/phosphate/runs/2026-10-04-run-01'
const config = loadConfig()
if (config.expectedDb !== 'tajwal_qa_phosphate') throw new Error('July daily-sheet run refuses non-Phosphate QA DB.')
const site = 'الفوسفات — الشيدية'
const department = 'الفوسفات'
const client = 'شركة مناجم الفوسفات الأردنية'
const actors = ['U-121', 'U-112', 'U-133', 'qa-phos-client-rep']
const originalPassword = process.env.SEED_DEFAULT_PASSWORD ?? ''
if (!originalPassword) throw new Error('QA seeded-account password is unavailable.')
const browser = await launchBrowser(config)
const contexts = await Promise.all(actors.map((userId) => createContext(browser, { config, userId })))
const pages: Array<Awaited<ReturnType<typeof loginAs>>> = []
const output: Array<Record<string, unknown>> = []
function failure(error: unknown) {
  let current: unknown = error
  for (let depth = 0; depth < 6 && current instanceof Error; depth += 1) {
    const kind = 'kind' in current && typeof (current as { kind?: unknown }).kind === 'string' ? String((current as { kind: string }).kind) : current.name
    const status = 'status' in current && typeof (current as { status?: unknown }).status === 'number' ? Number((current as { status: number }).status) : undefined
    if (kind !== 'Error') return { errorKind: kind, ...(status ? { httpStatus: status } : {}) }
    current = current.cause
  }
  return { errorKind: error instanceof Error ? error.name : 'UnknownError' }
}
function save() {
  mkdirSync(`${runDir}/data`, { recursive: true })
  writeFileSync(`${runDir}/data/daily-sheets-july.json`, `${JSON.stringify({ clientCode: 'PHOSPHATE', siteCode: 'PH-001', departmentCode: 'PHOSPHATE', dates: output }, null, 2)}\n`, { mode: 0o600 })
}
async function runStage(date: string, row: Record<string, unknown>, name: string, action: () => Promise<unknown>) {
  try {
    const result = await action()
    const code = typeof (result as { status?: unknown })?.status === 'number' ? Number((result as { status: number }).status) : null
    row[name] = code === null ? 'done' : code >= 200 && code < 300 ? 'done' : 'refused'
    if (code !== null) row[`${name}HttpStatus`] = code
    save()
    return result
  } catch (error) {
    row[name] = 'blocked'
    Object.assign(row, { [`${name}Failure`]: failure(error) })
    save()
    return null
  }
}
try {
  for (let index = 0; index < contexts.length; index += 1) {
    process.env.SEED_DEFAULT_PASSWORD = index === 3 ? `${originalPassword}A18-QA!2026` : originalPassword
    pages.push(await loginAs(contexts[index]!, actors[index]!, config, index === 3 ? 'external' : 'staff'))
  }
  process.env.SEED_DEFAULT_PASSWORD = originalPassword
  for (let day = 2; day <= 31; day += 1) {
    const date = `2026-07-${String(day).padStart(2, '0')}`
    const key = { date, site, department }
    const entry: Record<string, unknown> = { date }
    output.push(entry)
    const materialised = await runStage(date, entry, 't2Materialise', () => t2.materialiseDailySheetFromT2(pages[0]!, key, { config }))
    if (materialised) {
      const submitted = await runStage(date, entry, 't2SignSend', () => t2.signAndSend(pages[0]!, { ...key, route: ['رئيس القسم'] }, { config }))
      if (submitted) {
        const departmentApproval = await runStage(date, entry, 't16DepartmentHead', () => t16.approve(pages[1]!, { date, department, client, route: ['الموارد البشرية'] }, { config }))
        if (departmentApproval) {
          const hrApproval = await runStage(date, entry, 't16Hr', () => t16.approve(pages[2]!, { date, department, client, route: ['ممثل العميل'] }, { config }))
          if (hrApproval) await runStage(date, entry, 'c1External', () => c1.approveSheet(pages[3]!, { date, department, route: 'final' }, { config }))
        }
      }
    }
    save()
    process.stdout.write(`${JSON.stringify(entry)}\n`)
  }
  const completed = output.filter((entry) => entry.c1External === 'done').length
  const blocked = output.filter((entry) => entry.c1External !== 'done').map((entry) => ({ date: entry.date, lastStatus: Object.entries(entry).filter(([key]) => !key.endsWith('Failure') && !key.endsWith('HttpStatus')).at(-1)?.[1] }))
  process.stdout.write(`${JSON.stringify({ completed, attempted: output.length, blocked })}\n`)
} finally {
  process.env.SEED_DEFAULT_PASSWORD = originalPassword
  for (const context of contexts) await closeContext(context)
  await browser.close()
}
