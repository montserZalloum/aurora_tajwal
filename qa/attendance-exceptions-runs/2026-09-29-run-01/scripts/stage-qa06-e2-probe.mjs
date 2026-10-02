import fs from 'node:fs';
import path from 'node:path';
import { createRequire } from 'node:module';
import { spawnSync } from 'node:child_process';
const RUN='/Users/montaser/projects/corex-customers/tajwal/qa/attendance-exceptions-runs/2026-09-29-run-01';
const HARNESS='/Users/montaser/projects/corex-customers/tajwal-qa-work/harness';
const BASE='http://localhost:4873';
const CHROME='/Users/montaser/Library/Caches/ms-playwright/chromium-1243/chrome-mac-arm64/Google Chrome for Testing.app/Contents/MacOS/Google Chrome for Testing';
const QA_RUN=path.join(RUN,'scripts/qa-run.sh');
const {chromium}=createRequire(path.join(HARNESS,'package.json'))('playwright-core');
async function main(){
  const guard=spawnSync(QA_RUN,['--api','--app','/usr/bin/true'],{encoding:'utf8',env:process.env});
  if(guard.status!==0||!guard.stdout.includes('database=tajwal_qa_att_r01 API_PORT=3700 APP_PORT=4873'))throw new Error('QA guard failed');
  const browser=await chromium.launch({headless:true,executablePath:CHROME});
  try{
    const context=await browser.newContext({viewport:{width:1440,height:900},timezoneId:'Asia/Amman'});
    await context.addInitScript(()=>{const mask=()=>{for(const a of document.querySelectorAll('aside')){const x=a.lastElementChild?.querySelector('.font-bold.text-white.truncate');if(x)x.textContent='QP1 QA operator';}};mask();new MutationObserver(mask).observe(document.documentElement,{childList:true,subtree:true,characterData:true});});
    const page=await context.newPage();await page.goto(`${BASE}/login`,{waitUntil:'domcontentloaded'});const form=page.getByRole('form',{name:'تسجيل الدخول'});await form.locator('select').first().selectOption('staff');await form.locator('input[autocomplete="username"]').fill('U-133');await form.locator('input[type="password"]').fill(process.env.SEED_DEFAULT_PASSWORD);await page.getByRole('button',{name:'دخول',exact:true}).click();await page.waitForURL(u=>u.pathname!=='/login',{timeout:20000});
    await page.goto(`${BASE}/employee/list`,{waitUntil:'domcontentloaded'});await page.getByRole('textbox',{name:'بحث في سجل الموظفين'}).fill('QP1-E01');await page.waitForTimeout(500);await page.locator('tbody tr').filter({hasText:'QP1-E01'}).first().click();await page.getByRole('button',{name:'فتح الملف الكامل',exact:true}).click();await page.waitForURL(u=>u.pathname==='/employee/file',{timeout:15000});await page.getByRole('button',{name:/الضمان والامتثال/}).click();await page.getByText(/بيانات الضمان الاجتماعي/).waitFor({state:'visible',timeout:12000});
    const evidence=await page.locator('main').evaluate(main=>({labels:[...main.querySelectorAll('label')].map(l=>({text:(l.innerText||'').replace(/\s+/g,' ').trim(),next:l.nextElementSibling?.tagName||null,nextText:(l.nextElementSibling?.innerText||'').trim().slice(0,70),nextInputs:l.nextElementSibling?.querySelectorAll('input,textarea,select').length||0})),controls:[...main.querySelectorAll('input,textarea,select')].map(x=>({tag:x.tagName,type:x.type||null,aria:x.getAttribute('aria-label'),placeholder:x.getAttribute('placeholder'),disabled:x.disabled,readOnly:x.readOnly})),buttons:[...main.querySelectorAll('button')].map(x=>(x.innerText||'').replace(/\s+/g,' ').trim()).filter(Boolean)}));
    await page.locator('main').screenshot({path:path.join(RUN,'screenshots/QA06-E2-ss-probe.png'),animations:'disabled'});fs.writeFileSync(path.join(RUN,'data/QA06-E2-probe.json'),JSON.stringify({actor:'U-133',route:'/employee/file',read_only:true,evidence},null,2)+'\n',{mode:0o600});console.log(JSON.stringify({actor:'U-133',route:'/employee/file',labels:evidence.labels,controls:evidence.controls,buttons:evidence.buttons},null,2));await context.close();
  }finally{await browser.close();}
}
main().catch(e=>{console.error(`QA06 E-2 probe failed: ${String(e?.message||'UI probe failed').replace(/\n.*/s,'')}`);process.exitCode=1;});
