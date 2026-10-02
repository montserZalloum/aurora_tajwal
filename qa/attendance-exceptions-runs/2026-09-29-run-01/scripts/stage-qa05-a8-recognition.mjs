import fs from 'node:fs';
import path from 'node:path';
import { createRequire } from 'node:module';
import { spawnSync } from 'node:child_process';

const RUN = '/Users/montaser/projects/corex-customers/tajwal/qa/attendance-exceptions-runs/2026-09-29-run-01';
const HARNESS = '/Users/montaser/projects/corex-customers/tajwal-qa-work/harness';
const BASE_URL = 'http://localhost:4873';
const CHROME = '/Users/montaser/Library/Caches/ms-playwright/chromium-1243/chrome-mac-arm64/Google Chrome for Testing.app/Contents/MacOS/Google Chrome for Testing';
const QA_RUN = path.join(RUN, 'scripts/qa-run.sh');
const RO_PSQL = path.join(RUN, 'scripts/readonly-psql.sh');
const { chromium } = createRequire(path.join(HARNESS, 'package.json'))('playwright-core');

function queryJson(sql) {
  const result = spawnSync(QA_RUN, ['--api', '--app', RO_PSQL, sql], { encoding: 'utf8', env: process.env });
  if (result.status !== 0) throw new Error('guarded read-only query failed');
  const line = (result.stdout || '').split(/\r?\n/).map((item) => item.trim()).find((item) => item.startsWith('{'));
  if (!line) throw new Error('guarded read-only query returned no JSON row');
  return JSON.parse(line);
}

async function login(page) {
  await page.goto(`${BASE_URL}/login`, { waitUntil: 'domcontentloaded' });
  const form = page.getByRole('form', { name: 'تسجيل الدخول' });
  await form.locator('select').first().selectOption('staff');
  await form.locator('input[autocomplete="username"]').fill('U-152');
  await form.locator('input[type="password"]').fill(process.env.SEED_DEFAULT_PASSWORD);
  await page.getByRole('button', { name: 'دخول', exact: true }).click();
  await page.waitForURL((url) => url.pathname !== '/login', { timeout: 20000 });
  await page.locator('aside nav').waitFor({ state: 'visible', timeout: 15000 });
}

async function maybeSave(page) {
  const save = page.getByRole('button', { name: /^حفظ(?:\s|$)/ }).first();
  if (await save.count()) {
    const enabled = await save.isEnabled().catch(() => false);
    if (enabled) await save.click();
  }
}

