import { HarnessError, ProductError } from '../errors.js'
import { onScreen, readTable } from './_ui.js'
import type { ActionOptions, ActionPage } from './types.js'

type VersionKind = 'audit' | 'post_audit' | 'payment'
type VersionKey = { kind: VersionKind; sequence: number; runId?: string }
const VERSION_LABEL: Record<VersionKind, string> = {
  audit: 'تدقيق',
  post_audit: 'ما بعد التدقيق',
  payment: 'الصرف',
}

async function versionOption(page: ActionPage, testId: string, key: VersionKey) {
  const picker = page.getByTestId(testId)
  await picker.waitFor({ state: 'visible' })
  const options = await picker.locator('option').evaluateAll((items) => items.map((item) => ({
    value: (item as HTMLOptionElement).value,
    label: (item.textContent ?? '').replace(/\s+/g, ' ').trim(),
  })))
  const expectedLabel = `${VERSION_LABEL[key.kind]} · #${key.sequence}`
  if (key.runId && !/^[A-Za-z0-9_-]{8,64}$/.test(key.runId)) {
    throw new HarnessError('CONFIGURATION', 'P-3 runId must be an ID returned by the product.')
  }
  const matches = options.filter((option) => option.label === expectedLabel && (!key.runId || option.value === key.runId))
  if (matches.length !== 1) {
    throw new HarnessError(matches.length ? 'SELECTOR_AMBIGUOUS' : 'SELECTOR_NOT_FOUND', `P-3 expected one ${key.kind} run #${key.sequence}; found ${matches.length}.`)
  }
  return { picker, value: matches[0]!.value, label: matches[0]!.label }
}

/** Compare by visible kind/sequence; an optional returned run ID disambiguates periods sharing those labels. */
export async function readComparison(page: ActionPage, input: { before: VersionKey; after: VersionKey }, opts: ActionOptions = {}) {
  const responses: import('playwright-core').Response[] = []
  const captureDiff = (response: import('playwright-core').Response) => {
    if (response.request().method() !== 'GET') return
    if (/\/api\/payroll\/runs\/[^/]+\/diff\/[^/]+$/.test(new URL(response.url()).pathname)) responses.push(response)
  }
  page.on('response', captureDiff)
  try {
    return await onScreen(page, 'P-3', 'readComparison', opts, async () => {
      const before = await versionOption(page, 'p3-before-version', input.before)
      const after = await versionOption(page, 'p3-after-version', input.after)
      if (before.value === after.value) throw new HarnessError('CONFIGURATION', 'P-3 cannot compare a payroll run with itself.')

      const desiredPath = `/api/payroll/runs/${before.value}/diff/${after.value}`
      const alreadyLoaded = async () => await before.picker.inputValue() === before.value && await after.picker.inputValue() === after.value
      const wasAlreadySelected = await alreadyLoaded()
      if (!wasAlreadySelected) {
        if (await before.picker.inputValue() !== before.value) await before.picker.selectOption(before.value)
        if (await after.picker.inputValue() !== after.value) await after.picker.selectOption(after.value)
      }
      await page.waitForLoadState('networkidle')
      let response = [...responses].reverse().find((item) => new URL(item.url()).pathname.endsWith(desiredPath))
      if (!response && wasAlreadySelected) {
        // A prior call may have populated the page query cache before this action attached
        // its response listener. Reload the same read-only screen once to capture the
        // server envelope for the already-selected pair.
        await page.reload()
        await page.getByTestId('p3-before-version').waitFor({ state: 'visible' })
        await page.waitForLoadState('networkidle')
        response = [...responses].reverse().find((item) => new URL(item.url()).pathname.endsWith(desiredPath))
      }
      if (!response) throw new HarnessError('TIMEOUT', `P-3 did not load the selected diff ${input.before.kind} #${input.before.sequence} → ${input.after.kind} #${input.after.sequence}.`)
      if (!response.ok()) {
        throw new ProductError('API_NON_2XX', `P-3 comparison returned HTTP ${response.status()}.`, {
          status: response.status(), payload: await response.text(),
        })
      }
      const diff = await response.json() as {
        total_row_count?: number
        totals?: { before?: string; after?: string; delta?: string }
      }
      const rows = await readTable(page.locator('table').first())
      return {
        before: { kind: input.before.kind, sequence: input.before.sequence, runId: before.value, label: before.label },
        after: { kind: input.after.kind, sequence: input.after.sequence, runId: after.value, label: after.label },
        totalRowCount: Number(diff.total_row_count ?? 0),
        totals: diff.totals ?? {},
        rows,
      }
    })
  } finally {
    page.off('response', captureDiff)
  }
}
