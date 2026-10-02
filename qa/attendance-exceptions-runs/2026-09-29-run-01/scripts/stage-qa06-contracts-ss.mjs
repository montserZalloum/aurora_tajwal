import fs from 'node:fs';
import path from 'node:path';
import { createRequire } from 'node:module';
import { spawnSync } from 'node:child_process';

const RUN = '/Users/montaser/projects/corex-customers/tajwal/qa/attendance-exceptions-runs/2026-09-29-run-01';
const HARNESS = '/Users/montaser/projects/corex-customers/tajwal-qa-work/harness';
const BASE = 'http://localhost:4873';
const CHROME = '/Users/montaser/Library/Caches/ms-playwright/chromium-1243/chrome-mac-arm64/Google Chrome for Testing.app/Contents/MacOS/Google Chrome for Testing';
const QA_RUN = path.join(RUN, 'scripts/qa-run.sh');
const RO_PSQL = path.join(RUN, 'scripts/readonly-psql.sh');
const { chromium } = createRequire(path.join(HARNESS, 'package.json'))('playwright-core');
const RECORDS = [
  { alias: 'QP1-E01', rate: '763.00' },
  { alias: 'QP1-E02', rate: '1010.00' },
  { alias: 'QP1-E03', rate: '1391.10' },
  { alias: 'QP1-E04', rate: '1194.20' },
  { alias: 'QP1-E06', rate: '1324.60' },
];

function queryJson(sql) {
  const result = spawnSync(QA_RUN, ['--api', '--app', RO_PSQL, sql], { encoding: 'utf8', env: process.env });
  if (result.status !== 0) throw new Error('guarded read-only query failed');
  const line = (result.stdout || '').split(/\r?\n/).map((item) => item.trim()).find((item) => item.startsWith('{') || item.startsWith('['));
  if (!line) throw new Error('guarded read-only query returned no JSON row');
  return JSON.parse(line);
}

function assertGuard() {
  const result = spawnSync(QA_RUN, ['--api', '--app', '/usr/bin/true'], { encoding: 'utf8', env: process.env });
  if (result.status !== 0 || !result.stdout.includes('database=tajwal_qa_att_r01 API_PORT=3700 APP_PORT=4873')) throw new Error('QA DB/port guard failed');
}

async function login(page) {
  await page.goto(`${BASE}/login`, { waitUntil: 'domcontentloaded' });
  const form = page.getByRole('form', { name: 'تسجيل الدخول' });
  await form.locator('select').first().selectOption('staff');
  await form.locator('input[autocomplete="username"]').fill('U-133');
  await form.locator('input[type="password"]').fill(process.env.SEED_DEFAULT_PASSWORD);
  await page.getByRole('button', { name: 'دخول', exact: true }).click();
  await page.waitForURL((url) => url.pathname !== '/login', { timeout: 20000 });
  await page.locator('aside nav').waitFor({ state: 'visible', timeout: 15000 });
}

async function searchPerson(page, alias) {
  await page.goto(`${BASE}/employee/list`, { waitUntil: 'domcontentloaded' });
  const search = page.getByRole('textbox', { name: 'بحث في سجل الموظفين' });
  await search.fill(alias);
  await page.waitForTimeout(500);
  const row = page.locator('tbody tr').filter({ hasText: alias });
  if (await row.count() !== 1) throw new Error(`${alias} did not resolve to exactly one E-1 row`);
  await row.first().click();
  return page.locator('.fixed.inset-0.z-50').last();
}

async function chooseCombo(dialog, label, searchText, expectedCode) {
  const box = dialog.getByRole('combobox', { name: label });
  await box.fill(searchText);
  const option = dialog.getByRole('option').filter({ hasText: expectedCode }).first();
  await option.waitFor({ state: 'visible', timeout: 12000 });
  await option.click();
}

async function fieldControl(root, labelText, tag) {
  const label = root.locator('label').filter({ hasText: labelText }).first();
  await label.waitFor({ state: 'visible', timeout: 10000 });
  const handle = await label.evaluateHandle((element, selector) => {
    const sibling = element.nextElementSibling;
    if (sibling?.matches(selector)) return sibling;
    return sibling?.querySelector(selector) ?? null;
  }, tag);
  const control = handle.asElement();
  if (!control) throw new Error(`Could not resolve UI field ${labelText}`);
  await control.waitForElementState('visible', { timeout: 10000 });
  return control;
}

