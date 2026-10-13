import { mkdirSync, unlinkSync, writeFileSync } from 'node:fs'
import path from 'node:path'
import { authStatePath, loginAs } from '../../../../../../../tools/e2e/auth.js'
import { closeContext, createContext, launchBrowser } from '../../../../../../../tools/e2e/browser.js'
import { loadConfig } from '../../../../../../../tools/e2e/config.js'
import { executePsql } from '../../../../../../../tools/e2e/db.js'
import { HarnessError } from '../../../../../../../tools/e2e/errors.js'
import { r2 } from '../../../../../../../tools/e2e/actions/index.js'

const config = loadConfig()
if (config.expectedDb !== 'tajwal_qa_gx_b2') throw new HarnessError('CONFIGURATION', 'Derived B1 setup requires tajwal_qa_gx_b2.')
const site = 'الفوسفات — الشيدية'
const sourceDepartment = 'الفوسفات'
const targetDepartment = 'قسم QA مشتق GX-B2'
const cycleCode = 'B1'
const cycleName = 'B1 مشتق QA GX-B2'
const sourcePatternCode = 'B1-2026-07'
const patternCode = 'B1'
const rosterActor = 'U-140'
const runDir = config.runDir

const readScopeState = () => executePsql(config, [
  "BEGIN READ ONLY;",
  "SELECT",
  " (SELECT count(*) FROM roster_pattern rp JOIN site s ON s.id=rp.scope_site_id JOIN department d ON d.id=rp.scope_department_id",
  "   WHERE s.name_ar='الفوسفات — الشيدية' AND d.name_ar='الفوسفات' AND rp.code='B1-2026-07' AND rp.retired_at IS NULL),",
  " (SELECT count(*) FROM cycle_definition c JOIN site s ON s.id=c.scope_site_id JOIN department d ON d.id=c.scope_department_id",
  "   WHERE s.name_ar='الفوسفات — الشيدية' AND d.name_ar='قسم QA مشتق GX-B2' AND c.code='B1' AND c.retired_at IS NULL),",
  " (SELECT count(*) FROM roster_pattern rp JOIN site s ON s.id=rp.scope_site_id JOIN department d ON d.id=rp.scope_department_id",
  "   WHERE s.name_ar='الفوسفات — الشيدية' AND d.name_ar='قسم QA مشتق GX-B2' AND rp.code='B1' AND rp.retired_at IS NULL);",
  "ROLLBACK;",
].join('\n'), { applicationName: 'scopeux-derived-b1-readonly' })

const readPatternOracle = () => executePsql(config, [
  "BEGIN READ ONLY;",
  "SELECT d.name_ar, count(pd.date), coalesce(sum(pd.seconds),0),",
  " md5(string_agg(concat_ws(':', pd.date::text, pd.day_kind, pd.seconds::text, coalesce(st.name_ar,'REST'), pd.boundary_split::text, coalesce(pd.boundary_role,'')), '|' ORDER BY pd.date))",
  "FROM roster_pattern rp JOIN site s ON s.id=rp.scope_site_id JOIN department d ON d.id=rp.scope_department_id",
  "JOIN pattern_day pd ON pd.roster_pattern_id=rp.id LEFT JOIN shift_type st ON st.id=pd.shift_type_id",
  "WHERE s.name_ar='الفوسفات — الشيدية' AND ((d.name_ar='الفوسفات' AND rp.code='B1-2026-07') OR (d.name_ar='قسم QA مشتق GX-B2' AND rp.code='B1'))",
  "GROUP BY d.name_ar ORDER BY d.name_ar;",
  "ROLLBACK;",
].join('\n'), { applicationName: 'scopeux-derived-b1-day-readonly' })

const parseRows = (value: string) => value.split('\n').filter(Boolean).map(line => line.split('\t'))
const contexts: Array<{ user: string; context: Awaited<ReturnType<typeof createContext>> }> = []
const result: Record<string, unknown> = {
  case: 'derived department-scoped July B1 pattern',
  sourceScope: sourceDepartment,
  targetScope: targetDepartment,
  site,
  sourceCycle: {
    code: 'B1',
    cycleLengthDays: 14,
    boundaryDay: null,
    anchorDate: '2026-06-28',
    transitionRule: 'split_at_handover',
    sequence: [
      { shift: 'نصف مسائي', days: 1, nominalSeconds: 21600 },
      { shift: 'صباحي 12 ساعة', days: 6, nominalSeconds: 43200 },
      { shift: 'نصف صباحي', days: 1, nominalSeconds: 21600 },
      { shift: 'rest', days: 6, nominalSeconds: 0 },
    ],
  },
  pattern: { sourceCode: sourcePatternCode, derivedCode: patternCode, assignmentRequest: sourcePatternCode, from: '2026-07-01', to: '2026-07-31', periodKind: 'monthly_slice', crewOffset: 0 },
  roleBoundary: { qaHrCycleWriteRefusedHttpStatus: 403, cycleWriterRole: 'project_manager' },
  privacy: { rawIds: false, employeeNames: false, nationalIds: false },
}
let browser: Awaited<ReturnType<typeof launchBrowser>> | undefined
let stage = 'read-source-and-target-scopes'

