import { DUPLICATE_CANDIDATES, UNRESOLVED_BADGES } from '@tajwal/seed-data'
import { appPool } from '../../../src/platform/db/pool.js'
import { decimal, mergeCandidateId, personId, siteId, sightingId } from './keys.js'

/**
 * Steps 6 and 7 of the phase-1 seed: `merge_candidate` and `unresolved_badge_sighting`
 * — the two queues phase 1's screens open on (E-5 and E-4), both of which are written
 * by a later phase's detector and have to contain something real before then.
 *
 * **A `matchedOn` that is a NAME is DROPPED, not translated.** `merge_candidate`'s
 * `matched_on` is closed at the schema to `{national_id, passport_no, birth_date_phone,
 * identifier_value}` (0103), and `name` is deliberately absent: سامي العموش appears
 * twice with the identical name string and two different national ids, they are two
 * men, and a scanner that scored on name similarity would propose merging them. The
 * DATABASE refuses to record the reason — not the service, not the UI — so a name-based
 * signal here is discarded rather than mapped onto its nearest neighbour, and a
 * candidate left with no evidence at all is not seeded at all (INV-8, case A5). Name
 * similarity may be computed for DISPLAY and may never enter `matched_on` or `score`.
 *
 * That is also why the count this seed writes may be LOWER than
 * `DUPLICATE_CANDIDATES.length` and may never be higher: a seed that invents a
 * candidate invents work for E-5.
 */

/** The prototype's evidence labels onto `matched_on`'s closed set. */
const MATCHED_ON: Record<string, string> = {
  'الرقم الوطني': 'national_id',
  'رقم الجواز': 'passport_no',
  // The schema names the pair rather than either alone: a birth date is weak evidence
  // by itself and a phone number is weaker, and the corpus's scorer only ever used them
  // alongside something else. Both prototype labels land on the same signal.
  'تاريخ الميلاد': 'birth_date_phone',
  'رقم الهاتف': 'birth_date_phone',
}

/**
 * Labels that are a NAME. Listed rather than detected, so a new one added to the
 * prototype throws below instead of being silently mapped onto a real signal.
 */
const NAME_SIGNALS = new Set(['الاسم', 'تشابه الاسم', 'الاسم الكامل', 'اسم الأب'])

const CANDIDATE_STATUS: Record<string, string> = {
  'بانتظار المراجعة': 'pending',
  'مرشّح ضعيف': 'weak',
  'مؤكَّد': 'confirmed',
}

function evidenceOf(matchedOn: readonly string[]): string[] {
  const signals: string[] = []
  for (const label of matchedOn) {
    if (NAME_SIGNALS.has(label)) continue
    const signal = MATCHED_ON[label]
    if (!signal) {
      throw new Error(`seed-data DUPLICATE_CANDIDATES: unmapped match signal ${label}`)
    }
    if (!signals.includes(signal)) signals.push(signal)
  }
  return signals
}

export async function loadMergeCandidates(): Promise<void> {
  const pool = appPool()
  for (const candidate of DUPLICATE_CANDIDATES) {
    const status = CANDIDATE_STATUS[candidate.status]
    if (!status) {
      throw new Error(`seed-data DUPLICATE_CANDIDATES: unmapped status ${candidate.status}`)
    }

    const matchedOn = evidenceOf(candidate.matchedOn)
    // No evidence the schema accepts is no candidate: `matched_on` must be non-empty
    // (`merge_candidate_matched_on_is_evidence`), and a candidate with nothing behind it
    // is a proposal a human cannot review.
    if (matchedOn.length === 0) continue

    await pool.query(
      `INSERT INTO merge_candidate (id, person_a_id, person_b_id, score, matched_on, status)
       VALUES ($1, $2, $3, $4::numeric, $5::text[], $6)
       ON CONFLICT DO NOTHING`,
      [
        mergeCandidateId(candidate.id),
        personId(candidate.a.jobNo),
        personId(candidate.b.jobNo),
        decimal(candidate.score, 2),
        matchedOn,
        status,
      ],
    )
  }
}

/**
 * E-4's five, all `open`. Phase 3's importer writes these from quarantined punches;
 * phase 1 owns the table and the screen that maps them, and a screen with nothing to
 * open on is a screen nobody can demonstrate. A sighting the seed already RESOLVED
 * would be one nobody has to map — and §7-13 is that a badge is never turned into a
 * person by a machine.
 */
export async function loadBadgeSightings(): Promise<void> {
  const pool = appPool()
  for (const sighting of UNRESOLVED_BADGES) {
    await pool.query(
      `INSERT INTO unresolved_badge_sighting
         (id, raw_badge, device_serial, site_id, first_seen_at, last_seen_at, punch_count,
          status)
       VALUES ($1, $2, $3, $4, $5::timestamptz, $6::timestamptz, $7, 'open')
       ON CONFLICT DO NOTHING`,
      [
        sightingId(sighting.badge, sighting.device),
        sighting.badge,
        sighting.device,
        siteId(sighting.site),
        sighting.firstSeen,
        sighting.lastSeen,
        sighting.punches,
      ],
    )
  }
}