async function createContract(page, record) {
  const existing = queryJson(`SELECT json_build_object('count',count(ec.id),'valid',COALESCE(bool_and(ec.attendance_type='شفتات' AND ec.pay_rate_kind='monthly' AND ec.pay_rate=${Number(record.rate)} AND ec.effective_from=DATE '2026-01-01' AND ec.overtime_eligible AND ec.is_primary AND s.code='JPMC' AND d.code='JPMC-D01' AND jt.code='JT-01'),false))
    FROM person p LEFT JOIN employment_contract ec ON ec.person_id=p.id LEFT JOIN site s ON s.id=ec.site_id LEFT JOIN department d ON d.id=ec.department_id LEFT JOIN job_title jt ON jt.id=ec.job_title_id
    WHERE p.name_ar='موظف ${record.alias} تجريبي';`);
  if (existing.count > 1 || (existing.count === 1 && !existing.valid)) throw new Error(`Existing E-3 data for ${record.alias} differs; no duplicate create attempted`);
  if (existing.count === 1) return { action: 'reused exact existing UI contract' };
  const drawer = await searchPerson(page, record.alias);
  await drawer.getByRole('button', { name: 'إدارة العقود', exact: true }).click();
  await page.waitForURL((url) => url.pathname === '/employee/contracts', { timeout: 15000 });
  await page.getByRole('button', { name: /إضافة عقد جديد/ }).click();
  const dialog = page.locator('.fixed.inset-0.z-50').last();
  await dialog.waitFor({ state: 'visible', timeout: 10000 });
  await chooseCombo(dialog, 'الموقع', 'JPMC', 'JPMC');
  await chooseCombo(dialog, 'القسم', 'JPMC-D01', 'JPMC-D01');
  await chooseCombo(dialog, 'المسمى الوظيفي', 'JT-01', 'JT-01');
  const payType = dialog.locator('select').first();
  await payType.selectOption({ label: 'شفتات' });
  const rate = await fieldControl(dialog, 'ريت أجر الموظف', 'input');
  await rate.fill(record.rate);
  const start = dialog.locator('input[type="date"]').first();
  await start.fill('2026-01-01');
  const overtime = dialog.getByRole('checkbox', { name: 'مؤهل للعمل الإضافي' });
  if (!(await overtime.isChecked())) await overtime.check();
  const primary = dialog.getByRole('checkbox', { name: /تعيين كعقد أساسي/ });
  if (!(await primary.isChecked())) await primary.check();
  if (record.alias === 'QP1-E01') await dialog.screenshot({ path: path.join(RUN, 'screenshots/QA06-E3-contract-form.png'), animations: 'disabled' });
  const savePromise = page.waitForResponse((response) => {
    const url = new URL(response.url());
    return /\/api\/persons\/[^/]+\/contracts$/.test(url.pathname) && response.request().method() === 'POST';
  }, { timeout: 20000 });
  await dialog.getByRole('button', { name: 'تثبيت العقد', exact: true }).click();
  const response = await savePromise;
  if (!response.ok()) throw new Error(`E-3 UI contract create returned HTTP ${response.status()} for ${record.alias}`);
  await dialog.waitFor({ state: 'hidden', timeout: 15000 });
  await page.reload({ waitUntil: 'domcontentloaded' });
  await page.locator('main').getByText(record.alias, { exact: false }).first().waitFor({ state: 'visible', timeout: 12000 });
  const mainText = (await page.locator('main').innerText()).replace(/[,_٬\s]/g, '');
  if (!mainText.includes(record.rate.slice(0, record.rate.indexOf('.')))) throw new Error(`E-3 reloaded page did not show source monthly rate for ${record.alias}`);
  if (record.alias === 'QP1-E01') await page.locator('main').screenshot({ path: path.join(RUN, 'screenshots/QA06-E3-contract-after-reload.png'), animations: 'disabled' });
  return { action: 'created through E-3 UI' };
}

