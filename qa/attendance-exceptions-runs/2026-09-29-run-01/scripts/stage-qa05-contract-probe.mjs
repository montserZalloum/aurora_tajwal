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
function q(sql){const r=spawnSync(QA_RUN,['--api','--app',RO_PSQL,sql],{encoding:'utf8',env:process.env}); if(r.status!==0)throw new Error('guarded read-only query failed');return r.stdout;}
async function login(page){await page.goto(`${BASE}/login`,{waitUntil:'domcontentloaded'});const f=page.getByRole('form',{name:'تسجيل الدخول'});await f.locator('select').first().selectOption('staff');await f.locator('input[autocomplete="username"]').fill('U-133');await f.locator('input[type="password"]').fill(process.env.SEED_DEFAULT_PASSWORD);await page.getByRole('button',{name:'دخول',exact:true}).click();await page.waitForURL(u=>u.pathname!=='/login',{timeout:20000});await page.locator('aside nav').waitFor({state:'visible',timeout:15000});}
async function main(){
 if(!process.env.SEED_DEFAULT_PASSWORD)throw new Error('Guarded QA seed credentials unavailable');
 const guard=spawnSync(QA_RUN,['--api','--app','/usr/bin/true'],{encoding:'utf8',env:process.env});if(guard.status!==0||!guard.stdout.includes('database=tajwal_qa_att_r01 API_PORT=3700 APP_PORT=4873'))throw new Error('QA guard failed');
 const b=await chromium.launch({headless:true,executablePath:CHROME});
 try{const c=await b.newContext({viewport:{width:1440,height:900},timezoneId:'Asia/Amman'});await c.addInitScript(()=>{const mask=()=>{for(const a of document.querySelectorAll('aside')){const x=a.lastElementChild?.querySelector('.font-bold.text-white.truncate');if(x)x.textContent='QP1 QA operator';}for(const tr of document.querySelectorAll('main tbody tr')){if(!/QP1-E0[1-6]/.test(tr.textContent||''))for(const td of tr.children)td.textContent='•••';}};mask();new MutationObserver(mask).observe(document.documentElement,{childList:true,subtree:true,characterData:true});});const p=await c.newPage();await login(p);await p.goto(`${BASE}/employee/list`,{waitUntil:'domcontentloaded'});const search=p.getByRole('textbox',{name:'بحث في سجل الموظفين'});await search.fill('QP1-E01');await p.waitForTimeout(400);const row=p.locator('tbody tr').filter({hasText:'QP1-E01'}).first();await row.waitFor({state:'visible',timeout:12000});await row.click();await p.getByRole('button',{name:'إدارة العقود',exact:true}).click();await p.waitForURL(u=>u.pathname==='/employee/contracts',{timeout:12000});await p.getByRole('button',{name:/إضافة عقد جديد/}).click();const d=p.locator('.fixed.inset-0.z-50').last();await d.waitFor({state:'visible',timeout:10000});
  const evidence=await d.evaluate((dialog)=>({labels:[...dialog.querySelectorAll('label')].map(x=>(x.textContent||'').trim()).filter(Boolean),inputs:[...dialog.querySelectorAll('input')].map(x=>({type:x.type,placeholder:x.placeholder||'',readOnly:x.readOnly,disabled:x.disabled})),selects:[...dialog.querySelectorAll('select')].map(x=>({optionCount:x.options.length,selectedLabel:x.selectedOptions[0]?.textContent||'',labels:[...x.options].map(o=>(o.textContent||'').trim()).filter(t=>/شفتات|monthly|hourly|يوميات|مقطوع|شهري/i.test(t))})),comboboxes:[...dialog.querySelectorAll('input[role="combobox"]')].map(x=>({placeholder:x.placeholder||'',ariaLabel:x.getAttribute('aria-label')})),buttons:[...dialog.querySelectorAll('button')].map(x=>(x.textContent||'').trim()).filter(Boolean)}));
  const rateLabel=d.locator('label').filter({hasText:'ريت أجر الموظف'});
  const rateKind=d.locator('select').first();
  const rateUnits=[];
  for(const option of await rateKind.locator('option').all()){
    const label=(await option.textContent()||'').trim();
    if(!label||label==='—')continue;
    await rateKind.selectOption({label});
    await p.waitForTimeout(150);
    rateUnits.push({payType:label,rateLabel:(await rateLabel.innerText()).trim()});
  }
  await rateKind.selectOption({label:'شفتات'});
  await d.screenshot({path:path.join(RUN,'screenshots/QA05-E3-contract-empty-form.png'),animations:'disabled'});
  fs.writeFileSync(path.join(RUN,'data/QA05-contract-probe.json'),JSON.stringify({actor:'U-133',role:'hr',route:'/employee/contracts',read_only:true,contract_form:evidence,rate_units_by_pay_type:rateUnits},null,2)+'\n',{mode:0o600});
  console.log(JSON.stringify({guard:'pass',actor:'U-133',route:'/employee/contracts',labels:evidence.labels,rate_units_by_pay_type:rateUnits,inputs:evidence.inputs.map(x=>({type:x.type,readOnly:x.readOnly,disabled:x.disabled})),selects:evidence.selects.map(x=>({optionCount:x.optionCount,hasShifts:x.labels.includes('شفتات'),hasMonthly:x.labels.some(t=>/monthly|شهري/i.test(t)),hasHourly:x.labels.some(t=>/hourly|ساعة/i.test(t))})),comboboxCount:evidence.comboboxes.length,saveButton:evidence.buttons.some(t=>/تثبيت العقد/.test(t))},null,2));await c.close();
 }finally{await b.close();}}
main().catch(e=>{console.error(`QA05 contract probe failed: ${String(e?.message||'UI probe failed').replace(/\n.*/s,'')}`);process.exitCode=1;});
