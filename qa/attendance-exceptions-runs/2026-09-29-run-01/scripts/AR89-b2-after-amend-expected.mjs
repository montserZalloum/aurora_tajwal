import { privateReadonly, writeData } from './AR-lib.mjs'
const query = `WITH alias_src AS (
 SELECT DISTINCT CASE d.code WHEN 'CEM-D04' THEN 'A' WHEN 'CEM-D03' THEN 'B' WHEN 'CEM-D02' THEN 'C' END prefix,s.person_id
 FROM payslip s JOIN payroll_run r ON r.id=s.payroll_run_id JOIN accounting_period ap ON ap.id=r.accounting_period_id JOIN department d ON d.id=ap.department_id
 WHERE ap.year_month='2026-08' AND r.version_kind='payment' AND d.code IN ('CEM-D02','CEM-D03','CEM-D04')
), people AS (SELECT prefix||row_number() OVER(PARTITION BY prefix ORDER BY person_id) alias,person_id FROM alias_src), daily AS (
 SELECT p.alias, d.code department, ec.pay_rate::text rate, ec.effective_from::text eff_from, coalesce(ec.effective_to::text,'open') eff_to, ec.status,
        (item->>'date')::date entry_date, item->>'day_kind' day_kind, (item->>'roster_seconds')::bigint roster_seconds,
        coalesce(dc.basic_seconds,0)::bigint basic_seconds, coalesce(dc.qualifies_as_worked_day,false) qualifies
 FROM people p JOIN employment_contract ec ON ec.person_id=p.person_id JOIN department d ON d.id=ec.department_id
 JOIN rostering_projection rp ON rp.employment_contract_id=ec.id AND rp.period='2026-08' AND rp.face='payroll'
 CROSS JOIN LATERAL jsonb_array_elements(rp.breakdown::jsonb) item
 LEFT JOIN LATERAL (SELECT sum(basic_seconds)::bigint basic_seconds,bool_or(qualifies_as_worked_day) qualifies_as_worked_day FROM day_classification WHERE employment_contract_id=ec.id AND entry_date=(item->>'date')::date) dc ON true
 WHERE p.alias='B2' AND d.code='CEM-D03'
)
SELECT alias||'|'||department||'|'||rate||'|'||eff_from||'|'||eff_to||'|'||status||'|'||entry_date::text||'|'||day_kind||'|'||roster_seconds||'|'||basic_seconds||'|'||qualifies FROM daily ORDER BY eff_from,entry_date`
const rows=privateReadonly(query).trim().split(/\r?\n/).filter(Boolean).map((line)=>{
 const [alias,department,rate,effFrom,effTo,status,date,dayKind,roster,basic,qualifies]=line.split('|')
 return {alias,department,rate,effFrom,effTo,status,date,dayKind,rosterSeconds:Number(roster),basicSeconds:Number(basic),qualifies:qualifies==='true'||qualifies==='t'}
})
const weekStart=(value)=>{const d=new Date(`${value}T12:00:00Z`);d.setUTCDate(d.getUTCDate()-((d.getUTCDay()+1)%7));return d.toISOString().slice(0,10)}
const trunc4=(rate,basic,ph,gap,worked,available)=>{
 const ru=BigInt(Math.round(Number(rate)*10000));const a=BigInt(Math.max(1,available));const n=ru*(BigInt(basic+ph)*a+BigInt(available?gap*worked:0));const d=BigInt(3600*248)*a;const v=n/d;return `${v/10000n}.${String(v%10000n).padStart(4,'0')}`
}
const contracts=[...new Set(rows.map(r=>`${r.effFrom}|${r.effTo}|${r.rate}|${r.status}`))].map(key=>{
 const [effFrom,effTo,rate,status]=key.split('|');const selected=rows.filter(r=>r.effFrom===effFrom&&r.effTo===effTo)
 const roster=selected.reduce((s,r)=>s+r.rosterSeconds,0);const basic=selected.reduce((s,r)=>s+r.basicSeconds,0);const ph=selected.filter(r=>r.dayKind==='public_holiday').reduce((s,r)=>s+r.rosterSeconds,0)
 const weeks=new Map();for(const r of selected){const start=weekStart(r.date);const w=weeks.get(start)??{worked:0,available:0};if(r.dayKind==='work'&&r.rosterSeconds>0){w.available++;if(r.qualifies)w.worked++}weeks.set(start,w)}
 const worked=[...weeks.values()].reduce((s,w)=>s+w.worked,0);const available=[...weeks.values()].reduce((s,w)=>s+w.available,0)
 const start=new Date(`${effFrom}T12:00:00Z`);const endDate=effTo==='open'?new Date('2026-08-31T12:00:00Z'):new Date(`${effTo}T12:00:00Z`);const end=effTo==='open'?endDate:new Date(endDate.getTime()-86400000);const first=new Date('2026-08-01T12:00:00Z');const last=new Date('2026-08-31T12:00:00Z');const liveStart=start>first?start:first;const liveEnd=end<last?end:last;const days=liveEnd<liveStart?0:(liveEnd-liveStart)/86400000+1
 const gap=Math.max(0,8*3600*days-roster)
 return {side:effFrom==='2026-08-16'?'successor':'predecessor',rate,effFrom,effTo,status,attendanceRows:selected.filter(r=>r.basicSeconds>0).length,attendanceSpan:selected.filter(r=>r.basicSeconds>0).map(r=>r.date).join(','),liveDays:days,basicHours:(basic/3600).toFixed(4),rosterHours:(roster/3600).toFixed(4),gapHours:(gap/3600).toFixed(4),phHours:(ph/3600).toFixed(4),weekFragments:[...weeks.entries()].map(([weekStart,counts])=>({weekStart,...counts})),ratio:available?`${worked}/${available}`:'0/0',expectedBasic:trunc4(rate,basic,ph,gap,worked,available)}
})
const result={case:'B2 post-amend split inputs before new P2 run',formula:'basic = trunc4(rate ÷ (8×31) × (classified basic hours + exact BR-6a paid-rest hours + PH allowance hours)); BR-6a=(8×live days−PH-inclusive roster hours)×worked/available scheduled days',source:'phase-5-payroll/spec.md §§2.3,2.5; PD-593',contracts,status:'EXPECTED-COMPUTED-BEFORE-NEW-PAYMENT-RUN'}
writeData('AR89-B2-after-amend-independent-expected.json',result)
console.log(JSON.stringify(result,null,2))
