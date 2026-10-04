import { clickAndWaitForApi } from '../act.js'
import { HarnessError } from '../errors.js'
import { onScreen } from './_ui.js'
import type { ActionOptions, ActionPage } from './types.js'

export type T3ClockSegment = {
  clockIn: string
  clockOut: string
  endsNextDay?: boolean
  startsNextDay?: boolean
}

export type T3PersonDay = {
  worker: string
  date: string
  siteName: string
  departmentName: string
}

async function selectScope(page: ActionPage, input: Pick<T3PersonDay, 'siteName' | 'departmentName'>): Promise<void> {
  for (const [testId, label] of [['t3-site', input.siteName], ['t3-department', input.departmentName]] as const) {
    const control = page.getByTestId(testId)
    await page.waitForFunction(({ id, text }) =>
      [...document.querySelectorAll(`[data-testid="${id}"] option`)].some((option) => option.textContent?.includes(text)),
    { id: testId, text: label })
    const value = await control.locator('option').evaluateAll((options, text) =>
      options.find((option) => option.textContent?.includes(text as string))?.getAttribute('value') ?? null,
      label,
    )
    if (!value) throw new HarnessError('SELECTOR_NOT_FOUND', `T-3 scope ${label} is absent.`)
    if (await control.inputValue() !== value) await control.selectOption(value)
  }
}

async function navigateToWeek(page: ActionPage, date: string, timeoutMs: number): Promise<void> {
  const range = page.getByTestId('t3-week-range')
  await range.waitFor({ state: 'visible', timeout: timeoutMs })
  for (let attempt = 0; attempt < 80; attempt += 1) {
    const start = await range.getAttribute('data-week-start')
    const end = await range.getAttribute('data-week-end')
    if (!start || !end) throw new HarnessError('SELECTOR_NOT_FOUND', 'T-3 week range has no ISO date boundaries.')
    if (date >= start && date <= end) return
    const button = page.getByTestId(date < start ? 't3-week-previous' : 't3-week-next')
    await button.click()
    await page.waitForFunction(({ oldStart }) =>
      document.querySelector('[data-testid="t3-week-range"]')?.getAttribute('data-week-start') !== oldStart,
    { oldStart: start }, { timeout: timeoutMs })
  }
  throw new HarnessError('CONFIGURATION', `T-3 could not navigate to the week containing ${date}.`)
}

async function findCell(page: ActionPage, input: T3PersonDay) {
  const cell = page.locator(`[data-testid="t3-cell"][data-person-key="${input.worker}"][data-col-key="${input.date}"]`)
  try {
    await cell.waitFor({ state: 'attached', timeout: 30_000 })
  } catch (cause) {
    const visibleKeys = await page.getByTestId('t3-cell').evaluateAll((cells) => cells.map((item) => ({
      worker: item.getAttribute('data-person-key'),
      date: item.getAttribute('data-col-key'),
    }))).catch(() => [])
    throw new HarnessError('SELECTOR_NOT_FOUND', `T-3 has no ${input.worker} cell for ${input.date} after waiting for the weekly grid. Visible cell keys: ${JSON.stringify(visibleKeys.slice(0, 12))}`, { cause })
  }
  const count = await cell.count()
  if (count !== 1) throw new HarnessError(count ? 'SELECTOR_AMBIGUOUS' : 'SELECTOR_NOT_FOUND', `T-3 has no unique ${input.worker} cell for ${input.date}.`)
  return cell
}

export async function readPersonDay(page: ActionPage, input: T3PersonDay, opts: ActionOptions = {}) {
  return onScreen(page, 'T-3', 'readPersonDay', opts, async () => {
    await selectScope(page, input)
    await navigateToWeek(page, input.date, opts.config?.timeoutMs ?? 30_000)
    const cell = await findCell(page, input)
    return {
      date: input.date,
      worker: input.worker,
      text: (await cell.innerText()).trim(),
      title: await cell.getAttribute('title'),
      contractId: await cell.getAttribute('data-row-key'),
      recordId: (await cell.getAttribute('data-record-id')) || null,
    }
  })
}

/** Create or replace the day's complete segment set through T-3's clock sheet. */
export async function writeManualSegments(page: ActionPage, input: T3PersonDay & {
  clockIn?: string
  clockOut?: string
  segments?: readonly T3ClockSegment[]
  reasonCode: string
  note: string
}, opts: ActionOptions = {}) {
  return onScreen(page, 'T-3', 'writeManualSegments', opts, async () => {
    const segments = input.segments ?? (input.clockIn && input.clockOut
      ? [{ clockIn: input.clockIn, clockOut: input.clockOut }]
      : [])
    if (!segments.length) throw new HarnessError('CONFIGURATION', 'T-3 segment write requires IN and OUT clocks for every segment.')
    await selectScope(page, input)
    await navigateToWeek(page, input.date, opts.config?.timeoutMs ?? 30_000)
    const cell = await findCell(page, input)
    const recordId = (await cell.getAttribute('data-record-id')) || null
    await cell.click()
    const sheet = page.getByTestId('dialog-t3-segments')
    await sheet.waitFor({ state: 'visible', timeout: opts.config?.timeoutMs ?? 30_000 })

    const add = sheet.getByTestId('t3-seg-add')
    let rows = sheet.getByTestId('t3-seg-row')
    while (await rows.count() < segments.length) {
      await add.click()
      rows = sheet.getByTestId('t3-seg-row')
    }
    while (await rows.count() > segments.length) {
      await rows.last().getByTestId('t3-seg-remove').click()
      rows = sheet.getByTestId('t3-seg-row')
    }
    for (const [index, segment] of segments.entries()) {
      const row = rows.nth(index)
      await row.getByTestId(`t3-seg-in-${index}`).fill(segment.clockIn)
      await row.getByTestId(`t3-seg-out-${index}`).fill(segment.clockOut)
      const ends = row.getByTestId('t3-seg-ends-next-day')
      if (segment.endsNextDay && !(await ends.isChecked())) await ends.check()
      if (!segment.endsNextDay && await ends.isChecked()) await ends.uncheck()
      if (segment.startsNextDay) {
        const starts = row.getByTestId('t3-seg-starts-next-day')
        await starts.waitFor({ state: 'visible' })
        if (!(await starts.isChecked())) await starts.check()
      }
    }
    const reason = sheet.getByTestId('t3-edit-reason')
    const value = await reason.locator('option').evaluateAll((options, code) =>
      options.find((option) => option.textContent?.includes(code as string))?.getAttribute('value') ?? null,
      input.reasonCode,
    )
    if (!value) throw new HarnessError('SELECTOR_NOT_FOUND', `T-3 reason ${input.reasonCode} is absent.`)
    await reason.selectOption(value)
    await sheet.getByTestId('t3-edit-note').fill(input.note)
    const result = await clickAndWaitForApi(sheet.getByTestId('dialog-confirm'), {
      page,
      method: recordId ? 'PUT' : 'POST',
      urlPattern: recordId ? new RegExp(`/api/attendance/${recordId}/segments(?:\\?|$)`) : /\/api\/attendance\/manual(?:\?|$)/,
      timeoutMs: opts.config?.timeoutMs ?? 30_000,
    })
    await sheet.waitFor({ state: 'hidden' })
    return { ...result, recordIdBefore: recordId, clocks: segments }
  })
}
