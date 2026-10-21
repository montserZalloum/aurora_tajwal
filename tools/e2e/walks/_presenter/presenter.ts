// Presenter layer: draws Arabic slides over the live app and waits for the presenter's
// key press in the browser window. Everything lives in one shadow root so app styles and
// app selectors never see it, and the overlay never takes pointer events while an action
// is running (Playwright's clicks must reach the app).
import type { BrowserContext, Page } from 'playwright-core'

export type Key = 'next' | 'back' | 'retry' | 'quit' | 'auto'

export interface Role { key: string; title: string; short: string; login: string; color: string; realm: 'staff' | 'external' }

export type Card =
  | { kind: 'cover'; title: string; subtitle: string; lines: string[] }
  | { kind: 'stage'; number: number; total: number; title: string; goal: string; roles: Role[]; stages: string[] }
  | { kind: 'handover'; from: Role | null; to: Role; gives: string; needs: string }
  | { kind: 'brief'; step: string; stageTitle: string; title: string; role: Role; path: string; why: string; doing: string[]; watch?: string }
  | { kind: 'gate'; step: string; title: string; role: Role; part: number; filled: Array<[string, string]>; action: string; rect: { left: number; top: number; width: number; height: number } }
  | { kind: 'result'; step: string; title: string; role: Role; lines: string[]; facts: Array<[string, string]>; next?: string }
  | { kind: 'error'; step: string; title: string; message: string }
  | { kind: 'end'; title: string; lines: string[] }

export type OverlayState =
  | { mode: 'card'; card: Card; position: string; auto: boolean; autoMs: number }
  | { mode: 'ribbon'; text: string; role: Role }
  | { mode: 'none' }

declare global {
  interface Window {
    __walkKey?: (key: string) => Promise<void>
    __walkState?: () => Promise<OverlayState>
    __walkRender?: (state: OverlayState) => void
  }
}

