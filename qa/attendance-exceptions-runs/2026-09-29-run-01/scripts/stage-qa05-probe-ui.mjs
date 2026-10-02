import fs from 'node:fs';
import path from 'node:path';
import { createRequire } from 'node:module';
import { spawnSync } from 'node:child_process';

const RUN = '/Users/montaser/projects/corex-customers/tajwal/qa/attendance-exceptions-runs/2026-09-29-run-01';
const HARNESS = '/Users/montaser/projects/corex-customers/tajwal-qa-work/harness';
const BASE_URL = 'http://localhost:4873';
const CHROME = '/Users/montaser/Library/Caches/ms-playwright/chromium-1243/chrome-mac-arm64/Google Chrome for Testing.app/Contents/MacOS/Google Chrome for Testing';
const QA_RUN = path.join(RUN, 'scripts/qa-run.sh');
const { chromium } = createRequire(path.join(HARNESS, 'package.json'))('playwright-core');

async function login(page, actor) {
  await page.goto(`${BASE_URL}/login`, { waitUntil: 'domcontentloaded' });
  const form = page.getByRole('form', { name: 'تسجيل الدخول' });
  await form.locator('select').first().selectOption('staff');
  await form.locator('input[autocomplete="username"]').fill(actor);
  await form.locator('input[type="password"]').fill(process.env.SEED_DEFAULT_PASSWORD);
  await page.getByRole('button', { name: 'دخول', exact: true }).click();
  await page.waitForURL((url) => url.pathname !== '/login', { timeout: 20000 });
  await page.locator('aside nav').waitFor({ state: 'visible', timeout: 15000 });
}

