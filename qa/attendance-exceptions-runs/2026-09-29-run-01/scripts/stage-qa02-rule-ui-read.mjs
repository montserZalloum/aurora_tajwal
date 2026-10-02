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

function writeSafe(relativePath, contents) {
  const target = path.join(RUN, relativePath);
  fs.mkdirSync(path.dirname(target), { recursive: true });
  fs.writeFileSync(target, contents, { mode: 0o600 });
  fs.chmodSync(target, 0o600);
}

async function maskPrivateUi(page) {
  await page.locator('aside').evaluate((aside) => {
    const display = aside.lastElementChild?.querySelector('.font-bold.text-white.truncate');
    if (display) display.textContent = 'QP1 QA operator';
  }).catch(() => {});
  await page.locator('main').evaluate((main) => {
    for (const table of main.querySelectorAll('table')) {
      const headers = Array.from(table.querySelectorAll('thead th'));
      for (const row of table.querySelectorAll('tbody tr')) {
        for (const [index, header] of headers.entries()) {
          if (/المؤلف|فعّله|بواسطة|معتمدة من|المستخدم/.test(header.textContent || '') && row.children[index]) {
            row.children[index].textContent = 'QA staff account';
          }
        }
      }
    }
  }).catch(() => {});
}

function activeSystemSetId() {
  const result = spawnSync(READONLY_PSQL, ["SELECT id FROM rule_set WHERE kind='system' AND status='active' ORDER BY version DESC LIMIT 1;"], { encoding: 'utf8' });
  if (result.status !== 0) throw new Error('Could not resolve the active system rule-set id through read-only SQL');
  const match = (result.stdout || '').match(/\b([0-9a-f]{26})\b/i);
  if (!match) throw new Error('Active system rule-set id was not present in the read-only result');
  return match[1];
}

function activeRuleId(ruleSetId, kind) {
  const result = spawnSync(READONLY_PSQL, [`SELECT id FROM rule WHERE rule_set_id='${ruleSetId}' AND kind='${kind}' AND archived_at IS NULL ORDER BY priority,id LIMIT 1;`], { encoding: 'utf8' });
  if (result.status !== 0) throw new Error('Could not resolve an active rule id through read-only SQL for ' + kind);
  const match = (result.stdout || '').match(/\b([0-9a-f]{26})\b/i);
  if (!match) throw new Error('No active UI rule was available for ' + kind);
  return match[1];
}

