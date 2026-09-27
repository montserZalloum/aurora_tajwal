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
const ALIASES = ['QA-E01', 'QA-E02', 'QA-E03', 'QA-E04'];
const stamp = () => new Intl.DateTimeFormat('sv-SE', { timeZone: 'Asia/Amman', dateStyle: 'short', timeStyle: 'medium' }).format(new Date()).replace(' ', 'T') + '+03:00';
const log = (line) => fs.appendFileSync(path.join(RUN, 'journey-log.md'), `- ${line}\n`, { encoding: 'utf8', mode: 0o600 });

function preflight() {
  if (BASE_URL !== 'http://localhost:4273') throw new Error('baseURL must be the isolated QA app at http://localhost:4273');
  const r = spawnSync(QA_RUN, ['--api', '--app', '/usr/bin/true'], { encoding: 'utf8', env: process.env });
  const guard = (r.stdout || '').match(/^DB guard OK:.*$/m)?.[0];
  if (r.status !== 0 || !guard || !/database=tajwal_qa_e2e_r01 API_PORT=3100 APP_PORT=4273/.test(guard)) {
    log(`${stamp()} — B11 preflight — BLOCKED: QA guard did not pass; browser was not launched.`);
    throw new Error('QA guard preflight failed; browser was not launched');
  }
  log(`${stamp()} — B11 preflight — ${guard}`);
}

function readOnly(label, statement) {
  const r = spawnSync(QA_RUN, ['--api', '--app', '/bin/bash', READONLY, statement], { encoding: 'utf8', env: process.env });
  if (r.status !== 0) throw new Error(`${label} guarded read-only SELECT failed`);
  const rows = (r.stdout || '').split(/\r?\n/).filter((x) => !x.startsWith('DB guard OK:') && x.trim());
  if (rows.length !== 1) throw new Error(`${label} expected one read-only result row`);
  return JSON.parse(rows[0]);
}

function sanitizeTrace(file) {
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
  if (r.status !== 0) throw new Error('Could not sanitize B11 trace evidence');
}

async function createContext(browser) {
  const context = await browser.newContext({
    storageState: path.join(HARNESS, 'auth', 'U-152.json'),
    viewport: { width: 2400, height: 1350 },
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
        const safeStatic = /^(?:—|اختر|الكل|2026-07|active|monthly|hourly|daily|نعم|لا)$/i.test(text);
        if (!/QA-(?:PHX|E0[1-4])/.test(text) && !safeStatic && !option.dataset.qaMasked) {
          option.dataset.qaMasked = '1'; option.textContent = '•••';
        }
      }
      for (const option of document.querySelectorAll('main [role="option"]')) {
        if (!/QA-(?:PHX|E0[1-4])/.test(option.textContent || '') && !option.dataset.qaMasked) {
          option.dataset.qaMasked = '1'; option.textContent = '•••';
        }
      }
    };
    const start = () => { mask(); new MutationObserver(mask).observe(document.documentElement, { childList: true, subtree: true, characterData: true }); };
    if (document.documentElement) start(); else document.addEventListener('DOMContentLoaded', start, { once: true });
  }, 'U-152');
  return context;
}

async function chooseOption(select, fragment, page, label) {
  const deadline = Date.now() + 15000;
  let value;
  while (!value && Date.now() < deadline) {
    value = await select.locator('option').evaluateAll((options, part) => options.find((o) => (o.textContent || '').includes(part))?.value, fragment);
    if (!value) await page.waitForTimeout(250);
  }
  if (!value) throw new Error(`Expected QA option ${fragment} was not available in ${label}`);
  await select.selectOption(value);
}

async function selectPersonMonth(page, alias) {
  await page.goto(`${BASE_URL}/attendance/employee-month`, { waitUntil: 'domcontentloaded' });
  await page.locator('main').waitFor({ state: 'visible', timeout: 15000 });
  const picker = page.locator('[data-testid="person-picker"]');
  const search = picker.locator('input[placeholder="اسم أو رقم وظيفي…"]');
  await search.fill(alias);
  const option = picker.getByRole('option').filter({ hasText: alias }).first();
  await option.waitFor({ state: 'visible', timeout: 15000 });
  await option.click();
  await page.locator('select[aria-label="الشهر"]').selectOption('2026-07');
  await page.getByText(`موظف ${alias} تجريبي`, { exact: true }).waitFor({ state: 'visible', timeout: 20000 });
}

