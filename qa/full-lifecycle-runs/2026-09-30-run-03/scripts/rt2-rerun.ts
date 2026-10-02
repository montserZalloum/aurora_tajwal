import { readFileSync, writeFileSync } from 'node:fs'
import { closeContext, createContext, launchBrowser } from '/Users/montaser/projects/corex-customers/tajwal-qa-work/wt-r03/tools/e2e/browser.js'
import { loadConfig } from '/Users/montaser/projects/corex-customers/tajwal-qa-work/wt-r03/tools/e2e/config.js'
import { loginAs } from '/Users/montaser/projects/corex-customers/tajwal-qa-work/wt-r03/tools/e2e/auth.js'
import { readonlyQuery } from '/Users/montaser/projects/corex-customers/tajwal-qa-work/wt-r03/tools/e2e/sql.js'
import { t5, t7 } from '/Users/montaser/projects/corex-customers/tajwal-qa-work/wt-r03/tools/e2e/actions/index.js'

const runDir = '/Users/montaser/projects/corex-customers/tajwal/qa/full-lifecycle-runs/2026-09-30-run-03'
const privateDir = '/Users/montaser/projects/corex-customers/tajwal-qa-work/private-r03'
const actor = 'QA-R03-OT-AUTH'
const batchId = '01M3SBNY80F3HKD9SS5TA17RH7'
const sourceFileName = 'QA-PHX-R03-2026-07-transactions.xlsx'
const baseConfig = loadConfig()
if (baseConfig.expectedDb !== 'tajwal_qa_e2e_r03rt_open') throw new Error('RT-2 runner requires the guarded _open DB.')
const config = { ...baseConfig, runDir }
const authConfig = { ...baseConfig, runDir: privateDir }
process.env.SEED_DEFAULT_PASSWORD = readFileSync(`${privateDir}/qa-user-password`, 'utf8').trim()
const site = `(SELECT id FROM site WHERE code='QA-PHX-R03-S1')`

function readJson(name: string, sql: string): any[] {
  const raw = readonlyQuery(sql, { name, config }).result.trim()
  return raw ? JSON.parse(raw) as any[] : []
}

