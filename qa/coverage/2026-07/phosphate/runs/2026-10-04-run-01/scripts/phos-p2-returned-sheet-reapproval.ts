import { mkdirSync, writeFileSync } from 'node:fs'
import { closeContext, createContext, launchBrowser } from '/Users/montaser/projects/corex-customers/tajwal-qa-work/wt-phos/tools/e2e/browser.js'
import { loadConfig } from '/Users/montaser/projects/corex-customers/tajwal-qa-work/wt-phos/tools/e2e/config.js'
import { loginAs } from '/Users/montaser/projects/corex-customers/tajwal-qa-work/wt-phos/tools/e2e/auth.js'
import { c1, t2, t16 } from '/Users/montaser/projects/corex-customers/tajwal-qa-work/wt-phos/tools/e2e/actions/index.js'

const runDir = '/Users/montaser/projects/corex-customers/tajwal/qa/coverage/2026-07/phosphate/runs/2026-10-04-run-01'
const config = loadConfig()
if (config.expectedDb !== 'tajwal_qa_phosphate') throw new Error('P-2 returned-sheet recovery refuses a non-Phosphate QA database.')
const sheetDates = ['2026-07-05', '2026-07-14', '2026-07-15', '2026-07-16', '2026-07-18', '2026-07-19', '2026-07-30']
const department = 'الفوسفات'
const site = 'الفوسفات — الشيدية'
const client = 'شركة مناجم الفوسفات الأردنية'
const originalPassword = process.env.SEED_DEFAULT_PASSWORD ?? ''
if (!originalPassword) throw new Error('QA seeded-account password is unavailable.')
const browser = await launchBrowser(config)
const contexts = await Promise.all([
  createContext(browser, { config, userId: 'U-121' }),
  createContext(browser, { config, userId: 'U-112' }),
  createContext(browser, { config, userId: 'U-133' }),
  createContext(browser, { config, userId: 'qa-phos-client-rep' }),
])
const pages: Array<Awaited<ReturnType<typeof loginAs>>> = []
const sheets: Array<Record<string, unknown>> = []

function failure(error: unknown) {
  const candidate = error as { name?: unknown; kind?: unknown; status?: unknown }
  return {
    errorKind: typeof candidate.kind === 'string' ? candidate.kind : typeof candidate.name === 'string' ? candidate.name : 'UnknownError',
    ...(typeof candidate.status === 'number' ? { httpStatus: candidate.status } : {}),
  }
}

function save() {
  mkdirSync(`${runDir}/data`, { recursive: true, mode: 0o700 })
  writeFileSync(`${runDir}/data/p2-returned-sheet-reapproval.json`, `${JSON.stringify({
    screen: 'T-2 → T-16 → C-1',
    departmentCode: 'PHOSPHATE',
    sheets,
    source: 'Seven department/day sheets listed as returned by the guarded P-2 UI blocker; re-submitted and re-approved only through shared screen actions.',
  }, null, 2)}\n`, { mode: 0o600 })
}

async function stage(result: Record<string, unknown>, name: string, action: () => Promise<unknown>): Promise<boolean> {
  try {
    const response = await action() as { status?: unknown }
    const status = typeof response.status === 'number' ? response.status : null
    result[name] = status !== null && status >= 200 && status < 300 ? { status: 'done', httpStatus: status } : { status: 'refused', httpStatus: status }
    save()
    return status !== null && status >= 200 && status < 300
  } catch (error) {
    result[name] = { status: 'blocked', ...failure(error) }
    save()
    return false
  }
}

try {
  for (let index = 0; index < contexts.length; index += 1) {
    process.env.SEED_DEFAULT_PASSWORD = index === 3 ? `${originalPassword}A18-QA!2026` : originalPassword
    pages.push(await loginAs(contexts[index]!, ['U-121', 'U-112', 'U-133', 'qa-phos-client-rep'][index]!, config, index === 3 ? 'external' : 'staff'))
  }
  process.env.SEED_DEFAULT_PASSWORD = originalPassword

  for (const date of sheetDates) {
    const key = { date, department, site }
    const approvalKey = { date, department, site, client }
    const result: Record<string, unknown> = { date, departmentCode: 'PHOSPHATE', status: 'in_progress' }
    sheets.push(result)
    const prepared = await stage(result, 'siteSupervisorResubmission', () => t2.resubmit(pages[0]!, { ...key, route: ['رئيس القسم'] }, { config }))
    if (prepared) {
      const head = await stage(result, 'departmentHeadApproval', () => t16.approve(pages[1]!, { ...approvalKey, route: ['الموارد البشرية'] }, { config }))
      if (head) {
        const hr = await stage(result, 'hrApproval', () => t16.approve(pages[2]!, { ...approvalKey, route: ['ممثل العميل'] }, { config }))
        if (hr) await stage(result, 'clientRepresentativeApproval', () => c1.approveSheet(pages[3]!, { date, department, route: 'final' }, { config }))
      }
    }
    const stageValues = ['siteSupervisorResubmission', 'departmentHeadApproval', 'hrApproval', 'clientRepresentativeApproval'].map((name) => result[name] as { status?: string } | undefined)
    result.status = stageValues.every((value) => value?.status === 'done') ? 'done' : 'partial'
    save()
    process.stdout.write(`${JSON.stringify({ date, status: result.status, stages: Object.fromEntries(Object.entries(result).filter(([name]) => name !== 'date' && name !== 'status' && name !== 'departmentCode')) })}\n`)
  }
} finally {
  process.env.SEED_DEFAULT_PASSWORD = originalPassword
  save()
  for (const context of contexts) await closeContext(context)
  await browser.close()
}