async function extractT4(page, alias) {
  const monthSummary = await page.locator('[data-testid="month-totals"]').evaluate((root) => Array.from(root.children).map((card) => ({
    label: (card.querySelector('label')?.innerText || '').replace(/\s+/g, ' ').trim(),
    // Field renders children directly; these computed values are not .fld inputs.
    value: (card.children[1]?.innerText || '').replace(/\s+/g, ' ').trim(),
  })));
  const attendanceSummary = await page.locator('[data-testid="attendance-totals"]').innerText().catch(() => 'UNVERIFIED: attendance summary did not render');
  const dayCells = await page.locator('button[title*=" — يوم "]').evaluateAll((buttons) => buttons.map((button) => ({ title: button.title, text: (button.innerText || '').trim() })).filter((row) => row.title && !row.title.startsWith('الإجمالي الشخصي')));
  const coverage = page.locator('[data-testid="classification-coverage-callouts"]');
  const coverageCount = await coverage.count();
  const coverageText = coverageCount ? await coverage.innerText() : 'No classification coverage callout rendered';
  const alerts = await page.locator('[data-testid="person-day-classification"]').innerText().catch(() => 'UNVERIFIED: person-day classification view unavailable');
  return { alias, month: await page.locator('select[aria-label="الشهر"]').inputValue(), monthSummary, attendanceSummary, dayCells, classificationCoverageCalloutVisible: coverageCount > 0, classificationCoverageText: coverageText, personDayClassificationSummary: alerts };
}