function readSnapshot(label: string) {
  const pairedOpenItems = readJson(`${label}-paired-open-unpaired-items`, `
    SELECT COALESCE(json_agg(to_jsonb(x) ORDER BY x.alias,x.date,x.queue_id),'[]'::json)
    FROM (
      SELECT q.id AS queue_id,q.kind,q.status AS queue_status,
        substring(p.name_ar from '(QA-E0[1-4])') AS alias,
        COALESCE(q.subject_ref->>'entry_date',q.subject_ref->>'date',q.evidence->>'date',e.entry_date_provisional::text) AS date,
        e.id AS event_id,e.source_row_no,e.cleaning_state,
        pp.id AS pair_id,pp.pairing_method,pp.duration_seconds,pp.entry_date AS pair_date,
        pp.in_event_id,pp.out_event_id,pp.superseded_by_pair_id
      FROM review_queue_item q
      JOIN punch_event e ON e.id=q.subject_ref->>'punch_event_id'
      JOIN person p ON p.id=COALESCE(q.person_id,e.person_id)
      LEFT JOIN LATERAL (
        SELECT candidate.* FROM punch_pair candidate
        WHERE candidate.superseded_by_pair_id IS NULL
          AND (candidate.in_event_id=e.id OR candidate.out_event_id=e.id)
        LIMIT 1
      ) pp ON true
      WHERE q.site_id=${site} AND p.name_ar LIKE 'موظف اختبار QA-E0%'
        AND q.kind='unpaired_punch' AND q.status='open'
        AND e.entry_date_provisional >= DATE '2026-07-01' AND e.entry_date_provisional < DATE '2026-08-01'
    ) x
  `)
  const employeeHours = readJson(`${label}-employee-hours`, `
    WITH cohort AS (
      SELECT p.id,substring(p.name_ar from '(QA-E0[1-4])') AS alias
      FROM person p JOIN employment_contract ec ON ec.person_id=p.id
      WHERE ec.site_id=${site} AND p.name_ar LIKE 'موظف اختبار QA-E0%'
      GROUP BY p.id,p.name_ar
    ), hours AS (
      SELECT c.id,c.alias,COUNT(DISTINCT ar.id) AS attendance_days,
        COALESCE(SUM(ar.device_seconds),0) AS device_seconds,
        COALESCE(SUM(ar.payable_seconds),0) AS payable_seconds,
        COALESCE(SUM(dc.basic_seconds),0) AS basic_seconds,
        COALESCE(SUM(dc.authorised_overtime_seconds),0) AS authorised_overtime_seconds,
        COALESCE(SUM(dc.unauthorised_overtime_seconds),0) AS unauthorised_overtime_seconds,
        COALESCE(SUM(dc.rest_day_seconds),0) AS rest_day_seconds,
        COALESCE(SUM(dc.holiday_seconds),0) AS holiday_seconds
      FROM cohort c LEFT JOIN attendance_record ar ON ar.person_id=c.id AND ar.site_id=${site}
        AND ar.entry_date>=DATE '2026-07-01' AND ar.entry_date<DATE '2026-08-01'
      LEFT JOIN day_classification dc ON dc.attendance_record_id=ar.id
      GROUP BY c.id,c.alias
    ), pairs AS (
      SELECT c.id,COUNT(pp.id) FILTER (WHERE pp.superseded_by_pair_id IS NULL) AS active_pairs
      FROM cohort c LEFT JOIN punch_pair pp ON pp.person_id=c.id AND pp.entry_date>=DATE '2026-07-01'
        AND pp.entry_date<DATE '2026-08-01'
      GROUP BY c.id
    )
    SELECT COALESCE(json_agg(json_build_object('alias',h.alias,'attendance_days',h.attendance_days,
      'device_seconds',h.device_seconds,'payable_seconds',h.payable_seconds,'basic_seconds',h.basic_seconds,
      'authorised_overtime_seconds',h.authorised_overtime_seconds,'unauthorised_overtime_seconds',h.unauthorised_overtime_seconds,
      'rest_day_seconds',h.rest_day_seconds,'holiday_seconds',h.holiday_seconds,'active_pairs',p.active_pairs)
      ORDER BY h.alias),'[]'::json)
    FROM hours h JOIN pairs p ON p.id=h.id
  `)
  const queueState = readJson(`${label}-queue-decisions`, `
    SELECT COALESCE(json_agg(json_build_object(
      'id',q.id,'kind',q.kind,'status',q.status,
      'resolution',to_jsonb(q)->'resolution','resolution_kind',to_jsonb(q)->'resolution_kind',
      'resolution_ref',to_jsonb(q)->'resolution_ref','resolved_by',to_jsonb(q)->'resolved_by',
      'resolved_at',to_jsonb(q)->'resolved_at','updated_at',to_jsonb(q)->'updated_at'
    ) ORDER BY q.id),'[]'::json)
    FROM review_queue_item q
    LEFT JOIN punch_event e ON e.id=q.subject_ref->>'punch_event_id'
    JOIN person p ON p.id=COALESCE(q.person_id,e.person_id)
    WHERE q.site_id=${site} AND p.name_ar LIKE 'موظف اختبار QA-E0%'
      AND (q.subject_ref->>'period'='2026-07'
        OR COALESCE(q.subject_ref->>'entry_date',q.subject_ref->>'date',q.evidence->>'date',e.entry_date_provisional::text) LIKE '2026-07%')
  `)
  const targetId = pairedOpenItems.find(item => item.alias === 'QA-E04' && item.date === '2026-07-22')?.queue_id ?? ''
  const audit = targetId ? readJson(`${label}-target-audit`, `
    SELECT COALESCE(json_agg(json_build_object('id',a.id,'action',a.action,'entity_type',a.entity_type,
      'entity_id',a.entity_id,'actor_id',a.actor_id,'reason',to_jsonb(a)->'reason',
      'created_at',to_jsonb(a)->'created_at','occurred_at',to_jsonb(a)->'occurred_at') ORDER BY a.id),'[]'::json)
    FROM audit_event a WHERE a.entity_type='review_queue_item' AND a.entity_id='${targetId}'
  `) : []
  return { pairedOpenItems, employeeHours, queueState, targetId: targetId || null, targetAudit: audit }
}

