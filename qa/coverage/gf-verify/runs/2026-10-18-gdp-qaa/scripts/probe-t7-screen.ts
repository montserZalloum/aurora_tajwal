import { gotoScreen } from '../../../../../../tools/e2e/index.js'
import { closeContext, config, launchBrowser, openActor, saveShot } from './gdpa-helpers.js'

const login = process.env.GDP_ATTENDANCE_LOGIN!
const password = undefined
const browser = await launchBrowser(config)
const actor = await openActor(browser, login, password)
try {
  await gotoScreen(actor.page, 'T-7', {}, { config })
  await actor.page.waitForTimeout(2_000)
  const result = {
    urlPath: new URL(actor.page.url()).pathname,
    title: await actor.page.title(),
    kindCount: await actor.page.getByTestId('t7-kind').count(),
    siteFilterCount: await actor.page.getByTestId('t7-site-filter').count(),
    bodyHasForbidden: await actor.page.locator('body').innerText().then(text => /403|غير مخول|ليس لديك صلاحية|غير مصرح/.test(text)),
    screenshot: await saveShot(actor.page, 'D13', 'case2-t7-screen-diagnostic'),
  }
  process.stdout.write(`${JSON.stringify(result)}\n`)
} finally {
  await closeContext(actor.context)
  await browser.close()
}
