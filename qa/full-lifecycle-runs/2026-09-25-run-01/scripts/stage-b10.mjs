import fs from 'node:fs';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { createRequire } from 'node:module';

const require = createRequire('/Users/montaser/projects/corex-customers/tajwal-qa-work/harness/package.json');
const { chromium } = require('playwright-core');
const RUN = '/Users/montaser/projects/corex-customers/tajwal/qa/full-lifecycle-runs/2026-09-25-run-01';
const HARNESS = '/Users/montaser/projects/corex-customers/tajwal-qa-work/harness';
const BASE_URL = 'http://localhost:4273';
const CHROME = '/Users/montaser/Library/Caches/ms-playwright/chromium-1243/chrome-mac-arm64/Google Chrome for Testing.app/Contents/MacOS/Google Chrome for Testing';
const QA_RUN = path.join(RUN, 'scripts/qa-run.sh');
const READONLY = path.join(RUN, 'scripts/readonly-psql.sh');
const stamp = () => new Intl.DateTimeFormat('sv-SE', { timeZone: 'Asia/Amman', dateStyle: 'short', timeStyle: 'medium' }).format(new Date()).replace(' ', 'T') + '+03:00';
const log = (line) => fs.appendFileSync(path.join(RUN, 'journey-log.md'), `- ${line}\n`, { encoding: 'utf8', mode: 0o600 });

function preflight() {
  if (BASE_URL !== 'http://localhost:4273') throw new Error('baseURL must be the isolated QA app at http://localhost:4273');
  const r = spawnSync(QA_RUN, ['--api', '--app', '/usr/bin/true'], { encoding: 'utf8', env: process.env });
  const guard = (r.stdout || '').match(/^DB guard OK:.*$/m)?.[0];
  if (r.status !== 0 || !guard || !/database=tajwal_qa_e2e_r01 API_PORT=3100 APP_PORT=4273/.test(guard)) {
    log(`${stamp()} — B10 preflight — BLOCKED: QA guard did not pass; browser was not launched.`);
    throw new Error('QA guard preflight failed; browser was not launched');
  }
  log(`${stamp()} — B10 preflight — ${guard}`);
}

function sql(label, statement) {
  const r = spawnSync(QA_RUN, ['--api', '--app', '/bin/bash', READONLY, statement], { encoding: 'utf8', env: process.env });
  if (r.status !== 0) throw new Error(`${label} guarded read-only SELECT failed`);
  const rows = (r.stdout || '').split(/\r?\n/).filter((x) => !x.startsWith('DB guard OK:') && x.trim());
  if (rows.length !== 1) throw new Error(`${label} expected one read-only result row`);
  return rows[0];
}

function traceSafe(file) {
  const py = String.raw`
import os,sys,zipfile
p=sys.argv[1]; q=p+'.safe'
with zipfile.ZipFile(p,'r') as a, zipfile.ZipFile(q,'w',zipfile.ZIP_DEFLATED) as b:
 for i in a.infolist():
  n=i.filename
  if n=='trace.network' or n.startswith('resources/'): continue
  d=a.read(n)
  if n=='trace.trace':
   rows=[]
   for raw in d.splitlines():
    try:
     if __import__('json').loads(raw).get('type')=='console': continue
    except Exception: pass
    rows.append(raw)
   d=b'\n'.join(rows)+b'\n'
  b.writestr(i,d)
os.replace(q,p)
`;
  const r = spawnSync('python3', ['-c', py, file], { encoding: 'utf8' });
  if (r.status !== 0) throw new Error('Could not sanitize B10 trace evidence');
}

async function makeContext(browser, accountId) {
  const context = await browser.newContext({
    storageState: path.join(HARNESS, 'auth', `${accountId}.json`),
    viewport: { width: 1440, height: 900 },
    timezoneId: 'Asia/Amman',
  });
  context.addInitScript((safeAlias) => {
    const mask = () => {
      for (const aside of document.querySelectorAll('aside')) {
        const footer = aside.lastElementChild;
        const display = footer?.querySelector('.font-bold.text-white.truncate');
        if (display && display.textContent !== safeAlias) display.textContent = safeAlias;
      }
      for (const row of document.querySelectorAll('main tr')) {
        if (!/QA-(?:PHX|E0[1-4])/.test(row.textContent || '') && !row.dataset.qaMasked) {
          row.dataset.qaMasked = '1';
          for (const cell of row.children) cell.textContent = '•••';
        }
      }
      for (const option of document.querySelectorAll('main select option')) {
        const text = (option.textContent || '').trim();
        const safeStatic = /^(?:—|اختر|الكل|active|monthly|hourly|daily|نعم|لا)$/i.test(text);
        if (!/QA-(?:PHX|E0[1-4])/.test(text) && !safeStatic && !option.dataset.qaMasked) {
          option.dataset.qaMasked = '1'; option.textContent = '•••';
        }
      }
    };
    const start = () => { mask(); new MutationObserver(mask).observe(document.documentElement, { childList: true, subtree: true, characterData: true }); };
    if (document.documentElement) start(); else document.addEventListener('DOMContentLoaded', start, { once: true });
  }, accountId);
  return context;
}