try {
  let stateRows = parseRows(readScopeState())
  if (stateRows.length !== 1) throw new HarnessError('CONFIGURATION', 'Expected one read-only source/target scope-count row.')
  const [sourceCountRaw, cycleCountRaw, patternCountRaw] = stateRows[0]!
  const sourceCount = Number(sourceCountRaw)
  let cycleCount = Number(cycleCountRaw)
  let patternCount = Number(patternCountRaw)
  if (sourceCount !== 1 || cycleCount > 1 || patternCount > 1) {
    throw new HarnessError('CONFIGURATION', 'Source or target pattern scope is ambiguous; no duplicate was created.')
  }
  result.sourcePatternFound = sourceCount === 1
  result.existingTargetCycleReused = cycleCount === 1
  result.existingTargetPatternReused = patternCount === 1

  if (cycleCount === 0 || patternCount === 0) {
    browser = await launchBrowser(config)
    const context = await createContext(browser, { config, userId: rosterActor })
    contexts.push({ user: rosterActor, context })
    const hr = await loginAs(context, rosterActor, config)

    if (cycleCount === 0) {
      stage = 'R-2 create exact derived B1 cycle'
      const created = await r2.createCycle(hr, {
        code: cycleCode,
        name: cycleName,
        site,
        department: targetDepartment,
        lengthDays: 14,
        anchorDate: '2026-06-28',
        segments: [
          { shift: 'نصف مسائي', days: 1 },
          { shift: 'صباحي 12 ساعة', days: 6 },
          { shift: 'نصف صباحي', days: 1 },
          { shift: '', days: 6 },
        ],
      }, { config }) as { status?: number }
      const status = created.status ?? 0
      result.cycleCreateHttpStatus = status
      if (status < 200 || status >= 300) throw new HarnessError('UI_FEEDBACK_MISMATCH', 'R-2 did not confirm the derived cycle.')
      stateRows = parseRows(readScopeState())
      cycleCount = Number(stateRows[0]?.[1])
      patternCount = Number(stateRows[0]?.[2])
      if (cycleCount !== 1) throw new HarnessError('UI_FEEDBACK_MISMATCH', 'R-2 cycle read-back did not find one target cycle.')
    }

    if (patternCount === 0) {
      stage = 'R-2 generate source-backed July slice'
      const generated = await r2.generatePatterns(hr, {
        cycle: cycleName,
        from: '2026-07-01',
        to: '2026-07-31',
        periodKind: 'monthly_slice',
        patternCode: 'B1',
      }, { config }) as { status?: number }
      const status = generated.status ?? 0
      result.patternGenerateHttpStatus = status
      if (status < 200 || status >= 300) throw new HarnessError('UI_FEEDBACK_MISMATCH', 'R-2 did not confirm generation of the derived July pattern.')
    }
  }

  stage = 'read-only compare source and derived pattern days'
  stateRows = parseRows(readScopeState())
  if (stateRows.length !== 1 || Number(stateRows[0]?.[0]) !== 1 || Number(stateRows[0]?.[1]) !== 1 || Number(stateRows[0]?.[2]) !== 1) {
    throw new HarnessError('UI_FEEDBACK_MISMATCH', 'Read-only verification did not find exactly one source pattern, target cycle, and target July pattern.')
  }
  const oracleRows = parseRows(readPatternOracle())
  const source = oracleRows.find(row => row[0] === sourceDepartment)
  const derived = oracleRows.find(row => row[0] === targetDepartment)
  if (!source || !derived || source[1] !== derived[1] || source[2] !== derived[2] || source[3] !== derived[3]) {
    result.patternDaysMatchSource = false
    throw new HarnessError('UI_FEEDBACK_MISMATCH', 'The target July pattern does not match the source B1 days, hours, and day digest.')
  }
  result.patternDaysMatchSource = true
  result.patternReadback = {
    days: Number(derived[1]),
    totalSeconds: Number(derived[2]),
    sourceAndDerivedDayDigestEqual: true,
  }
  result.status = 'ready-for-R5'
} catch (error) {
  result.status = 'partial'
  result.lastStep = stage
  result.errorKind = error instanceof HarnessError ? error.kind : error instanceof Error ? error.name : 'unknown'
  throw error
} finally {
  const output = path.join(runDir, 'data/scopeux-derived-b1.json')
  mkdirSync(path.dirname(output), { recursive: true, mode: 0o700 })
  writeFileSync(output, JSON.stringify(result, null, 2) + '\n', { mode: 0o600 })
  for (const item of contexts.reverse()) {
    await closeContext(item.context).catch(() => undefined)
    try { unlinkSync(authStatePath(item.user, config)) } catch { /* no persisted session */ }
  }
  await browser?.close()
}

process.stdout.write('Derived B1 setup ' + String(result.status) + ' at ' + String(result.lastStep ?? 'readback-complete') + '; no private identifiers were written.\n')
