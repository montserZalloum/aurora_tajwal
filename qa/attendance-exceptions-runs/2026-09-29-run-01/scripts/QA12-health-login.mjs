import fs from 'node:fs';
import path from 'node:path';
import { createRequire } from 'node:module';

const RUN = '/Users/montaser/projects/corex-customers/tajwal/qa/attendance-exceptions-runs/2026-09-29-run-01';
const HARNESS = '/Users/montaser/projects/corex-customers/tajwal-qa-work/harness';
const BASE_URL = 'http://localhost:4873';
const CHROME = '/Users/montaser/Library/Caches/ms-playwright/chromium-1243/chrome-mac-arm64/Google Chrome for Testing.app/Contents/MacOS/Google Chrome for Testing';
const { chromium } = createRequire(path.join(HARNESS, 'package.json'))('playwright-core');

async function main() {
  if (!process.env.SEED_DEFAULT_PASSWORD) throw new Error('Seed QA password is unavailable in guarded environment');
  const apiHealth = await fetch('http://localhost:3700/api/health');
  const appHealth = await fetch(`${BASE_URL}/api/health`);
  const appUpstream = appHealth.headers.get('x-qa-upstream-port');
  const browser = await chromium.launch({ headless: true, executablePath: CHROME });
  const context = await browser.newContext({ viewport: { width: 1440, height: 1000 }, timezoneId: 'Asia/Amman' });
  await context.addInitScript(() => {
    const mask = () => {
      for (const aside of document.querySelectorAll('aside')) {
        const identity = aside.lastElementChild?.querySelector('.font-bold.text-white.truncate');
        if (identity) identity.textContent = 'QP1 QA operator';
      }
    };
    if (document.documentElement) {
      mask();
      new MutationObserver(mask).observe(document.documentElement, { childList: true, subtree: true, characterData: true });
    }
  });
  const page = await context.newPage();
  try {
    await page.goto(`${BASE_URL}/login`, { waitUntil: 'domcontentloaded' });
    const form = page.getByRole('form', { name: 'تسجيل الدخول' });
    await form.locator('select').first().selectOption('staff');
    await form.locator('input[autocomplete="username"]').fill('U-152');
    await form.locator('input[type="password"]').fill(process.env.SEED_DEFAULT_PASSWORD);
    const loginResponse = page.waitForResponse(r => new URL(r.url()).pathname === '/api/auth/login' && r.request().method() === 'POST');
    await page.getByRole('button', { name: 'دخول', exact: true }).click();
    const loginStatus = (await loginResponse).status();
    await page.waitForURL(url => url.pathname !== '/login', { timeout: 20000 });
    await page.goto(`${BASE_URL}/admin/holidays`, { waitUntil: 'domcontentloaded' });
    await page.locator('main').waitFor({ state: 'visible', timeout: 15000 });
    const screenshot = path.join(RUN, 'screenshots/QA12-after-login.png');
    await page.screenshot({ path: screenshot, animations: 'disabled', clip: { x: 0, y: 0, width: 1185, height: 900 } });
    fs.chmodSync(screenshot, 0o600);
    const result = {
      actor: 'U-152', role: 'super_admin', app_route: '/admin/holidays',
      login_status: loginStatus, expected_login_status: 200,
      api_health_status: apiHealth.status, proxied_app_health_status: appHealth.status,
      app_upstream_port: appUpstream,
      verdict: loginStatus === 200 && apiHealth.status === 200 && appHealth.status === 200 && appUpstream === '3700' ? 'PASS' : 'FAIL',
      issue: loginStatus === 200 ? null : 'QP1-020',
      evidence: ['screenshots/QA12-after-login.png'],
      note: 'No login request body, response body, or cookie is saved.'
    };
    const out = path.join(RUN, 'data/QA12-health-login.json');
    fs.writeFileSync(out, `${JSON.stringify(result, null, 2)}\n`, { mode: 0o600 });
    fs.chmodSync(out, 0o600);
    console.log(JSON.stringify(result, null, 2));
  } finally {
    await context.close();
    await browser.close();
  }
}

main().catch(error => {
  console.error(`QA12 health/login probe failed: ${error?.message || 'unspecified error'}`);
  process.exitCode = 1;
});
