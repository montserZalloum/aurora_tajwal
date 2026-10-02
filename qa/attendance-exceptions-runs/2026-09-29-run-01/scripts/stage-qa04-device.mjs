import fs from 'node:fs';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { createRequire } from 'node:module';

const RUN = '/Users/montaser/projects/corex-customers/tajwal/qa/attendance-exceptions-runs/2026-09-29-run-01';
const HARNESS = '/Users/montaser/projects/corex-customers/tajwal-qa-work/harness';
const BASE_URL = 'http://localhost:4873';
const CHROME = '/Users/montaser/Library/Caches/ms-playwright/chromium-1243/chrome-mac-arm64/Google Chrome for Testing.app/Contents/MacOS/Google Chrome for Testing';
const READONLY_PSQL = path.join(RUN, 'scripts/readonly-psql.sh');
const { chromium } = createRequire(path.join(HARNESS, 'package.json'))('playwright-core');
const SERIAL = 'QP1-PHX-DEV-01';
const DEVICE_NAME = 'QP1 BioTime Export Device';

function writeSafe(relativePath, contents) {
  const target = path.join(RUN, relativePath);
  fs.mkdirSync(path.dirname(target), { recursive: true });
  fs.writeFileSync(target, contents, { mode: 0o600 });
  fs.chmodSync(target, 0o600);
}

function readOne(sql) {
  const result = spawnSync(READONLY_PSQL, [sql], { encoding: 'utf8' });
  if (result.status !== 0) throw new Error('Guarded read-only lookup failed');
  return (result.stdout || '').split(/\r?\n/).filter((line) => line.trim() && !['BEGIN', 'COMMIT'].includes(line.trim()) && !line.startsWith('DB guard OK:'));
}

async function login(page, account) {
  await page.goto(BASE_URL + '/login', { waitUntil: 'domcontentloaded' });
  const form = page.getByRole('form', { name: 'تسجيل الدخول' });
  await form.locator('select').first().selectOption('staff');
  await form.locator('input[autocomplete="username"]').fill(account);
  await form.locator('input[type="password"]').fill(process.env.SEED_DEFAULT_PASSWORD || '');
  await page.getByRole('button', { name: 'دخول', exact: true }).click();
  await page.waitForURL((url) => url.pathname !== '/login', { timeout: 20000 });
  await page.locator('aside nav').waitFor({ state: 'visible', timeout: 15000 });
}

async function mask(page) {
  await page.locator('aside').evaluate((aside) => {
    const display = aside.lastElementChild?.querySelector('.font-bold.text-white.truncate');
    if (display) display.textContent = 'QP1 QA operator';
  }).catch(() => {});
}

