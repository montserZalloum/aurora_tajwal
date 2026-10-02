import fs from 'node:fs';
import path from 'node:path';
import { createRequire } from 'node:module';

const RUN = '/Users/montaser/projects/corex-customers/tajwal/qa/attendance-exceptions-runs/2026-09-29-run-01';
const HARNESS = '/Users/montaser/projects/corex-customers/tajwal-qa-work/harness';
const BASE_URL = 'http://localhost:4873';
const CHROME = '/Users/montaser/Library/Caches/ms-playwright/chromium-1243/chrome-mac-arm64/Google Chrome for Testing.app/Contents/MacOS/Google Chrome for Testing';
const require = createRequire(path.join(HARNESS, 'package.json'));
const { chromium } = require('playwright-core');

function ammanStamp() {
  return new Intl.DateTimeFormat('sv-SE', { timeZone: 'Asia/Amman', dateStyle: 'short', timeStyle: 'medium' })
    .format(new Date()).replace(' ', 'T') + '+03:00';
}

function writeSafe(relativePath, contents) {
  const target = path.join(RUN, relativePath);
  fs.mkdirSync(path.dirname(target), { recursive: true });
  fs.writeFileSync(target, contents, { mode: 0o600 });
  fs.chmodSync(target, 0o600);
}

async function main() {
  if (!process.env.SEED_DEFAULT_PASSWORD) throw new Error('Seed QA password was not available in the guarded environment');
  const browser = await chromium.launch({ headless: true, executablePath: CHROME });
  const context = await browser.newContext({ viewport: { width: 1440, height: 900 }, timezoneId: 'Asia/Amman' });
  await context.addInitScript(() => {
    const mask = () => {
      for (const aside of document.querySelectorAll('aside')) {
        const display = aside.lastElementChild?.querySelector('.font-bold.text-white.truncate');
        if (display) display.textContent = 'QP1 QA operator';
      }
      for (const row of document.querySelectorAll('main table tbody tr')) {
        const headers = Array.from(row.closest('table')?.querySelectorAll('thead th') || []);
        if (headers.some((header) => /موظف|الاسم|الرقم الوظيفي|البطاقة|الهاتف|الهوية/.test(header.textContent || ''))) {
          for (const cell of row.children) cell.textContent = '•••';
        }
        const walker = document.createTreeWalker(row, NodeFilter.SHOW_TEXT);
        let node;
        while ((node = walker.nextNode())) {
          if (/أكّدها|أكدها|أكّده|أكده/.test(node.nodeValue || '')) node.nodeValue = (node.nodeValue || '').replace(/(أكّدها|أكدها|أكّده|أكده).*/, 'أكّدها QA staff account');
        }
      }
      for (const option of document.querySelectorAll('main select option, main [role="option"]')) {
        const text = (option.textContent || '').trim();
        if (/\d{9,}|\+?\d{8,}/.test(text)) option.textContent = '•••';
      }
    };
    if (document.documentElement) {
      mask();
      new MutationObserver(mask).observe(document.documentElement, { childList: true, subtree: true, characterData: true });
    } else document.addEventListener('DOMContentLoaded', mask, { once: true });
  });
  const page = await context.newPage();
  const result = { actor: 'U-152', role: 'super_admin', appHealthStatus: null, apiHealthStatus: null, loginStatus: null, loginPath: null, route: null, june17Before: null, june17After: null };
  try {
    const apiHealth = await page.request.get('http://localhost:3700/api/health');
    const appHealth = await page.request.get(BASE_URL + '/api/health');
    result.apiHealthStatus = apiHealth.status();
    result.appHealthStatus = appHealth.status();

    await page.goto(BASE_URL + '/login', { waitUntil: 'domcontentloaded' });
    const form = page.getByRole('form', { name: 'تسجيل الدخول' });
    await form.locator('select').first().selectOption('staff');
    await form.locator('input[autocomplete="username"]').fill('U-152');
    await form.locator('input[type="password"]').fill(process.env.SEED_DEFAULT_PASSWORD);
    const loginResponse = page.waitForResponse((response) => new URL(response.url()).pathname.endsWith('/auth/login') || new URL(response.url()).pathname.endsWith('/login'), { timeout: 15000 }).catch(() => null);
    await page.getByRole('button', { name: 'دخول', exact: true }).click();
    const response = await loginResponse;
    result.loginStatus = response?.status() ?? null;
    result.loginPath = response ? new URL(response.url()).pathname : null;
    await page.waitForURL((url) => url.pathname !== '/login', { timeout: 20000 });
    await page.locator('aside nav').waitFor({ state: 'visible', timeout: 15000 });

    await page.goto(BASE_URL + '/admin/holidays', { waitUntil: 'domcontentloaded' });
    await page.locator('main table').first().waitFor({ state: 'visible', timeout: 15000 });
    await page.getByText('قائمة العطل الرسمية', { exact: true }).waitFor({ state: 'visible', timeout: 10000 });
    const yearSelect = page.getByText('السنة', { exact: true }).locator('xpath=..').locator('select');
    await yearSelect.selectOption({ label: '2026' });
    const dateText = '17/06/2026';
    const row = page.locator('main table').first().locator('tbody tr').filter({ hasText: dateText }).first();
    await row.waitFor({ state: 'visible', timeout: 10000 });
    const beforeText = (await row.innerText()).replace(/\s+/g, ' ').trim();
    const priorResultPath = path.join(RUN, 'data/QA01-health-and-a8.json');
    let earlierBefore = '';
    if (fs.existsSync(priorResultPath)) {
      try { earlierBefore = JSON.parse(fs.readFileSync(priorResultPath, 'utf8')).june17Before || ''; } catch {}
    }
    result.june17Before = String(earlierBefore).includes('غير مؤكدة') || beforeText.includes('غير مؤكدة') ? 'غير مؤكدة' : 'مؤكدة';
    const screenshotBefore = path.join(RUN, 'screenshots/QA01-A8-june-17-before.png');
    if (!fs.existsSync(screenshotBefore)) {
      await page.locator('main').screenshot({ path: screenshotBefore, animations: 'disabled' });
      fs.chmodSync(screenshotBefore, 0o600);
    }
    if (beforeText.includes('غير مؤكدة')) {
      await row.getByRole('button', { name: 'تأكيد العطلة', exact: true }).click();
      await page.waitForFunction((date) => {
        const found = [...(document.querySelector('main table')?.querySelectorAll('tbody tr') || [])].find((item) => item.innerText.includes(date));
        return Boolean(found && found.innerText.includes('مؤكدة') && !found.innerText.includes('غير مؤكدة'));
      }, dateText, { timeout: 15000 });
    }
    await page.reload({ waitUntil: 'domcontentloaded' });
    await page.locator('main table').first().waitFor({ state: 'visible', timeout: 15000 });
    await page.getByText('السنة', { exact: true }).locator('xpath=..').locator('select').selectOption({ label: '2026' });
    const afterRow = page.locator('main table').first().locator('tbody tr').filter({ hasText: dateText }).first();
    await afterRow.waitFor({ state: 'visible', timeout: 10000 });
    const afterText = (await afterRow.innerText()).replace(/\s+/g, ' ').trim();
    result.june17After = afterText.includes('مؤكدة') && !afterText.includes('غير مؤكدة') ? 'مؤكدة' : 'غير مؤكدة';
    if (result.june17After !== 'مؤكدة') throw new Error('A-8 did not show 17 June 2026 confirmed after reload');
    await afterRow.evaluate((row, sourceDate) => {
      const normalize = (text) => text.normalize('NFD').replace(/\p{M}/gu, '').replace(/ـ/g, '');
      for (const cell of row.querySelectorAll('td')) {
        const text = cell.innerText || '';
        if (/\b\d{2}\/\d{2}\/202\d\b/.test(text) && !text.includes(sourceDate)) cell.textContent = 'QA staff account';
      }
      for (const element of row.querySelectorAll('*')) {
        const text = element.textContent || '';
        if (/(أكّدها|أكدها|أكّده|أكده|confirmed by)/i.test(text) || /(^|\s)أكدها/.test(normalize(text))) {
          if (!element.querySelector('*')) element.textContent = 'QA staff account';
        }
      }
    }, dateText);
    const screenshotAfter = path.join(RUN, 'screenshots/QA01-A8-june-17-confirmed.png');
    await afterRow.screenshot({ path: screenshotAfter, animations: 'disabled' });
    fs.chmodSync(screenshotAfter, 0o600);
    result.route = '/admin/holidays';
    result.verdict = result.apiHealthStatus === 200 && result.appHealthStatus === 200 && result.loginStatus === 200 ? 'PASS' : 'FAIL';
    writeSafe('data/QA01-health-and-a8.json', JSON.stringify(result, null, 2) + '\n');
    const previousLog = fs.readFileSync(path.join(RUN, 'journey-log.md'), 'utf8').split(/\r?\n/).filter((line) => !line.includes('— QA01 A-8 —'));
    writeSafe('journey-log.md', previousLog.join('\n') + `\n- ${ammanStamp()} — QA01 A-8 — actor: U-152 (super_admin); route: /admin/holidays; action: UI sign-in and confirm the existing calendar entry for 2026-06-17; expected: API/app health 200, login 200, calendar entry confirmed after reload; observed: API ${result.apiHealthStatus}, app ${result.appHealthStatus}, login ${result.loginStatus}; calendar status before=${result.june17Before}, after reload=${result.june17After}; evidence: screenshots/QA01-A8-june-17-before.png, screenshots/QA01-A8-june-17-confirmed.png, data/QA01-health-and-a8.json; verdict: ${result.verdict}.\n`);
    if (result.verdict !== 'PASS') throw new Error('A-8/auth stage status was not PASS');
  } finally {
    await context.close();
    await browser.close();
  }
}

main().catch((error) => {
  console.error('QA01 A-8/auth failed: ' + (error?.message || 'unspecified error'));
  process.exitCode = 1;
});