const ATTENDANCE_SQL = `WITH aliases(alias,name_ar,selected_rank) AS (VALUES ('QA-E01','موظف QA-E01 تجريبي',2),('QA-E02','موظف QA-E02 تجريبي',1),('QA-E03','موظف QA-E03 تجريبي',1),('QA-E04','موظف QA-E04 تجريبي',1)), ranked AS (SELECT a.alias,a.selected_rank,p.id,row_number() OVER (PARTITION BY a.alias ORDER BY p.created_at,p.id) AS creation_rank FROM aliases a JOIN person p ON p.name_ar=a.name_ar), chosen AS (SELECT * FROM ranked WHERE creation_rank=selected_rank), contracts AS (SELECT c.alias,c.id AS person_id,c.creation_rank,ec.id AS contract_id,ec.site_id,ec.department_id FROM chosen c JOIN employment_contract ec ON ec.person_id=c.id), calendar AS (SELECT g::date AS date FROM generate_series('2026-07-01'::date,'2026-07-31'::date,'1 day') g), day_rows AS (SELECT c.alias,c.person_id,c.creation_rank,c.contract_id,cal.date,pd.seconds AS roster_seconds,COALESCE(pd.day_kind,'unassigned') AS roster_day_kind,(ar.id IS NOT NULL) AS record_exists,ar.device_seconds,ar.payable_seconds,ar.out_of_roster,(ar.out_of_roster_accepted_at IS NOT NULL) AS out_of_roster_accepted,dc.actual_seconds AS classified_actual_seconds,dc.basic_seconds,dc.overtime_seconds,dc.authorised_overtime_seconds,dc.unauthorised_overtime_seconds,dc.rest_day_seconds,dc.holiday_seconds,dc.midnight_split_applied,dc.midnight_split_source,COALESCE(pairs.rows,'[]'::json) AS pairs FROM contracts c CROSS JOIN calendar cal LEFT JOIN pattern_assignment pa ON pa.person_id=c.person_id AND pa.employment_contract_id=c.contract_id AND pa.valid_from<=cal.date AND (pa.valid_to IS NULL OR pa.valid_to>cal.date) LEFT JOIN pattern_day pd ON pd.roster_pattern_id=pa.roster_pattern_id AND pd.date=cal.date LEFT JOIN attendance_record ar ON ar.person_id=c.person_id AND ar.employment_contract_id=c.contract_id AND ar.entry_date=cal.date LEFT JOIN day_classification dc ON dc.attendance_record_id=ar.id LEFT JOIN LATERAL (SELECT json_agg(json_build_object('duration_seconds',pp.duration_seconds,'crosses_midnight',pp.crosses_midnight,'pairing_method',pp.pairing_method,'confidence',pp.confidence,'entry_date',pp.entry_date,'in_local',to_char(pp.in_at AT TIME ZONE 'Asia/Amman','YYYY-MM-DD HH24:MI'),'out_local',CASE WHEN pp.out_at IS NULL THEN NULL ELSE to_char(pp.out_at AT TIME ZONE 'Asia/Amman','YYYY-MM-DD HH24:MI') END) ORDER BY pp.in_at) AS rows FROM punch_pair pp WHERE pp.person_id=c.person_id AND pp.entry_date=cal.date) pairs ON true), alias_rows AS (SELECT c.alias,c.creation_rank,c.person_id,count(DISTINCT c.contract_id) AS contract_count,count(*) FILTER (WHERE COALESCE(d.roster_seconds,0)>0) AS rostered_days,COALESCE(sum(d.roster_seconds) FILTER (WHERE d.roster_day_kind<>'public_holiday'),0) AS required_seconds,COALESCE(sum(d.roster_seconds),0) AS roster_seconds,count(*) FILTER (WHERE d.roster_day_kind='rest') AS rest_days,count(*) FILTER (WHERE d.record_exists) AS recorded_days,count(*) FILTER (WHERE COALESCE(d.payable_seconds,0)>0) AS worked_days,COALESCE(sum(d.device_seconds),0) AS device_seconds,COALESCE(sum(d.payable_seconds),0) AS actual_seconds,COALESCE(sum(d.basic_seconds),0) AS basic_seconds,COALESCE(sum(d.overtime_seconds),0) AS overtime_seconds,COALESCE(sum(d.authorised_overtime_seconds),0) AS authorised_overtime_seconds,COALESCE(sum(d.unauthorised_overtime_seconds),0) AS unauthorised_overtime_seconds,COALESCE(sum(d.rest_day_seconds),0) AS rest_day_seconds,COALESCE(sum(d.holiday_seconds),0) AS holiday_seconds,count(*) FILTER (WHERE d.out_of_roster) AS out_of_roster_days,count(*) FILTER (WHERE d.out_of_roster AND d.out_of_roster_accepted) AS accepted_out_of_roster_days,COALESCE(sum(jsonb_array_length(d.pairs::jsonb)) FILTER (WHERE d.pairs IS NOT NULL),0) AS pair_count FROM contracts c JOIN day_rows d ON d.alias=c.alias AND d.contract_id=c.contract_id GROUP BY c.alias,c.creation_rank,c.person_id) SELECT json_build_object('aliases',(SELECT json_agg(json_build_object('alias',a.alias,'selected_person_rank',a.creation_rank,'contract_count',a.contract_count,'rostered_days',a.rostered_days,'required_hours',round(a.required_seconds::numeric/3600,4),'roster_hours',round(a.roster_seconds::numeric/3600,4),'rest_days',a.rest_days,'recorded_days',a.recorded_days,'worked_days',a.worked_days,'device_hours',round(a.device_seconds::numeric/3600,4),'actual_hours',round(a.actual_seconds::numeric/3600,4),'basic_hours',round(a.basic_seconds::numeric/3600,4),'overtime_hours',round(a.overtime_seconds::numeric/3600,4),'authorised_overtime_hours',round(a.authorised_overtime_seconds::numeric/3600,4),'unauthorised_overtime_hours',round(a.unauthorised_overtime_seconds::numeric/3600,4),'rest_day_hours',round(a.rest_day_seconds::numeric/3600,4),'holiday_hours',round(a.holiday_seconds::numeric/3600,4),'out_of_roster_days',a.out_of_roster_days,'accepted_out_of_roster_days',a.accepted_out_of_roster_days,'days',(SELECT json_agg(json_build_object('date',d.date,'roster_hours',round(COALESCE(d.roster_seconds,0)::numeric/3600,4),'roster_day_kind',d.roster_day_kind,'record_exists',d.record_exists,'device_hours',CASE WHEN d.device_seconds IS NULL THEN NULL ELSE round(d.device_seconds::numeric/3600,4) END,'actual_hours',CASE WHEN d.payable_seconds IS NULL THEN NULL ELSE round(d.payable_seconds::numeric/3600,4) END,'basic_hours',CASE WHEN d.basic_seconds IS NULL THEN NULL ELSE round(d.basic_seconds::numeric/3600,4) END,'overtime_hours',CASE WHEN d.overtime_seconds IS NULL THEN NULL ELSE round(d.overtime_seconds::numeric/3600,4) END,'authorised_overtime_hours',CASE WHEN d.authorised_overtime_seconds IS NULL THEN NULL ELSE round(d.authorised_overtime_seconds::numeric/3600,4) END,'unauthorised_overtime_hours',CASE WHEN d.unauthorised_overtime_seconds IS NULL THEN NULL ELSE round(d.unauthorised_overtime_seconds::numeric/3600,4) END,'rest_day_hours',CASE WHEN d.rest_day_seconds IS NULL THEN NULL ELSE round(d.rest_day_seconds::numeric/3600,4) END,'holiday_hours',CASE WHEN d.holiday_seconds IS NULL THEN NULL ELSE round(d.holiday_seconds::numeric/3600,4) END,'out_of_roster',COALESCE(d.out_of_roster,false),'out_of_roster_accepted',COALESCE(d.out_of_roster_accepted,false),'classification_present',d.classified_actual_seconds IS NOT NULL,'midnight_split_applied',COALESCE(d.midnight_split_applied,false),'midnight_split_source',d.midnight_split_source,'pairs',d.pairs) ORDER BY d.date) FROM day_rows d WHERE d.alias=a.alias),'duplicate_person_rows',(SELECT count(*) FROM ranked r WHERE r.alias=a.alias),'extra_contracts',(SELECT count(*) FROM ranked r JOIN employment_contract ec ON ec.person_id=r.id WHERE r.alias=a.alias AND r.creation_rank<>a.creation_rank),'extra_badges',(SELECT count(*) FROM ranked r JOIN person_identifier pi ON pi.person_id=r.id WHERE r.alias=a.alias AND r.creation_rank<>a.creation_rank AND pi.kind IN ('biotime_id','client_badge')),'extra_attendance_records',(SELECT count(*) FROM ranked r JOIN attendance_record ar ON ar.person_id=r.id WHERE r.alias=a.alias AND r.creation_rank<>a.creation_rank)) ORDER BY a.alias) FROM alias_rows a));`;

