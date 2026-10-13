import { createHash } from 'node:crypto'
import { existsSync, mkdirSync, unlinkSync, writeFileSync } from 'node:fs'
import path from 'node:path'
import { closeContext, createContext, launchBrowser } from '../browser.js'
import { authStatePath, loginAs } from '../auth.js'
import { loadConfig } from '../config.js'
import { HarnessError, ProductError } from '../errors.js'
import { readonlyQuery } from '../sql.js'
import { a14, c1, t2 } from './index.js'

const CLIENT = 'شركة مناجم الفوسفات الأردنية'
const SITE = 'الفوسفات — الشيدية'
const DEPARTMENT = 'قسم QA مشتق GX-B2'
const CLIENT_REP = 'gx-a-u171a3'
const JULY_02 = '2026-07-02'
const JULY_06 = '2026-07-06'

function digest(value: string): string {
  return createHash('sha256').update(value).digest('hex').slice(0, 16)
}

/** Read-only action smoke for the completed, empty-department qb2 business fixture. */
export async function runGxB2ChainReadbackSmoke(): Promise<void> {
  const config = loadConfig()
  if (config.expectedDb !== 'tajwal_qa_gx_b2') {
    throw new HarnessError('CONFIGURATION', 'The GX-B2 chain readback smoke requires the guarded tajwal_qa_gx_b2 database.')
  }
  const fixtureRaw = readonlyQuery(`
    SELECT json_build_object(
      'departments', count(DISTINCT d.id),
      'activeContracts', count(DISTINCT ec.id) FILTER (WHERE ec.id IS NOT NULL AND ec.effective_from <= DATE '2026-07-31' AND (ec.effective_to IS NULL OR ec.effective_to >= DATE '2026-07-01')),
      'attendanceRecords', count(DISTINCT ar.id)
    )::text
    FROM site s JOIN client c ON c.id=s.client_id
    LEFT JOIN department d ON d.site_id=s.id AND d.name_ar='${DEPARTMENT}'
    LEFT JOIN employment_contract ec ON ec.department_id=d.id
    LEFT JOIN attendance_record ar ON ar.department_id=d.id AND ar.entry_date BETWEEN DATE '2026-07-01' AND DATE '2026-07-31'
    WHERE c.name_ar='${CLIENT}' AND s.name_ar='${SITE}'
  `, { name: 'gx-b2-chain-readback-fixture', config }).result.trim()
  const fixture = JSON.parse(fixtureRaw) as { departments: number; activeContracts: number; attendanceRecords: number }
  if (fixture.departments !== 1 || fixture.activeContracts !== 0 || fixture.attendanceRecords !== 0) {
    throw new HarnessError('CONFIGURATION', 'The guarded GX-B2 derived department is absent or no longer empty.')
  }

  const browser = await launchBrowser(config)
  const contexts: Array<{ user: string; context: Awaited<ReturnType<typeof createContext>> }> = []
  const openAs = async (user: string, realm: 'staff' | 'external' = 'staff') => {
    const context = await createContext(browser, { config, userId: user })
    contexts.push({ user, context })
    return loginAs(context, user, config, realm)
  }
  const outputPath = path.join(config.runDir, 'data/gx-b2-chain-readback-smoke.json')
  mkdirSync(path.dirname(outputPath), { recursive: true, mode: 0o700 })

  try {
    const ownerPage = await openAs('U-140')
    const missingReason = await a14.probeForkWithoutReason(ownerPage, {
      client: CLIENT, sourceValidFrom: '2026-07-05', valid_from: '2027-01-01',
    }, { config, evidence: 'shot', evidenceKey: 'gx-b2-smoke-a14-missing-reason' })
    if (!missingReason.uiSaveDisabled || missingReason.directStatus !== 422 || missingReason.directCode !== 'ValidationFailed' || !missingReason.directField.includes('reason')) {
      throw new ProductError('UI_FEEDBACK_MISMATCH', 'A-14 did not refuse the missing-reason fork in both UI and API.')
    }
    if (missingReason.dialogScreenshot !== 'screenshots/gx-b2-smoke-a14-missing-reason-dialog.png'
      || !existsSync(path.join(config.runDir, missingReason.dialogScreenshot))) {
      throw new HarnessError('EVIDENCE', 'A-14 did not save the missing-reason dialog checkpoint before cancelling.')
    }

    const preparerPage = await openAs('U-121')
    const readiness = await t2.readDailySheetReadiness(preparerPage, {
      date: JULY_06, site: SITE, department: DEPARTMENT, allowEmpty: true,
    }, { config, evidence: 'shot', evidenceKey: 'gx-b2-smoke-t2-empty-readiness' })
    if (!readiness.ready || readiness.blockers.length !== 0 || readiness.panelBlockerCount !== 0) {
      throw new ProductError('UI_FEEDBACK_MISMATCH', 'T-2 did not read the empty July 6 sheet as ready with zero blockers.')
    }

    const password = process.env.INVITED_USER_PASSWORD ?? ''
    if (password.length < 12) throw new HarnessError('CONFIGURATION', 'The invited representative password is missing from the private QA environment.')
    const priorPassword = process.env.SEED_DEFAULT_PASSWORD
    process.env.SEED_DEFAULT_PASSWORD = password
    let clientPage
    try { clientPage = await openAs(CLIENT_REP, 'external') }
    finally { if (priorPassword === undefined) delete process.env.SEED_DEFAULT_PASSWORD; else process.env.SEED_DEFAULT_PASSWORD = priorPassword }

    const daily = await c1.readClientSheets(clientPage, { date: JULY_02, department: DEPARTMENT }, { config, evidence: 'shot', evidenceKey: 'gx-b2-smoke-c1-completed-daily' })
    const dateLabel = '02/07/2026'
    const dailyRow = daily.rows.find(row => row.text.includes(dateLabel))
    if (!dailyRow || !dailyRow.text.includes('مكتمل') || dailyRow.hasApprove || dailyRow.hasReject) {
      throw new ProductError('UI_FEEDBACK_MISMATCH', 'C-1 daily view does not show the completed July 2 sheet without decision controls.')
    }
    const inPlace = await c1.assertCompletedInPlace(clientPage, { date: JULY_02, department: DEPARTMENT }, {
      config, evidence: 'shot', evidenceKey: 'gx-b2-smoke-c1-completed-same-document',
    })
    const dailyCapturedAt = new Date().toISOString()
    const monthly = await c1.readClientSheets(clientPage, { month: '2026-07', department: DEPARTMENT }, { config, evidence: 'shot', evidenceKey: 'gx-b2-smoke-c2-completed-monthly' })
    const monthlyCapturedAt = new Date().toISOString()
    const monthlyRow = monthly.rows.find(row => row.text.includes(dateLabel))
    if (!monthlyRow || !monthlyRow.text.includes('مكتمل') || monthlyRow.hasApprove || monthlyRow.hasReject || monthlyRow.key !== dailyRow.key) {
      throw new ProductError('UI_FEEDBACK_MISMATCH', 'C-2 monthly view does not show the same completed July 2 sheet without decision controls.')
    }

    const result = {
      database: config.expectedDb,
      fixture,
      a14: { uiSaveDisabled: missingReason.uiSaveDisabled, directStatus: missingReason.directStatus, directCode: missingReason.directCode, reasonField: missingReason.directField, dialogScreenshot: missingReason.dialogScreenshot },
      t2: { date: JULY_06, ready: readiness.ready, blockers: readiness.blockers.length, panelBlockers: readiness.panelBlockerCount },
      c1: { capturedAt: dailyCapturedAt, count: daily.count, completed: true, hasApprove: dailyRow.hasApprove, hasReject: dailyRow.hasReject, sheetKey: `sha256:${digest(dailyRow.key)}` },
      c1SameDocument: { capturedAt: inPlace.capturedAt, sameDocument: inPlace.sameDocument, approveControls: inPlace.approveControlCount, rejectControls: inPlace.rejectControlCount },
      c2: { capturedAt: monthlyCapturedAt, count: monthly.count, completed: true, hasApprove: monthlyRow.hasApprove, hasReject: monthlyRow.hasReject, sheetKey: `sha256:${digest(monthlyRow.key)}` },
    }
    writeFileSync(outputPath, `${JSON.stringify(result, null, 2)}\n`, { mode: 0o600 })
    process.stdout.write(`PASS gx-b2-chain-readback ${JSON.stringify(result)}\n`)
  } finally {
    for (const item of contexts.reverse()) {
      await closeContext(item.context).catch(() => undefined)
      try { unlinkSync(authStatePath(item.user, config)) } catch { /* no auth state was written */ }
    }
    await browser.close()
  }
}
