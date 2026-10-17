import { t2 } from '../../../../../../tools/e2e/actions/index.js'
import { closeContext, createContext, launchBrowser } from '../../../../../../tools/e2e/browser.js'
import { loginAs } from '../../../../../../tools/e2e/auth.js'
import { assertGuardedDatabase } from '../../../../../../tools/e2e/config.js'
import { actionOptions, config, saveData, saveShot, scopeFor, sqlReadback } from './g93-helpers.js'

async function main(): Promise<void> {
  assertGuardedDatabase(config)
  if (config.expectedDb !== 'tajwal_qa_gdv3_g93_r3' || config.apiPort !== 3753 || config.appPort !== 4953) {
    throw new Error('T-2 blocker inspection requires the fresh guarded fixed-build clone and assigned ports.')
  }
  const scope = scopeFor('N12')
  const browser = await launchBrowser(config)
  const context = await createContext(browser, { config, userId: 'QA-GD3-ATTENDANCE-MANAGER' })
  try {
    const page = await loginAs(context, 'QA-GD3-ATTENDANCE-MANAGER', config)
    const rows = []
    for (const date of ['2026-05-20', '2026-05-21']) {
      const input = { date, site: scope.siteName, department: scope.departmentName, allowEmpty: true }
      const sheet = await t2.readDailySheet(page, input, actionOptions)
      const readiness = await t2.readDailySheetReadiness(page, input, actionOptions)
      const openSheet = await t2.materialiseDailySheetFromT2(page, {
        date, site: scope.siteName, department: scope.departmentName,
      }, actionOptions)
      const approval = await t2.readApprovalStrip(page, {
        date, site: scope.siteName, department: scope.departmentName,
      }, actionOptions)
      const screenshot = await saveShot(page, `g93-case2-r3-t2-no-sheet-${date.slice(-2)}`)
      rows.push({ date, visibleRows: sheet.rows.length, sheetRows: sheet.rows.length,
        ready: readiness.ready, blockers: readiness.blockers.map((blocker) => ({
          kind: blocker.kind, day: blocker.day, hasResolver: Boolean(blocker.resolution?.href),
        })), signControlPresent: readiness.signControlPresent, signDisabled: readiness.signDisabled,
        signReason: readiness.signReason, openSheet, approvalStatus: approval.status,
        approvalPath: approval.path, screenshot })
    }
    const sql = sqlReadback('g93-case2-r3-t2-approval-structure', `
      SELECT json_build_object(
        'dailySheets',(SELECT COALESCE(json_agg(json_build_object('date',ds.sheet_date::text,'status',ds.status,
              'approvalState',ai.state,'actionCount',COALESCE((SELECT COUNT(*)::int FROM approval_action aa
                WHERE aa.subject_kind='daily_sheet' AND aa.subject_ref=ds.id),0)) ORDER BY ds.sheet_date),'[]'::json)
          FROM daily_sheet ds LEFT JOIN approval_instance ai ON ai.daily_sheet_id=ds.id
         WHERE ds.site_id='${scope.siteId}' AND ds.department_id='${scope.departmentId}'
           AND ds.sheet_date BETWEEN DATE '2026-05-20' AND DATE '2026-05-21'),
        'activeChains',(SELECT COALESCE(json_agg(json_build_object('scope',ac.scope_kind,'chain',ac.name_ar,
              'stations',(SELECT json_agg(json_build_object('sequence',st.sequence,'role',r.name_ar,
                'kind',st.station_kind,'required',st.required,'holdsSubject',st.holds_subject) ORDER BY st.sequence)
                FROM approval_station st JOIN role r ON r.id=st.role_id WHERE st.chain_id=ac.id))
            ORDER BY CASE ac.scope_kind WHEN 'department' THEN 1 WHEN 'site' THEN 2 ELSE 3 END),'[]'::json)
          FROM approval_chain ac
         WHERE ac.legal_entity_id='${scope.entityId}' AND ac.valid_from<=DATE '2026-05-20'
           AND (ac.valid_to IS NULL OR ac.valid_to>DATE '2026-05-20')
           AND ((ac.scope_kind='department' AND ac.scope_ref='${scope.departmentId}')
             OR (ac.scope_kind='site' AND ac.scope_ref='${scope.siteId}')
             OR (ac.scope_kind='client' AND ac.scope_ref=(SELECT s.client_id FROM site s WHERE s.id='${scope.siteId}'))))
      )::text
    `)
    const approvalStructure = JSON.parse(sql.result) as Record<string, unknown>
    const output = { case: 'G-93-2 read-only T-2 no_sheet blocker inspection', alias: 'N12', rows,
      approvalStructure: { ...approvalStructure, readbackPath: sql.path } }
    saveData('g93-case2-r3-t2-no-sheet', output)
    process.stdout.write(`${JSON.stringify(output, null, 2)}\n`)
  } finally {
    await closeContext(context)
    await browser.close()
  }
}

main().catch((error: unknown) => {
  console.error(`G-93 T-2 no_sheet blocker inspection stopped: ${error instanceof Error ? error.message : 'Unclassified harness failure.'}`)
  process.exitCode = 1
})
