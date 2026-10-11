import { onScreen } from './_ui.js'
import type { ActionOptions, ActionPage } from './types.js'

export type SyncRequestEvidence = { path: string; site: string | null }

/** Checks an unprovisioned T-10 install and records sync requests during its first render. */
export async function inspectUnprovisionedCapture(page: ActionPage, _input: Record<string, never> = {}, opts: ActionOptions = {}) {
  const requests: SyncRequestEvidence[] = []
  const capture = (request: import('playwright-core').Request) => {
    const url = new URL(request.url())
    if (!url.pathname.startsWith('/api/sync/')) return
    requests.push({ path: url.pathname, site: url.searchParams.get('site') })
  }
  page.on('request', capture)
  try {
    return await onScreen(page, 'T-10', 'inspectUnprovisionedCapture', opts, async () => {
      const callout = page.getByTestId('t10-needs-site')
        .or(page.getByText('اختر موقع هذا الجهاز', { exact: true }).first()).first()
      await callout.waitFor({ state: 'visible' })
      await page.waitForTimeout(300)
      return { callout: (await callout.innerText()).trim(), requests: [...requests] }
    })
  } finally {
    page.off('request', capture)
  }
}
