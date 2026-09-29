import { appendFileSync, existsSync, mkdirSync, rmSync, writeFileSync } from 'node:fs'
import path from 'node:path'
import { spawnSync } from 'node:child_process'
import type { Page } from 'playwright-core'
import { loadConfig, type E2EConfig } from './config.js'
import { HarnessError, ProductError, asHarnessError } from './errors.js'

export type Verdict = 'PASS' | 'FAIL' | 'BLOCKED' | 'HARNESS-RETRY'

export interface StepSpec<T = unknown> {
  name: string
  actor: string
  screen: string
  action: string
  expected: string
  observed?: string | ((result: T | undefined, error?: unknown) => string)
}

export interface StepEvidence {
  startedAt: string
  finishedAt: string
  beforeScreenshot?: string
  afterScreenshot?: string
  traceChunk?: string
  verdict: Verdict
}

export interface StepOptions {
  /** Default full. Shot writes the journey row and only an after screenshot. */
  evidence?: 'full' | 'shot'
  /** Exact screenshot stem for an action's shot evidence. */
  evidenceKey?: string
}

const PYTHON_TRACE_SANITIZER = String.raw`
import json, os, sys, zipfile
archive=sys.argv[1]
temporary=archive+'.safe'
with zipfile.ZipFile(archive,'r') as source, zipfile.ZipFile(temporary,'w',zipfile.ZIP_DEFLATED) as target:
    for entry in source.infolist():
        name=entry.filename
        if name == 'trace.network' or name.startswith('resources/'):
            continue
        content=source.read(name)
        if name == 'trace.trace':
            kept=[]
            for line in content.splitlines():
                try:
                    if json.loads(line).get('type') == 'console':
                        continue
                except Exception:
                    pass
                kept.append(line)
            content=b'\n'.join(kept)+b'\n'
        target.writestr(entry, content)
os.replace(temporary, archive)
`

let stepSequence = 0

export function ammanTimestamp(date = new Date()): string {
  const local = new Intl.DateTimeFormat('sv-SE', {
    timeZone: 'Asia/Amman',
    dateStyle: 'short',
    timeStyle: 'medium',
  }).format(date).replace(' ', 'T')
  const zone = new Intl.DateTimeFormat('en-US', {
    timeZone: 'Asia/Amman',
    timeZoneName: 'longOffset',
  }).formatToParts(date).find((part) => part.type === 'timeZoneName')?.value ?? 'GMT+00:00'
  const offset = zone === 'GMT' ? '+00:00' : zone.replace(/^GMT/, '')
  return `${local}${offset}`
}

function safeSegment(value: string): string {
  return value.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '').slice(0, 64) || 'step'
}

function markdown(value: string): string {
  return value.replaceAll('|', '\\|').replaceAll('\n', ' ').replaceAll('\r', ' ')
}

function ensureJourneyLog(runDir: string): string {
  mkdirSync(runDir, { recursive: true, mode: 0o700 })
  const logPath = path.join(runDir, 'journey-log.md')
  if (!existsSync(logPath)) {
    writeFileSync(
      logPath,
      '# Journey log — Tajwal UI QA\n\n| Time (Asia/Amman) | Actor | Screen | Action | Expected | Observed | Evidence | Verdict |\n|---|---|---|---|---|---|---|---|\n',
      { encoding: 'utf8', mode: 0o600 },
    )
  }
  return logPath
}

function relativePath(runDir: string, filePath: string | undefined): string {
  return filePath ? path.relative(runDir, filePath).split(path.sep).join('/') : 'not captured'
}

function verdictFor(error: unknown): Verdict {
  if (error === undefined) return 'PASS'
  if (error instanceof ProductError) return 'FAIL'
  if (error instanceof HarnessError) {
    if (error.retryable) return 'HARNESS-RETRY'
    return 'BLOCKED'
  }
  return 'BLOCKED'
}

function observedText<T>(spec: StepSpec<T>, result: T | undefined, error: unknown): string {
  if (typeof spec.observed === 'function') return spec.observed(result, error)
  if (typeof spec.observed === 'string') return spec.observed
  if (error instanceof ProductError) return `Product response or visible error (${error.kind}).`
  if (error instanceof HarnessError) return `Harness failure (${error.kind}).`
  return error === undefined ? 'Action completed.' : 'Unclassified step failure.'
}

function normalizeStepError(error: unknown): Error {
  if (error instanceof ProductError || error instanceof HarnessError) return error
  return asHarnessError(error, 'AUTOMATION', 'The step failed in the automation harness.')
}

