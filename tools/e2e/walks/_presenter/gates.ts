// Splits every manual step into presenter-paced parts without touching the action library.
// While a step runs, each fill/select/upload is remembered, and every click on a button,
// link, tab or table row stops first: the form stays visible, the control about to be
// pressed is ringed, and a small card lists what was just entered and what we press next.
// The click (and the save behind it) happens only on the presenter's →.
//
// Actions often arm page.waitForResponse/waitForEvent before their click; those timers are
// made pausable so time spent on a gate never counts against them.
import type { Locator, Page } from 'playwright-core'
import type { Walk } from './run.js'

export interface GateTarget { label: string; rect: { left: number; top: number; width: number; height: number } }

let walk: Walk | null = null
let pausedTotal = 0
let gateOpenedAt: number | null = null

const pausedNow = () => pausedTotal + (gateOpenedAt === null ? 0 : Date.now() - gateOpenedAt)
const gating = () => walk !== null && walk.gating && !walk.fast

/** Runs in the browser: a short human label for a form control ('' for a password). */
function controlLabel(el: Element): string {
  if ((el as HTMLInputElement).type === 'password') return 'كلمة المرور\u0000'
  const input = el as HTMLInputElement
  const byFor = input.id ? document.querySelector(`label[for="${CSS.escape(input.id)}"]`) : null
  // The app's <Field> puts an unlinked <label> beside the control in one wrapper.
  let wrapped: Element | null = null
  for (let box = el.parentElement, depth = 0; box && depth < 3 && !wrapped; box = box.parentElement, depth += 1) {
    if (box.querySelectorAll('input:not([type="hidden"]), select, textarea').length > 1) break
    wrapped = box.querySelector(':scope > label')
  }
  // No named inner helpers: tsx wraps them in __name(), which the page does not define.
  let text = el.getAttribute('aria-label') ?? ''
  for (const label of [input.labels?.[0], byFor, wrapped, el.closest('label')]) {
    if (text) break
    text = (label?.querySelector('span') ?? label)?.textContent ?? ''
  }
  text = text || el.getAttribute('placeholder') || el.getAttribute('name') || ''
  return text.trim().split('\n')[0]!.replace(/\s*\*$/, '').trim().slice(0, 50)
}

/** Runs in the browser: is this click a step of its own, and what does the user press? */
function clickTarget(el: Element): GateTarget | null {
  if (el.closest('[role="listbox"], [role="option"], [role="combobox"], [aria-haspopup="listbox"], select, option, input, textarea, label')) return null
  const target = el.closest('button, a, [role="button"], [role="tab"], [role="menuitem"], [role="link"], tr, [role="row"]') as HTMLElement | null
  if (!target) return null
  target.scrollIntoView({ block: 'nearest', inline: 'nearest' })
  const cell = target.matches('tr, [role="row"]') ? target.querySelector('td, th, [role="cell"]') as HTMLElement | null : null
  const label = (target.getAttribute('aria-label') || (cell ?? target).innerText || target.getAttribute('title') || '').trim().split('\n')[0]!.slice(0, 60)
  const r = target.getBoundingClientRect()
  return { label: label || '…', rect: { left: r.left, top: r.top, width: r.width, height: r.height } }
}

async function remember(locator: Locator, value: (label: string) => Promise<string> | string): Promise<void> {
  if (!gating()) return
  try {
    const label = await locator.evaluate(controlLabel, undefined, { timeout: 1500 })
    const shown = (await value(label)).trim()
    if (label.endsWith('\u0000')) walk!.noteFilled(label.slice(0, -1), '••••••')
    else if (label && shown) walk!.noteFilled(label, shown)
  } catch { /* the control is gone already; nothing to report */ }
}