/** Runs inside every page of the context, before the app's own scripts. */
function overlayScript(): void {
  if (window.top !== window) return
  const css = `
  :host { all: initial; }
  * { box-sizing: border-box; font-family: "IBM Plex Sans Arabic", "Noto Sans Arabic", "Segoe UI", Tahoma, sans-serif; }
  .scrim { position: fixed; inset: 0; background: rgba(8, 28, 24, .30); pointer-events: auto; }
  .full { position: fixed; inset: 0; display: grid; place-items: center; pointer-events: auto;
          background: radial-gradient(circle at 70% 20%, #138a73 0%, #0f6e5c 35%, #0a3f35 100%); color: #fff; direction: rtl; }
  .full .box { width: min(880px, 90vw); }
  .eyebrow { font-size: 15px; letter-spacing: .02em; opacity: .8; margin-bottom: 10px; }
  .full h1 { font-size: 46px; margin: 0 0 14px; line-height: 1.25; }
  .full p.lead { font-size: 21px; line-height: 1.8; opacity: .95; margin: 0 0 24px; }
  .dots { display: flex; gap: 8px; margin: 26px 0 0; flex-wrap: wrap; }
  .dot { font-size: 12px; padding: 5px 10px; border-radius: 999px; background: rgba(255,255,255,.12); }
  .dot.done { background: rgba(255,255,255,.28); }
  .dot.now { background: #fff; color: #0f6e5c; font-weight: 700; }
  .roles { display: flex; gap: 10px; flex-wrap: wrap; }
  .chip { display: inline-flex; align-items: center; gap: 8px; padding: 6px 12px 6px 6px; border-radius: 999px; background: #fff; color: #10302a; font-size: 14px; font-weight: 600; }
  .avatar { width: 28px; height: 28px; border-radius: 50%; display: grid; place-items: center; color: #fff; font-size: 13px; font-weight: 700; }
  .hand { display: grid; grid-template-columns: 1fr auto 1fr; align-items: center; gap: 28px; margin: 10px 0 30px; }
  .person { background: rgba(255,255,255,.1); border-radius: 18px; padding: 22px; text-align: center; }
  .person .avatar { width: 64px; height: 64px; font-size: 26px; margin: 0 auto 10px; }
  .person .name { font-size: 20px; font-weight: 700; }
  .person .login { font-size: 13px; opacity: .75; margin-top: 4px; direction: ltr; }
  .arrow { font-size: 44px; opacity: .9; }
  .ho { display: grid; grid-template-columns: 1fr 1fr; gap: 16px; }
  .ho div { background: rgba(255,255,255,.1); border-radius: 14px; padding: 16px 18px; font-size: 17px; line-height: 1.7; }
  .ho b { display: block; font-size: 13px; opacity: .75; margin-bottom: 4px; font-weight: 600; }
  .panel { position: fixed; top: 16px; bottom: 16px; left: 16px; width: 440px; background: #fff; color: #10302a; direction: rtl;
           border-radius: 18px; box-shadow: 0 24px 60px rgba(0,0,0,.28); display: flex; flex-direction: column; overflow: hidden; pointer-events: auto; }
  .panel.hidden { transform: translateX(-470px); }
  .panel header { padding: 18px 22px 14px; background: #0f6e5c; color: #fff; }
  .panel header .meta { display: flex; justify-content: space-between; align-items: center; font-size: 13px; opacity: .9; }
  .panel header h2 { margin: 8px 0 10px; font-size: 24px; line-height: 1.35; }
  .panel header .chip { background: rgba(255,255,255,.95); }
  .panel .body { padding: 16px 22px; overflow: auto; flex: 1; font-size: 16px; line-height: 1.75; }
  .path { font-size: 13px; color: #4b635d; background: #eef5f3; border-radius: 10px; padding: 8px 10px; margin-bottom: 14px; }
  .sec { margin: 0 0 14px; }
  .sec h3 { margin: 0 0 6px; font-size: 13px; color: #0f6e5c; letter-spacing: .02em; }
  .sec ol { margin: 0; padding-inline-start: 20px; }
  .sec li { margin-bottom: 6px; }
  .v { background: #fff3c4; border-radius: 5px; padding: 0 5px; font-weight: 700; color: #5a4300; white-space: nowrap; }
  .ui { background: #e3f1ee; border-radius: 5px; padding: 0 5px; font-weight: 600; color: #0b5345; }
  .watch { background: #fff8e6; border-inline-start: 4px solid #e0a100; border-radius: 8px; padding: 10px 12px; font-size: 15px; }
  .ok { display: flex; align-items: center; gap: 10px; color: #0f6e5c; font-weight: 700; font-size: 18px; margin-bottom: 8px; }
  .facts { width: 100%; border-collapse: collapse; margin: 8px 0 12px; font-size: 15px; }
  .facts td { padding: 7px 8px; border-bottom: 1px solid #e6eeec; }
  .facts td:last-child { font-weight: 700; text-align: left; direction: ltr; unicode-bidi: plaintext; }
  .next { background: #eef5f3; border-radius: 10px; padding: 10px 12px; font-size: 15px; }
  .panel footer { padding: 12px 22px; border-top: 1px solid #e6eeec; display: flex; gap: 8px; align-items: center; justify-content: space-between; font-size: 13px; color: #4b635d; }
  .keys { display: flex; gap: 6px; flex-wrap: wrap; }
  kbd { display: inline-block; min-width: 26px; text-align: center; padding: 2px 7px; border: 1px solid #c9d6d2; border-bottom-width: 3px; border-radius: 6px; background: #f7faf9; font-size: 12px; color: #10302a; font-family: inherit; }
  button.go { border: 0; background: #0f6e5c; color: #fff; font-size: 15px; font-weight: 700; padding: 10px 18px; border-radius: 10px; cursor: pointer; }
  button.go:hover { background: #0c5a4b; }
  .full footer { margin-top: 30px; display: flex; justify-content: space-between; align-items: center; font-size: 14px; opacity: .9; }
  .full kbd { background: rgba(255,255,255,.15); color: #fff; border-color: rgba(255,255,255,.35); }
  .full button.go { background: #fff; color: #0f6e5c; }
  .full button.go kbd { background: #e8f3f0; color: #0f6e5c; border-color: #b9d6cf; }
  .avatar { font-size: 11px; letter-spacing: -.02em; }
  .person .avatar { font-size: 22px; }
  .err header { background: #a32020; }
  .ribbon { position: fixed; top: 10px; left: 50%; transform: translateX(-50%); background: rgba(16,48,42,.92); color: #fff; direction: rtl;
            padding: 8px 16px 8px 10px; border-radius: 999px; font-size: 14px; display: flex; align-items: center; gap: 10px; pointer-events: none; box-shadow: 0 8px 24px rgba(0,0,0,.25); }
  .spin { width: 14px; height: 14px; border: 2px solid rgba(255,255,255,.35); border-top-color: #fff; border-radius: 50%; animation: spin .8s linear infinite; }
  @keyframes spin { to { transform: rotate(360deg); } }
  .ring { position: fixed; pointer-events: none; border: 3px solid #f2b400; border-radius: 8px; box-shadow: 0 0 0 6px rgba(242,180,0,.25); transition: all .12s ease; }
  .ripple { position: fixed; pointer-events: none; width: 18px; height: 18px; margin: -9px 0 0 -9px; border-radius: 50%; background: rgba(242,180,0,.55); animation: rip .6s ease-out forwards; }
  @keyframes rip { to { transform: scale(4); opacity: 0; } }
  .bar { position: absolute; bottom: 0; right: 0; height: 4px; background: #f2b400; }
  .gate { position: fixed; left: 50%; transform: translateX(-50%); width: min(720px, 92vw); background: #fff; color: #10302a; direction: rtl;
          border-radius: 16px; box-shadow: 0 18px 50px rgba(0,0,0,.30); overflow: hidden; pointer-events: auto; }
  .gate.low { bottom: 18px; } .gate.high { top: 18px; }
  .gate.hidden { opacity: 0; pointer-events: none; }
  .gate header { display: flex; justify-content: space-between; align-items: center; gap: 12px; padding: 10px 18px; background: #0f6e5c; color: #fff; font-size: 14px; }
  .gate header .chip { background: rgba(255,255,255,.95); font-size: 13px; }
  .gate .body { padding: 12px 18px 4px; font-size: 16px; line-height: 1.7; }
  .gate .facts { margin: 0 0 8px; font-size: 14px; }
  .gate .facts td { padding: 4px 8px; }
  .gate .press { font-size: 19px; font-weight: 700; margin: 2px 0 8px; }
  .gate footer { padding: 8px 18px 10px; }
  .target { position: fixed; pointer-events: none; border: 3px solid #f2b400; border-radius: 10px; animation: pulse 1.2s ease-in-out infinite; }
  @keyframes pulse { 0%, 100% { box-shadow: 0 0 0 4px rgba(242,180,0,.35); } 50% { box-shadow: 0 0 0 12px rgba(242,180,0,.10); } }
  `
  let host: HTMLElement | null = null
  let root: ShadowRoot | null = null
  let ring: HTMLElement | null = null
  let state: { mode: string; [k: string]: unknown } = { mode: 'none' }
  let panelHidden = false

  const esc = (value: unknown) => String(value ?? '').replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]!))
  // «value» → typed value; [label] → on-screen label.
  const rich = (value: unknown) => esc(value).replace(/«([^»]+)»/g, '<span class="v">$1</span>').replace(/\[([^\]]+)\]/g, '<span class="ui">$1</span>')
  const avatar = (role: { short: string; color: string }, cls = '') => `<span class="avatar ${cls}" style="background:${esc(role.color)}">${esc(role.short)}</span>`
  const chip = (role: { title: string; short: string; color: string; login: string }) => `<span class="chip">${avatar(role)}${esc(role.title)} <span style="opacity:.6;font-weight:400;direction:ltr">${esc(role.login)}</span></span>`

  function ensure(): ShadowRoot | null {
    if (!document.documentElement) return null
    if (host && host.isConnected && root) return root
    host = document.createElement('walk-presenter')
    host.style.cssText = 'position:fixed;inset:0;z-index:2147483647;pointer-events:none;'
    root = host.attachShadow({ mode: 'open' })
    root.innerHTML = `<style>${css}</style><div id="layer"></div>`
    document.documentElement.appendChild(host)
    ring = null
    return root
  }

  function footer(card: Record<string, unknown>, label: string): string {
    const back = card.kind === 'cover' || card.kind === 'gate' ? '' : '<kbd>←</kbd> السابق'
    const extra = card.kind === 'error' ? '<kbd>R</kbd> إعادة المحاولة' : card.kind === 'brief' || card.kind === 'result' || card.kind === 'gate' ? '<kbd>H</kbd> إخفاء البطاقة' : ''
    return `<footer><span class="keys">${back} ${extra} <kbd>P</kbd> ${state.auto ? 'إيقاف التشغيل التلقائي' : 'تشغيل تلقائي'}</span><button class="go" data-key="next">${label} <kbd>→</kbd></button></footer>`
  }

  function cardHtml(card: Record<string, any>): string {
    switch (card.kind) {
      case 'cover':
        return `<div class="full"><div class="box"><div class="eyebrow">${esc(card.subtitle)}</div><h1>${esc(card.title)}</h1>
          ${card.lines.map((line: string) => `<p class="lead">${rich(line)}</p>`).join('')}${footer(card, 'ابدأ')}</div></div>`
      case 'stage':
        return `<div class="full"><div class="box"><div class="eyebrow">المرحلة ${card.number} من ${card.total}</div><h1>${esc(card.title)}</h1>
          <p class="lead">${rich(card.goal)}</p><div class="eyebrow">من يعمل في هذه المرحلة</div><div class="roles">${card.roles.map(chip).join('')}</div>
          <div class="dots">${card.stages.map((title: string, i: number) => `<span class="dot ${i + 1 < card.number ? 'done' : i + 1 === card.number ? 'now' : ''}">${i + 1}. ${esc(title)}</span>`).join('')}</div>
          ${footer(card, 'لنبدأ')}</div></div>`
      case 'handover':
        return `<div class="full"><div class="box"><div class="eyebrow">تسليم واستلام</div><h1>${card.from ? 'ينتقل العمل إلى ' : 'يبدأ العمل مع '}${esc(card.to.title)}</h1>
          <div class="hand">${card.from ? `<div class="person">${avatar(card.from)}<div class="name">${esc(card.from.title)}</div><div class="login">${esc(card.from.login)}</div></div><div class="arrow">←</div>` : '<div></div><div></div>'}
          <div class="person">${avatar(card.to)}<div class="name">${esc(card.to.title)}</div><div class="login">${esc(card.to.login)}</div></div></div>
          <div class="ho"><div><b>ما الذي استلمه</b>${rich(card.gives)}</div><div><b>ما المطلوب منه الآن</b>${rich(card.needs)}</div></div>
          ${footer(card, 'سجّل الدخول')}</div></div>`
      case 'brief':
        return `<div class="scrim"></div><div class="panel ${panelHidden ? 'hidden' : ''}"><header><div class="meta"><span>${esc(card.stageTitle)}</span><span>الخطوة ${esc(card.step)}</span></div>
          <h2>${esc(card.title)}</h2>${chip(card.role)}</header><div class="body"><div class="path">${esc(card.path)}</div>
          <div class="sec"><h3>لماذا هذه الخطوة؟</h3>${rich(card.why)}</div>
          <div class="sec"><h3>ما الذي سنفعله الآن</h3><ol>${card.doing.map((line: string) => `<li>${rich(line)}</li>`).join('')}</ol></div>
          ${card.watch ? `<div class="watch">${rich(card.watch)}</div>` : ''}</div>${footer(card, 'نفّذ الخطوة')}${state.auto ? '<div class="bar" id="bar"></div>' : ''}</div>`
      case 'gate': {
        const r = card.rect
        const low = r.top + r.height / 2 < window.innerHeight / 2
        return `<div class="target" style="left:${r.left - 6}px;top:${r.top - 6}px;width:${r.width + 12}px;height:${r.height + 12}px"></div>
          <div class="gate ${low ? 'low' : 'high'} ${panelHidden ? 'hidden' : ''}"><header><span>الخطوة ${esc(card.step)} · ${esc(card.title)} · الجزء ${card.part}</span>${chip(card.role)}</header>
          <div class="body">${card.filled.length ? `<div class="sec" style="margin:0"><h3>ما أدخلناه</h3><table class="facts">${card.filled.map(([k, v]: [string, string]) => `<tr><td>${esc(k)}</td><td>${esc(v)}</td></tr>`).join('')}</table></div>` : ''}
          <div class="press">التالي: نضغط <span class="ui">${esc(card.action)}</span></div></div>${footer(card, 'اضغط')}${state.auto ? '<div class="bar" id="bar"></div>' : ''}</div>`
      }
      case 'result':
        return `<div class="panel ${panelHidden ? 'hidden' : ''}"><header><div class="meta"><span>تمّت الخطوة</span><span>${esc(card.step)}</span></div><h2>${esc(card.title)}</h2>${chip(card.role)}</header>
          <div class="body"><div class="ok">✓ النتيجة</div>${card.lines.map((line: string) => `<p style="margin:0 0 8px">${rich(line)}</p>`).join('')}
          ${card.facts.length ? `<table class="facts">${card.facts.map(([k, v]: [string, string]) => `<tr><td>${esc(k)}</td><td>${esc(v)}</td></tr>`).join('')}</table>` : ''}
          ${card.next ? `<div class="next"><b>التالي:</b> ${rich(card.next)}</div>` : ''}</div>${footer(card, 'التالي')}${state.auto ? '<div class="bar" id="bar"></div>' : ''}</div>`
      case 'error':
        return `<div class="scrim"></div><div class="panel err"><header><div class="meta"><span>تعذّر التنفيذ التلقائي</span><span>${esc(card.step)}</span></div><h2>${esc(card.title)}</h2></header>
          <div class="body"><p>${esc(card.message)}</p><div class="watch">يمكنك إكمال الخطوة يدوياً في الشاشة ثم الضغط على <kbd>→</kbd> للمتابعة، أو <kbd>R</kbd> لإعادة المحاولة، أو <kbd>Q</kbd> للإنهاء.</div></div>
          ${footer(card, 'أكملتُها — تابع')}</div>`
      case 'end':
        return `<div class="full"><div class="box"><div class="eyebrow">نهاية الدورة</div><h1>${esc(card.title)}</h1>${card.lines.map((line: string) => `<p class="lead">${rich(line)}</p>`).join('')}
          <footer><span></span><button class="go" data-key="quit">إنهاء العرض <kbd>Q</kbd></button></footer></div></div>`
    }
    return ''
  }

  function render(next?: { mode: string; [k: string]: unknown }): void {
    if (next) { if (next.mode === 'card' && (next as any).card !== (state as any).card) panelHidden = false; state = next }
    const shadow = ensure()
    if (!shadow) return
    const layer = shadow.getElementById('layer')!
    if (state.mode === 'card') layer.innerHTML = cardHtml((state as any).card)
    else if (state.mode === 'ribbon') layer.innerHTML = `<div class="ribbon"><span class="spin"></span>${avatarHtml((state as any).role)}<b>${esc((state as any).role.title)}</b><span style="opacity:.85">${esc(state.text)}</span></div>`
    else layer.innerHTML = ''
    layer.querySelectorAll<HTMLElement>('[data-key]').forEach((el) => el.addEventListener('click', () => void window.__walkKey?.(el.dataset.key!)))
    const bar = shadow.getElementById('bar')
    if (bar && (state as any).auto) {
      bar.style.width = '0%'
      bar.animate([{ width: '0%' }, { width: '100%' }], { duration: Number((state as any).autoMs) || 6000, fill: 'forwards' })
    }
    ring = null
  }
  function avatarHtml(role: { short: string; color: string }) { return avatar(role) }

  window.__walkRender = (next) => render(next as any)

  window.addEventListener('keydown', (event) => {
    if (state.mode !== 'card') return
    // Presentation clickers send ArrowRight/PageDown for "next" and ArrowLeft/PageUp for "back".
    const map: Record<string, string> = { ArrowRight: 'next', ArrowLeft: 'back', ' ': 'next', Enter: 'next', PageDown: 'next', PageUp: 'back', r: 'retry', R: 'retry', q: 'quit', Q: 'quit', p: 'auto', P: 'auto', h: 'hide', H: 'hide' }
    const key = map[event.key]
    if (!key) return
    event.preventDefault(); event.stopImmediatePropagation()
    if (key === 'hide') { panelHidden = !panelHidden; render(); return }
    void window.__walkKey?.(key)
  }, true)

  // Make automation visible: ring the focused control, ripple every click.
  document.addEventListener('focusin', (event) => {
    if (state.mode !== 'ribbon') return
    const target = event.target as HTMLElement | null
    if (!target || target === host || typeof target.getBoundingClientRect !== 'function') return
    const shadow = ensure(); if (!shadow) return
    if (!ring || !ring.isConnected) { ring = document.createElement('div'); ring.className = 'ring'; shadow.appendChild(ring) }
    const rect = target.getBoundingClientRect()
    Object.assign(ring.style, { left: `${rect.left - 4}px`, top: `${rect.top - 4}px`, width: `${rect.width + 8}px`, height: `${rect.height + 8}px` })
  }, true)
  document.addEventListener('pointerdown', (event) => {
    if (state.mode !== 'ribbon') return
    const shadow = ensure(); if (!shadow) return
    const dot = document.createElement('div'); dot.className = 'ripple'
    dot.style.left = `${event.clientX}px`; dot.style.top = `${event.clientY}px`
    shadow.appendChild(dot); setTimeout(() => dot.remove(), 700)
  }, true)

  const restore = () => { void window.__walkState?.().then((saved) => render(saved as any)).catch(() => undefined) }
  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', restore); else restore()
  // React may replace <html> children on first render; re-attach if the host is dropped.
  new MutationObserver(() => { if (host && !host.isConnected && state.mode !== 'none') render() })
    .observe(document, { childList: true, subtree: true })
}