function dialog(page) { return page.locator('.fixed.inset-0.z-50').last(); }
async function fieldByLabel(page, labelText) {
  const d = dialog(page);
  const label = d.locator('label').filter({ hasText: labelText }).first();
  await label.waitFor({ state: 'visible', timeout: 10000 });
  const h = await label.evaluateHandle((x) => x.nextElementSibling?.matches('input') ? x.nextElementSibling : x.nextElementSibling?.querySelector('input'));
  const el = h.asElement();
  if (!el) throw new Error(`Could not resolve ${labelText} field`);
  return el;
}
async function screenshot(page, name, locator = null) {
  await page.waitForTimeout(250);
  const target = locator ? locator.locator(':scope > div').first() : page.locator('main');
  await target.screenshot({ path: path.join(RUN, 'screenshots', name), animations: 'disabled' });
}

async function main() {
  preflight();
  if (!process.env.SEED_DEFAULT_PASSWORD) throw new Error('QA environment was not sourced before B10');
  fs.mkdirSync(path.join(RUN, 'screenshots'), { recursive: true });
  fs.mkdirSync(path.join(RUN, 'traces'), { recursive: true });
  const resultPath = path.join(RUN, 'data/B10-results.json');
  if (fs.existsSync(resultPath) && process.env.QA_B10_RECAPTURE !== '1') {
    const old = JSON.parse(fs.readFileSync(resultPath, 'utf8'));
    const count = Number(sql('B10 idempotent resume client count', "SELECT count(*) FROM client WHERE code='QA-PHX';"));
    old.idempotentRerun = { uiActionsSkipped: true, currentQaClientCount: count, note: 'Completed B10 result reused; no duplicate-code submission or entity action repeated.' };
    fs.writeFileSync(resultPath, JSON.stringify(old, null, 2) + '\n', { mode: 0o600 });
    log(`${stamp()} — B10 — completed results reused after guarded SELECT found ${count} QA-PHX client row(s); no UI create/probe action repeated. Verdict remains ${old.stageVerdict ?? 'as recorded'}.`);
    return old;
  }
  const browser = await chromium.launch({ headless: true, executablePath: CHROME });
  const out = { baseURL: BASE_URL, projectManager: {}, duplicateCodeProbe: {}, refreshProbe: {}, screenshots: [], traces: [] };
  let context;
  try {
    context = await makeContext(browser, 'U-140');
    const page = await context.newPage();
    await page.goto(`${BASE_URL}/admin/clients`, { waitUntil: 'domcontentloaded' });
    await page.locator('main').waitFor({ state: 'visible', timeout: 15000 });
    await page.waitForTimeout(900);
    const qaClientRow = page.locator('main table tbody tr').filter({ hasText: 'QA-PHX' }).first();
    await qaClientRow.waitFor({ state: 'visible', timeout: 10000 });
    await qaClientRow.click();
    const traceClients = path.join(RUN, 'traces/B10-U140-client-scope.zip');
    await context.tracing.start({ screenshots: true, snapshots: true, sources: false, title: 'B10 U-140 client scope: QA alias visible' });
    const clientRows = await page.locator('main table tbody tr').evaluateAll((rows) => rows.map((r) => (r.innerText || '').replace(/\s+/g, ' ').trim()));
    out.projectManager.clientListRoute = page.url().replace(BASE_URL, '');
    out.projectManager.qaClientVisibleInList = clientRows.some((text) => text.includes('QA-PHX'));
    out.projectManager.clientListRowCount = clientRows.length;
    await screenshot(page, 'B10-U140-client-list.png');
    out.screenshots.push('screenshots/B10-U140-client-list.png');
    await context.tracing.stop({ path: traceClients });
    traceSafe(traceClients);
    out.traces.push('traces/B10-U140-client-scope.zip');

    await page.goto(`${BASE_URL}/admin/sites`, { waitUntil: 'domcontentloaded' });
    await page.locator('main').waitFor({ state: 'visible', timeout: 15000 });
    await page.waitForTimeout(900);
    const qaSiteRow = page.locator('main table tbody tr').filter({ hasText: 'QA-PHX-S1' }).first();
    await qaSiteRow.waitFor({ state: 'visible', timeout: 10000 });
    await qaSiteRow.click();
    const newSiteButton = page.getByRole('button', { name: 'موقع جديد', exact: true });
    out.projectManager.siteCreateAffordanceVisible = await newSiteButton.isVisible().catch(() => false);
    if (out.projectManager.siteCreateAffordanceVisible) {
      const traceSitePicker = path.join(RUN, 'traces/B10-U140-site-picker.zip');
      await context.tracing.start({ screenshots: true, snapshots: true, sources: false, title: 'B10 U-140 site picker: QA alias visible' });
      await newSiteButton.click();
      const d = dialog(page);
      await d.getByText('موقع جديد', { exact: true }).waitFor({ state: 'visible', timeout: 10000 });
      const clientSelect = d.locator('select').first();
      const optionLabels = await clientSelect.locator('option').evaluateAll((options) => options.map((o) => (o.textContent || '').trim()));
      out.projectManager.qaClientVisibleInSitePicker = optionLabels.some((text) => text.includes('QA-PHX'));
      await screenshot(page, 'B10-U140-site-client-picker.png', d);
      out.screenshots.push('screenshots/B10-U140-site-client-picker.png');
      await d.getByRole('button', { name: 'إلغاء', exact: true }).click();
      await context.tracing.stop({ path: traceSitePicker });
      traceSafe(traceSitePicker);
      out.traces.push('traces/B10-U140-site-picker.zip');
    } else {
      out.projectManager.qaClientVisibleInSitePicker = null;
      out.projectManager.sitePickerCheck = 'No site-create control was visible; no attempt to bypass the role UI.';
    }
    out.projectManager.roleScopeVerification = JSON.parse(sql('B10 U-140 role and active client scope', "SELECT json_build_object('role',(SELECT r.code FROM user_account ua JOIN user_role ur ON ur.user_account_id=ua.id JOIN role r ON r.id=ur.role_id WHERE ua.login='U-140' AND ur.withdrawn_at IS NULL ORDER BY ur.valid_from DESC LIMIT 1),'active_other_client_scope_count',(SELECT count(*) FROM user_account ua JOIN data_scope ds ON ds.user_account_id=ua.id JOIN client c ON c.id=ds.scope_ref WHERE ua.login='U-140' AND ds.scope_kind='client' AND ds.withdrawn_at IS NULL AND ds.valid_from<=current_date AND (ds.valid_to IS NULL OR ds.valid_to>current_date) AND c.code<>'QA-PHX'),'qa_phx_scope_present',EXISTS(SELECT 1 FROM user_account ua JOIN data_scope ds ON ds.user_account_id=ua.id JOIN client c ON c.id=ds.scope_ref WHERE ua.login='U-140' AND ds.scope_kind='client' AND ds.withdrawn_at IS NULL AND ds.valid_from<=current_date AND (ds.valid_to IS NULL OR ds.valid_to>current_date) AND c.code='QA-PHX'));"));
    await context.close();
    context = null;

    const before = Number(sql('B10 QA-PHX duplicate precheck', "SELECT count(*) FROM client WHERE code='QA-PHX';"));
    out.duplicateCodeProbe.precheckClientCount = before;
    if (before !== 1) {
      out.duplicateCodeProbe.status = 'NOT RUN';
      out.duplicateCodeProbe.reason = `Expected exactly one existing QA-PHX client before the validation probe; found ${before}.`;
    } else {
      context = await makeContext(browser, 'U-152');
      const admin = await context.newPage();
      await admin.goto(`${BASE_URL}/admin/clients`, { waitUntil: 'domcontentloaded' });
      await admin.locator('main').waitFor({ state: 'visible', timeout: 15000 });
      const adminQaRow = admin.locator('main table tbody tr').filter({ hasText: 'QA-PHX' }).first();
      await adminQaRow.waitFor({ state: 'visible', timeout: 10000 });
      await adminQaRow.click();
      const traceDuplicate = path.join(RUN, 'traces/B10-duplicate-code.zip');
      await context.tracing.start({ screenshots: true, snapshots: true, sources: false, title: 'B10 duplicate client-code refusal' });
      const newClient = admin.getByRole('button', { name: 'عميل جديد', exact: true });
      await newClient.waitFor({ state: 'visible', timeout: 10000 });
      await newClient.click();
      let d = dialog(admin);
      await d.getByText('عميل جديد', { exact: true }).waitFor({ state: 'visible', timeout: 10000 });
      await (await fieldByLabel(admin, 'الرمز')).fill('QA-PHX');
      await (await fieldByLabel(admin, 'الاسم بالعربية')).fill('شركة QA اختبار تكرار');
      await screenshot(admin, 'B10-duplicate-client-before-submit.png', d);
      out.screenshots.push('screenshots/B10-duplicate-client-before-submit.png');
      const immediatelyBeforeSubmit = Number(sql('B10 QA-PHX duplicate pre-submit check', "SELECT count(*) FROM client WHERE code='QA-PHX';"));
      out.duplicateCodeProbe.countImmediatelyBeforeSubmit = immediatelyBeforeSubmit;
      if (immediatelyBeforeSubmit !== 1) throw new Error(`QA-PHX count changed to ${immediatelyBeforeSubmit}; duplicate validation submit withheld`);
      await d.getByRole('button', { name: 'حفظ العميل', exact: true }).click();
      await admin.waitForTimeout(900);
      d = dialog(admin);
      out.duplicateCodeProbe.dialogRemainsOpen = await d.isVisible().catch(() => false);
      out.duplicateCodeProbe.visibleFeedback = (await d.innerText().catch(() => '')).replace(/\s+/g, ' ').trim();
      await screenshot(admin, 'B10-duplicate-client-result.png', d);
      out.screenshots.push('screenshots/B10-duplicate-client-result.png');
      const after = Number(sql('B10 QA-PHX duplicate postcheck', "SELECT count(*) FROM client WHERE code='QA-PHX';"));
      out.duplicateCodeProbe.postcheckClientCount = after;
      out.duplicateCodeProbe.status = after > 1 ? 'DUPLICATE_PERSISTED' : /حدث خطأ غير متوقع في الخادم/.test(out.duplicateCodeProbe.visibleFeedback) ? 'REFUSED_WITH_GENERIC_SERVER_ERROR' : after === 1 ? 'REFUSED' : 'UNVERIFIED';
      out.duplicateCodeProbe.confirmedThroughUI = true;
      if (out.duplicateCodeProbe.dialogRemainsOpen) await d.getByRole('button', { name: 'إلغاء', exact: true }).click().catch(() => {});
      await context.tracing.stop({ path: traceDuplicate });
      traceSafe(traceDuplicate);
      out.traces.push('traces/B10-duplicate-code.zip');

      // Refresh probe is a deliberately unsaved UI form. It creates no entity.
      const draftCode = 'QA-R01-REFRESH-PROBE';
      const draftCount = Number(sql('B10 refresh probe code precheck', `SELECT count(*) FROM client WHERE code='${draftCode}';`));
      out.refreshProbe.codePrecheckCount = draftCount;
      if (draftCount === 0) {
        await admin.goto(`${BASE_URL}/admin/clients`, { waitUntil: 'domcontentloaded' });
        await admin.locator('main').waitFor({ state: 'visible', timeout: 15000 });
        const refreshQaRow = admin.locator('main table tbody tr').filter({ hasText: 'QA-PHX' }).first();
        await refreshQaRow.waitFor({ state: 'visible', timeout: 10000 });
        await refreshQaRow.click();
        const traceRefreshForm = path.join(RUN, 'traces/B10-refresh-form.zip');
        await context.tracing.start({ screenshots: true, snapshots: true, sources: false, title: 'B10 unsaved client form before reload' });
        await admin.getByRole('button', { name: 'عميل جديد', exact: true }).click();
        d = dialog(admin);
        await d.getByText('عميل جديد', { exact: true }).waitFor({ state: 'visible', timeout: 10000 });
        await (await fieldByLabel(admin, 'الرمز')).fill(draftCode);
        await (await fieldByLabel(admin, 'الاسم بالعربية')).fill('شركة QA مسودة مرحلية');
        await screenshot(admin, 'B10-unsaved-client-form.png', d);
        out.screenshots.push('screenshots/B10-unsaved-client-form.png');
        await context.tracing.stop({ path: traceRefreshForm });
        traceSafe(traceRefreshForm);
        out.traces.push('traces/B10-refresh-form.zip');
        await admin.reload({ waitUntil: 'domcontentloaded' });
        await admin.locator('main').waitFor({ state: 'visible', timeout: 15000 });
        out.refreshProbe.formOpenAfterReload = await dialog(admin).isVisible().catch(() => false);
        out.refreshProbe.formDataVisibleAfterReload = await admin.getByText('شركة QA مسودة مرحلية', { exact: true }).isVisible().catch(() => false);
        const afterReloadQaRow = admin.locator('main table tbody tr').filter({ hasText: 'QA-PHX' }).first();
        await afterReloadQaRow.waitFor({ state: 'visible', timeout: 10000 });
        await afterReloadQaRow.click();
        const traceRefreshAfter = path.join(RUN, 'traces/B10-refresh-after-reload.zip');
        await context.tracing.start({ screenshots: true, snapshots: true, sources: false, title: 'B10 client form cleared after reload' });
        await screenshot(admin, 'B10-refresh-after-reload.png');
        out.screenshots.push('screenshots/B10-refresh-after-reload.png');
        await context.tracing.stop({ path: traceRefreshAfter });
        traceSafe(traceRefreshAfter);
        out.traces.push('traces/B10-refresh-after-reload.zip');
        const draftAfter = Number(sql('B10 refresh probe code postcheck', `SELECT count(*) FROM client WHERE code='${draftCode}';`));
        out.refreshProbe.postcheckEntityCount = draftAfter;
        out.refreshProbe.status = !out.refreshProbe.formOpenAfterReload && draftAfter === 0 ? 'UNSAVED_FORM_CLEARED' : 'UNVERIFIED';
      } else {
        out.refreshProbe.status = 'NOT RUN';
        out.refreshProbe.reason = 'The reserved refresh-probe code already exists; did not create or overwrite a client.';
      }
      await context.close();
      context = null;
    }

    out.noApiBusinessWrites = true;
    out.noSqlWrites = true;
    const stagePass = !out.projectManager.qaClientVisibleInList && !out.projectManager.qaClientVisibleInSitePicker && ['REFUSED','REFUSED_WITHOUT_PERSISTED_DUPLICATE'].includes(out.duplicateCodeProbe.status) && ['UNSAVED_FORM_CLEARED','NOT RUN'].includes(out.refreshProbe.status);
    out.stageVerdict = stagePass ? 'PASS' : 'FAIL';
    fs.writeFileSync(resultPath, JSON.stringify(out, null, 2) + '\n', { mode: 0o600 });
    log(`${stamp()} — B10 — U-140 client list QA-PHX visible=${out.projectManager.qaClientVisibleInList}; site-create affordance=${out.projectManager.siteCreateAffordanceVisible}; QA-PHX in site picker=${out.projectManager.qaClientVisibleInSitePicker}. U-152 duplicate-code UI probe=${out.duplicateCodeProbe.status ?? 'NOT RUN'} (DB count ${out.duplicateCodeProbe.precheckClientCount ?? 'UNVERIFIED'}→${out.duplicateCodeProbe.postcheckClientCount ?? 'UNVERIFIED'}). Unsaved-form refresh=${out.refreshProbe.status ?? 'NOT RUN'}. SELECTs verified persistence; no direct API/SQL write. See B10-results/screenshots/traces. Verdict: ${out.stageVerdict}.`);
    return out;
  } catch (error) {
    try { if (context) await context.tracing.stop({ path: path.join(RUN, 'traces/B10-targeted-checks.zip') }); } catch {}
    const message = String(error?.message || 'B10 UI flow stopped').replace(/\n.*/s, '');
    const harness = /Timeout|strict mode|locator|Could not resolve|not visible|waiting for|read-only SELECT failed/i.test(message);
    log(`${stamp()} — B10 — ${harness ? 'HARNESS-RETRY' : 'UNVERIFIED'}: ${message}; no direct API/SQL business write was used.`);
    throw error;
  } finally {
    if (context) await context.close();
    await browser.close();
  }
}

main().then(() => console.log('B10 completed')).catch((error) => {
  console.error(`B10 failed: ${error?.message || 'unspecified error'}`);
  process.exitCode = 1;
});
