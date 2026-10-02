import { mkdir, writeFile } from 'node:fs/promises'
import path from 'node:path'
import { closeContext, createContext, launchBrowser } from '/Users/montaser/projects/corex-customers/tajwal-qa-work/wt-r03/tools/e2e/browser.js'
import { loadConfig } from '/Users/montaser/projects/corex-customers/tajwal-qa-work/wt-r03/tools/e2e/config.js'
import { loginAs } from '/Users/montaser/projects/corex-customers/tajwal-qa-work/wt-r03/tools/e2e/auth.js'
import { a11, a9 } from '/Users/montaser/projects/corex-customers/tajwal-qa-work/wt-r03/tools/e2e/actions/index.js'

const runDir = '/Users/montaser/projects/corex-customers/tajwal/qa/full-lifecycle-runs/2026-09-30-run-03'
const privateDir = '/Users/montaser/projects/corex-customers/tajwal-qa-work/private-r03'
const config = loadConfig()
const authConfig = { ...config, runDir: privateDir }
const evidenceConfig = { ...config, runDir }
const browser = await launchBrowser(config)
const context = await createContext(browser, { config: authConfig, userId: 'U-104' })
const out: Record<string, unknown> = { actor: 'U-104', screen: 'A-11/A-9', startedAt: new Date().toISOString() }
try {
  const page = await loginAs(context, 'U-104', authConfig)
  const profiles = await a11.readProfiles(page, { config: evidenceConfig })
  out.profiles = profiles
  const target = profiles.find((profile) => /PHOSPHATE/i.test(profile.text))
  if (!target) throw new Error('No PHOSPHATE profile row is visible in A-11.')
  try {
    const clone = await a11.cloneProfile(page, { profile: target.code, name: 'QA-R03-PHOSPHATE-SHIFTS', note: 'Run 03 July attendance lifecycle' }, { config: evidenceConfig, evidence: 'full', evidenceKey: 'B-A11-profile-clone' })
    out.clone = clone
  } catch (error) {
    out.cloneError = { name: (error as Error).name, message: (error as Error).message, kind: (error as { kind?: string }).kind, status: (error as { status?: number }).status }
  }
  const rules = await a9.readRuleSets(page, {}, { config: evidenceConfig })
  out.ruleSets = rules
  await mkdir(path.join(runDir, 'data'), { recursive: true })
  await writeFile(path.join(runDir, 'data', 'ui-rule-gate.json'), `${JSON.stringify(out, null, 2)}\n`)
  process.stdout.write(`${JSON.stringify(out, null, 2)}\n`)
} finally {
  await closeContext(context)
  await browser.close()
}
