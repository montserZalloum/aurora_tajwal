import type { SsWageBoundsResponse } from '@tajwal/contracts'
import { clickAndWaitForApi } from '../act.js'
import { HarnessError } from '../errors.js'
import { onScreen } from './_ui.js'
import type { ActionOptions, ActionPage } from './types.js'

export interface WageBoundForm {
  valid_from: string
  ceiling: string
  floor?: string | null
  employee_rate: string
  employer_rate: string
}

function requireDecimal(value: string, field: string, scale: number, positive = false): void {
  const pattern = new RegExp(`^\\d+(?:\\.\\d{1,${scale}})?$`)
  if (!pattern.test(value) || (positive && Number(value) <= 0)) {
    throw new HarnessError('CONFIGURATION', `P-8 ${field} must be a decimal with at most ${scale} fractional digits${positive ? ' and greater than zero' : ''}.`)
  }
}

/** Create an open-ended effective wage bound through P-8's admin-only form. */
export async function setWageBound(page: ActionPage, input: WageBoundForm, opts: ActionOptions = {}) {
  return onScreen(page, 'P-8', 'setWageBound', opts, async () => {
    if (!/^\d{4}-\d{2}-\d{2}$/.test(input.valid_from) || Number.isNaN(Date.parse(`${input.valid_from}T00:00:00Z`))) {
      throw new HarnessError('CONFIGURATION', 'P-8 valid_from must be a calendar date in YYYY-MM-DD format.')
    }
    requireDecimal(input.ceiling, 'ceiling', 4, true)
    if (input.floor !== undefined && input.floor !== null && input.floor !== '') requireDecimal(input.floor, 'floor', 4)
    requireDecimal(input.employee_rate, 'employee rate', 6)
    requireDecimal(input.employer_rate, 'employer rate', 6)

    // Test IDs are primary; Arabic labels remain for builds predating this control set.
    await page.getByTestId('p8-bounds').or(page.getByRole('button', { name: 'حدود الأجر', exact: true })).first().click()
    const dialog = page.getByTestId('dialog-p8-wage-bounds')
      .or(page.getByRole('dialog', { name: 'حدود الأجر للضمان الاجتماعي' })).first()
    await dialog.waitFor({ state: 'visible', timeout: opts.config?.timeoutMs ?? 30_000 })
    const field = (id: string, label: string) => dialog.getByTestId(id).or(dialog.getByLabel(label, { exact: true })).first()
    await field('p8-bound-from', 'ساري من').fill(input.valid_from)
    await field('p8-bound-ceiling', 'الحد الأعلى').fill(input.ceiling)
    await field('p8-bound-floor', 'الحد الأدنى').fill(input.floor ?? '')
    await field('p8-bound-employee-rate', 'نسبة العامل').fill(input.employee_rate)
    await field('p8-bound-employer-rate', 'نسبة صاحب العمل').fill(input.employer_rate)

    const response = await clickAndWaitForApi<SsWageBoundsResponse>(
      dialog.getByTestId('p8-save-bounds').or(dialog.getByRole('button', { name: 'حفظ الحدود', exact: true })).first(),
      { page, method: 'PUT', urlPattern: /\/api\/ss-wage-bounds(?:\?|$)/ },
    )
    return {
      status: response.status,
      valid_from: input.valid_from,
      valid_to: null,
      ceiling: input.ceiling,
      floor: input.floor ?? null,
      employee_rate: input.employee_rate,
      employer_rate: input.employer_rate,
      source: 'P-8 manual',
      confirmed: false,
      response: response.json,
    }
  })
}
