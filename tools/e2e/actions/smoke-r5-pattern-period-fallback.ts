import assert from 'node:assert/strict'
import { launchBrowser } from '../browser.js'
import { loadConfig } from '../config.js'
import { choosePatternOption } from './r5.js'

export async function runR5PatternPeriodFallbackSmoke(): Promise<void> {
  const config = loadConfig()
  const browser = await launchBrowser(config)
  try {
    const page = await browser.newPage()
    await page.setContent(
      '<main><select data-testid="r5-new-pattern"><option value="">اختر النمط</option></select>' +
      '<script>' +
      'setTimeout(function(){' +
      'const option=document.createElement("option");option.value="source-pattern-id";' +
      'option.textContent="نمط يوليو — B1";' +
      'document.querySelector("[data-testid=r5-new-pattern]").append(option);' +
      '},25);</script>',
    )

    const pattern = page.getByTestId('r5-new-pattern')
    await choosePatternOption(page, pattern, 'B1-2026-07')
    assert.equal(await pattern.inputValue(), 'source-pattern-id')
    await pattern.selectOption('')
    await pattern.evaluate(select => {
      const continuous = document.createElement('option')
      continuous.value = 'continuous-pattern-id'
      continuous.textContent = 'B1 مشتق QA GX-B2 — مستمر — B1'
      const monthly = document.createElement('option')
      monthly.value = 'july-slice-pattern-id'
      monthly.textContent = 'B1 مشتق QA GX-B2 — B1 — B1'
      select.append(continuous, monthly)
    })
    await choosePatternOption(page, pattern, 'B1-2026-07', 'july-slice-pattern-id')
    assert.equal(await pattern.inputValue(), 'july-slice-pattern-id')
    await page.close()
    console.log('PASS: R-5 waits for the base-code fallback and honors an exact July slice ID among duplicate B1 labels.')
  } finally {
    await browser.close()
  }
}
