import type { PunchEventRow, ResolveResult } from '@tajwal/contracts'
import type pg from 'pg'
import { createIdentityResolver } from '../../kernel/identity/index.js'
import { appPool } from '../../platform/db/pool.js'
import { currentTx, inTransaction } from '../../platform/db/tx.js'
import type { Resolution, ResolutionService } from './index.js'

type Queryable = Pick<pg.Pool, 'query'>

/** The request's transaction when one is already open (AD-7, `tx.ts`), the app pool
 *  otherwise — the same pattern `kernel/rules/resolver.ts` uses. Every read and write below
 *  goes through this rather than `appPool()` directly, so `resolve()` joins the ambient
 *  transaction PD-167's `import.service.ts` wiring opens instead of reading/writing on a
 *  second connection that cannot see the still-uncommitted batch. */
function queryable(): Queryable {
  return currentTx() ?? appPool()
}

/**
 * §2.4 — identity resolution on the ENTRY DAY, delegated to the phase-1 kernel resolver.
 *
 * `resolution-entry-date.spec.ts`'s own header says re-proving the five-clause candidate
 * predicate here would prove the algorithm a second time and the WIRING never — so this class
 * is a thin adapter: look up the punch's site (a `PunchEventRow` carries no site of its own),
 * inject `pendingInPunch: async () => on` so the kernel always judges validity on the day the
 * CALLER named (never on `punched_at`), and map `ResolveResult` onto phase 3's `Resolution`.
 *
 * §2.3's two amendments sit on top, because `c9-foreign-contractors.spec.ts` — this lane's
 * own service, even though the file is not on this lane's green list — exercises them: a
 * badge nobody claims but carrying a recognised department string (INV-8 evidence, never a
 * verdict) is `foreign_candidate`, never `quarantined`; a badge that DOES resolve is ALWAYS
 * `resolved` and additionally carries `department_string_mismatch` when the client's own
 * department text disagrees with the resolved person's live contract department.
 *
 * PD-167: this method is PER PUNCH and writes nothing that `CleaningEngine` or
 * `PairingService` call — it persists its own four-column verdict onto `punch_event` (the
 * six-column UPDATE grant, 0300:236-239) so the pipeline stage that calls it has an effect,
 * but no spec in this lane asserts the write directly. Who calls `resolve()` per punch, in
 * what order, before `clean()`/`pair()` run is P3-T05's `import.service.ts` to wire — see
 * this lane's final report.
 */
export class PgResolutionService implements ResolutionService {
  async resolve(event: PunchEventRow, on: string): Promise<Resolution> {
    return inTransaction(async () => {
      const siteId = await siteIdForDevice(event.device_serial)
      if (siteId === null) {
        const resolution: Resolution = {
          person_id: null,
          resolution_status: 'quarantined',
          resolution_reason: 'no_device',
          entry_date_provisional: on,
        }
        await persistVerdict(event, resolution)
        return resolution
      }

      const resolver = createIdentityResolver({ pendingInPunch: async () => on })
      const result: ResolveResult = await resolver.resolve(
        event.device_serial,
        siteId,
        event.raw_badge,
        event.punched_at,
      )

      const resolution = await toResolution(result, event, on)
      await persistVerdict(event, resolution)
      return resolution
    })
  }
}

async function siteIdForDevice(deviceSerial: string): Promise<string | null> {
  const { rows } = await queryable().query<{ site_id: string }>(
    'SELECT site_id FROM device WHERE serial = $1',
    [deviceSerial],
  )
  return rows[0]?.site_id ?? null
}

/**
 * INV-8: a client department string is EVIDENCE, never a verdict — and §2.3 scopes BOTH of
 * its amendments (unknown-but-recognised -> `foreign_candidate`, resolved-but-disagreeing ->
 * `department_string_mismatch`) to the FILO CLIENT-DEVICE path alone: "the client-department
 * string ... is evidence" sits inside §2.3's own paragraph, and §2.4 (BioTime) states no such
 * rule. Both landed parsers write SOMETHING into `foreign_evidence.department` on every row —
 * FILO because §2.3 says so, but BioTime's export section header ALSO carries a `Department`
 * column the parser copies onto every punch (`biotime-export.parser.ts:375`) — so reading the
 * key alone, source-blind, would fire the rule on every resolved BioTime punch: a detector
 * with a 100% hit rate carries no information (`index.ts:83-101`).
 *
 * `data_source: 'filo'` is the literal FILO's importer stamps on every synthesised punch
 * (`filo-xls.parser.ts`'s own contract, above); it is unrelated to BioTime's own `Data
 * Source` COLUMN, which lands in the SAME-NAMED `punch_event.data_source` for a BioTime
 * punch but never holds the string `'filo'`. Gating on it is therefore a safe, source-true
 * discriminator — not a guess at a shared value.
 */
