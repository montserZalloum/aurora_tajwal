import { clickAndWaitForApi } from '../act.js'
import { gotoScreen } from '../nav.js'
import { chooseMonth, choosePerson, monthPicker, readTable, withEvidence } from './_ui.js'
import type { ActionOptions, ActionPage } from './types.js'

export interface SettlementInstruction { person: string; settlement: unknown; instruction: unknown }

async function peopleForAll(page: ActionPage, opts: ActionOptions): Promise<string[]> {
  await gotoScreen(page, 'E-1', {}, { config: opts.config })
  const keys: string[] = []
  for (;;) {
    await page.getByTestId('e1-row').first().waitFor({ state: 'visible' })
    keys.push(...await page.getByTestId('e1-row').evaluateAll((rows) => rows.map((row) => row.getAttribute('data-row-key') ?? '').filter(Boolean)))
    const next = page.getByTestId('e1-pager-next')
    if (!await next.count() || await next.isDisabled()) break
    await next.click()
  }
  return [...new Set(keys)]
}

export async function settle(page: ActionPage, input: { month: string; aliases: string[] | 'all' }, opts: ActionOptions = {}): Promise<SettlementInstruction[]> {
  return withEvidence(page, opts, { name: 'settle', screen: 'P-12', expected: 'One instruction per settled person' }, async () => {
    const people = input.aliases === 'all' ? await peopleForAll(page, opts) : input.aliases
    const results: SettlementInstruction[] = []
    for (const person of people) {
      await gotoScreen(page, 'P-12', {}, { config: opts.config })
      await choosePerson(page, person, 'p12-person-input', 'p12-person-option')
      await chooseMonth(await monthPicker(page, 'p12-month'), input.month)
      const slips = await readTable(page.locator('table').first())
      if (!slips.length && input.aliases === 'all') continue
      const assembly = await clickAndWaitForApi(page.getByTestId('p12-assemble').or(page.getByRole('button', { name: 'تجميع قسائم الشخص' })), { page, method: 'POST', urlPattern: '/api/settlements' })
      const instruction = await clickAndWaitForApi(page.getByTestId('p12-settle').or(page.getByRole('button', { name: 'اعتماد تعليمة الصرف' })), { page, method: 'POST', urlPattern: '/settle' })
      results.push({ person, settlement: assembly.json, instruction: instruction.json })
    }
    return results
  })
}