async function main() {
  if (!process.env.SEED_DEFAULT_PASSWORD) throw new Error('Seed QA password was not available in the guarded environment');
  const siteLines = readOne("SELECT id FROM site WHERE code='JPMC' ORDER BY id LIMIT 1;");
  const siteId = siteLines.find((line) => /^[0-9a-f]{26}$/i.test(line.trim()))?.trim();
  if (!siteId) throw new Error('The seeded JPMC site could not be resolved by code');
  const before = readOne(`SELECT count(*) FROM device WHERE serial='${SERIAL}' AND retired_at IS NULL;`);
  const existingCount = Number(before.find((line) => /^\s*\d+\s*$/.test(line))?.trim());
  if (!Number.isInteger(existingCount) || existingCount > 1) throw new Error('Synthetic device precheck was invalid or ambiguous');

  const browser = await chromium.launch({ headless: true, executablePath: CHROME });
  const context = await browser.newContext({ viewport: { width: 1440, height: 900 }, timezoneId: 'Asia/Amman' });
  const page = await context.newPage();
  try {
    await login(page, 'U-152');
    await page.goto(BASE_URL + '/admin/devices', { waitUntil: 'domcontentloaded' });
    await page.locator('main').waitFor({ state: 'visible', timeout: 12000 });
    await mask(page);
    if (existingCount === 0) {
      await page.getByRole('button', { name: 'إضافة جهاز', exact: true }).click();
      const dialog = page.locator('.fixed.inset-0.z-50').last();
      await dialog.waitFor({ state: 'visible', timeout: 8000 });
      const field = async (labelText, value, tag = 'input') => {
        const label = dialog.locator('label').filter({ hasText: labelText }).first();
        await label.waitFor({ state: 'visible', timeout: 8000 });
        const handle = await label.evaluateHandle((labelEl, selector) => {
          const sibling = labelEl.nextElementSibling;
          if (sibling?.matches(selector)) return sibling;
          return sibling?.querySelector(selector) ?? labelEl.parentElement?.querySelector(selector) ?? null;
        }, tag);
        const control = handle.asElement();
        if (!control) throw new Error('A-15 field could not be resolved: ' + labelText);
        if (tag === 'select') await control.selectOption(siteId); else await control.fill(value);
      };
      await field('الرقم التسلسلي', SERIAL);
      await field('اسم الجهاز', DEVICE_NAME);
      await field('الموديل', 'BioTime export');
      await field('الموقع — ربط الرقم التسلسلي بالموقع', siteId, 'select');
      await field('الموضع الفعلي', 'QP1 QA fixture');
      const source = dialog.getByRole('combobox', { name: 'مصدر إسناد البطاقة' });
      if (await source.count()) await source.selectOption('device');
      const formShot = path.join(RUN, 'screenshots/QA04-A15-device-form.png');
      await dialog.screenshot({ path: formShot, animations: 'disabled' });
      fs.chmodSync(formShot, 0o600);
      await dialog.getByRole('button', { name: 'حفظ وربط بالموقع', exact: true }).click();
      await dialog.waitFor({ state: 'hidden', timeout: 15000 });
    }
    await page.reload({ waitUntil: 'domcontentloaded' });
    await page.locator('main').waitFor({ state: 'visible', timeout: 12000 });
    await mask(page);
    const row = page.locator('main table tbody tr').filter({ hasText: SERIAL }).first();
    await row.waitFor({ state: 'visible', timeout: 15000 });
    const rowText = (await row.innerText()).replace(/\s+/g, ' ').trim();
    if (!rowText.includes(DEVICE_NAME)) throw new Error('A-15 device row did not persist with its synthetic name');
    const rowShot = path.join(RUN, 'screenshots/QA04-A15-device-after-reload.png');
    await row.screenshot({ path: rowShot, animations: 'disabled' });
    fs.chmodSync(rowShot, 0o600);

    const verify = readOne(`SELECT count(*) || '|' || min(connection) || '|' || min(badge_source) || '|' || min(has_credentials::text) || '|' || min((site_id='${siteId}')::text) FROM device WHERE serial='${SERIAL}' AND retired_at IS NULL;`);
    const line = verify.find((item) => item.includes('|'))?.trim();
    if (line !== '1|pull|device|false|true') throw new Error('A-15 guarded readback did not match the unique synthetic device/site and credential state');
    const result = { actor: 'U-152', role: 'super_admin', route: '/admin/devices', serial: SERIAL, deviceName: DEVICE_NAME, siteCode: 'JPMC', source: 'device', connection: 'pull (form default; no connection selector)', hasCredentials: false, rowVisibleAfterReload: true, readback: 'one active device; site JPMC; device badge source; no credentials; A-15 stores connection=pull', verdict: 'PASS', evidence: ['screenshots/QA04-A15-device-form.png', 'screenshots/QA04-A15-device-after-reload.png'] };
    writeSafe('data/QA04-device-ui-setup.json', JSON.stringify(result, null, 2) + '\n');
    console.log(JSON.stringify(result, null, 2));
  } finally {
    await context.close();
    await browser.close();
  }
}

main().catch((error) => {
  console.error('QA04 A-15 device setup failed: ' + (error?.message || 'unspecified error'));
  process.exitCode = 1;
});
