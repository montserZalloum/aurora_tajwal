import { chromium, type Browser, type BrowserContext, type Page } from 'playwright-core'
import { discoverChromium } from '../../browser.js'
import { loadConfig, type E2EConfig } from '../../config.js'
import { readonlyQuery } from '../../sql.js'
import { HarnessError, ProductError } from '../../errors.js'
import type { ActionOptions } from '../../actions/types.js'
import { installGates, type GateTarget } from './gates.js'
import { Presenter, type Card, type Key } from './presenter.js'
import { pathToFileURL } from 'node:url'
import path from 'node:path'
import { mkdirSync, writeFileSync } from 'node:fs'
import type { WalkDefinition, RoleKey, Step } from './types.js'
const fmt = (iso: string) => iso.split('-').reverse().join('/')
const walkDir = process.env.TAJWAL_WALK_DIR
if (!walkDir) throw new Error('Run through walks/present.sh <walk-dir>.')
const { WALK } = await import(pathToFileURL(path.join(walkDir, 'walk.ts')).href) as { WALK: WalkDefinition }
const { roles: ROLES, stages: STAGES, steps: STEPS, repPassword: REP_PASSWORD } = WALK

const args = process.argv.slice(2)
const fromId = args.find((arg) => arg.startsWith('--from='))?.slice('--from='.length) ?? (args.includes('--show-setup') ? undefined : WALK.defaultFrom)
const check = args.includes('--check')
const startAuto = args.includes('--auto')
const rehearse = args.includes('--rehearse')
const slowMo = Number(args.find((arg) => arg.startsWith('--slowmo='))?.slice('--slowmo='.length) ?? 280)

class QuitWalk extends Error {}

export class Walk {
  readonly data: Record<string, any> = {}
  role: RoleKey | null = null
  readonly opts: ActionOptions
  private browser!: Browser
  private context!: BrowserContext
  page!: Page
  presenter!: Presenter
  /** Fast mode: no slides, no waits (fast-forward and --check). */
  fast = false
  /** While a step runs: stop before every button/row click (see gates.ts). */
  gating = false
  step: Step | null = null
  /** Set when Q is pressed on a gate; actions may wrap the thrown QuitWalk in their own error. */
  quitting = false
  private part = 0
  private filled: Array<[string, string]> = []
  private ribbon = ''

  constructor(readonly config: E2EConfig) {
    this.opts = { config }
  }

  async open(headed: boolean): Promise<void> {
    this.browser = await chromium.launch({
      headless: !headed,
      executablePath: discoverChromium(this.config),
      slowMo: headed ? slowMo : 0,
      args: headed ? ['--start-maximized'] : [],
    })
    this.context = await this.browser.newContext({
      locale: 'ar', timezoneId: 'Asia/Amman', viewport: headed ? null : { width: 1440, height: 900 },
    })
    this.context.setDefaultTimeout(Math.max(this.config.timeoutMs, 30_000))
    this.page = await this.context.newPage()
    this.presenter = await Presenter.attach(this.context, () => this.page)
    installGates(this)
    // The init script only reaches documents loaded after it; the first tab is still about:blank.
    await this.page.goto(new URL('/login', `${this.config.appUrl}/`).toString(), { waitUntil: 'domcontentloaded' })
    this.role = null
  }

  async close(): Promise<void> {
    await this.browser?.close().catch(() => undefined)
  }

  sql(query: string): string {
    return readonlyQuery(query, { name: 'walk', config: this.config }).result.trim().split('\n')[0] ?? ''
  }

  async show(card: Card): Promise<Key> {
    if (this.fast) return 'next'
    if (rehearse) {
      await this.presenter.paint({ mode: 'card', card, position: '', auto: false, autoMs: 0 })
      process.stdout.write(`  [${card.kind}] ${'title' in card ? card.title : ''}${card.kind === 'gate' ? ` → ${card.action}${card.filled.length ? ` (${card.filled.map(([k, v]) => `${k}=${v}`).join('، ')})` : ''}` : ''}\n`)
      return 'next'
    }
    const key = await this.presenter.show(card)
    if (key === 'quit') { this.quitting = true; throw new QuitWalk() }
    return key
  }

  async say(text: string): Promise<void> {
    this.ribbon = text
    if (!this.fast && this.role) await this.presenter.working(text, ROLES[this.role])
  }

  beginStep(step: Step): void {
    this.step = step
    this.part = 0
    this.filled = []
  }