async function main() {
  if (!process.env.SEED_DEFAULT_PASSWORD) throw new Error('Seed QA password was not available in the guarded environment');
  const browser = await chromium.launch({ headless: true, executablePath: CHROME });
  const context = await browser.newContext({ viewport: { width: 1440, height: 900 }, timezoneId: 'Asia/Amman' });
  const page = await context.newPage();
  try {
    await page.goto(BASE_URL + '/login', { waitUntil: 'domcontentloaded' });
    const form = page.getByRole('form', { name: 'تسجيل الدخول' });
    await form.locator('select').first().selectOption('staff');
    await form.locator('input[autocomplete="username"]').fill('U-104');
    await form.locator('input[type="password"]').fill(process.env.SEED_DEFAULT_PASSWORD);
    await page.getByRole('button', { name: 'دخول', exact: true }).click();
    await page.waitForURL((url) => url.pathname !== '/login', { timeout: 20000 });
    await page.locator('aside nav').waitFor({ state: 'visible', timeout: 15000 });

    await page.goto(BASE_URL + '/admin/rule-sets', { waitUntil: 'domcontentloaded' });
    await page.locator('main table tbody tr').first().waitFor({ state: 'visible', timeout: 15000 });
    await maskPrivateUi(page);
    const list = await page.locator('main').innerText();
    const activeSystem = page.locator('main table tbody tr').filter({ hasText: 'نشط' }).filter({ hasText: 'Tajwal — system rule set v1' }).first();
    await activeSystem.waitFor({ state: 'visible', timeout: 10000 });
    const activeRowText = (await activeSystem.innerText()).replace(/\s+/g, ' ').trim();
    const listShot = path.join(RUN, 'screenshots/QA02-A9-rule-sets.png');
    await page.locator('main').screenshot({ path: listShot, animations: 'disabled' });
    fs.chmodSync(listShot, 0o600);

    await page.getByText('Tajwal — system rule set v1', { exact: true }).click();
    await page.getByText('Tajwal — system rule set v1', { exact: true }).last().waitFor({ state: 'visible', timeout: 10000 });
    await page.waitForTimeout(350);
    await maskPrivateUi(page);
    const detail = (await page.locator('main').innerText()).replace(/\s+/g, ' ').trim();
    const controls = await page.locator('main button').evaluateAll((buttons) => buttons.map((button) => (button.innerText || '').replace(/\s+/g, ' ').trim()).filter(Boolean));
    const detailShot = path.join(RUN, 'screenshots/QA02-A9-active-system-detail.png');
    await page.locator('main').screenshot({ path: detailShot, animations: 'disabled' });
    fs.chmodSync(detailShot, 0o600);

    const setId = activeSystemSetId();
    await page.goto(BASE_URL + '/admin/rule-editor?set=' + encodeURIComponent(setId), { waitUntil: 'domcontentloaded' });
    await page.locator('main').waitFor({ state: 'visible', timeout: 15000 });
    await page.waitForTimeout(300);
    await maskPrivateUi(page);
    const editor = await page.locator('main').evaluate((main) => ({
      text: (main.innerText || '').replace(/\s+/g, ' ').trim(),
      controls: Array.from(main.querySelectorAll('input,select,textarea')).map((el) => ({
        tag: el.tagName.toLowerCase(), type: el.getAttribute('type') || '',
        name: el.getAttribute('name') || '', ariaLabel: el.getAttribute('aria-label') || '',
        label: el.labels?.[0]?.textContent?.trim() || '', value: el.value ?? '', disabled: !!el.disabled,
        options: el.tagName === 'SELECT' ? Array.from(el.options).map((option) => ({ value: option.value, label: (option.textContent || '').trim() })) : undefined,
      })),
    }));
    const activeRuleSpecs = [
      { kind: 'rounding', key: 'rounding' },
      { kind: 'grace_policy', key: 'grace_policy' },
      { kind: 'ot_rule', key: 'ot_rule' },
      { kind: 'ot_authorization', key: 'ot_authorization' },
      { kind: 'rest_day_multiplier', key: 'rest_day_multiplier' },
      { kind: 'ph_multiplier', key: 'ph_multiplier' },
      { kind: 'midnight_ph', key: 'midnight_ph' },
    ];
    const activeRules = [];
    for (const spec of activeRuleSpecs) {
      const ruleId = activeRuleId(setId, spec.kind);
      await page.goto(BASE_URL + '/admin/rule-editor?set=' + encodeURIComponent(setId) + '&rule=' + encodeURIComponent(ruleId), { waitUntil: 'domcontentloaded' });
      await page.locator('main select[aria-label="نوع القاعدة"]').waitFor({ state: 'visible', timeout: 12000 });
      await page.waitForFunction((kind) => document.querySelector('main select[aria-label="نوع القاعدة"]')?.value === kind, spec.kind, { timeout: 12000 });
      await page.waitForTimeout(250);
      await maskPrivateUi(page);
      const item = await page.locator('main').evaluate((main) => ({
        kind: main.querySelector('select[aria-label="نوع القاعدة"]')?.value || '',
        controls: Array.from(main.querySelectorAll('input,select,textarea')).filter((el) => (el.getAttribute('name') || '').startsWith('parameters.')).map((el) => ({
          name: el.getAttribute('name') || '', type: el.getAttribute('type') || el.tagName.toLowerCase(),
          value: el.type === 'checkbox' ? !!el.checked : el.value ?? '', disabled: !!el.disabled,
          options: el.tagName === 'SELECT' ? Array.from(el.options).map((option) => ({ value: option.value, label: (option.textContent || '').trim() })) : undefined,
        })),
        summary: (main.innerText || '').replace(/\s+/g, ' ').trim().slice(-1200),
      }));
      activeRules.push({ key: spec.key, ...item });
      const shot = path.join(RUN, 'screenshots/QA02-A10-' + spec.key + '.png');
      await page.locator('main').screenshot({ path: shot, animations: 'disabled' });
      fs.chmodSync(shot, 0o600);
    }
    const editorShot = path.join(RUN, 'screenshots/QA02-A10-active-system-editor.png');
    await page.locator('main').screenshot({ path: editorShot, animations: 'disabled' });
    fs.chmodSync(editorShot, 0o600);

    const result = {
      actor: 'U-104', role: 'payroll_accountant', route: '/admin/rule-sets',
      listText: list.replace(/\s+/g, ' ').trim(), activeSystemRow: activeRowText,
      detailText: detail, controls,
      activeSystemEditor: editor, activeRules,
      evidence: ['screenshots/QA02-A9-rule-sets.png', 'screenshots/QA02-A9-active-system-detail.png', 'screenshots/QA02-A10-active-system-editor.png', ...activeRules.map((rule) => `screenshots/QA02-A10-${rule.key}.png`)],
    };
    writeSafe('data/QA02-rule-ui-read.json', JSON.stringify(result, null, 2) + '\n');
    console.log(JSON.stringify({ route: result.route, activeSystemRow: activeRowText, activeRules }, null, 2));
  } finally {
    await context.close();
    await browser.close();
  }
}

main().catch((error) => {
  console.error('QA02 A-9 UI read failed: ' + (error?.message || 'unspecified error'));
  process.exitCode = 1;
});
