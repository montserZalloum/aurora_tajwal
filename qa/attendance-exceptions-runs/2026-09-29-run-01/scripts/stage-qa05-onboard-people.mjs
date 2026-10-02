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
const ALIASES = ['QP1-E01', 'QP1-E02', 'QP1-E03', 'QP1-E04', 'QP1-E05', 'QP1-E06'];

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
  await form.locator('input[autocomplete="username"]').fill('U-133');
  await form.locator('input[type="password"]').fill(process.env.SEED_DEFAULT_PASSWORD);
  await page.getByRole('button', { name: 'دخول', exact: true }).click();
  await page.waitForURL((url) => url.pathname !== '/login', { timeout: 20000 });
  await page.locator('aside nav').waitFor({ state: 'visible', timeout: 15000 });
}

async function createPlaceholders(page) {
  const dataUrl = await page.evaluate(() => {
    const canvas = document.createElement('canvas'); canvas.width = 960; canvas.height = 480;
    const context = canvas.getContext('2d'); if (!context) throw new Error('placeholder canvas unavailable');
    context.fillStyle = '#fff'; context.fillRect(0, 0, canvas.width, canvas.height);
    context.fillStyle = '#111827'; context.font = 'bold 40px Arial'; context.textAlign = 'center'; context.textBaseline = 'middle';
    context.fillText('QA PLACEHOLDER — NOT AN ID', canvas.width / 2, canvas.height / 2);
    return canvas.toDataURL('image/png');
  });
  const bytes = Buffer.from(dataUrl.split(',')[1], 'base64');
  const dir = path.join(RUN, 'data/placeholders'); fs.mkdirSync(dir, { recursive: true });
  const idPath = path.join(dir, 'QP1-placeholder-id.png'); const photoPath = path.join(dir, 'QP1-placeholder-photo.png');
  fs.writeFileSync(idPath, bytes, { mode: 0o600 }); fs.writeFileSync(photoPath, bytes, { mode: 0o600 });
  return { idPath, photoPath };
}

async function onboard(page, alias, site, files) {
  await page.goto(`${BASE_URL}/employee/field-onboarding`, { waitUntil: 'domcontentloaded' });
  await page.getByRole('button', { name: 'تسجيل جديد', exact: true }).waitFor({ state: 'visible', timeout: 15000 });
  await page.getByRole('button', { name: 'تسجيل جديد', exact: true }).click();
  const name = `موظف ${alias} تجريبي`;
  const nameInput = page.locator('main input[placeholder]').first();
  await nameInput.waitFor({ state: 'visible', timeout: 10000 });
  await nameInput.fill(name);
  await page.locator('main input[type="date"]').first().fill('2026-01-01');
  const siteSelect = page.locator('main select').first();
  const siteValuePresent = await siteSelect.locator('option').evaluateAll((options, id) => options.some((option) => option.value === id), site.id);
  if (!siteValuePresent) throw new Error('E-7 did not offer the checked JPMC site; no onboarding submit attempted');
  await siteSelect.selectOption(site.id);
  const fileInputs = page.locator('main input[type="file"]');
  await fileInputs.nth(0).setInputFiles(files.idPath);
  await page.getByText('تم الالتقاط — اضغط لإعادة المحاولة', { exact: true }).nth(0).waitFor({ state: 'visible', timeout: 15000 });
  await fileInputs.nth(1).setInputFiles(files.photoPath);
  await page.getByText('تم الالتقاط — اضغط لإعادة المحاولة', { exact: true }).nth(1).waitFor({ state: 'visible', timeout: 15000 });
  if (alias === 'QP1-E01') await page.locator('main').screenshot({ path: path.join(RUN, 'screenshots/QA05-E7-capture-ready.png'), animations: 'disabled' });
  await page.getByRole('button', { name: 'التالي', exact: true }).click();
  await page.getByText('مساعدة OCR — قراءة تُعرض ولا تُقرِّر', { exact: true }).waitFor({ state: 'visible', timeout: 10000 });
  await page.waitForTimeout(500);
  for (const [labelText, value] of [['الاسم الكامل', name], ['الرقم الوطني', ''], ['تاريخ الميلاد', ''], ['الجنسية', '']]) {
    const label = page.getByText(labelText, { exact: true }).first();
    if (!(await label.count())) continue;
    const row = label.locator('xpath=..'); const edit = row.locator('button[title="تصحيح"]');
    if (await edit.count()) { await edit.click(); await row.locator('input').first().fill(value); await row.locator('button[title="تأكيد"]').click(); }
  }
  await page.getByRole('button', { name: 'التالي', exact: true }).click();
  await page.getByText('الملف المؤقت', { exact: true }).last().waitFor({ state: 'visible', timeout: 10000 });
  await page.getByRole('button', { name: 'التالي', exact: true }).click();
  await page.getByText('الاعتماد', { exact: true }).last().waitFor({ state: 'visible', timeout: 10000 });
  await page.getByRole('button', { name: 'إرسال للاعتماد', exact: true }).click();
  await page.getByText('أُرسل الملف المؤقت للاعتماد', { exact: true }).waitFor({ state: 'visible', timeout: 15000 });
  const approve = page.getByRole('button', { name: 'اعتماد ومنح الرقم الوظيفي', exact: true });
  if (!(await approve.isVisible().catch(() => false))) throw new Error('E-7 HR approval action was not available to the owning role');
  await approve.click();
  await page.getByText('تحت التجربة — يمكنه حمل عقد', { exact: true }).waitFor({ state: 'visible', timeout: 15000 });
  await page.reload({ waitUntil: 'domcontentloaded' });
  await page.getByText('اعتُمدت', { exact: true }).last().waitFor({ state: 'visible', timeout: 15000 });
  return { alias, route: '/employee/field-onboarding', role: 'hr', hire_date: '2026-01-01', site_code: 'JPMC',
    method: 'E-7 capture, OCR review with unsupported national-ID/date/nationality cleared, submit and HR approval', persisted_after_reload: true,
    no_source_identity_or_national_id_entered: true };
}

