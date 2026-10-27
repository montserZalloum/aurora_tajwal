import { clickAndWaitForApi, HarnessError } from '../index.js'
import { onScreen } from './_ui.js'
import type { ActionOptions, ActionPage } from './types.js'

export type CycleSegmentInput = { shift: string; days: number }
export async function listCycles(page: ActionPage, opts: ActionOptions = {}) {
  return onScreen(page, 'R-2', 'listCycles', opts, async () => {
    await page.getByTestId('r2-row').first().waitFor({ state: 'visible' })
    return page.getByTestId('r2-row').evaluateAll(rows => rows.map(row => ({ code: row.getAttribute('data-row-key') ?? '', text: (row.textContent ?? '').trim() })))
  })
}
/** Selects a saved cycle and reads its 28-day name/window preview without writing. */
export async function inspectCycleProjection(page: ActionPage, input: { cycle: string; from?: string }, opts: ActionOptions = {}) {
  return onScreen(page, 'R-2', 'inspectCycleProjection', opts, async () => {
    const rows = page.getByTestId('r2-row').filter({ hasText: input.cycle })
    const count = await rows.count()
    if (count !== 1) throw new HarnessError(count ? 'SELECTOR_AMBIGUOUS' : 'SELECTOR_NOT_FOUND', `Could not identify one R-2 cycle row for ${input.cycle}.`)
    await rows.first().click()
    if (input.from) {
      await page.getByTestId('r2-project-from').or(page.locator('input[type="date"]')).first().fill(input.from)
      await page.getByTestId('r2-projection-day').first().getByText(`${input.from.slice(8, 10)}/${input.from.slice(5, 7)}`, { exact: true }).waitFor({ state: 'visible' })
    }
    const days = page.getByTestId('r2-projection-day')
    await days.first().waitFor({ state: 'visible' })
    const projection = await days.allInnerTexts()
    return { cycle: input.cycle, projection, namedWindows: projection.filter(text => /\d{2}:\d{2}–\d{2}:\d{2}/.test(text)) }
  })
}
export async function createCycle(page: ActionPage, input: { code: string; name: string; site: string; department?: string; lengthDays: number; anchorDate: string; segments: CycleSegmentInput[] }, opts: ActionOptions = {}) {
  return onScreen(page, 'R-2', 'createCycle', opts, async () => {
    await page.getByTestId('r2-add-cycle').click()
    const dialog = page.getByTestId('dialog-create-cycle')
    await dialog.waitFor({ state: 'visible' })
    await dialog.getByTestId('r2-create-code').fill(input.code)
    await dialog.getByTestId('r2-name').fill(input.name)
    await dialog.getByTestId('r2-create-site').selectOption({ label: input.site }).catch(() => dialog.getByTestId('r2-create-site').selectOption(input.site))
    const scope = dialog.getByTestId('r2-create-scope')
    await scope.waitFor({ state: 'visible' })
    await scope.selectOption(input.department ? { label: input.department } : { label: 'كل أقسام الموقع' }).catch(() => scope.selectOption(input.department ?? 'site-wide'))
    await dialog.getByTestId('r2-create-length').fill(String(input.lengthDays))
    await dialog.getByTestId('r2-anchor-date').fill(input.anchorDate)
    for (let i = 0; i < input.segments.length; i++) {
      if (i) await dialog.getByTestId('r2-add-segment').click()
      const segment = dialog.getByTestId('r2-segment-shift-input').nth(i)
      if (input.segments[i]!.shift) {
        await segment.fill(input.segments[i]!.shift)
        const options = dialog.getByTestId('r2-segment-shift-option').filter({ hasText: input.segments[i]!.shift })
        await options.first().waitFor({ state: 'visible' })
        const count = await options.count()
        if (count !== 1) throw new Error(`R-2 shift option "${input.segments[i]!.shift}" matched ${count} visible options`)
        await options.first().click()
      }
      await dialog.getByTestId('r2-segment-days').nth(i).fill(String(input.segments[i]!.days))
    }
    return clickAndWaitForApi(dialog.getByTestId('r2-save'), { page, method: 'POST', urlPattern: '/api/cycles' })
  })
}

export async function generatePatterns(page: ActionPage, input: { cycle: string; from: string; to: string; periodKind: string; patternCode: string }, opts: ActionOptions = {}) {
  return onScreen(page, 'R-2', 'generatePatterns', opts, async () => {
    await page.getByTestId('r2-row').filter({ hasText: input.cycle }).first().click()
    await page.getByTestId('r2-generate').first().click()
    const dialog = page.getByTestId('dialog-generate-cycle')
    await dialog.waitFor({ state: 'visible' })
    await dialog.getByTestId('r2-generate-from').fill(input.from)
    await dialog.getByTestId('r2-generate-to').fill(input.to)
    await dialog.getByTestId('r2-period-kind').selectOption(input.periodKind)
    await dialog.getByTestId('r2-pattern-code').fill(input.patternCode)
    return clickAndWaitForApi(dialog.getByTestId('r2-generate'), { page, method: 'POST', urlPattern: /\/api\/cycles\/[^/]+\/generate$/ })
  })
}
