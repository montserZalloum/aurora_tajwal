import assert from 'node:assert/strict'
import { launchBrowser } from '../browser.js'
import { loadConfig } from '../config.js'
import { chooseMonth } from './_ui.js'

export async function runMonthPickerReadySmoke(): Promise<void> {
  const browser = await launchBrowser(loadConfig())
  try {
    const page = await browser.newPage()
    await page.setContent('<main></main><script>setTimeout(function(){document.querySelector("main").innerHTML = \'<div data-month-picker><select><option value="2026-01">كانون الثاني</option><option value="2026-07">تموز</option></select></div>\'}, 100)</script>')
    await chooseMonth(page.locator('[data-month-picker]'), '2026-07')
    assert.equal(await page.locator('select').inputValue(), '2026-07')
    await page.setContent('<input type="month" value="2026-01">')
    await chooseMonth(page.locator('input'), '2026-07')
    assert.equal(await page.locator('input').inputValue(), '2026-07')
    await page.setContent('<select><option value="2026-01">كانون الثاني</option><option value="2026-07">تموز</option></select>')
    await chooseMonth(page.locator('select'), '2026-07')
    assert.equal(await page.locator('select').inputValue(), '2026-07')
    process.stdout.write('PASS month-picker-ready: delayed native picker, direct month input and native select\n')
  } finally { await browser.close() }
}