/** A promise that rejects after `ms` of wall time not spent on a gate. */
function pausableTimeout(ms: number, what: string): { promise: Promise<never>; cancel: () => void } {
  const start = Date.now()
  const pausedAtStart = pausedNow()
  let timer: NodeJS.Timeout
  const promise = new Promise<never>((_, reject) => {
    timer = setInterval(() => {
      if (Date.now() - start - (pausedNow() - pausedAtStart) > ms) { clearInterval(timer); reject(new Error(`Timeout ${ms}ms exceeded while waiting for ${what}`)) }
    }, 200)
  })
  promise.catch(() => undefined)
  return { promise, cancel: () => clearInterval(timer) }
}

/** Patch Playwright once per process; inert unless a walk is gating. */
export function installGates(current: Walk): void {
  const first = walk === null
  walk = current
  if (!first) return
  const locatorProto = Object.getPrototypeOf(current.page.locator('body')) as Locator & Record<string, any>
  const pageProto = Object.getPrototypeOf(current.page) as Record<string, any>

  const click = locatorProto.click
  locatorProto.click = async function (this: Locator, options?: { timeout?: number }) {
    if (gating()) {
      let target: GateTarget | null = null
      try {
        await this.waitFor({ state: 'visible', timeout: options?.timeout ?? 30_000 })
        target = await this.evaluate(clickTarget)
      } catch { /* let the real click report the problem */ }
      if (target) {
        gateOpenedAt = Date.now()
        try { await walk!.gate(target) } finally { pausedTotal += Date.now() - gateOpenedAt!; gateOpenedAt = null }
      }
    }
    return click.call(this, options)
  }

  const fill = locatorProto.fill
  locatorProto.fill = async function (this: Locator, value: string, options?: object) {
    const result = await fill.call(this, value, options)
    await remember(this, () => value)
    return result
  }
  const pressSequentially = locatorProto.pressSequentially
  locatorProto.pressSequentially = async function (this: Locator, text: string, options?: object) {
    const result = await pressSequentially.call(this, text, options)
    await remember(this, () => this.inputValue({ timeout: 1500 }).catch(() => text))
    return result
  }
  const selectOption = locatorProto.selectOption
  locatorProto.selectOption = async function (this: Locator, values: Parameters<Locator['selectOption']>[0], options?: object) {
    const result = await selectOption.call(this, values, options)
    await remember(this, () => this.evaluate((el) => Array.from((el as HTMLSelectElement).selectedOptions ?? []).map((o) => o.text).join('، '), undefined, { timeout: 1500 }))
    return result
  }
  const setInputFiles = locatorProto.setInputFiles
  locatorProto.setInputFiles = async function (this: Locator, files: Parameters<Locator['setInputFiles']>[0], options?: object) {
    const result = await setInputFiles.call(this, files, options)
    const names = (Array.isArray(files) ? files : [files]).map((f) => typeof f === 'string' ? f.split('/').pop()! : (f as { name?: string }).name ?? '').filter(Boolean)
    await remember(this, (label) => names.length ? names.join('، ') : label)
    return result
  }
  const check = locatorProto.check
  locatorProto.check = async function (this: Locator, options?: object) {
    const result = await check.call(this, options)
    await remember(this, () => '✓')
    return result
  }

  // Waits armed before a gated click: same timeout, but gate time does not count.
  for (const name of ['waitForResponse', 'waitForRequest', 'waitForEvent'] as const) {
    const original = pageProto[name]
    pageProto[name] = function (this: Page, first: unknown, second?: unknown) {
      if (!gating()) return original.call(this, first, second)
      const opts = typeof second === 'function' ? { predicate: second } : { ...(second as object | undefined) }
      const ms = (opts as { timeout?: number }).timeout ?? Math.max(walk!.config.timeoutMs, 30_000)
      if (ms === 0) return original.call(this, first, second)
      const limit = pausableTimeout(ms, `${name}(${typeof first === 'string' ? first : 'predicate'})`)
      const waited = original.call(this, first, { ...opts, timeout: 0 })
      return Promise.race([waited, limit.promise]).finally(limit.cancel)
    }
  }
}