export class Presenter {
  private state: OverlayState = { mode: 'none' }
  private waiter: ((key: Key) => void) | null = null
  auto = false
  autoMs = 7000

  private constructor(private readonly page: () => Page) {}

  static async attach(context: BrowserContext, page: () => Page): Promise<Presenter> {
    const presenter = new Presenter(page)
    await context.exposeBinding('__walkKey', (_source, key: string) => presenter.onKey(key))
    await context.exposeBinding('__walkState', () => presenter.state)
    // tsx/esbuild wraps named inner functions in __name(); define it in the page too.
    await context.addInitScript({ content: `var __name = (target) => target;\n(${overlayScript.toString()})()` })
    return presenter
  }

  private onKey(raw: string): void {
    if (raw === 'auto') {
      this.auto = !this.auto
      if (this.state.mode === 'card') void this.paint({ ...this.state, auto: this.auto })
      if (this.auto && this.waiter) { const resolve = this.waiter; this.waiter = null; setTimeout(() => resolve('next'), 1200) }
      return
    }
    const key = raw as Key
    if (this.waiter && ['next', 'back', 'retry', 'quit'].includes(key)) {
      const resolve = this.waiter; this.waiter = null; resolve(key)
    }
  }

  async paint(state: OverlayState): Promise<void> {
    this.state = state
    try {
      await this.page().evaluate((s) => window.__walkRender?.(s), state)
    } catch {
      // The page is mid-navigation; the init script restores the state on load.
    }
  }

  /** Show a card and wait for the presenter. */
  async show(card: Card, position = ''): Promise<Key> {
    const autoMs = card.kind === 'brief' ? 9000 : card.kind === 'result' ? 7000 : card.kind === 'gate' ? 4000 : card.kind === 'error' ? 3_600_000 : 6000
    await this.paint({ mode: 'card', card, position, auto: this.auto, autoMs })
    return await new Promise<Key>((resolve) => {
      this.waiter = resolve
      if (this.auto && card.kind !== 'error' && card.kind !== 'end') {
        setTimeout(() => { if (this.waiter === resolve) { this.waiter = null; resolve('next') } }, autoMs)
      }
    })
  }

  /** Small non-blocking ribbon while an action drives the app. */
  async working(text: string, role: Role): Promise<void> {
    await this.paint({ mode: 'ribbon', text, role })
  }

  async clear(): Promise<void> {
    await this.paint({ mode: 'none' })
  }
}
