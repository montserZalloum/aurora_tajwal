import { mkdirSync, writeFileSync } from 'node:fs'
import path from 'node:path'
import { loginAs } from '../auth.js'
import { closeContext, createContext, launchBrowser } from '../browser.js'
import type { E2EConfig } from '../config.js'
import { HarnessError } from '../errors.js'
import { readonlyQuery } from '../sql.js'
import * as r5 from './r5.js'

type Fixture = { jobNumber: string; contractId: string; patternId: string; patternCode: string; optionCount: string }

export async function runR5ExactPatternSmoke(config: E2EConfig): Promise<void> {
  if (config.expectedDb !== 'tajwal_qa_cemo_202607' || config.apiPort !== 3590 || config.appPort !== 4763) {
    throw new HarnessError('CONFIGURATION', 'R-5 exact-pattern smoke requires the guarded Cementra Other stack on ports 3590/4763.')
  }
  const fixtureRaw = readonlyQuery(`
    SELECT json_build_object(
      'jobNumber',p.master_job_number,
      'contractId',ec.id,
      'patternId',cycle_pattern.id,
      'patternCode',cycle_pattern.code,
      'optionCount',(SELECT count(*)::text FROM roster_pattern option_pattern
        WHERE option_pattern.code=cycle_pattern.code
          AND option_pattern.scope_site_id=cycle_pattern.scope_site_id
          AND option_pattern.scope_department_id=cycle_pattern.scope_department_id
          AND option_pattern.retired_at IS NULL)
    )::text
    FROM person p
    JOIN employment_contract ec ON ec.person_id=p.id
    JOIN roster_pattern cycle_pattern ON cycle_pattern.scope_site_id=ec.site_id
      AND cycle_pattern.scope_department_id=ec.department_id
    JOIN site s ON s.id=ec.site_id
    JOIN department d ON d.id=ec.department_id
    JOIN client c ON c.id=s.client_id
    WHERE p.name_ar='موظف سمنترا C02' AND p.archived_at IS NULL
      AND ec.is_primary IS TRUE AND ec.status='active' AND ec.effective_from=DATE '2026-07-01'
      AND c.name_ar='شركة سمنترا (Cementra)' AND s.name_ar='سمنترا — الأقسام الأخرى' AND d.name_ar='الراجحي-اقسام'
      AND cycle_pattern.code='CEMO-KK-DAY-2026-07' AND cycle_pattern.period_kind='cycle'
      AND cycle_pattern.period_start=DATE '2026-07-01' AND cycle_pattern.period_end >= DATE '2026-07-31'
      AND NOT EXISTS (SELECT 1 FROM pattern_assignment pa
        WHERE pa.employment_contract_id=ec.id AND pa.valid_from=DATE '2026-07-01')
    ORDER BY p.master_job_number,cycle_pattern.id
    LIMIT 1
  `, { name: 'r5-exact-pattern-fixture', config }).result.trim()
  if (!fixtureRaw) throw new HarnessError('CONFIGURATION', 'R-5 exact-pattern smoke needs the unassigned C02 primary contract and its continuous KK day pattern.')
  const fixture = JSON.parse(fixtureRaw) as Fixture
  if (Number(fixture.optionCount) !== 2) {
    throw new HarnessError('CONFIGURATION', `R-5 exact-pattern smoke needs two same-code options in CEMO scope; found ${fixture.optionCount}.`)
  }

  const browser = await launchBrowser(config)
  const context = await createContext(browser, { config, userId: 'U-140' })
  try {
    const page = await loginAs(context, 'U-140', config)
    const assigned = await r5.assign(page, {
      person: fixture.jobNumber,
      contract: fixture.contractId,
      validFrom: '2026-07-01',
      pattern: fixture.patternCode,
      patternId: fixture.patternId,
    }, { config, evidence: 'shot', evidenceKey: 'stage1-r5-exact-pattern-smoke' })
    if (assigned.status < 200 || assigned.status >= 300) {
      throw new Error(`R-5 exact-pattern assignment returned HTTP ${assigned.status}.`)
    }
    const readbackRaw = readonlyQuery(`
      SELECT json_build_object('assignmentCount',count(*)::text,
        'assignmentId',min(pa.id),'patternId',min(rp.id),'patternCode',min(rp.code),'periodKind',min(rp.period_kind),
        'validFrom',min(pa.valid_from)::text)
      FROM pattern_assignment pa
      JOIN roster_pattern rp ON rp.id=pa.roster_pattern_id
      WHERE pa.employment_contract_id='${fixture.contractId.replaceAll("'", "''")}'
        AND pa.valid_from=DATE '2026-07-01'
    `, { name: 'r5-exact-pattern-readback', config }).result.trim()
    const readback = JSON.parse(readbackRaw) as { assignmentCount: string; assignmentId: string; patternId: string; patternCode: string; periodKind: string; validFrom: string }
    if (Number(readback.assignmentCount) !== 1 || readback.patternId !== fixture.patternId
      || readback.patternCode !== fixture.patternCode || readback.periodKind !== 'cycle' || readback.validFrom !== '2026-07-01') {
      throw new HarnessError('DATABASE_GUARD', `R-5 did not persist the exact continuous pattern selected by ID: ${JSON.stringify(readback)}.`)
    }
    const evidence = {
      database: config.expectedDb,
      actor: 'U-140 / project manager roster owner',
      action: 'r5.assign with exact patternId while two visible patterns share one code',
      alias: 'C02 primary',
      duplicateOptionCount: Number(fixture.optionCount),
      selectedPattern: { code: readback.patternCode, id: readback.patternId, periodKind: readback.periodKind },
      assignmentId: readback.assignmentId,
      validFrom: readback.validFrom,
      status: assigned.status,
    }
    mkdirSync(path.join(config.runDir, 'data'), { recursive: true, mode: 0o700 })
    writeFileSync(path.join(config.runDir, 'data', 'action-smoke-r5-exact-pattern.json'), `${JSON.stringify(evidence, null, 2)}\n`, { mode: 0o600 })
    process.stdout.write(`PASS r5-exact-pattern duplicateOptions=${fixture.optionCount} selected=${readback.patternId} ${readback.periodKind}\n`)
  } finally {
    await closeContext(context)
    await browser.close()
  }
}
