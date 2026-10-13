import assert from 'node:assert/strict'
import { launchBrowser } from '../browser.js'
import { loadConfig } from '../config.js'
import { forkRuleSet } from './a9.js'

const TARGET = 'scopeux-target-rule-set'
const TARGET_FORK = `${TARGET}-fork`

export async function runA9ForkIdSmoke(): Promise<void> {
  const config = loadConfig()
  const browser = await launchBrowser(config)
  const page = await browser.newPage()
  let postedRuleSetId = ''
  try {
    await page.route('**/admin/rule-sets*', (route) => route.fulfill({
      contentType: 'text/html',
      body: `<!doctype html><html><body><main data-testid="screen-a9">
        <div data-testid="a9-row" data-row-key="scopeux-other-rule-set"><span>Tajwal — duplicate label</span></div>
        <div data-testid="a9-row" data-row-key="${TARGET}"><span>Tajwal — duplicate label</span></div>
        <button data-testid="a9-fork" hidden>Fork</button>
        <script>
          const fork = document.querySelector('[data-testid="a9-fork"]')
          for (const row of document.querySelectorAll('[data-testid="a9-row"]')) row.addEventListener('click', () => {
            fork.hidden = false
            fork.onclick = () => fetch('/api/rule-sets/' + row.getAttribute('data-row-key') + '/fork', { method: 'POST' })
          })
        </script>
      </main></body></html>`,
    }))
    await page.route('**/api/rule-sets/*/fork', async (route) => {
      const parts = new URL(route.request().url()).pathname.split('/')
      postedRuleSetId = parts.at(-2) ?? ''
      await route.fulfill({ status: 201, contentType: 'application/json', body: JSON.stringify({ id: `${postedRuleSetId}-fork` }) })
    })
    const result = await forkRuleSet(page, { ruleSet: 'Tajwal — duplicate label', ruleSetId: TARGET }, { config, evidence: 'none' })
    assert.equal(postedRuleSetId, TARGET, 'fork must select the row by its explicit data-row-key despite a duplicate label')
    assert.equal(result.status, 201)
    assert.equal((result.json as { id?: string }).id, TARGET_FORK)
    console.log('PASS: A-9 forkRuleSet selects a repeated-label row using the optional business row ID.')
  } finally {
    await page.close()
    await browser.close()
  }
}
