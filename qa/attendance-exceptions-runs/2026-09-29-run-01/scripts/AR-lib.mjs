import fs from 'node:fs'
import path from 'node:path'
import { spawnSync } from 'node:child_process'
import {
  assertGuardedDatabase,
  ammanTimestamp,
  closeContext,
  createContext,
  launchBrowser,
  loadConfig,
  loginAs,
  ProductError,
  readonlyQuery,
  step,
} from '/Users/montaser/projects/corex-customers/tajwal-qa-work/wt-qp1/tools/e2e/dist/index.js'

export const RUN = '/Users/montaser/projects/corex-customers/tajwal/qa/attendance-exceptions-runs/2026-09-29-run-01'
export const PART1 = `${RUN}/part1-amend-retest`
export const PRIVATE = '/Users/montaser/projects/corex-customers/tajwal-qa-work/private-qp1'
export const WORKTREE = '/Users/montaser/projects/corex-customers/tajwal-qa-work/wt-qp1'
export const config = loadConfig()
assertGuardedDatabase(config)

fs.mkdirSync(`${RUN}/data`, { recursive: true, mode: 0o700 })
fs.mkdirSync(`${RUN}/scripts`, { recursive: true, mode: 0o700 })
fs.mkdirSync(`${RUN}/screenshots`, { recursive: true, mode: 0o700 })
fs.mkdirSync(`${RUN}/traces`, { recursive: true, mode: 0o700 })
fs.mkdirSync(`${PART1}/screenshots`, { recursive: true, mode: 0o700 })
fs.mkdirSync(`${PART1}/traces`, { recursive: true, mode: 0o700 })
fs.mkdirSync(`${PART1}/auth`, { recursive: true, mode: 0o700 })
fs.mkdirSync(`${PART1}/sql`, { recursive: true, mode: 0o700 })
config.runDir = PART1

const JOURNEY = `${PART1}/journey-log.md`
if (!fs.existsSync(JOURNEY)) fs.writeFileSync(JOURNEY, '# QP-1 Part 1 UI retest — journey log\n\n', { encoding: 'utf8', mode: 0o600 })

