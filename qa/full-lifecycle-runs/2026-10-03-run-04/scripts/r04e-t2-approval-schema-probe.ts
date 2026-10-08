import { readFile, writeFile } from 'node:fs/promises'
import { dailySheetApprovalResponseSchema } from '/Users/montaser/projects/corex-customers/tajwal-qa-work/wt-r04/packages/contracts/dist/workflow/action.js'
import { loadConfig } from '/Users/montaser/projects/corex-customers/tajwal-qa-work/wt-r04/tools/e2e/config.js'

const config = loadConfig()
if (config.expectedDb !== 'tajwal_qa_e2e_r04e') throw new Error('T-2 schema probe refuses a non-R04e database.')
const artifact = JSON.parse(await readFile(`${config.runDir}/data/r04e-t2-approval-diagnostic.json`, 'utf8')) as {
  observed: Array<{ status: number; url: string; body: unknown }>
}
const responses = artifact.observed.filter((item) => item.status === 200)
if (!responses.length) throw new Error('No captured 200 response for QA Phosphate R04 July 1 was available.')
const results = responses.map((response) => {
  const parsed = dailySheetApprovalResponseSchema.safeParse(response.body)
  return parsed.success
    ? { url: response.url, valid: true, workerCount: parsed.data.worker_count, state: parsed.data.state }
    : { url: response.url, valid: false, issues: parsed.error.issues.map((issue) => ({ code: issue.code, path: issue.path, message: issue.message })) }
})
const result = { database: config.expectedDb, responseCount: results.length, results }
await writeFile(`${config.runDir}/data/r04e-t2-approval-schema-probe.json`, `${JSON.stringify(result, null, 2)}\n`, { mode: 0o600 })
process.stdout.write(`${JSON.stringify(result)}\n`)