async function main() {
  if (!process.env.SEED_DEFAULT_PASSWORD) throw new Error('Guarded QA seed credentials were unavailable');
  const guard = spawnSync(QA_RUN, ['--api', '--app', '/usr/bin/true'], { encoding: 'utf8', env: process.env });
  if (guard.status !== 0 || !guard.stdout.includes('database=tajwal_qa_att_r01 API_PORT=3700 APP_PORT=4873')) throw new Error('QA database/port guard failed');
  const refs = queryJson(`SELECT json_build_object(
    'site', (SELECT json_build_object('id', s.id::text, 'name', s.name_ar) FROM site s WHERE s.code='JPMC'),
    'existing_alias_people', (SELECT count(*) FROM person p WHERE p.name_ar LIKE 'موظف QP1-E0% تجريبي')
  );`);
  if (!refs.site?.id) throw new Error('Read-only check did not find the reusable JPMC site');
  if (refs.existing_alias_people !== 0) throw new Error('Unexpected pre-existing QP1 onboarding aliases; no duplicate create attempted');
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
    const files = await createPlaceholders(page);
    const results = [];
    for (const alias of ALIASES) {
      results.push(await onboard(page, alias, refs.site, files));
    }
    const verification = queryJson(`SELECT json_build_object('people', count(*), 'approved', count(*) FILTER (WHERE od.status='approved' AND p.status='probation'),
      'site_codes', json_agg(DISTINCT s.code), 'national_id_values', count(*) FILTER (WHERE p.national_id IS NOT NULL))
      FROM person p LEFT JOIN onboarding_draft od ON od.person_id=p.id LEFT JOIN site s ON s.id=od.site_id WHERE p.name_ar LIKE 'موظف QP1-E0% تجريبي';`);
    if (verification.people !== 6 || verification.approved !== 6 || verification.national_id_values !== 0 || verification.site_codes?.length !== 1 || verification.site_codes[0] !== 'JPMC') {
      throw new Error('Read-only E-7 verification did not match the six approved synthetic aliases at JPMC');
    }
    const evidence = { actor: 'U-133', role: 'hr', onboarding_path: 'E-7', site_code: 'JPMC',
      aliases: results, read_only_verification: { people: verification.people, approved: verification.approved,
        site_codes: verification.site_codes, national_id_values: verification.national_id_values },
      unknown_badge_candidate: 'QP1-E05 is onboarded for later E-4 mapping, without a payroll contract or roster because no matching SALARY/Roster row exists.' };
    fs.writeFileSync(path.join(RUN, 'data/QA05-onboarding.json'), JSON.stringify(evidence, null, 2) + '\n', { mode: 0o600 });
    fs.appendFileSync(path.join(RUN, 'journey-log.md'), `\n- ${new Intl.DateTimeFormat('sv-SE', { timeZone: 'Asia/Amman', dateStyle: 'short', timeStyle: 'medium' }).format(new Date()).replace(' ', 'T')}+03:00 — QA05 E-7 onboarding — actor: U-133 (hr); route: /employee/field-onboarding; action: onboard and approve QP1-E01…QP1-E06 through the UI using synthetic placeholder images and start date 2026-01-01; expected: six approved QP1 aliases at the reused JPMC site with no source identity/national-ID data; observed: guarded read-only SQL confirmed 6/6 approved, JPMC scope, and no national IDs; QP1-E05 remains without contract/roster because its payroll twin is absent; evidence: screenshots/QA05-E7-capture-ready.png, data/QA05-onboarding.json; verdict: PASS.\n`, { mode: 0o600 });
    console.log(JSON.stringify({ verdict: 'PASS', aliases: ALIASES, approved: verification.approved, site_code: 'JPMC', national_id_values: 0,
      E05: 'onboarded only; no payroll or roster source row' }, null, 2));
    await context.close();
  } finally {
    await browser.close();
  }
}

main().catch((error) => {
  console.error(`QA05 E-7 onboarding failed: ${String(error?.message || 'UI stage failed').replace(/\n.*/s, '')}`);
  process.exitCode = 1;
});
