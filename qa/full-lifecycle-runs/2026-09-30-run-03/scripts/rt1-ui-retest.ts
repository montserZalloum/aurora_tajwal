import { readFileSync, writeFileSync } from 'node:fs'
import { closeContext, createContext, launchBrowser } from '/Users/montaser/projects/corex-customers/tajwal-qa-work/wt-r03/tools/e2e/browser.js'
import { loadConfig } from '/Users/montaser/projects/corex-customers/tajwal-qa-work/wt-r03/tools/e2e/config.js'
import { loginAs } from '/Users/montaser/projects/corex-customers/tajwal-qa-work/wt-r03/tools/e2e/auth.js'
import { readonlyQuery } from '/Users/montaser/projects/corex-customers/tajwal-qa-work/wt-r03/tools/e2e/sql.js'
import { t7 } from '/Users/montaser/projects/corex-customers/tajwal-qa-work/wt-r03/tools/e2e/actions/index.js'

const runDir = '/Users/montaser/projects/corex-customers/tajwal/qa/full-lifecycle-runs/2026-09-30-run-03'
const privateDir = '/Users/montaser/projects/corex-customers/tajwal-qa-work/private-r03'
const actor = 'QA-R03-OT-AUTH'
const baseConfig = loadConfig()
if (baseConfig.expectedDb !== 'tajwal_qa_e2e_r03rt_closed') throw new Error('RT-1 runner requires the guarded _closed DB.')
const config = { ...baseConfig, runDir }
const authConfig = { ...baseConfig, runDir: privateDir }
process.env.SEED_DEFAULT_PASSWORD = readFileSync(`${privateDir}/qa-user-password`, 'utf8').trim()

const site = `(SELECT id FROM site WHERE code='QA-PHX-R03-S1')`
const queueRows = JSON.parse(readonlyQuery(`
  SELECT COALESCE(json_agg(to_jsonb(x) ORDER BY x.queue_date,x.kind,x.alias,x.id),'[]'::json)
  FROM (
    SELECT q.id,q.kind,q.status,substring(p.name_ar from '(QA-E0[1-4])') AS alias,
      COALESCE(q.subject_ref->>'entry_date',q.subject_ref->>'date',q.evidence->>'date',e.entry_date_provisional::text) AS queue_date,
      e.source_row_no,e.cleaning_state,
      CASE WHEN e.id IS NULL THEN NULL ELSE EXISTS(SELECT 1 FROM punch_pair pp WHERE pp.in_event_id=e.id OR pp.out_event_id=e.id) END AS event_paired
    FROM review_queue_item q
    LEFT JOIN punch_event e ON e.id=q.subject_ref->>'punch_event_id'
    LEFT JOIN person p ON p.id=COALESCE(q.person_id,e.person_id)
    WHERE q.site_id=${site} AND p.name_ar LIKE 'موظف اختبار QA-E0%'
      AND q.status='open'
      AND COALESCE(q.subject_ref->>'entry_date',q.subject_ref->>'date',q.evidence->>'date',e.entry_date_provisional::text) >= '2026-07-01'
      AND COALESCE(q.subject_ref->>'entry_date',q.subject_ref->>'date',q.evidence->>'date',e.entry_date_provisional::text) <= '2026-08-01'
  ) x
`, { name: 'rt1-open-queue-before-ui', config }).result.trim()) as Array<Record<string, any>>
const e04Resolved = JSON.parse(readonlyQuery(`
  SELECT COALESCE(json_agg(to_jsonb(x)),'[]'::json)
  FROM (
    SELECT q.id,q.kind,q.status,substring(p.name_ar from '(QA-E0[1-4])') AS alias,
      COALESCE(q.subject_ref->>'entry_date',q.subject_ref->>'date',q.evidence->>'date',e.entry_date_provisional::text) AS queue_date,
      e.source_row_no
    FROM review_queue_item q
    LEFT JOIN punch_event e ON e.id=q.subject_ref->>'punch_event_id'
    JOIN person p ON p.id=COALESCE(q.person_id,e.person_id)
    WHERE q.site_id=${site} AND p.name_ar LIKE 'موظف اختبار QA-E04%'
      AND COALESCE(q.subject_ref->>'entry_date',q.subject_ref->>'date',q.evidence->>'date',e.entry_date_provisional::text)='2026-07-22'
      AND q.kind='unpaired_punch'
  ) x
`, { name: 'rt1-e04-jul22-prior-run-item', config }).result.trim()) as Array<Record<string, any>>

