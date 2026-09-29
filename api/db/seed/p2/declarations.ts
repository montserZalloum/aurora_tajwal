import { CLIENTS } from '@tajwal/seed-data'
import { appPool } from '../../../src/platform/db/pool.js'
import { commercialContractId, departmentId } from '../p1/keys.js'
import { departmentCode } from '../p1/org.js'
import { SEED_ACTOR, authoredPatternId, declarationId } from './keys.js'

/**
 * `client_roster_declaration` — the Maint-style D/N/OFF calendar plus `"12*2"` for one
 * Cementra department (BR-24, FR-ROS-8, spec §6): «24 declared on 12×2 against 39 employed».
 *
 * THE GAP IS THE POINT, NOT AN ERROR. The 24 declared here is written verbatim — it is a
 * COVERAGE COMMITMENT the client stated, not a number this loader derives from the actual
 * seeded workforce, and the seeded Cementra department's actual employed headcount (whatever
 * `pattern_assignment` and `employment_contract` happen to hold for it — a synthetic
 * population, not the corpus's own 39 people) is never made to agree with it. `roster-
 * variance.ts`/R-10 is what compares the two later; this loader's only job is to record what
 * the client said, which is what `raw_source` keeps verbatim.
 *
 * `12X2` is the stable code for duty `12*2` and MAPS to `mapped_pattern_id`.
 * `N` (there is no Cementra night-shift pattern in this seed at all — `CEM-D8-A` is
 * the site's only authored pattern) is left UNMAPPED on purpose,
 * so R-9's "unmapped codes listed before writing" preview has something to show. Mapping
 * `12X2` to `CEM-D8-A` is itself BR-24's own point made concrete: the client's declared
 * 12-hour coverage commitment corresponds, in what this system actually employs people
 * against, to the ordinary 8-hour Cementra pattern — the same gap the corpus describes
 * (24 on 12×2 declared, all of them monthly 8 h + OT employed).
 */

const CEMENTRA_CLIENT_ID = 'CL-01'
const CEMENTRA_SITE = 'CEM'
const CEMENTRA_DEPT_INDEX = 0
const DECLARATION_PERIOD = '2026-08' // SEED_PERIOD (`آب 2026`), packages/seed-data/src/core.ts
const IMPORTED_AT = '2026-08-01T00:00:00Z' // fixed, never `now()` — idempotent means IDENTICAL

type DeclarationSpec = {
  code: string
  /** Preserve the deterministic id of the formerly seeded invalid code on re-seed. */
  legacyIdCode?: string
  dutyString: string | null
  headcount: number
  /** `null` = deliberately unmapped (R-9's own preview needs at least one). */
  mappedPatternCode: string | null
  raw: Record<string, unknown>
}

const DECLARATIONS: readonly DeclarationSpec[] = [
  {
    code: 'D',
    dutyString: null,
    headcount: 15,
    mappedPatternCode: 'CEM-D8-A',
    raw: { department: 'الإنتاج', code: 'D', period: 'آب 2026', headcount: 15, source: 'كشف العميل — سمنترا' },
  },
  {
    code: 'N',
    dutyString: null,
    headcount: 8,
    mappedPatternCode: null,
    raw: { department: 'الإنتاج', code: 'N', period: 'آب 2026', headcount: 8, source: 'كشف العميل — سمنترا' },
  },
  {
    code: 'OFF',
    dutyString: null,
    headcount: 6,
    mappedPatternCode: null,
    raw: { department: 'الإنتاج', code: 'OFF', period: 'آب 2026', headcount: 6, source: 'كشف العميل — سمنترا' },
  },
  {
    code: '12X2',
    legacyIdCode: '12*2',
    dutyString: '12*2',
    headcount: 24,
    mappedPatternCode: 'CEM-D8-A',
    raw: {
      department: 'الإنتاج',
      code: '12X2',
      duty: '12*2',
      period: 'آب 2026',
      headcount: 24,
      note: 'BR-24 — 24 مصرَّح على 12×2، تشغيل مقابل 39 موظَّف فعلياً',
      source: 'كشف العميل — سمنترا',
    },
  },
]

export async function loadDeclarations(): Promise<void> {
  const client = CLIENTS.find((candidate) => candidate.id === CEMENTRA_CLIENT_ID)
  if (!client) throw new Error(`seed-data CLIENTS: unknown client ${CEMENTRA_CLIENT_ID}`)

  const contractId = commercialContractId(client.contractNo)
  const deptCode = departmentCode(CEMENTRA_SITE, CEMENTRA_DEPT_INDEX)
  const deptRowId = departmentId(CEMENTRA_SITE, deptCode)

  for (const spec of DECLARATIONS) {
    const mappedPatternId = spec.mappedPatternCode
      ? authoredPatternId(CEMENTRA_SITE, deptCode, spec.mappedPatternCode, '2026-01-01')
      : null

    const rowId = declarationId(contractId, deptCode, DECLARATION_PERIOD, spec.legacyIdCode ?? spec.code)
    if (spec.legacyIdCode) {
      // Re-seeding upgrades the old demo row in place, preserving its mapping and id.
      await appPool().query(
        `UPDATE client_roster_declaration
            SET declared_shift_code = $2, raw_source = $3::jsonb
          WHERE id = $1 AND declared_shift_code = $4 AND duty_string = $5
            AND import_batch_ref = 'SEED-DECL-2026-08'`,
        [rowId, spec.code, JSON.stringify(spec.raw), spec.legacyIdCode, spec.dutyString],
      )
    }

    await appPool().query(
      `INSERT INTO client_roster_declaration
         (id, legal_entity_id, commercial_contract_id, department_id, period,
          declared_shift_code, duty_string, declared_headcount, raw_source, mapped_pattern_id,
          import_batch_ref, imported_at, imported_by)
       VALUES ($1, default_legal_entity_id(), $2, $3, $4, $5, $6, $7, $8::jsonb, $9, $10,
               $11::timestamptz, $12)
       ON CONFLICT (id) DO NOTHING`,
      [
        rowId,
        contractId,
        deptRowId,
        DECLARATION_PERIOD,
        spec.code,
        spec.dutyString,
        spec.headcount,
        JSON.stringify(spec.raw),
        mappedPatternId,
        'SEED-DECL-2026-08',
        IMPORTED_AT,
        SEED_ACTOR,
      ],
    )
  }
}
