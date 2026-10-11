import { execFileSync } from 'node:child_process'
import { mkdirSync, writeFileSync } from 'node:fs'
import { createContext, closeContext, launchBrowser } from '/Users/montaser/projects/corex-customers/tajwal-qa-work/wt-phos/tools/e2e/browser.js'
import { loadConfig } from '/Users/montaser/projects/corex-customers/tajwal-qa-work/wt-phos/tools/e2e/config.js'
import { loginAs } from '/Users/montaser/projects/corex-customers/tajwal-qa-work/wt-phos/tools/e2e/auth.js'
import { e3 } from '/Users/montaser/projects/corex-customers/tajwal-qa-work/wt-phos/tools/e2e/actions/index.js'

const runDir = '/Users/montaser/projects/corex-customers/tajwal/qa/coverage/2026-07/phosphate/runs/2026-10-04-run-01'
const inventory = '/Users/montaser/projects/corex-customers/tajwal/docs/self-learning/cohorts/phosphate-2026-07/inventory.yaml'
const config = loadConfig()
if (config.expectedDb !== 'tajwal_qa_phosphate') throw new Error('Daily-rate correction refuses a non-Phosphate QA database.')
const ruby = `require 'json';require 'yaml';c=JSON.parse(File.read(ARGV[0]));e=YAML.load_file(ARGV[1])['employees'];puts JSON.generate(c['employees'].select{|x|%w[E05 E12 E16 E27 E37 E40].include?(x['alias'])}.to_h{|x|y=e.find{|r|r['row']==x['salary_row']||r['dowam_sheet_row']==x['salary_row']};[x['alias'],y&&y['name']]})`
const nameByAlias = JSON.parse(execFileSync('ruby', ['-e', ruby, `${runDir}/calc/ui-cohort.json`, inventory], { encoding: 'utf8' })) as Record<string, string>
const targets = [
  { alias: 'E05', salary: 1170, requiredHours: 228 },
  { alias: 'E12', salary: 758, requiredHours: 324 },
  { alias: 'E16', salary: 450, requiredHours: 324 },
  { alias: 'E27', salary: 795, requiredHours: 324 },
  { alias: 'E37', salary: 872.5, requiredHours: 264 },
  { alias: 'E40', salary: 1131, requiredHours: 248 },
]
const outcomes: Array<Record<string, unknown>> = []
const persist = () => {
  mkdirSync(`${runDir}/data`, { recursive: true, mode: 0o700 })
  writeFileSync(`${runDir}/data/daily-rate-corrections.json`, `${JSON.stringify({ screen: 'E-3 contract amendment via shared e3.amendContract action', actorRole: 'hr', divisorHoursPerDay: 8, sourceRule: 'R-DAILY-WAGE-MODEL / expected-table.md', dateConstraint: 'The E-3 service rejects effective_from on or before the predecessor start. Earliest valid correction for these July 1 contracts is July 2; July 1 remains at the predecessor rate.', priorAttempt: { effectiveFrom: '2026-07-01', status: 422, code: 'ValidationFailed' }, outcomes }, null, 2)}\n`, { mode: 0o600 })
}
const browser = await launchBrowser(config)
const context = await createContext(browser, { config, userId: 'U-133' })
try {
  const page = await loginAs(context, 'U-133', config)
  for (const target of targets) {
    const newRate = (target.salary / target.requiredHours * 8).toFixed(4)
    let stage = 'readContracts'
    try {
      const readback = await e3.readContracts(page, { person: nameByAlias[target.alias]!, asOf: '2026-07-15' }, { config })
      const visibleRates = readback.contracts.map((row) => row.rate?.match(/\d+(?:[.,]\d+)?/)?.[0] ?? null)
      if (process.env.PHOS_D6_READ_ONLY === '1') {
        process.stdout.write(`${target.alias} read_only count=${readback.contracts.length} rates=${JSON.stringify(visibleRates)}\n`)
        continue
      }
      if (visibleRates.some((value) => value && Math.abs(Number(value.replaceAll(',', '')) - Number(newRate)) < 0.00011)) {
        outcomes.push({ alias: target.alias, status: 'already_corrected_verified', visibleRates, salary: target.salary.toFixed(4), requiredHours: target.requiredHours, newRate })
        persist()
        process.stdout.write(`${target.alias} already_corrected_verified ${newRate}\n`)
        continue
      }
      if (readback.contracts.length !== 1) throw new Error('Expected one E-3 July contract row for this alias.')
      const contract = readback.contracts[0]!
      const rateToken = contract.rate?.match(/\d+(?:[.,]\d+)?/)?.[0]
      const oldRate = rateToken ? Number(rateToken.replaceAll(',', '')) : Number.NaN
      if (!contract.id || !Number.isFinite(oldRate) || Math.abs(oldRate - target.salary) > 0.01) throw new Error('E-3 register did not show the expected source salary on the يوميات contract.')
      stage = 'amendContract'
      const result = await e3.amendContract(page, {
        person: nameByAlias[target.alias]!, contract: contract.id, newRate,
        effectiveFrom: '2026-07-02', memoDate: '2026-10-05', asOf: '2026-07-15',
        reason: `تصحيح إدخال يوميات لتغطية تموز 2026 من أول تاريخ تعديل مسموح في E-3؛ R-DAILY-WAGE-MODEL: الأجر اليومي = ${target.salary} ÷ ${target.requiredHours} × 8 ساعات. تاريخ 1 تموز هو تاريخ بداية العقد ولا يقبل تعديل E-3 السريان في يوم البداية؛ يلزم العميل تزويد معدل يومي حقيقي.`,
      }, { config })
      const saved = result.status >= 200 && result.status < 300
      stage = 'postAmendReadback'
      const after = saved ? await e3.readContracts(page, { person: nameByAlias[target.alias]!, asOf: '2026-07-15' }, { config }) : null
      const visibleRate = after?.contracts.length === 1 ? after.contracts[0]!.rate?.match(/\d+(?:[.,]\d+)?/)?.[0] : undefined
      const verified = Boolean(saved && visibleRate && Math.abs(Number(visibleRate.replaceAll(',', '')) - Number(newRate)) < 0.00011)
      outcomes.push({ alias: target.alias, status: verified ? 'corrected_verified' : saved ? 'saved_not_verified' : 'refused', httpStatus: result.status, previousRate: oldRate.toFixed(4), salary: target.salary.toFixed(4), requiredHours: target.requiredHours, newRate, effectiveFrom: '2026-07-02', memoDate: '2026-10-05', july01Treatment: 'predecessor_rate_retained', formula: 'salary / required_hours * 8' })
      persist()
      process.stdout.write(`${target.alias} ${verified ? 'corrected_verified' : saved ? 'saved_not_verified' : 'refused'} ${newRate}\n`)
    } catch (error) {
      const typed = error && typeof error === 'object' ? error as { kind?: unknown; status?: unknown; payload?: unknown } : {}
      const message = error instanceof Error
        ? error.message.replaceAll(nameByAlias[target.alias]!, '[PERSON]').replace(/\b[A-Fa-f0-9-]{20,}\b/g, '[ID]').replace(/\s+/g, ' ').slice(0, 200)
        : 'Unknown error.'
      const payload = typed.payload && typeof typed.payload === 'object' ? typed.payload as Record<string, unknown> : {}
      const payloadText = [payload.message, payload.error, payload.code].flatMap((value) => Array.isArray(value) ? value : [value]).filter((value): value is string => typeof value === 'string').join(' | ')
        .replaceAll(nameByAlias[target.alias]!, '[PERSON]').replace(/\b(?:[A-Fa-f0-9-]{20,}|\d{7,})\b/g, '[ID]').replace(/\s+/g, ' ').slice(0, 400)
      outcomes.push({ alias: target.alias, status: 'blocked', stage, reason: typeof typed.kind === 'string' ? typed.kind : error instanceof Error ? error.name : 'UnknownError', ...(typeof typed.status === 'number' ? { httpStatus: typed.status } : {}), message, ...(payloadText ? { apiDetail: payloadText } : {}) })
      persist()
      process.stdout.write(`${target.alias} blocked at=${stage} reason=${typeof typed.kind === 'string' ? typed.kind : error instanceof Error ? error.name : 'UnknownError'} detail=${message}${payloadText ? ` api=${payloadText}` : ''}\n`)
    }
  }
} finally {
  persist()
  await closeContext(context)
  await browser.close()
}