const browser = await launchBrowser(config)
const context = await createContext(browser, { config: authConfig, userId: actor })
const inspected: Array<Record<string, unknown>> = []
let directAttempt: Record<string, unknown> | null = null
let augustDetail: Record<string, unknown> | null = null
try {
  const page = await loginAs(context, actor, authConfig)
  const julyOpen = queueRows.filter(row => String(row.queue_date ?? '').startsWith('2026-07-'))
  const kinds = [...new Set(julyOpen.map(row => String(row.kind)))]
  for (const kind of kinds) {
    const listed = await t7.listQueueByKind(page, { kind, siteCode: 'QA-PHX-R03-S1', siteName: 'QA Phosphate R03 Site' }, { config })
    for (const row of julyOpen.filter(item => item.kind === kind)) {
      if (!listed.rows.some(item => item.id === row.id)) continue
      const detail = await t7.openItem(page, { id: String(row.id) }, { config, evidence: 'shot', evidenceKey: `RT1-${kind}-closed-detail` })
      const controls = await page.getByTestId('t7-resolve').evaluateAll((items: Element[]) => items.map(item => ({
        text: (item.textContent ?? '').replace(/\s+/g, ' ').trim(), enabled: !(item as HTMLButtonElement).disabled,
      })))
      const closedMessageVisible = await page.getByText('الشهر مقفل — التصحيح عبر الفروقات', { exact: true }).isVisible().catch(() => false)
      inspected.push({ id: row.id, kind, alias: row.alias, date: row.queue_date, status: row.status,
        periodClosed: detail.period_closed === true, controls, closedMessageVisible })
    }
  }

  const priorE04 = e04Resolved.find(row => row.status === 'resolved')
  if (priorE04) {
    const listed = await t7.listQueueByKind(page, { kind: 'unpaired_punch', siteCode: 'QA-PHX-R03-S1', siteName: 'QA Phosphate R03 Site' }, { config })
    const detail = listed.rows.some(item => item.id === priorE04.id)
      ? await t7.openItem(page, { id: priorE04.id }, { config, evidence: 'shot', evidenceKey: 'RT1-E04-Jul22-resolved-closed-detail' })
      : null
    const controls = detail ? await page.getByTestId('t7-resolve').evaluateAll((items: Element[]) => items.map(item => ({
      text: (item.textContent ?? '').replace(/\s+/g, ' ').trim(), enabled: !(item as HTMLButtonElement).disabled,
    }))) : []
    const closedMessageVisible = detail ? await page.getByText('الشهر مقفل — التصحيح عبر الفروقات', { exact: true }).isVisible().catch(() => false) : false
    inspected.push({ id: priorE04.id, kind: priorE04.kind, alias: priorE04.alias, date: priorE04.queue_date,
      status: priorE04.status, periodClosed: detail?.period_closed === true, controls, closedMessageVisible, wasOpenAtTestStart: false })
    if (detail) {
      const response = await t7.submitResolutionViaBrowserSession(page, { id: priorE04.id, resolution: 'discarded' }, { config })
      directAttempt = { id: priorE04.id, resolution: 'discarded', channel: response.channel, status: response.status, json: response.json }
    }
  }

  const augustRow = queueRows.find(row => row.queue_date === '2026-08-01')
  if (augustRow) {
    const listed = await t7.listQueueByKind(page, { kind: String(augustRow.kind), siteCode: 'QA-PHX-R03-S1', siteName: 'QA Phosphate R03 Site' }, { config })
    const detail = listed.rows.some(item => item.id === augustRow.id)
      ? await t7.openItem(page, { id: String(augustRow.id) }, { config, evidence: 'shot', evidenceKey: 'RT1-Aug01-open-detail' })
      : null
    const controls = detail ? await page.getByTestId('t7-resolve').evaluateAll((items: Element[]) => items.map(item => ({
      text: (item.textContent ?? '').replace(/\s+/g, ' ').trim(), enabled: !(item as HTMLButtonElement).disabled,
    }))) : []
    const closedMessageVisible = detail ? await page.getByText('الشهر مقفل — التصحيح عبر الفروقات', { exact: true }).isVisible().catch(() => false) : false
    augustDetail = { id: augustRow.id, kind: augustRow.kind, alias: augustRow.alias, date: augustRow.queue_date,
      status: augustRow.status, periodClosed: detail?.period_closed ?? null, controls, closedMessageVisible, decisionSubmitted: false }
  }

  const after = JSON.parse(readonlyQuery(`
    SELECT COALESCE(json_agg(json_build_object('id',id,'kind',kind,'status',status)),'[]'::json)
    FROM review_queue_item WHERE id='${priorE04?.id ?? ''}'
  `, { name: 'rt1-e04-jul22-after-direct-attempt', config }).result.trim()) as Array<Record<string, unknown>>
  const out = {
    database: config.expectedDb,
    actor,
    sqlOpenItemsBeforeUi: queueRows,
    sqlOpenJulyCount: queueRows.filter(row => String(row.queue_date ?? '').startsWith('2026-07-')).length,
    sqlOpenAugust01Count: queueRows.filter(row => row.queue_date === '2026-08-01').length,
    julyOpenItemDetails: inspected.filter(item => item.wasOpenAtTestStart !== false),
    e04Jul22PriorRunItem: inspected.find(item => item.wasOpenAtTestStart === false) ?? null,
    directAttempt,
    sqlAfterDirectAttempt: after,
    august01Detail: augustDetail,
  }
  writeFileSync(`${runDir}/data/RT1-ui-retest.json`, `${JSON.stringify(out, null, 2)}\n`, { mode: 0o600 })
  process.stdout.write(`${JSON.stringify(out, null, 2)}\n`)
} finally {
  await closeContext(context)
  await browser.close()
}