async function setSocialSecurity(page, record) {
  const drawer = await searchPerson(page, record.alias);
  await drawer.getByRole('button', { name: 'فتح الملف الكامل', exact: true }).click();
  await page.waitForURL((url) => url.pathname === '/employee/file', { timeout: 15000 });
  await page.getByRole('button', { name: /الضمان والامتثال/ }).click();
  const enrolled = page.getByRole('checkbox', { name: 'خاضع للضمان الاجتماعي' });
  await enrolled.waitFor({ state: 'visible', timeout: 10000 });
  const wage = await fieldControl(page.locator('main'), 'راتب الاشتراك المعتمد (JOD)', 'input');
  const previousEnrolled = await enrolled.isChecked();
  const previousWage = (await wage.inputValue()).trim();
  const needsUpdate = !previousEnrolled || Number(previousWage) !== Number(record.rate);
  if (needsUpdate) {
    if (!previousEnrolled) await enrolled.check();
    if (Number(previousWage) !== Number(record.rate)) await wage.fill(record.rate);
    const reason = await fieldControl(page.locator('main'), 'سبب التعديل', 'textarea');
    await reason.fill('مطابقة راتب الاشتراك مع الأجر الشهري الظاهر في كشف Phosphate يوليو 2026 ضمن إعداد QA.');
  }
  if (record.alias === 'QP1-E01') await page.locator('main').screenshot({ path: path.join(RUN, 'screenshots/QA06-E2-ss-form.png'), animations: 'disabled' });
  if (needsUpdate) {
    const savePromise = page.waitForResponse((response) => {
      const url = new URL(response.url());
      return /\/api\/persons\/[^/]+$/.test(url.pathname) && response.request().method() === 'PUT';
    }, { timeout: 15000 }).catch(() => null);
    await page.getByRole('button', { name: /حفظ/ }).first().click();
    const response = await savePromise;
    if (!response || !response.ok()) throw new Error(`E-2 SS UI save failed for ${record.alias}${response ? ` (HTTP ${response.status()})` : ''}`);
  }
  await page.reload({ waitUntil: 'domcontentloaded' });
  await page.getByRole('button', { name: /الضمان والامتثال/ }).click();
  const readbackEnrolled = page.getByRole('checkbox', { name: 'خاضع للضمان الاجتماعي' });
  const readbackWage = await fieldControl(page.locator('main'), 'راتب الاشتراك المعتمد (JOD)', 'input');
  const readback = { enrolled: await readbackEnrolled.isChecked(), registeredWage: (await readbackWage.inputValue()).trim() };
  if (!readback.enrolled || Number(readback.registeredWage) !== Number(record.rate)) throw new Error(`E-2 reload did not retain SS settings for ${record.alias}`);
  if (record.alias === 'QP1-E01') await page.locator('main').screenshot({ path: path.join(RUN, 'screenshots/QA06-E2-ss-after-reload.png'), animations: 'disabled' });
  return { ...readback, action: needsUpdate ? 'updated via E-2 UI' : 'reused exact existing UI values' };
}