  /** Run without part-by-part stops (a repetition the audience has already seen once). */
  async quietly<T>(fn: () => Promise<T>): Promise<T> {
    const gating = this.gating
    this.gating = false
    try { return await fn() } finally { this.gating = gating }
  }

  noteFilled(label: string, value: string): void {
    const key = label.replace(/\s*\?$/, '')
    const shown = /^\d{4}-\d{2}-\d{2}$/.test(value) ? fmt(value) : value
    this.filled = [...this.filled.filter(([existing]) => existing !== key), [key, shown]]
  }

  /** One part of the step: what was just entered, and the control we press next. */
  async gate(target: GateTarget): Promise<void> {
    const step = this.step!
    this.part += 1
    const filled = this.filled
    this.filled = []
    for (;;) {
      const key = await this.show({ kind: 'gate', step: step.id, title: step.title, role: ROLES[this.role ?? step.role], part: this.part, filled, action: target.label, rect: target.rect })
      if (key === 'next') break
    }
    await this.say(this.ribbon)
  }

  async pause(ms: number): Promise<void> {
    if (!this.fast) await this.page.waitForTimeout(ms)
  }

  loggedOut(): void {
    this.role = null
  }

  /** Visible login, typed the way a person would. */
  async login(key: RoleKey): Promise<void> {
    // Only the login step itself is taught part by part; other logins are a handover.
    const gating = this.gating
    if (!this.step?.loginStep) this.gating = false
    try { await this.loginNow(key) } finally { this.gating = gating }
  }

  private async loginNow(key: RoleKey): Promise<void> {
    const role = ROLES[key]
    if (!this.fast) await this.presenter.working(`تسجيل الدخول بحساب ${role.title} (${role.login})`, role)
    const password = key === 'rep' ? REP_PASSWORD : process.env.SEED_DEFAULT_PASSWORD
    if (!password) throw new Error('SEED_DEFAULT_PASSWORD is not set.')
    await this.context.clearCookies()
    const loginUrl = new URL('/login', `${this.config.appUrl}/`).toString()
    await this.page.goto(loginUrl, { waitUntil: 'domcontentloaded' })
    await this.page.evaluate(() => { try { localStorage.clear() } catch { /* private mode */ } })
    await this.page.goto(loginUrl, { waitUntil: 'domcontentloaded' })
    const form = this.page.locator('form').filter({ has: this.page.locator('input[type="password"]') }).first()
    await form.waitFor({ state: 'visible' })
    const realm = form.locator('select').first()
    if (await realm.count()) await realm.selectOption(role.realm)
    const user = this.page.getByTestId('login-user-id').or(form.locator('input[autocomplete="username"]')).first()
    await user.fill('')
    await user.pressSequentially(role.login, { delay: this.fast ? 0 : 70 })
    await this.page.getByTestId('login-password').or(form.locator('input[type="password"]')).first().fill(password)
    await this.page.getByTestId('login-submit').or(form.getByRole('button', { name: /دخول/ })).first().click()
    await this.page.locator('aside nav').waitFor({ state: 'visible' })
    this.role = key
  }

  /** Hand the work to another role, mid-step or between steps. */
  async switchTo(key: RoleKey, handover: { gives: string; needs: string }): Promise<void> {
    if (this.role === key) return
    await this.show({ kind: 'handover', from: this.role ? ROLES[this.role] : null, to: ROLES[key], ...handover })
    await this.login(key)
  }
}

function briefCard(step: Step): Card {
  const stage = STAGES[step.stage - 1]!
  return { kind: 'brief', step: step.id, stageTitle: `المرحلة ${stage.number}: ${stage.title}`, title: step.title, role: ROLES[step.role], path: step.path, why: step.why, doing: step.doing, ...(step.watch ? { watch: step.watch } : {}) }
}

function errorText(error: unknown): string {
  const message = error instanceof Error ? error.message : String(error)
  return message.split('\n')[0]!.slice(0, 400)
}