async function main() {
  if (!process.env.SEED_DEFAULT_PASSWORD) throw new Error('Guarded QA seed credentials were unavailable');
  const guard = spawnSync(QA_RUN, ['--api', '--app', '/usr/bin/true'], { encoding: 'utf8', env: process.env });
  if (guard.status !== 0 || !guard.stdout.includes('database=tajwal_qa_att_r01 API_PORT=3700 APP_PORT=4873')) throw new Error('QA database/port guard failed');
  const browser = await chromium.launch({ headless: true, executablePath: CHROME });
  const result = { a8: {}, onboarding: {} };
  try {
    const context = await browser.newContext({ viewport: { width: 1440, height: 900 }, timezoneId: 'Asia/Amman' });
    await context.addInitScript(() => {
      const mask = () => {
        for (const aside of document.querySelectorAll('aside')) {
          const identity = aside.lastElementChild?.querySelector('.font-bold.text-white.truncate');
          if (identity) identity.textContent = 'QP1 QA operator';
        }
      };
      mask();
      new MutationObserver(mask).observe(document.documentElement, { childList: true, subtree: true, characterData: true });
    });
    const page = await context.newPage();
    await login(page, 'U-152');
    await page.goto(`${BASE_URL}/admin/holidays`, { waitUntil: 'domcontentloaded' });
    await page.locator('main').waitFor({ state: 'visible', timeout: 10000 });
    result.a8 = await page.locator('main').evaluate((main) => ({
      headings: [...main.querySelectorAll('h1,h2,h3')].map((x) => (x.textContent || '').trim()).filter(Boolean),
      buttons: [...main.querySelectorAll('button')].map((x) => (x.textContent || '').trim()).filter(Boolean).slice(0, 25),
      selectCount: main.querySelectorAll('select').length,
      tableCount: main.querySelectorAll('table').length,
      clientRecognitionTextVisible: /عميل|اعتراف|الاعتراف|تعرّف|recognition/i.test(main.innerText || ''),
      tableShape: [...main.querySelectorAll('table')].map((table) => ({
        rowCount: table.querySelectorAll('tbody tr').length,
        headerCount: table.querySelectorAll('thead th').length,
        selectCount: table.querySelectorAll('select').length,
        recognitionSelectCount: [...table.querySelectorAll('select')].filter((select) => /recogn|اعتراف/i.test([select.getAttribute('aria-label'), select.title, select.parentElement?.innerText].join(' '))).length,
      })),
      recognitionTableProbe: (() => {
        const tables = [...main.querySelectorAll('table')];
        const table = tables.find((candidate) => candidate.querySelectorAll('select').length > 0);
        if (!table) return { found: false };
        const headers = [...table.querySelectorAll('thead th')].map((th, index) => ({
          index,
          phosphateContract: /jpmc|phosphate|الفوسفات|الفوسفات|فوسفات/i.test(th.innerText || ''),
          clientHeader: /عميل|client|شركة/i.test(th.innerText || ''),
        }));
        const row = [...table.querySelectorAll('tbody tr')].find((tr) => (tr.innerText || '').includes('17/06/2026'));
        if (!row) return { found: true, headers, targetRowFound: false };
        return { found: true, headers, targetRowFound: true,
          phosphateColumn: (() => { const select = row.children[2]?.querySelector('select'); if (!select) return null;
            return { selectedText: (select.selectedOptions[0]?.textContent || '').trim(),
              options: [...select.options].map((option) => ({ label: (option.textContent || '').trim(), valueLength: (option.value || '').length })),
              attributes: { ariaLabel: select.getAttribute('aria-label'), title: select.title || '' } }; })(),
          cells: [...row.children].map((cell, index) => ({ index, selectCount: cell.querySelectorAll('select').length,
            selectedStatus: (() => { const select = cell.querySelector('select'); if (!select) return null;
              const text = select.selectedOptions[0]?.textContent || '';
              if (/غير معترف|not recognized|no/i.test(text)) return 'not-recognized';
              if (/معترف|recognized|yes/i.test(text)) return 'recognized';
              return 'other'; })(),
            optionStates: [...(cell.querySelector('select')?.options || [])].map((option) => {
              const text = option.textContent || '';
              if (/غير معترف|not recognized|no/i.test(text)) return 'not-recognized';
              if (/معترف|recognized|yes/i.test(text)) return 'recognized';
              return 'other';
            }),
          })) };
      })(),
      june17Control: (() => {
        const row = [...main.querySelectorAll('table tbody tr')].find((tr) => (tr.innerText || '').includes('17/06/2026'));
        if (!row) return { rowFound: false };
        return { rowFound: true, cellCount: row.children.length, selectCount: row.querySelectorAll('select').length,
          checkboxCount: row.querySelectorAll('input[type="checkbox"]').length,
          optionStates: [...row.querySelectorAll('select')].map((select) => [...select.options].map((o) => /معترف|غير معترف|recogn|not recognized/i.test(o.textContent || '') ? 'recognition-option' : 'other')) };
      })(),
    }));
    await page.screenshot({ path: path.join(RUN, 'screenshots/QA05-A8-controls-probe.png'), animations: 'disabled' });
    await context.close();

    const hr = await browser.newContext({ viewport: { width: 1440, height: 900 }, timezoneId: 'Asia/Amman' });
    await hr.addInitScript(() => {
      const mask = () => {
        for (const aside of document.querySelectorAll('aside')) {
          const identity = aside.lastElementChild?.querySelector('.font-bold.text-white.truncate');
          if (identity) identity.textContent = 'QP1 QA operator';
        }
        for (const row of document.querySelectorAll('main tbody tr')) {
          if (!/QP1-E0[1-6]/.test(row.textContent || '')) {
            for (const cell of row.children) cell.textContent = '•••';
          }
        }
      };
      mask();
      new MutationObserver(mask).observe(document.documentElement, { childList: true, subtree: true, characterData: true });
    });
    const hrPage = await hr.newPage();
    await login(hrPage, 'U-133');
    await hrPage.goto(`${BASE_URL}/employee/field-onboarding`, { waitUntil: 'domcontentloaded' });
    await hrPage.getByRole('button', { name: 'تسجيل جديد', exact: true }).waitFor({ state: 'visible', timeout: 12000 });
    await hrPage.getByRole('button', { name: 'تسجيل جديد', exact: true }).click();
    result.onboarding = await hrPage.locator('main').evaluate((main) => ({
      labels: [...main.querySelectorAll('label')].map((x) => (x.textContent || '').trim()).filter(Boolean).slice(0, 30),
      inputs: [...main.querySelectorAll('input')].map((x) => ({ type: x.type, placeholder: x.getAttribute('placeholder') || '', name: x.name || '' })),
      siteOptionMatchesJpmc: [...main.querySelectorAll('select option')].some((x) => (x.textContent || '').includes('JPMC')),
      siteSelectCount: main.querySelectorAll('select').length,
      actionButtons: [...main.querySelectorAll('button')].map((x) => (x.textContent || '').trim()).filter(Boolean).slice(-12),
    }));
    await hrPage.locator('main').screenshot({ path: path.join(RUN, 'screenshots/QA05-E7-capture-probe.png'), animations: 'disabled' });
    await hr.close();

    fs.writeFileSync(path.join(RUN, 'data/QA05-ui-probe.json'), JSON.stringify(result, null, 2) + '\n', { mode: 0o600 });
    console.log(JSON.stringify({ guard: 'pass', a8: result.a8, onboarding: result.onboarding }, null, 2));
  } finally {
    await browser.close();
  }
}

main().catch((error) => {
  console.error(`QA05 UI probe failed: ${String(error?.message || 'UI probe failed').replace(/\n.*/s, '')}`);
  process.exitCode = 1;
});
