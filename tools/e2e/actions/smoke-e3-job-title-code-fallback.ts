import assert from 'node:assert/strict'
import { launchBrowser } from '../browser.js'
import { loadConfig } from '../config.js'
import { chooseSearchableField } from './e3.js'

export async function runE3JobTitleCodeFallbackSmoke(): Promise<void> {
  const config = loadConfig()
  const browser = await launchBrowser(config)
  try {
    const page = await browser.newPage()
    await page.setContent(
      '<main><div data-testid="e3-job-title">' +
      '<input type="text" role="combobox" data-testid="e3-job-title-input" data-value="">' +
      '<ul role="listbox"></ul></div><output data-testid="e3-query-log"></output></main>' +
      '<script>' +
      'const input=document.querySelector(\"[data-testid=e3-job-title-input]\");' +
      'const list=document.querySelector(\"[role=listbox]\");' +
      'const log=document.querySelector(\"[data-testid=e3-query-log]\");' +
      'input.addEventListener(\"input\",function(){' +
      'log.textContent+=input.value+\"|\";list.replaceChildren();' +
      'if(\"حداد\".includes(input.value.trim())){' +
      'const row=document.createElement(\"li\");row.setAttribute(\"data-testid\",\"e3-job-title-option\");row.setAttribute(\"role\",\"option\");' +
      'const label=document.createElement(\"span\");label.textContent=\"حداد\";row.append(label);' +
      'row.addEventListener(\"click\",function(){input.setAttribute(\"data-value\",\"synthetic-title-id\")});list.append(row);' +
      '}else{const empty=document.createElement(\"li\");empty.textContent=\"لا نتائج مطابقة\";list.append(empty);}' +
      '});</script>',
    )

    await chooseSearchableField(page.getByTestId('e3-job-title'), 'حداد', 'e3-job-title-option', 'PH-JT-05')
    assert.equal(await page.getByTestId('e3-job-title-input').getAttribute('data-value'), 'synthetic-title-id')
    assert.equal(await page.getByTestId('e3-query-log').innerText(), 'PH-JT-05|حداد|')
    await page.close()
    console.log('PASS: E-3 job-title selection falls back from a source catalogue code that the visible SearchSelect does not expose to one exact Arabic label.')
  } finally {
    await browser.close()
  }
}