async function runStep(walk: Walk, step: Step, previousResult: Card | null): Promise<Card> {
  if (!step.loginStep && walk.role !== step.role) {
    await walk.switchTo(step.role, step.handover ?? { gives: 'ما أُنجز في الخطوات السابقة.', needs: step.title })
  }
  // Brief; ← shows the previous result again for review.
  for (;;) {
    const key = await walk.show(briefCard(step))
    if (key !== 'back' || !previousResult) break
    await walk.show(previousResult)
  }
  for (;;) {
    try {
      await walk.say(`${step.id} · ${step.title}`)
      walk.beginStep(step)
      walk.gating = true
      const outcome = await step.run(walk).finally(() => { walk.gating = false }) ?? {}
      return { kind: 'result', step: step.id, title: step.title, role: ROLES[walk.role ?? step.role], lines: [...step.result, ...(outcome.lines ?? [])], facts: outcome.facts ?? [], ...(step.next ? { next: step.next } : {}) }
    } catch (error) {
      if (walk.quitting) throw new QuitWalk()
      if (!(error instanceof QuitWalk)) {
        mkdirSync(walk.config.runDir, {recursive:true})
        const message = error instanceof Error ? error.message : String(error)
        const classification = message.includes('SETUP BLOCKED') ? 'environment/setup' : message.includes('Oracle mismatch') ? 'uncertain (oracle inputs differ)' : error instanceof ProductError ? 'product' : error instanceof HarnessError ? 'harness' : 'uncertain'
        writeFileSync(path.join(walk.config.runDir, 'failure.json'), JSON.stringify({step:step.id,classification,message},null,2)+'\n')
        await walk.page.screenshot({path:path.join(walk.config.runDir, 'failure.png'),fullPage:true}).catch(()=>undefined)
      }
      if (error instanceof QuitWalk || walk.fast || rehearse) throw error
      process.stderr.write(`Step ${step.id} failed: ${error instanceof Error ? error.stack : String(error)}\n`)
      const key = await walk.show({ kind: 'error', step: step.id, title: step.title, message: errorText(error) })
      if (key === 'retry') continue
      return { kind: 'result', step: step.id, title: step.title, role: ROLES[walk.role ?? step.role], lines: ['أُكملت هذه الخطوة يدوياً.', ...step.result], facts: [], ...(step.next ? { next: step.next } : {}) }
    }
  }
}

async function main(): Promise<void> {
  const config = loadConfig()
  if (!/^tajwal_qa_[a-z0-9_]+$/.test(config.expectedDb ?? '') || config.expectedDb !== process.env.WALK_WORK_DB) throw new Error('Walk DB does not match the exact guarded working database.')
  const startIndex = fromId ? STEPS.findIndex((step) => step.id === fromId) : 0
  if (startIndex < 0) throw new Error(`Unknown step ${fromId}; use one of ${STEPS.map((step) => step.id).join(', ')}.`)

  const walk = new Walk(config)
  try {
    if (startIndex > 0) {
      process.stdout.write(`Fast-forwarding steps 1.1 … ${STEPS[startIndex - 1]!.id} (unseen)…\n`)
      walk.fast = true
      await walk.open(false)
      for (const step of STEPS.slice(0, startIndex)) {
        process.stdout.write(`  ${step.id} ${step.title}\n`)
        await runStep(walk, step, null)
      }
      await walk.close()
    }
    walk.fast = check
    await walk.open(!check && !rehearse)
    walk.presenter.auto = startAuto
    await walk.show(WALK.cover)
    let previous: Card | null = null
    let stage = 0
    for (const step of STEPS.slice(startIndex)) {
      if (step.stage !== stage) {
        stage = step.stage
        const def = STAGES[stage - 1]!
        await walk.show({ kind: 'stage', number: def.number, total: STAGES.length, title: def.title, goal: def.goal, roles: def.roles.map((key) => ROLES[key]), stages: STAGES.map((item) => item.title) })
      }
      process.stdout.write(`${step.id} ${step.title}\n`)
      previous = await runStep(walk, step, previous)
      if (walk.fast) process.stdout.write(`  ✓ ${JSON.stringify((previous as { facts?: unknown }).facts ?? [])}\n`)
      await walk.show(previous)
    }
    await walk.show(WALK.end)
    process.stdout.write(`WALK ${WALK.slug} ${check ? '--check' : rehearse ? '--rehearse' : ''} PASS\n`)
  } catch (error) {
    if (!(error instanceof QuitWalk)) throw error
  } finally {
    await walk.close()
  }
}

await main().catch((error: unknown) => {
  process.stderr.write(`${error instanceof Error ? error.stack : String(error)}\n`)
  const detail = error instanceof Error && error.message.startsWith('Oracle mismatch:')
    ? 'Oracle mismatch; see payslip-comparison.json for the unchanged expectation and actual payslip.'
    : errorText(error)
  process.stderr.write(`WALK ${WALK.slug} ${check ? '--check' : rehearse ? '--rehearse' : ''} FAIL: ${detail}\n`)
  process.exitCode = 1
})