function screenshotPath(config: E2EConfig, label: string, stem: string): string {
  return path.join(config.runDir, 'screenshots', `${stem}-${label}.png`)
}

async function capture(page: Page, filePath: string): Promise<void> {
  mkdirSync(path.dirname(filePath), { recursive: true, mode: 0o700 })
  try {
    await page.screenshot({ path: filePath, animations: 'disabled', fullPage: true, timeout: 15_000 })
  } catch (cause) {
    throw asHarnessError(cause, 'EVIDENCE', 'Could not capture a step screenshot.')
  }
}

export function sanitizeTraceArchive(archivePath: string): void {
  if (!existsSync(archivePath)) throw new HarnessError('EVIDENCE', 'The browser trace archive was not created.')
  const result = spawnSync('python3', ['-c', PYTHON_TRACE_SANITIZER, archivePath], {
    encoding: 'utf8',
    timeout: 30_000,
  })
  if (result.status !== 0) {
    try {
      rmSync(archivePath, { force: true })
    } catch {
      // Preserve the sanitizer failure as the primary error.
    }
    throw new HarnessError('EVIDENCE', 'Could not sanitize browser trace data; the raw archive was removed.')
  }
}

export async function step<T>(
  page: Page,
  spec: StepSpec<T>,
  fn: () => Promise<T> | T,
  config: E2EConfig = loadConfig(),
  options: StepOptions = {},
): Promise<T> {
  const shot = options.evidence === 'shot'
  const startedAt = ammanTimestamp()
  const stem = options.evidenceKey ? safeSegment(options.evidenceKey) : `${Date.now()}-${++stepSequence}-${safeSegment(spec.name)}`
  const beforeScreenshot = screenshotPath(config, 'before', stem)
  const afterScreenshot = shot && options.evidenceKey
    ? path.join(config.runDir, 'screenshots', `${stem}.png`)
    : screenshotPath(config, 'after', stem)
  const traceChunk = path.join(config.runDir, 'traces', `${stem}.zip`)
  let hasBefore = false
  let hasAfter = false
  let hasTrace = false
  let result: T | undefined
  let actionError: unknown
  let evidenceError: unknown

  if (!shot) {
    try {
      mkdirSync(path.dirname(traceChunk), { recursive: true, mode: 0o700 })
      await page.context().tracing.startChunk({ title: spec.name })
      await capture(page, beforeScreenshot)
      hasBefore = true
    } catch (cause) {
      actionError = asHarnessError(cause, 'EVIDENCE', 'Could not start step tracing or capture its before screenshot.')
    }
  }

  if (actionError === undefined) {
    try {
      result = await fn()
    } catch (cause) {
      actionError = normalizeStepError(cause)
    }
  }

  try {
    await capture(page, afterScreenshot)
    hasAfter = true
  } catch (cause) {
    evidenceError = cause
  }

  if (!shot) {
    try {
      await page.context().tracing.stopChunk({ path: traceChunk })
      sanitizeTraceArchive(traceChunk)
      hasTrace = true
    } catch (cause) {
      evidenceError ??= cause
    }
  }

  const finalError = actionError ?? evidenceError
  const verdict = verdictFor(finalError)
  const observed = observedText(spec, result, finalError)
  const finishedAt = ammanTimestamp()
  const logPath = ensureJourneyLog(config.runDir)
  const evidence = [
    `before: ${relativePath(config.runDir, hasBefore ? beforeScreenshot : undefined)}`,
    `after: ${relativePath(config.runDir, hasAfter ? afterScreenshot : undefined)}`,
    `trace: ${relativePath(config.runDir, hasTrace ? traceChunk : undefined)}`,
  ].join('<br>')
  try {
    appendFileSync(
      logPath,
      `| ${markdown(`${startedAt} – ${finishedAt}`)} | ${markdown(spec.actor)} | ${markdown(spec.screen)} | ${markdown(spec.action)} | ${markdown(spec.expected)} | ${markdown(observed)} | ${markdown(evidence)} | ${verdict} |\n`,
      { encoding: 'utf8', mode: 0o600 },
    )
  } catch (cause) {
    throw new HarnessError('IO', 'Could not append the step result to journey-log.md.', { cause })
  }

  if (actionError !== undefined) throw actionError
  if (evidenceError !== undefined) throw normalizeStepError(evidenceError)
  return result as T
}
