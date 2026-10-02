import { writeFileSync } from 'node:fs'
import { closeContext, createContext, launchBrowser, loadConfig, loginAs, readonlyQuery } from '/Users/montaser/projects/corex-customers/tajwal-qa-work/wt-qp1int/tools/e2e/index.ts'

export const config = loadConfig()
if (config.expectedDb !== 'tajwal_qa_qp1rt2_att' || config.apiPort !== 3832 || config.appPort !== 5006 ||
  config.worktree !== '/Users/montaser/projects/corex-customers/tajwal-qa-work/wt-qp1int') {
  throw new Error('This retest requires the named clone, stack and build worktree')
}
export function read(name: string, sql: string) {
  const result = readonlyQuery(sql, { name, config })
  return JSON.parse(result.result)
}
export function save(name: string, value: unknown) {
  writeFileSync(`${config.runDir}/data/${name}.json`, JSON.stringify(value, null, 2)+'\n', {mode:0o600})
}
export async function actor(userId: string) {
  const browser = await launchBrowser(config)
  const context = await createContext(browser, {config, userId})
  const page = await loginAs(context, userId, config)
  return {page, async close() { await closeContext(context); await browser.close() }}
}