const browser = await launchBrowser(config)
const context = await createContext(browser, { config: authConfig, userId: actor })
try {
  const before = readSnapshot('rt2-before')
  const page = await loginAs(context, actor, authConfig)
  const rerun = await t5.rerunImportBatch(page, {
    batchId,
    reason: 'RT-2: whole-batch rerun to verify punch-pair and queue reconciliation after the fix',
  }, { config })
  const cleaning = await t5.readCleaningReport(page, { sourceFileName, batchId }, {
    config, evidence: 'shot', evidenceKey: 'RT2-T5-rerun-cleaning-report',
  })
  const queueUi = await t7.listQueueByKind(page, { kind: 'unpaired_punch', siteCode: 'QA-PHX-R03-S1', siteName: 'QA Phosphate R03 Site' }, {
    config, evidence: 'shot', evidenceKey: 'RT2-T7-unpaired-after-rerun',
  })
  const after = readSnapshot('rt2-after')
  const queueStateById = new Map(before.queueState.map((item: any) => [item.id, item]))
  const decisionsUnchanged = after.queueState.filter((item: any) => item.id !== before.targetId && queueStateById.has(item.id))
    .every((item: any) => {
      const old = queueStateById.get(item.id) as any
      return ['kind','status','resolution','resolution_kind','resolution_ref','resolved_by','resolved_at']
        .every(key => JSON.stringify(item[key] ?? null) === JSON.stringify(old[key] ?? null))
    })
  const employeeHoursUnchanged = JSON.stringify(after.employeeHours) === JSON.stringify(before.employeeHours)
  const output = {
    database: config.expectedDb,
    actor,
    batchId,
    sourceFileName,
    writePath: 'T-5 UI -> shared action t5.rerunImportBatch; reparse=false as the screen default',
    rerun,
    cleaningReport: cleaning,
    t7OpenUnpairedAfter: queueUi.rows.filter((row: any) => row.status === 'open').map((row: any) => ({ id: row.id, status: row.status })),
    before,
    after,
    checks: {
      e04LegacyQueueWasOpenBefore: before.pairedOpenItems.some((item: any) => item.alias === 'QA-E04' && item.date === '2026-07-22'),
      e04PairUnchanged: JSON.stringify(before.pairedOpenItems.filter((item: any) => item.alias === 'QA-E04' && item.date === '2026-07-22'))
        === JSON.stringify(after.pairedOpenItems.filter((item: any) => item.alias === 'QA-E04' && item.date === '2026-07-22')),
      legacyE04QueueOpenAfter: after.pairedOpenItems.some((item: any) => item.alias === 'QA-E04' && item.date === '2026-07-22'),
      noPairedButOpenUnpairedItemsRemain: after.pairedOpenItems.length === 0,
      employeeHoursUnchanged,
      humanQueueDecisionsUnchanged: decisionsUnchanged,
      e04AuditCountBefore: before.targetAudit.length,
      e04AuditCountAfter: after.targetAudit.length,
    },
  }
  writeFileSync(`${runDir}/data/RT2-t5-rerun.json`, `${JSON.stringify(output, null, 2)}\n`, { mode: 0o600 })
  process.stdout.write(`${JSON.stringify(output, null, 2)}\n`)
} finally {
  await closeContext(context)
  await browser.close()
}
