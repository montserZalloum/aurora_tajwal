import fs from 'node:fs';
import path from 'node:path';
import { createRequire } from 'node:module';
import { spawnSync } from 'node:child_process';

const RUN='/Users/montaser/projects/corex-customers/tajwal/qa/attendance-exceptions-runs/2026-09-29-run-01';
const HARNESS='/Users/montaser/projects/corex-customers/tajwal-qa-work/harness';
const BASE='http://localhost:4873';
const CHROME='/Users/montaser/Library/Caches/ms-playwright/chromium-1243/chrome-mac-arm64/Google Chrome for Testing.app/Contents/MacOS/Google Chrome for Testing';
const QA_RUN=path.join(RUN,'scripts/qa-run.sh');
const RO_PSQL=path.join(RUN,'scripts/readonly-psql.sh');
const {chromium}=createRequire(path.join(HARNESS,'package.json'))('playwright-core');
const DEVICE='QP1-PHX-DEV-01';
const MAPPINGS=[
  {alias:'QP1-E01',person:'موظف QP1-E01 تجريبي',badge:'9101'},
  {alias:'QP1-E02',person:'موظف QP1-E02 تجريبي',badge:'9102'},
  {alias:'QP1-E03',person:'موظف QP1-E03 تجريبي',badge:'9103'},
  {alias:'QP1-E04',person:'موظف QP1-E04 تجريبي',badge:'9104'},
  {alias:'QP1-E06',person:'موظف QP1-E06 تجريبي',badge:'9106'},
];
const UNMAPPED={alias:'QP1-E05',person:'موظف QP1-E05 تجريبي',badge:'9105'};

