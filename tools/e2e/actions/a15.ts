import { clickAndWaitForApi } from '../index.js'
import { HarnessError } from '../errors.js'
import { choose, onScreen, readTable } from './_ui.js'
import type { ActionOptions, ActionPage } from './types.js'

// A-15 registry controls lack data-testids; Arabic accessible labels are retained as
// fallbacks until app-side IDs are added (tracked in Run 03).
function deviceDialog(page: ActionPage) {
  return page.locator('div.fixed.inset-0.z-50 > div').filter({ hasText: 'إضافة جهاز بصمة جديد' }).last()
}

function deviceField(dialog: ReturnType<typeof deviceDialog>, label: string) {
  return dialog.locator('label').filter({ hasText: label }).first().locator('xpath=..').locator('input, select, textarea').first()
}

async function chooseDeviceSite(select: ReturnType<ActionPage['locator']>, key: string) {
  const options = await select.locator('option').evaluateAll((nodes) => nodes.map((node) => ({
    value: (node as HTMLOptionElement).value,
    text: (node.textContent ?? '').trim(),
  })))
  const matches = options.filter((option) => option.value === key || option.text === key || option.text.split(' — ').some((part) => part.trim() === key))
  if (matches.length !== 1) throw new HarnessError(matches.length ? 'SELECTOR_AMBIGUOUS' : 'SELECTOR_NOT_FOUND', `A-15 could not identify one site option for ${key}.`)
  await select.selectOption(matches[0]!.value)
}

export async function readDevices(page: ActionPage, opts: ActionOptions = {}) {
  return onScreen(page, 'A-15', 'readDevices', opts, async () => {
    await page.getByRole('button', { name: 'إضافة جهاز', exact: true }).waitFor({ state: 'visible' })
    const table = page.locator('main table').first()
    return await table.count() ? readTable(table) : []
  })
}

export async function createDevice(page: ActionPage, input: {
  serial: string; name?: string; model: string; site: string; location: string; source?: string; pollMinutes?: number
}, opts: ActionOptions = {}) {
  return onScreen(page, 'A-15', 'createDevice', opts, async () => {
    await page.getByRole('button', { name: 'إضافة جهاز', exact: true }).click()
    const dialog = deviceDialog(page)
    await dialog.waitFor({ state: 'visible' })
    await deviceField(dialog, 'الرقم التسلسلي').fill(input.serial)
    if (input.name) await deviceField(dialog, 'اسم الجهاز').fill(input.name)
    await deviceField(dialog, 'الموديل').fill(input.model)
    await chooseDeviceSite(deviceField(dialog, 'الموقع — ربط الرقم التسلسلي بالموقع'), input.site)
    await deviceField(dialog, 'الموضع الفعلي').fill(input.location)
    if (input.source) await choose(deviceField(dialog, 'مصدر إسناد البطاقة'), input.source)
    if (input.pollMinutes) await deviceField(dialog, 'جدولة السحب (دقيقة)').fill(String(input.pollMinutes))
    return clickAndWaitForApi(dialog.getByRole('button', { name: 'حفظ وربط بالموقع', exact: true }), { page, method: 'POST', urlPattern: '/api/devices' })
  })
}