const QUEUE_SQL = `SELECT json_build_object('items',COALESCE((SELECT json_agg(json_build_object('kind',ri.kind,'alias',CASE WHEN p.name_ar IS NULL THEN 'unassigned' ELSE replace(replace(p.name_ar,'موظف ',''),' تجريبي','') END,'date',COALESCE(ar.entry_date::text,ri.subject_ref->>'entry_date',ri.subject_ref->>'date','unknown'),'status',ri.status,'blocks_close',ri.blocks_close,'resolution_kind',ri.resolution_kind) ORDER BY ri.kind,p.name_ar,COALESCE(ar.entry_date::text,ri.subject_ref->>'entry_date',ri.subject_ref->>'date','unknown')) FROM review_queue_item ri LEFT JOIN person p ON p.id=ri.person_id LEFT JOIN attendance_record ar ON ar.id=ri.subject_ref->>'attendance_record_id' WHERE ri.department_id=(SELECT d.id FROM department d WHERE d.code='QA-PHX-D1') AND ri.period='2026-07'),'[]'::json),'coverage',(SELECT json_build_object('requests',COALESCE((SELECT json_agg(json_build_object('period',cr.period::text,'status',cr.status,'attempts',cr.attempts,'requested_at',cr.requested_at,'finished_at',cr.finished_at) ORDER BY cr.period) FROM classification_request cr JOIN import_batch ib ON (cr.source_ref=ib.id OR ib.id=ANY(cr.source_refs)) WHERE ib.source_file_name='QA-PHX-2026-07-transactions.xlsx'),'[]'::json),'runs',COALESCE((SELECT json_agg(json_build_object('period',r.period,'status',r.status,'record_count',r.record_count,'halted_count',r.halted_count,'queue_items_opened',r.queue_items_opened) ORDER BY r.period) FROM classification_run r WHERE r.trigger_kind='import' AND r.period IN ('2026-07','2026-08')),'[]'::json),'coverage_rows',(SELECT count(*) FROM day_classification dc JOIN employment_contract ec ON ec.id=dc.employment_contract_id JOIN site s ON s.id=ec.site_id WHERE s.code='QA-PHX-S1' AND dc.entry_date BETWEEN '2026-07-01' AND '2026-07-31'))));`;