async function main() {
  if (!process.env.SEED_DEFAULT_PASSWORD) throw new Error('Guarded QA seed credentials were unavailable');
  const guard = spawnSync(QA_RUN, ['--api', '--app', '/usr/bin/true'], { encoding: 'utf8', env: process.env });
  if (guard.status !== 0 || !guard.stdout.includes('database=tajwal_qa_att_r01 API_PORT=3700 APP_PORT=4873')) throw new Error('QA database/port guard failed');
  const refs = queryJson(`SELECT json_build_object(
    'commercial_contract_id', (SELECT cc.id::text FROM commercial_contract cc JOIN client c ON c.id=cc.client_id WHERE c.code='CL-02' AND cc.valid_from <= DATE '2026-06-17' AND (cc.valid_to IS NULL OR cc.valid_to >= DATE '2026-06-17') ORDER BY cc.valid_from DESC, cc.id LIMIT 1),
    'holiday_id', (SELECT h.id::text FROM holiday h JOIN holiday_calendar hc ON hc.id=h.calendar_id WHERE h.date=DATE '2026-06-17' AND h.archived_at IS NULL LIMIT 1),
    'before', (SELECT json_build_object('recognised', chr.recognised, 'billing_treatment', chr.billing_treatment) FROM client_holiday_recognition chr JOIN commercial_contract cc ON cc.id=chr.commercial_contract_id JOIN client c ON c.id=cc.client_id JOIN holiday h ON h.id=chr.holiday_id WHERE c.code='CL-02' AND h.date=DATE '2026-06-17' AND h.archived_at IS NULL ORDER BY cc.valid_from DESC LIMIT 1)
  );`);
  if (!refs.commercial_contract_id || !refs.holiday_id) throw new Error('JPMC commercial contract or confirmed holiday reference was unavailable');

  const browser = await chromium.launch({ headless: true, executablePath: CHROME });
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
    await login(page);
    await page.goto(`${BASE_URL}/admin/holidays`, { waitUntil: 'domcontentloaded' });
    await page.locator('main table').nth(1).waitFor({ state: 'visible', timeout: 15000 });
    await page.getByText('السنة', { exact: true }).locator('xpath=..').locator('select').selectOption({ label: '2026' });
    const matrix = page.locator('main table').nth(1);
    const row = matrix.locator('tbody tr').filter({ hasText: '17/06/2026' }).first();
    await row.waitFor({ state: 'visible', timeout: 12000 });
    const targetCell = row.locator('td').nth(2);
    const select = targetCell.locator('select');
    await select.waitFor({ state: 'visible', timeout: 12000 });
    const options = await select.locator('option').evaluateAll((items) => items.map((o) => ({ value: o.value, label: (o.textContent || '').trim() })));
    const holidayOption = options.find((o) => o.label === 'تحتسب كعطلة');
    const workdayOption = options.find((o) => o.label === 'تحتسب كيوم عمل');
    if (!holidayOption || !workdayOption) throw new Error('A-8 did not expose the expected JPMC holiday treatment options');
    const wanted = { recognised: true, billing_treatment: 'as_holiday' };
    let changed = false;
    if (refs.before?.recognised !== wanted.recognised || refs.before?.billing_treatment !== wanted.billing_treatment) {
      await select.selectOption(workdayOption.value);
      await page.waitForTimeout(500);
      await maybeSave(page);
      await select.selectOption(holidayOption.value);
      await page.waitForTimeout(500);
      await maybeSave(page);
      changed = true;
    }
    await page.reload({ waitUntil: 'domcontentloaded' });
    await page.locator('main table').nth(1).waitFor({ state: 'visible', timeout: 15000 });
    await page.getByText('السنة', { exact: true }).locator('xpath=..').locator('select').selectOption({ label: '2026' });
    const afterRow = page.locator('main table').nth(1).locator('tbody tr').filter({ hasText: '17/06/2026' }).first();
    const afterSelect = afterRow.locator('td').nth(2).locator('select');
    const afterText = await afterSelect.locator('option:checked').textContent();
    if ((afterText || '').trim() !== 'تحتسب كعطلة') throw new Error('A-8 did not preserve the selected holiday treatment after reload');
    await afterSelect.screenshot({ path: path.join(RUN, 'screenshots/QA05-A8-jpmc-june17-treatment.png'), animations: 'disabled' });
    const after = queryJson(`SELECT json_build_object('count', count(*), 'recognised', bool_or(chr.recognised), 'billing_treatment', max(chr.billing_treatment::text)) FROM client_holiday_recognition chr WHERE chr.commercial_contract_id='${refs.commercial_contract_id}' AND chr.holiday_id='${refs.holiday_id}';`);
    if (after.count !== 1 || after.recognised !== true || after.billing_treatment !== 'as_holiday') throw new Error('Guarded read-only verification did not confirm explicit recognized holiday configuration');
    const evidence = { actor: 'U-152', role: 'super_admin', route: '/admin/holidays', holiday_date: '2026-06-17',
      treatment: 'recognized as holiday; billing_treatment=as_holiday', prior_explicit_row: Boolean(refs.before),
      explicit_ui_change: changed, persisted_after_reload: true,
      source_status: 'test assumption; customer July workbook has no holiday and no June payroll file establishes treatment; ask customer to confirm',
      read_only_verification: { count: after.count, recognised: after.recognised, billing_treatment: after.billing_treatment } };
    fs.writeFileSync(path.join(RUN, 'data/QA05-A8-recognition.json'), JSON.stringify(evidence, null, 2) + '\n', { mode: 0o600 });
    fs.appendFileSync(path.join(RUN, 'journey-log.md'), `\n- ${new Intl.DateTimeFormat('sv-SE', { timeZone: 'Asia/Amman', dateStyle: 'short', timeStyle: 'medium' }).format(new Date()).replace(' ', 'T')}+03:00 — QA05 A-8 client holiday recognition — actor: U-152 (super_admin); route: /admin/holidays; action: set the CL-02/JPMC 2026-06-17 row to “تحتسب كعطلة” through the UI; expected: confirmed holiday recognized for the test contract; observed: selection persisted after reload and guarded read-only SQL found one recognized holiday row with billing_treatment=as_holiday; evidence: screenshots/QA05-A8-jpmc-june17-treatment.png, data/QA05-A8-recognition.json; source does not establish the customer's holiday policy; treating it as a test assumption pending customer confirmation. Verdict: PASS (fixture assumption).\n`, { mode: 0o600 });
    console.log(JSON.stringify({ verdict: 'PASS', date: evidence.holiday_date, recognized: true, treatment: 'holiday', explicitUiChange: changed, sourceStatus: 'open customer confirmation' }, null, 2));
    await context.close();
  } finally {
    await browser.close();
  }
}

main().catch((error) => {
  console.error(`QA05 A-8 recognition failed: ${String(error?.message || 'UI stage failed').replace(/\n.*/s, '')}`);
  process.exitCode = 1;
});