function queryJson(sql){const r=spawnSync(QA_RUN,['--api','--app',RO_PSQL,sql],{encoding:'utf8',env:process.env});if(r.status!==0)throw new Error('guarded read-only SQL failed');const line=(r.stdout||'').split(/\r?\n/).map(x=>x.trim()).find(x=>x.startsWith('{')||x.startsWith('['));if(!line)throw new Error('guarded query returned no JSON payload');return JSON.parse(line);}
function assertGuard(){const r=spawnSync(QA_RUN,['--api','--app','/usr/bin/true'],{encoding:'utf8',env:process.env});if(r.status!==0||!r.stdout.includes('database=tajwal_qa_att_r01 API_PORT=3700 APP_PORT=4873'))throw new Error('QA DB/port guard failed');}
async function login(page){await page.goto(`${BASE}/login`,{waitUntil:'domcontentloaded'});const f=page.getByRole('form',{name:'تسجيل الدخول'});await f.locator('select').first().selectOption('staff');await f.locator('input[autocomplete="username"]').fill('U-133');await f.locator('input[type="password"]').fill(process.env.SEED_DEFAULT_PASSWORD);await page.getByRole('button',{name:'دخول',exact:true}).click();await page.waitForURL(u=>u.pathname!=='/login',{timeout:20000});await page.locator('aside nav').waitFor({state:'visible',timeout:15000});}
function dialog(page){return page.locator('.fixed.inset-0.z-50').last();}
async function main(){
  if(!process.env.SEED_DEFAULT_PASSWORD)throw new Error('Guarded QA seed credentials unavailable');
  assertGuard();
  const pre=queryJson(`SELECT json_build_object('device_count',(SELECT count(*) FROM device WHERE serial='${DEVICE}'),'aliases',COALESCE((SELECT json_agg(json_build_object('alias',replace(replace(p.name_ar,'موظف ',''),' تجريبي',''),'people',person_count,'mapping_count',mapping_count) ORDER BY p.name_ar) FROM (SELECT name_ar,count(*) AS person_count,(SELECT count(*) FROM person_identifier pi WHERE pi.person_id=pp.id AND pi.kind='client_badge' AND pi.scope_device_serial='${DEVICE}') AS mapping_count FROM person pp WHERE name_ar IN ('${MAPPINGS.map(x=>x.person).join("','")}','${UNMAPPED.person}') GROUP BY name_ar,id) p),'[]'::json),'unknown_badge_count',(SELECT count(*) FROM person_identifier WHERE kind='client_badge' AND value='${UNMAPPED.badge}' AND scope_device_serial='${DEVICE}'));`);
  if(pre.device_count!==1||!Array.isArray(pre.aliases)||pre.aliases.length!==6||pre.aliases.some(x=>x.people!==1))throw new Error('E-4 precondition failed: device/approved-alias count did not match the setup cohort');
  if(pre.unknown_badge_count!==0)throw new Error('E05 unknown badge already has a mapping; no E-4 create attempted');
  const browser=await chromium.launch({headless:true,executablePath:CHROME});
  try{
    const context=await browser.newContext({viewport:{width:1440,height:900},timezoneId:'Asia/Amman'});
    await context.addInitScript(()=>{const mask=()=>{for(const aside of document.querySelectorAll('aside')){const node=aside.lastElementChild?.querySelector('.font-bold.text-white.truncate');if(node)node.textContent='QP1 QA operator';}for(const row of document.querySelectorAll('main tbody tr'))if(!/QP1-E0[1-6]|910[1-6]/.test(row.textContent||''))for(const cell of row.children)cell.textContent='•••';};mask();new MutationObserver(mask).observe(document.documentElement,{childList:true,subtree:true,characterData:true});});
    const page=await context.newPage();await login(page);const results=[];
    for(let index=0;index<MAPPINGS.length;index++){
      const mapping=MAPPINGS[index];
      const check=queryJson(`SELECT json_build_object('person_count',(SELECT count(*) FROM person WHERE name_ar='${mapping.person}'),'existing_count',(SELECT count(*) FROM person_identifier WHERE kind='client_badge' AND value='${mapping.badge}' AND scope_device_serial='${DEVICE}'),'matching_count',(SELECT count(*) FROM person_identifier pi JOIN person p ON p.id=pi.person_id WHERE p.name_ar='${mapping.person}' AND pi.kind='client_badge' AND pi.value='${mapping.badge}' AND pi.scope_device_serial='${DEVICE}' AND pi.valid_from=DATE '2026-06-01' AND pi.valid_to IS NULL));`);
      if(check.person_count!==1||check.existing_count>1)throw new Error(`${mapping.alias} guarded precheck was ambiguous; no mapping attempted`);
      await page.goto(`${BASE}/employee/id-mapping`,{waitUntil:'domcontentloaded'});await page.locator('main').waitFor({state:'visible',timeout:12000});
      if(check.matching_count===0){
        if(check.existing_count!==0)throw new Error(`${mapping.alias} has a conflicting existing device badge; no duplicate mapping attempted`);
        await page.getByRole('button',{name:'ربط بطاقة بموظف',exact:true}).click();const d=dialog(page);
        const search=d.getByRole('textbox',{name:'بحث موظف بالاسم أو الرقم الوظيفي'});await search.fill(mapping.alias);await search.press('Enter');
        const candidates=d.locator('input[name="e4-manual-candidate"]');await candidates.first().waitFor({state:'visible',timeout:15000});const count=await candidates.count();if(count!==1)throw new Error(`${mapping.alias} E-4 candidate count was ${count}; expected one onboarded synthetic person`);await candidates.first().check();
        const device=d.getByRole('combobox',{name:'جهاز البطاقة'});await device.waitFor({state:'visible',timeout:12000});const option=await device.locator('option').evaluateAll((xs,target)=>xs.find(x=>x.value===target)?.value,DEVICE);if(!option)throw new Error(`${mapping.alias} E-4 did not offer the configured device`);await device.selectOption(option);
        await d.getByRole('textbox',{name:'قيمة البطاقة أو معرّف البصمة'}).fill(mapping.badge);await d.locator('input[aria-label="سريان من للربط الجديد"]').fill('2026-06-01');
        if(index===0)await d.screenshot({path:path.join(RUN,'screenshots/QA09-E4-badge-form.png'),animations:'disabled'});
        await d.getByRole('button',{name:'حفظ الربط',exact:true}).click();await d.waitFor({state:'hidden',timeout:15000});await page.getByText(new RegExp(`رُبط المعرّف ${mapping.badge} بالموظف`),{timeout:15000}).waitFor({state:'visible'});
      }
      await page.reload({waitUntil:'domcontentloaded'});const toolbar=page.getByRole('textbox',{name:'بحث برقم وظيفي أو اسم'});await toolbar.fill(mapping.alias);await toolbar.press('Enter');await page.waitForTimeout(350);
      const row=page.locator('tbody tr').filter({hasText:mapping.badge}).first();await row.waitFor({state:'visible',timeout:15000});const visible=(await row.innerText()).replace(/\s+/g,' ').trim();if(!visible.includes(DEVICE)||!visible.includes(mapping.badge)||!visible.includes('2026'))throw new Error(`${mapping.alias} E-4 saved row was not visible after reload`);
      if(index===0)await row.screenshot({path:path.join(RUN,'screenshots/QA09-E4-first-badge-after-reload.png'),animations:'disabled'});
      const after=queryJson(`SELECT json_build_object('count',count(*),'active_count',count(*) FILTER (WHERE valid_from=DATE '2026-06-01' AND valid_to IS NULL),'correct_person_count',count(*) FILTER (WHERE person_id=(SELECT id FROM person WHERE name_ar='${mapping.person}')),'kind',min(kind),'device_scope',min(scope_device_serial)) FROM person_identifier WHERE kind='client_badge' AND value='${mapping.badge}' AND scope_device_serial='${DEVICE}';`);
      if(after.count!==1||after.active_count!==1||after.correct_person_count!==1||after.kind!=='client_badge'||after.device_scope!==DEVICE)throw new Error(`${mapping.alias} E-4 guarded persistence check did not confirm one active device-scoped mapping`);
      results.push({alias:mapping.alias,badge:mapping.badge,kind:'client_badge',device:DEVICE,valid_from:'2026-06-01',valid_to:null,persisted_after_reload:true,guarded_count:after.count,action:check.matching_count===1?'reused existing after guarded read':'created through E-4 UI after guarded precheck'});
    }
    const unknown=queryJson(`SELECT json_build_object('mapping_count',(SELECT count(*) FROM person_identifier WHERE kind='client_badge' AND value='${UNMAPPED.badge}' AND scope_device_serial='${DEVICE}'),'person_count',(SELECT count(*) FROM person WHERE name_ar='${UNMAPPED.person}'));`);if(unknown.mapping_count!==0||unknown.person_count!==1)throw new Error('Unknown-badge candidate mapping state differs from expected unmapped E05');
    const result={actor:'U-133',role:'hr',route:'/employee/id-mapping',device:DEVICE,valid_from:'2026-06-01',mappings:results,unknown_badge:{alias:UNMAPPED.alias,badge:UNMAPPED.badge,mapping_count:unknown.mapping_count,reason:'intentionally left unmapped for T-5/E-4 auto-reprocess in lane B'},read_only_precheck:pre};
    fs.writeFileSync(path.join(RUN,'data/QA09-e4-badge-mapping.json'),JSON.stringify(result,null,2)+'\n',{mode:0o600});
    fs.appendFileSync(path.join(RUN,'journey-log.md'),`\n- ${new Intl.DateTimeFormat('sv-SE',{timeZone:'Asia/Amman',dateStyle:'short',timeStyle:'medium'}).format(new Date()).replace(' ','T')}+03:00 — QA09 E-4 badge mapping — actor: U-133 (hr); route: /employee/id-mapping; action: guarded precheck, map five payroll-backed aliases to device-scoped synthetic badges from 2026-06-01, reload and verify, leave QP1-E05 unmapped; expected: five unique active client_badge mappings on ${DEVICE}, unknown candidate stays unmapped; observed: guarded read confirmed ${results.length} exact active mappings and zero E05 mappings; evidence: data/QA09-e4-badge-mapping.json, screenshots/QA09-E4-badge-form.png, screenshots/QA09-E4-first-badge-after-reload.png; verdict: PASS.\n`,{mode:0o600});
    console.log(JSON.stringify({verdict:'PASS',mapped:results.map(x=>x.alias),unknown_unmapped:UNMAPPED.alias,device:DEVICE,valid_from:'2026-06-01'},null,2));await context.close();
  }finally{await browser.close();}
}
main().catch(e=>{console.error(`QA09 E-4 setup failed: ${String(e?.message||'UI stage failed').replace(/\n.*/s,'')}`);process.exitCode=1;});