const META_SQL = `WITH aliases(alias,name_ar,selected_rank) AS (VALUES ('QA-E01','موظف QA-E01 تجريبي',2),('QA-E02','موظف QA-E02 تجريبي',1),('QA-E03','موظف QA-E03 تجريبي',1),('QA-E04','موظف QA-E04 تجريبي',1)), ranked AS (SELECT a.alias,a.selected_rank,p.id,row_number() OVER (PARTITION BY a.alias ORDER BY p.created_at,p.id) AS creation_rank FROM aliases a JOIN person p ON p.name_ar=a.name_ar) SELECT json_build_object('ot_authorization_gate_from',(SELECT ot_authorization_gate_from::text FROM legal_entity LIMIT 1),'qa_client_count',(SELECT count(*) FROM client WHERE code='QA-PHX'),'extras',(SELECT json_agg(json_build_object('alias',r.alias,'created_rank',r.creation_rank,'contracts',(SELECT count(*) FROM employment_contract ec WHERE ec.person_id=r.id),'badges',(SELECT count(*) FROM person_identifier pi WHERE pi.person_id=r.id AND pi.kind IN ('biotime_id','client_badge')),'attendance_records',(SELECT count(*) FROM attendance_record ar WHERE ar.person_id=r.id)) ORDER BY r.alias,r.creation_rank) FROM ranked r WHERE (r.alias='QA-E03' AND r.creation_rank>1) OR (r.alias='QA-E01' AND r.creation_rank=1)));`;

