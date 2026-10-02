import fs from 'node:fs';
import path from 'node:path';
import { createRequire } from 'node:module';

const RUN = '/Users/montaser/projects/corex-customers/tajwal/qa/attendance-exceptions-runs/2026-09-29-run-01';
const HARNESS = '/Users/montaser/projects/corex-customers/tajwal-qa-work/harness';
const BASE_URL = 'http://localhost:4873';
const CHROME = '/Users/montaser/Library/Caches/ms-playwright/chromium-1243/chrome-mac-arm64/Google Chrome for Testing.app/Contents/MacOS/Google Chrome for Testing';
const { chromium } = createRequire(path.join(HARNESS, 'package.json'))('playwright-core');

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
      for (const table of document.querySelectorAll('main table')) {
        const headers = Array.from(table.querySelectorAll('thead th'));
        for (const row of table.querySelectorAll('tbody tr')) {
          headers.forEach((header, index) => {
            if (/المؤلف|فعّله|بواسطة|المستخدم|الموظف|الاسم/.test(header.textContent || '') && row.children[index]) row.children[index].textContent = 'QA staff account';
          });
        }
      }
    };
    if (document.documentElement) {
      mask();
      new MutationObserver(mask).observe(document.documentElement, { childList: true, subtree: true, characterData: true });
    }
  });
  const page = await context.newPage();
  try {
    await page.goto(BASE_URL + '/login', { waitUntil: 'domcontentloaded' });
    const form = page.getByRole('form', { name: 'تسجيل الدخول' });
    await form.locator('select').first().selectOption('staff');
    await form.locator('input[autocomplete="username"]').fill('U-152');
    await form.locator('input[type="password"]').fill(process.env.SEED_DEFAULT_PASSWORD);
    await page.getByRole('button', { name: 'دخول', exact: true }).click();
    await page.waitForURL((url) => url.pathname !== '/login', { timeout: 20000 });
    await page.locator('aside nav').waitFor({ state: 'visible', timeout: 15000 });

    await page.goto(BASE_URL + '/admin/queue-slas', { waitUntil: 'domcontentloaded' });
    await page.locator('main').waitFor({ state: 'visible', timeout: 15000 });
    await page.waitForTimeout(500);
    const status = await page.locator('main').innerText().then((text) => /خارج صلاحياتك|غير مصرح|غير متاح/.test(text) ? 'DENIED_OR_UNAVAILABLE' : 'OPEN');
    const fullText = (await page.locator('main').innerText()).replace(/\s+/g, ' ').trim();
    const section = (startLabel, endLabel) => {
      const start = fullText.indexOf(startLabel);
      const end = endLabel ? fullText.indexOf(endLabel, start + startLabel.length) : -1;
      return start < 0 ? '' : fullText.slice(start, end > start ? end : start + 6000);
    };
    const queueKindsSection = section('نوع الطابور المهلة (ساعة) يتصعّد إلى يمنع الإقفال الحالة', 'مدد اعتماد المحطات');
    const tableHeaders = await page.locator('main table').evaluateAll((elements) => elements.map((table) => {
      const headers = Array.from(table.querySelectorAll('thead th')).map((cell) => (cell.innerText || '').replace(/\s+/g, ' ').trim());
      return { headers, rowCount: table.querySelectorAll('tbody tr').length, hasEmployeeOrNameColumn: headers.some((label) => /الموظف|الاسم|الرقم الوظيفي|البطاقة|الهاتف|الهوية/.test(label)) };
    }));
    const controls = await page.locator('main button').evaluateAll((elements) => elements.map((el) => ({
      text: (el.innerText || '').replace(/\s+/g, ' ').trim(), disabled: !!el.disabled,
    })));
    const shot = path.join(RUN, 'screenshots/QA03-A19-queue-slas.png');
    await page.screenshot({ path: shot, animations: 'disabled', clip: { x: 0, y: 0, width: 1200, height: 170 } });
    fs.chmodSync(shot, 0o600);
    const result = { actor: 'U-152', role: 'super_admin', route: '/admin/queue-slas', status, queueKindsSection, tableHeaders, controls, evidence: ['screenshots/QA03-A19-queue-slas.png'] };
    writeSafe('data/QA03-a19-ui-read.json', JSON.stringify(result, null, 2) + '\n');
    console.log(JSON.stringify({ status, queueKindsSection, tableHeaders, controls }, null, 2));
  } finally {
    await context.close();
    await browser.close();
  }
}

main().catch((error) => {
  console.error('QA03 A-19 UI read failed: ' + (error?.message || 'unspecified error'));
  process.exitCode = 1;
});