function redactEvidenceIds(text) {
  return String(text)
    .replace(/employment_contract#[A-Za-z0-9_-]+/g, 'employment_contract#[redacted-id]')
    .replace(/\b(?=[0-9a-f]{24,40}\b)(?=[0-9a-f]*[a-f])[0-9a-f]{24,40}\b/gi, '[redacted-id]')
    .replace(/\b(?=[0-9A-HJKMNP-TV-Z]{26}\b)(?=[0-9A-HJKMNP-TV-Z]*[A-Z])[0-9A-HJKMNP-TV-Z]{26}\b/g, '[redacted-id]')
}
function sanitizeEvidenceValue(value) {
  if (typeof value === 'string') return redactEvidenceIds(value)
  if (Array.isArray(value)) return value.map(sanitizeEvidenceValue)
  if (value && typeof value === 'object') return Object.fromEntries(Object.entries(value).map(([key, child]) => [key, sanitizeEvidenceValue(child)]))
  return value
}

export function writeData(name, value) {
  const file = `${RUN}/data/${name}`
  const safe = typeof value === 'string' ? redactEvidenceIds(value) : sanitizeEvidenceValue(value)
  fs.writeFileSync(file, typeof safe === 'string' ? safe : `${JSON.stringify(safe, null, 2)}\n`, { encoding: 'utf8', mode: 0o600 })
  fs.chmodSync(file, 0o600)
  return file
}

export function writeScriptEvidence(name, value) {
  const file = `${RUN}/scripts/${name}`
  fs.writeFileSync(file, value, { encoding: 'utf8', mode: 0o600 })
  fs.chmodSync(file, 0o600)
  return file
}

export function appendJourney(stageId, screen, actor, route, action, expected, observed, evidence = 'none', verdict = 'PASS') {
  const line = redactEvidenceIds(`- ${ammanTimestamp()} — ${stageId} ${screen} — actor ${actor}; route ${route}; action ${action}; expected ${expected}; observed ${observed}; evidence ${evidence}; verdict ${verdict}`)
  fs.appendFileSync(JOURNEY, `${line}\n`, { encoding: 'utf8', mode: 0o600 })
  fs.chmodSync(JOURNEY, 0o600)
  return line
}

export function publishReadonly(name, query) {
  writeScriptEvidence(`${name}.sql`, `${query.trim()};\n`)
  const result = readonlyQuery(query, { name, config })
  const file = writeData(`${name}-readonly-verification.txt`, `${result.result}${result.result ? '\n' : ''}`)
  fs.unlinkSync(result.path)
  return { result: result.result, path: file }
}

export function privateReadonly(query) {
  const tempDir = fs.mkdtempSync(path.join(PRIVATE, 'ar-private-query-'))
  try {
    const result = readonlyQuery(query, { name: 'private-alias-map', config: { ...config, runDir: tempDir } })
    const output = result.result
    fs.rmSync(tempDir, { recursive: true, force: true })
    return output
  } catch (error) {
    fs.rmSync(tempDir, { recursive: true, force: true })
    throw error
  }
}

export async function openSession(actor) {
  const browser = await launchBrowser(config)
  const context = await createContext(browser, { config })
  await installEvidenceMask(context, actor)
  const page = await context.newPage()
  return {
    actor, browser, context, page, loginStatus: null,
    async login(stageId) {
      const responsePromise = page.waitForResponse((response) => {
        try { return new URL(response.url()).pathname === '/api/auth/login' && response.request().method() === 'POST' }
        catch { return false }
      }, { timeout: 45_000 }).then((response) => response.status()).catch(() => null)
      await uiStep(this, stageId, 'Login', 'login', 'Submit the real staff login form and open the authenticated app shell.', 'POST /api/auth/login returns a successful 2xx response and the authenticated navigation is visible.', async () => {
        await loginAs(context, actor, config)
        this.loginStatus = await responsePromise
        if (!Number.isInteger(this.loginStatus) || this.loginStatus < 200 || this.loginStatus >= 300) throw new ProductError('API_NON_2XX', 'The real UI login did not return a successful 2xx response.', { status: this.loginStatus ?? undefined })
        const navVisible = await page.locator('aside nav').isVisible()
        if (!navVisible) throw new ProductError('LOGIN_NAVIGATION_MISSING', 'Login returned a successful response but the authenticated navigation was not visible.')
        return { loginStatus: this.loginStatus, navVisible }
      }, () => `login_http=${this.loginStatus ?? 'none'}; authenticated_navigation=visible`)
      return this.loginStatus
    },
    async close() {
      try { await closeContext(context) } finally { await browser.close() }
    },
  }
}

export async function uiStep(session, stageId, screen, route, action, expected, fn, observed) {
  const screenDir = `${PART1}/screenshots`
  const traceDir = `${PART1}/traces`
  const beforeShots = new Set(fs.existsSync(screenDir) ? fs.readdirSync(screenDir) : [])
  const beforeTraces = new Set(fs.existsSync(traceDir) ? fs.readdirSync(traceDir) : [])
  let result
  let error
  try {
    result = await step(session.page, {
      name: `${stageId} ${screen} ${action}`,
      actor: session.actor,
      screen,
      action,
      expected,
      observed: (value, cause) => {
      if (cause) return `step_error=${cause.constructor?.name ?? 'Error'}`
      const text = observed ? observed(value) : 'Action completed.'
      const serialized = typeof text === 'string' ? text : JSON.stringify(text) ?? 'Action completed.'
      return redactEvidenceIds(serialized)
    },
    }, fn, config)
  } catch (cause) { error = cause }

  const screenshots = fs.existsSync(screenDir) ? fs.readdirSync(screenDir).filter((name) => !beforeShots.has(name)) : []
  const traces = fs.existsSync(traceDir) ? fs.readdirSync(traceDir).filter((name) => !beforeTraces.has(name)) : []
  const published = []
  for (const name of screenshots) {
    const target = `${RUN}/screenshots/${stageId}-${name}`
    fs.renameSync(path.join(screenDir, name), target)
    fs.chmodSync(target, 0o600)
    published.push(`../screenshots/${path.basename(target)}`)
  }
  for (const name of traces) {
    const target = `${RUN}/traces/${stageId}-${name}`
    fs.renameSync(path.join(traceDir, name), target)
    const redaction = spawnSync('python3', [`${RUN}/scripts/AR-sanitize-trace.py`, target], { encoding: 'utf8', timeout: 30_000 })
    if (redaction.status !== 0) throw new Error('Strict trace redaction failed; trace not retained.')
    fs.chmodSync(target, 0o600)
    published.push(`../traces/${path.basename(target)}`)
  }

  const content = fs.readFileSync(JOURNEY, 'utf8')
  const rows = content.split(/\r?\n/)
  let tableRowIndex = -1
  for (let index = rows.length - 1; index >= 0; index--) {
    if (rows[index].startsWith('|')) { tableRowIndex = index; break }
  }
  let startTime = new Date().toISOString()
  let verdict = error instanceof ProductError ? 'FAIL' : error ? 'BLOCKED' : 'PASS'
  let observedText = error ? `step_error=${error.constructor?.name ?? 'Error'}` : 'Action completed.'
  if (tableRowIndex >= 0) {
    const raw = rows.splice(tableRowIndex, 1)[0]
    const fields = raw.split('|').map((value) => value.trim())
    startTime = fields[1]?.split('–')[0]?.trim() || startTime
    observedText = fields[6] || observedText
    verdict = fields[8] || verdict
  }
  const routePath = route || (() => { try { return new URL(session.page.url()).pathname } catch { return 'unknown' } })()
  const entry = `- ${startTime} — ${stageId} ${screen} — actor ${session.actor}; route ${routePath}; action ${action}; expected ${expected}; observed ${observedText}; evidence ${published.join(', ') || 'none'}; verdict ${verdict}`
  rows.push(entry)
  fs.writeFileSync(JOURNEY, `${rows.filter((line, index) => !(index > 0 && line === '')).join('\n').replace(/\n*$/, '\n')}\n`, { encoding: 'utf8', mode: 0o600 })
  fs.chmodSync(JOURNEY, 0o600)
  if (error) throw error
  return result
}

async function installEvidenceMask(context, safeAlias) {
  await context.addInitScript((alias) => {
    const start = () => {
      const style = document.createElement('style')
      style.textContent = `
        aside > :last-child, aside .font-bold.text-white.truncate,
        main h1, main h2, main h3,
        main table tbody td:first-child,
        [data-testid="screen-e3"] .font-bold.text-slate-800.text-xs,
        [data-testid="screen-e3"] code,
        [data-testid="e3-row"] td[data-col-key="id"],
        [data-col-key="contract"],
        main .text-sm.font-bold.text-slate-800, main .text-sm.font-bold.text-slate-800 + code,
        main [data-testid="p4-tab"] code,
        [data-testid*="person"], [data-testid*="employee"],
        [data-col-key*="person"], [data-col-key*="employee"], [data-col-key*="name"], [data-col-key*="badge"], [data-col-key*="phone"], [data-col-key*="iban"],
        .qa-redacted { filter: blur(8px) !important; }
        input[type="text"], input[type="search"], input:not([type]), textarea { -webkit-text-security: disc !important; }
      `
      ;(document.head || document.documentElement).appendChild(style)
      const mask = () => {
        for (const sidebar of document.querySelectorAll('aside')) {
          const identity = sidebar.lastElementChild?.querySelector('.font-bold.text-white.truncate')
          const original = identity?.textContent?.trim()
          if (identity && original !== alias) identity.textContent = alias
          if (original && original !== alias) {
            const walker = document.createTreeWalker(document.body, NodeFilter.SHOW_TEXT)
            let node = walker.nextNode()
            while (node) {
              if (node.nodeValue?.includes(original)) node.nodeValue = node.nodeValue.replaceAll(original, alias)
              node = walker.nextNode()
            }
          }
        }
        for (const table of document.querySelectorAll('main table')) {
          const headers = Array.from(table.querySelectorAll('thead th'))
          headers.forEach((header, index) => {
            if (/اسم|الاسم|هوية|رقم.*(موظف|وظيفي|وطني)|الهاتف|هاتف|iban|badge|employee.*(id|number)|person.*name/i.test(header.textContent || '')) {
              for (const row of table.querySelectorAll('tbody tr')) row.children[index]?.classList.add('qa-redacted')
            }
          })
        }
        const main = document.querySelector('main')
        if (main) {
          const walker = document.createTreeWalker(main, NodeFilter.SHOW_TEXT)
          let node = walker.nextNode()
          while (node) {
            if (node.nodeValue) {
              const original = node.nodeValue
              const redacted = original
                .replace(/employment_contract#[A-Za-z0-9_-]+/g, 'employment_contract#[redacted-id]')
                .replace(/\b(?=[0-9a-f]{24,40}\b)(?=[0-9a-f]*[a-f])[0-9a-f]{24,40}\b/gi, '[redacted-id]')
                .replace(/\b(?=[0-9A-HJKMNP-TV-Z]{26}\b)(?=[0-9A-HJKMNP-TV-Z]*[A-Z])[0-9A-HJKMNP-TV-Z]{26}\b/g, '[redacted-id]')
              if (redacted !== original) node.nodeValue = redacted
            }
            node = walker.nextNode()
          }
        }
      }
      mask()
      new MutationObserver(mask).observe(document.documentElement, { childList: true, subtree: true, characterData: true })
    }
    if (document.documentElement) start()
    else document.addEventListener('DOMContentLoaded', start, { once: true })
  }, safeAlias)
}