async function main() {
  if (!process.env.SEED_DEFAULT_PASSWORD) throw new Error('Guarded QA seed credentials unavailable');
  assertGuard();
  const preflight = queryJson(`SELECT json_build_object(
    'site', (SELECT json_build_object('code',s.code,'client_code',c.code,'profile',sp.code) FROM site s JOIN client c ON c.id=s.client_id JOIN site_profile sp ON sp.id=s.profile_id WHERE s.code='JPMC'),
    'department', (SELECT json_build_object('code',d.code,'site_code',s.code) FROM department d JOIN site s ON s.id=d.site_id WHERE d.code='JPMC-D01'),
    'job_title', (SELECT json_build_object('code',jt.code) FROM job_title jt WHERE jt.code='JT-01'),
    'people', (SELECT count(*) FROM person p JOIN onboarding_draft od ON od.person_id=p.id WHERE od.status='approved' AND p.status='probation' AND p.name_ar LIKE 'موظف QP1-E0% تجريبي'),
    'existing_contracts', (SELECT count(*) FROM employment_contract ec JOIN person p ON p.id=ec.person_id WHERE p.name_ar LIKE 'موظف QP1-E0% تجريبي')
  );`);
  if (preflight.site?.client_code !== 'CL-02' || preflight.site?.profile !== 'PHOSPHATE' || preflight.department?.site_code !== 'JPMC' || preflight.job_title?.code !== 'JT-01' || preflight.people !== 6) throw new Error('Seeded client/site/department/job title was not safely reusable or onboarding preconditions differed');
  const browser = await chromium.launch({ headless: true, executablePath: CHROME });
  try {
    const context = await browser.newContext({ viewport: { width: 1440, height: 900 }, timezoneId: 'Asia/Amman' });
    await context.addInitScript(() => {
      const mask = () => {
        for (const aside of document.querySelectorAll('aside')) {
          const identity = aside.lastElementChild?.querySelector('.font-bold.text-white.truncate');
          if (identity) identity.textContent = 'QP1 QA operator';
        }
        for (const row of document.querySelectorAll('main tbody tr')) {
          if (!/QP1-E0[1-6]/.test(row.textContent || '')) for (const cell of row.children) cell.textContent = '•••';
        }
      };
      mask(); new MutationObserver(mask).observe(document.documentElement, { childList: true, subtree: true, characterData: true });
    });
    const page = await context.newPage();
    await login(page);
    const outcomes = [];
    for (const record of RECORDS) {
      const contract = await createContract(page, record);
      const ss = await setSocialSecurity(page, record);
      outcomes.push({ alias: record.alias, contract_action: contract.action, attendance_type: 'شفتات', pay_rate_kind: 'monthly', pay_rate_jod: record.rate, effective_from: '2026-01-01', overtime_eligible: true, primary: true, ss_enrolled: ss.enrolled, ss_action: ss.action, ss_registered_wage_jod: ss.registeredWage });
    }
    const verification = queryJson(`SELECT json_agg(json_build_object('alias',regexp_replace(p.name_ar,'^موظف | تجريبي$','','g'),'site_code',s.code,'client_code',c.code,'department_code',d.code,'job_title_code',jt.code,'attendance_type',ec.attendance_type,'pay_rate_kind',ec.pay_rate_kind,'pay_rate',ec.pay_rate,'effective_from',ec.effective_from,'overtime_eligible',ec.overtime_eligible,'is_primary',ec.is_primary,'ss_enrolled',p.ss_enrolled,'ss_registered_wage',p.ss_registered_wage) ORDER BY p.name_ar)
      FROM person p JOIN employment_contract ec ON ec.person_id=p.id JOIN site s ON s.id=ec.site_id JOIN client c ON c.id=s.client_id LEFT JOIN department d ON d.id=ec.department_id JOIN job_title jt ON jt.id=ec.job_title_id
      WHERE p.name_ar IN ('موظف QP1-E01 تجريبي','موظف QP1-E02 تجريبي','موظف QP1-E03 تجريبي','موظف QP1-E04 تجريبي','موظف QP1-E06 تجريبي') AND ec.is_primary;`);
    if (!Array.isArray(verification) || verification.length !== RECORDS.length || verification.some((row) => row.client_code !== 'CL-02' || row.site_code !== 'JPMC' || row.department_code !== 'JPMC-D01' || row.job_title_code !== 'JT-01' || row.attendance_type !== 'شفتات' || row.pay_rate_kind !== 'monthly' || !row.overtime_eligible || !row.is_primary || !row.ss_enrolled || Number(row.pay_rate) !== Number(row.ss_registered_wage))) throw new Error('Guarded read-only contract/SS persistence verification differed');
    const result = { actor: 'U-133', role: 'hr', route: ['/employee/contracts','/employee/file'], reused_seeded_config: { client_code: 'CL-02', site_code: 'JPMC', site_profile: 'PHOSPHATE', department_code: 'JPMC-D01', job_title_code: 'JT-01' }, source_rate_unit_read_from_ui: 'JOD/month for pay types شهري and شفتات', contract_start: '2026-01-01 (synthetic; workbook has no start date)', contracts: outcomes, read_only_verification: verification, evidence: ['screenshots/QA06-E3-contract-form.png','screenshots/QA06-E3-contract-after-reload.png','screenshots/QA06-E2-ss-form.png','screenshots/QA06-E2-ss-after-reload.png'] };
    fs.writeFileSync(path.join(RUN, 'data/QA06-contracts-and-ss.json'), JSON.stringify(result, null, 2) + '\n', { mode: 0o600 });
    fs.appendFileSync(path.join(RUN, 'journey-log.md'), `\n- ${new Intl.DateTimeFormat('sv-SE',{timeZone:'Asia/Amman',dateStyle:'short',timeStyle:'medium'}).format(new Date()).replace(' ','T')}+03:00 — QA06 E-3/E-2 setup — actor: U-133 (hr); routes: /employee/contracts and /employee/file; action: create monthly-rate shifts contracts from the five payroll rows with synthetic 2026-01-01 start and set E-2 SS enrollment + registered wage through UI; expected: source monthly rates, primary/OT-eligible contracts and enrolled wage persist; observed: guarded read-only SQL verified five exact contracts at reused CL-02/JPMC/JPMC-D01/JT-01 and five enrolled SS wages; evidence: data/QA06-contracts-and-ss.json, screenshots/QA06-E3-contract-form.png, screenshots/QA06-E2-ss-after-reload.png; verdict: PASS.\n`, { mode: 0o600 });
    console.log(JSON.stringify({ verdict: 'PASS', contract_count: outcomes.length, aliases: outcomes.map((x) => x.alias), client_code: 'CL-02', site_code: 'JPMC', pay_type: 'shifts/monthly rate', ss_enrolled: outcomes.every((x) => x.ss_enrolled) }, null, 2));
    await context.close();
  } finally { await browser.close(); }
}

main().catch((error) => { console.error(`QA06 E-3/E-2 setup failed: ${String(error?.message || 'UI stage failed').replace(/\n.*/s, '')}`); process.exitCode = 1; });
