import fs from 'node:fs';
import path from 'node:path';
import { createRequire } from 'node:module';

const RUN = '/Users/montaser/projects/corex-customers/tajwal/qa/attendance-exceptions-runs/2026-09-29-run-01';
const HARNESS = '/Users/montaser/projects/corex-customers/tajwal-qa-work/harness';
const BASE_URL = 'http://localhost:4873';
const CHROME = '/Users/montaser/Library/Caches/ms-playwright/chromium-1243/chrome-mac-arm64/Google Chrome for Testing.app/Contents/MacOS/Google Chrome for Testing';
const { chromium } = createRequire(path.join(HARNESS, 'package.json'))('playwright-core');

function save(relativePath, data) {
  const target = path.join(RUN, relativePath);
  fs.mkdirSync(path.dirname(target), { recursive: true, mode: 0o700 });
  fs.writeFileSync(target, typeof data === 'string' ? data : `${JSON.stringify(data, null, 2)}\n`, { mode: 0o600 });
  fs.chmodSync(target, 0o600);
}

async function main() {
  if (!process.env.SEED_DEFAULT_PASSWORD) throw new Error('Seed QA password is unavailable in guarded environment');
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
    await page.goto(`${BASE_URL}/admin/reason-codes`, { waitUntil: 'domcontentloaded' });
    await page.locator('main').waitFor({ state: 'visible', timeout: 15000 });
    const filter = page.getByTestId('a21-domain-filter');
    await filter.selectOption('overtime_authorization');
    await page.waitForTimeout(600);
    const beforeRows = await page.getByTestId('a21-row').allInnerTexts();
    const beforeText = (await page.locator('main').innerText()).replace(/\s+/g, ' ').trim();
    const beforeShot = path.join(RUN, 'screenshots/QA10-A21-overtime-reasons-before.png');
    await page.screenshot({ path: beforeShot, animations: 'disabled', clip: { x: 0, y: 0, width: 1185, height: 900 } });
    fs.chmodSync(beforeShot, 0o600);

    let created = false;
    if (!beforeRows.some(text => text.includes('QP1_OT_01'))) {
      await page.getByTestId('a21-add-reason').click();
      const dialog = page.getByTestId('dialog-create-reason-code');
      await dialog.waitFor({ state: 'visible' });
      await page.getByTestId('a21-domain').selectOption('overtime_authorization');
      await page.getByTestId('a21-code').fill('QP1_OT_01');
      await page.getByTestId('a21-name-ar').fill('اعتماد عمل إضافي — إعداد اختبار QP1');
      await page.getByTestId('a21-name-en').fill('QP1 overtime authorization fixture');
      await page.getByTestId('a21-requires-note').check();
      await page.getByTestId('a21-save').click();
      await dialog.waitFor({ state: 'hidden', timeout: 15000 });
      created = true;
    }
    await page.reload({ waitUntil: 'domcontentloaded' });
    await page.locator('main').waitFor({ state: 'visible', timeout: 15000 });
    await page.getByTestId('a21-domain-filter').selectOption('overtime_authorization');
    await page.waitForTimeout(700);
    const afterRows = await page.getByTestId('a21-row').allInnerTexts();
    const afterText = (await page.locator('main').innerText()).replace(/\s+/g, ' ').trim();
    const afterShot = path.join(RUN, 'screenshots/QA10-A21-overtime-reasons-after.png');
    await page.screenshot({ path: afterShot, animations: 'disabled', clip: { x: 0, y: 0, width: 1185, height: 900 } });
    fs.chmodSync(afterShot, 0o600);
    if (!afterRows.some(text => text.includes('QP1_OT_01'))) throw new Error('QP1_OT_01 did not appear after reload');
    save('data/QA10-A21-overtime-reason.json', {
      actor: 'U-152', role: 'super_admin', route: '/admin/reason-codes', login_status: loginStatus,
      domain: 'overtime_authorization', preexisting_rows: beforeRows.map(text => text.replace(/\s+/g, ' ').trim()),
      created_in_this_stage: created,
      fixture: { code: 'QP1_OT_01', label_ar: 'اعتماد عمل إضافي — إعداد اختبار QP1', label_en: 'QP1 overtime authorization fixture', requires_note: true, requires_approval: false },
      persisted_after_reload: true, resulting_rows: afterRows.map(text => text.replace(/\s+/g, ' ').trim()),
      evidence: ['screenshots/QA10-A21-overtime-reasons-before.png', 'screenshots/QA10-A21-overtime-reasons-after.png'],
    });
    console.log(JSON.stringify({ loginStatus, preexistingCount: beforeRows.length, created, resultingCount: afterRows.length, fixtureVisible: afterRows.some(text => text.includes('QP1_OT_01')), beforeText: beforeText.slice(0, 1600), afterText: afterText.slice(0, 1800) }, null, 2));
  } finally {
    await context.close();
    await browser.close();
  }
}

main().catch(error => {
  console.error(`QA10 A-21 setup failed: ${error?.message || 'unspecified error'}`);
  process.exitCode = 1;
});