function isFiloEvidence(event: PunchEventRow): boolean {
  return event.data_source === 'filo'
}

/** `foreign_evidence` is the parser's `source_evidence` (BioTime's section header, FILO's
 *  `{department_code, department, name}`) — the one field this file reads a plain string out
 *  of, and never writes. Read only once §2.3 scoping (above) says the string is this
 *  punch's client claim to weigh at all. */
function departmentStringOf(evidence: Record<string, unknown> | null): string | null {
  if (evidence === null) return null
  const value = evidence['department']
  return typeof value === 'string' && value.length > 0 ? value : null
}

/** The resolved person's own live department text on `on` (their primary contract wins when
 *  more than one covers the date) — compared against the client's own string, never the
 *  other way round. `null` when the person has no contract covering the date, which counts
 *  as a disagreement: nothing to agree with is not the same as agreement. */
async function contractDepartmentNameAr(personId: string, on: string): Promise<string | null> {
  const { rows } = await queryable().query<{ name_ar: string | null }>(
    `SELECT (${contractDepartmentNameArSql('$1', '$2::date')}) AS name_ar`,
    [personId, on],
  )
  return rows[0]?.name_ar ?? null
}

/**
 * `contractDepartmentNameAr` as a scalar SQL subquery over two SQL expressions — the ONE
 * comparison `department_string_mismatch` is raised on, shared with the hourly re-check
 * (`queues/rechecks/department-string-mismatch.ts`) so a re-evaluation reads exactly the
 * department the raiser read. NULL when no contract covers the date.
 */
export function contractDepartmentNameArSql(personIdSql: string, onDateSql: string): string {
  return `SELECT d.name_ar
       FROM employment_contract ec
       JOIN department d ON d.id = ec.department_id
      WHERE ec.person_id = ${personIdSql}
        AND ec.effective_from <= ${onDateSql}
        AND (ec.effective_to IS NULL OR ${onDateSql} < ec.effective_to)
      ORDER BY ec.is_primary DESC, ec.effective_from DESC
      LIMIT 1`
}

async function toResolution(
  result: ResolveResult,
  event: PunchEventRow,
  on: string,
): Promise<Resolution> {
  if (result.status === 'resolved') {
    const clientDept = isFiloEvidence(event) ? departmentStringOf(event.foreign_evidence) : null
    let mismatched = false
    if (clientDept !== null) {
      const ourDept = await contractDepartmentNameAr(result.person_id, on)
      mismatched = ourDept === null || ourDept !== clientDept
    }
    return {
      person_id: result.person_id,
      resolution_status: 'resolved',
      resolution_reason: mismatched ? 'department_string_mismatch' : 'matched_identifier',
      entry_date_provisional: on,
    }
  }

  if (result.status === 'unknown_badge') {
    const clientDept = isFiloEvidence(event) ? departmentStringOf(event.foreign_evidence) : null
    if (clientDept !== null) {
      // §2.3 amends §2.4's generic "none -> quarantine(unknown_badge)": a badge nobody
      // claims but carrying a recognised other-contractor department string is a
      // foreign_candidate, never a quarantine — a human decides, the punch is never dropped.
      return {
        person_id: null,
        resolution_status: 'foreign_candidate',
        resolution_reason: null,
        entry_date_provisional: on,
      }
    }
    return {
      person_id: null,
      resolution_status: 'quarantined',
      resolution_reason: 'unknown_badge',
      entry_date_provisional: on,
    }
  }

  // 'ambiguous_badge' — many candidates. Quarantine rather than pick one; mint nobody.
  return {
    person_id: null,
    resolution_status: 'quarantined',
    resolution_reason: 'ambiguous_badge',
    entry_date_provisional: on,
  }
}

/** The six-column UPDATE grant (0300:236-239) minus `cleaning_state` (CleaningEngine's) and
 *  `foreign_evidence` (written once, at ingest, never touched by resolution). */
async function persistVerdict(event: PunchEventRow, resolution: Resolution): Promise<void> {
  await queryable().query(
    `UPDATE punch_event
        SET person_id = $3,
            resolution_status = $4,
            resolution_reason = $5,
            entry_date_provisional = $6::date
      WHERE id = $1 AND punched_at = $2::timestamptz`,
    [
      event.id,
      event.punched_at,
      resolution.person_id,
      resolution.resolution_status,
      resolution.resolution_reason,
      resolution.entry_date_provisional,
    ],
  )
}