async function main() {
  preflight();
  if (!process.env.SEED_DEFAULT_PASSWORD) throw new Error('QA environment was not sourced before B11');
  fs.mkdirSync(path.join(RUN, 'screenshots'), { recursive: true });
  fs.mkdirSync(path.join(RUN, 'traces'), { recursive: true });
  const previous = path.join(RUN, 'data/B11-results.json');
  if (fs.existsSync(previous) && process.env.QA_B11_RECAPTURE !== '1') throw new Error('B11 result already exists; set QA_B11_RECAPTURE=1 only for an explicitly reviewed read-only evidence recapture.');
  const db = {
    attendance: readOnly('B11 attendance, roster, and daily classification', ATTENDANCE_SQL),
    queuesAndCoverage: readOnly('B11 QA review queues and classification coverage', QUEUE_SQL),
    metadata: readOnly('B11 QA guard, duplicate records, and authorization gate', META_SQL),
  };
  const browser = await chromium.launch({ headless: true, executablePath: CHROME });
  const context = await createContext(browser);
  let activeTrace = null;
  try {
    const page = await context.newPage();
    const chooseGrid = async () => {
      await page.goto(`${BASE_URL}/attendance/monthly-grid`, { waitUntil: 'domcontentloaded' });
      await page.locator('main').waitFor({ state: 'visible', timeout: 15000 });
      const selects = page.locator('select');
      await chooseOption(selects.nth(0), 'QA-PHX-S1', page, 'T-1 site');
      await chooseOption(selects.nth(1), 'QA-PHX-D1', page, 'T-1 department');
      await page.locator('select[aria-label="الشهر"]').selectOption('2026-07');
      await page.getByText('شبكة الدوام — موظف × يوم', { exact: true }).waitFor({ state: 'visible', timeout: 15000 });
      await page.getByText('موظف QA-E01 تجريبي', { exact: true }).waitFor({ state: 'visible', timeout: 20000 });
    };
    await chooseGrid();
    const t1Before = { site: await page.locator('select').nth(0).locator('option:checked').innerText(), department: await page.locator('select').nth(1).locator('option:checked').innerText(), month: await page.locator('select[aria-label="الشهر"]').inputValue(), visibleText: (await page.locator('main').innerText()).slice(0, 1800) };
    await page.reload({ waitUntil: 'domcontentloaded' });
    await page.locator('main').waitFor({ state: 'visible', timeout: 15000 });
    await chooseGrid();
    activeTrace = path.join(RUN, 'traces/B11-T1-attendance-checkpoint.zip');
    await context.tracing.start({ screenshots: true, snapshots: true, sources: false, title: 'B11 T1 July 2026 QA-PHX attendance checkpoint after reload' });
    const coverageNode = page.locator('[data-testid="classification-coverage-callouts"]');
    const t1CoverageVisible = (await coverageNode.count()) > 0;
    const t1CoverageText = t1CoverageVisible ? await coverageNode.innerText() : 'No classification coverage callout rendered';
    const t1AfterText = (await page.locator('main').innerText()).slice(0, 2200);
    await page.locator('main').screenshot({ path: path.join(RUN, 'screenshots/B11-T1-AC1-after-reload.png'), animations: 'disabled' });
    await context.tracing.stop({ path: activeTrace });
    sanitizeTrace(activeTrace);
    activeTrace = null;
    const t1 = { ...t1Before, postReloadVisible: true, classificationCoverageCalloutVisible: t1CoverageVisible, classificationCoverageText: t1CoverageText, postReloadVisibleText: t1AfterText, screenshot: 'screenshots/B11-T1-AC1-after-reload.png', trace: 'traces/B11-T1-attendance-checkpoint.zip' };

    const t4 = [];
    for (const alias of ALIASES) {
      await selectPersonMonth(page, alias);
      const before = await extractT4(page, alias);
      await page.reload({ waitUntil: 'domcontentloaded' });
      await selectPersonMonth(page, alias);
      const after = await extractT4(page, alias);
      const trace = path.join(RUN, `traces/B11-T4-${alias}.zip`);
      activeTrace = trace;
      await context.tracing.start({ screenshots: true, snapshots: true, sources: false, title: `B11 T4 ${alias} July attendance after reload` });
      await page.locator('main').screenshot({ path: path.join(RUN, `screenshots/B11-T4-${alias}-after-reload.png`), animations: 'disabled' });
      await context.tracing.stop({ path: trace });
      sanitizeTrace(trace);
      activeTrace = null;
      t4.push({ alias, visibleBeforeReload: before.month === '2026-07', visibleAfterReload: after.month === '2026-07', preReloadSummary: before, postReloadSummary: after, summaryStable: JSON.stringify(before.monthSummary) === JSON.stringify(after.monthSummary), screenshot: `screenshots/B11-T4-${alias}-after-reload.png`, trace: `traces/B11-T4-${alias}.zip` });
    }

    const oracle = JSON.parse(fs.readFileSync(path.join(RUN, 'data/expected-values.json'), 'utf8'));
    // oracle.py accepts a flat alias-to-hours mapping; keep this file directly feedable.
    const observed = {};
    for (const row of db.attendance.aliases) {
      const days = row.days;
      const perDay = Object.fromEntries(days.map((day) => [day.date, ((day.actual_hours ?? 0) * 1).toFixed(4)]));
      observed[row.alias] = {
        per_day: perDay,
        per_month: {
          actual_hours: Number(row.actual_hours).toFixed(4),
          basic_hours: Number(row.basic_hours).toFixed(4),
          overtime_hours: Number(row.overtime_hours).toFixed(4),
          authorised_overtime_hours: Number(row.authorised_overtime_hours).toFixed(4),
          rest_day_hours: Number(row.rest_day_hours).toFixed(4),
          holiday_hours: Number(row.holiday_hours).toFixed(4),
        },
      };
    }
    fs.writeFileSync(path.join(RUN, 'data/observed-attendance.json'), JSON.stringify(observed, null, 2) + '\n', { mode: 0o600 });
    fs.writeFileSync(path.join(RUN, 'data/B11-readonly-verification.json'), JSON.stringify(db, null, 2) + '\n', { mode: 0o600 });
    const out = { baseURL: BASE_URL, noApiBusinessWrites: true, noSqlWrites: true, t1, t4, db, observedAttendance: 'data/observed-attendance.json', screenshots: [t1.screenshot, ...t4.map((x) => x.screenshot)], traces: [t1.trace, ...t4.map((x) => x.trace)] };
    fs.writeFileSync(path.join(RUN, 'data/B11-results.json'), JSON.stringify(out, null, 2) + '\n', { mode: 0o600 });
    log(`${stamp()} — B11 AC-1 — T-1 QA-PHX-S1/D1 July view reloaded; T-4 ${t4.filter((x) => x.visibleAfterReload).length}/4 alias views persisted after reload; read-only SELECT verified roster, attendance/classification rows, queues and coverage. QA-E03 extras were checked for zero downstream attendance; no API/SQL business writes. See B11-results, observed-attendance.json, checkpoint and screenshots/traces. Verdict: UNVERIFIED pending row-by-row comparison.`);
    return out;
  } catch (error) {
    try { if (activeTrace) { await context.tracing.stop({ path: activeTrace }); sanitizeTrace(activeTrace); } } catch {}
    const message = String(error?.message || 'B11 UI flow stopped').replace(/\n.*/s, '');
    const harness = /Timeout|strict mode|locator|Could not resolve|not visible|waiting for|read-only SELECT failed|Expected QA option/i.test(message);
    log(`${stamp()} — B11 — ${harness ? 'HARNESS-RETRY' : 'UNVERIFIED'}: ${message}; no API/SQL business write or UI mutation occurred.`);
    throw error;
  } finally {
    await context.close();
    await browser.close();
  }
}

main().then(() => console.log('B11 completed')).catch((error) => {
  console.error(`B11 failed: ${error?.message || 'unspecified error'}`);
  process.exitCode = 1;
});
