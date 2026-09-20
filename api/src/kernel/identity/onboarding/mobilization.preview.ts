import { createHash } from 'node:crypto'
import {
  MOBILIZATION_INVALID_REASONS,
  MOBILIZATION_OUTCOMES,
  type AttendanceType,
  type MobilizationInvalidReason,
  type MobilizationOutcome,
  type MobilizationPreviewCounts,
  type MobilizationRow,
  type MobilizationRowPreview,
} from '@tajwal/contracts'
import type { BusinessDate } from '../../../platform/time.js'
import type { PopulationPerson } from './mobilization.repository.js'

/**
 * The decision half of E-8: which of the four outcomes each row of «كشف المباشرات» lands
 * in, and the hash of that answer (P1-T10b, spec §2.4, PD-41, INV-8, case A6).
 *
 * Everything here is a PURE FUNCTION over a population snapshot the caller has already
 * read. That is the point of the file: a preview creates nobody, and a module with no
 * `Tx` in scope cannot create anybody by accident. `mobilization.service.ts` reads the
 * snapshot, calls `decideRows`, and writes only `mobilization_batch` and
 * `mobilization_row`.
 *
 * ## What decides a row
 *
 * An ID, and never a name. `MOBILIZATION_MATCH_KEYS` has two members and no `name`
 * (INV-8): سامي العموش is one name string and two men (A5), and four of A6's 456 rows are
 * one man under two spellings. A name decides nothing in either direction.
 *
 * The name is used once, in `namesAgree`, and only to REFUSE a verdict the server would
 * otherwise reach — PD-41's third limb. An id that matches a live person whose name is
 * spelled differently is `duplicate_candidate`, not `matched_existing`: the machine cannot
 * tell a mistyped id from a second file, so it presents the pair and stops. Escalating to
 * a person is the opposite of deciding, which is why this does not violate INV-8 and why
 * the name never reaches `matched_on` or a score.
 *
 * ## What the hash covers
 *
 * The DECISIONS, keyed on the operator's own row numbers, plus the batch's posting and the
 * date the window was measured from — nothing else. Not the rates, not the names, not the
 * notes: none of those can change once the rows are written, and a hash over values that
 * cannot move would only add ways for a re-read to disagree with itself. What CAN move is
 * the population, and every way it moves shows up as a changed outcome, a changed
 * `person_id` or a changed `candidate_person_id`. That is exactly the set below.
 */

/** The order `invalid_reasons` is emitted in, so one refused row hashes the same twice. */
const INVALID_REASON_ORDER: readonly MobilizationInvalidReason[] = MOBILIZATION_INVALID_REASONS

/**
 * Arabic marks that are invisible in a name and carry no distinction a clerk intended:
 * the harakat, the superscript alef, the Quranic annotation marks, and the tatweel that a
 * form field inserts when text is justified.
 *
 * Deliberately NOT normalised away: أ / ا / إ, ة / ه, ي / ى. Those are genuine spelling
 * choices, and folding them together would let the server call «سمية» and «سميه» the same
 * man — a verdict reached on orthography, which is the whole of what INV-8 forbids. Every
 * difference this function keeps sends the row to a human, and that is the safe direction:
 * a `duplicate_candidate` costs somebody two minutes, a wrong `matched_existing` grows a
 * contract on another man's file.
 */
const ARABIC_MARKS = /[\u0610-\u061A\u064B-\u065F\u0670\u06D6-\u06ED\u0640]/g

/** Anything that reads as a space, including the zero-widths a paste from Excel carries. */
const SPACE_RUN = /[\s\u00A0\u200B-\u200F\u2060\uFEFF]+/g

/** The comparison PD-41's third limb turns on. Never a similarity score — an equality. */
export function normalizeName(name: string): string {
  return name.normalize('NFC').replace(ARABIC_MARKS, '').replace(SPACE_RUN, ' ').trim()
}

/**
 * «Does the name AGREE?» — the question that separates `matched_existing` from
 * `duplicate_candidate` once an id has already matched. Equality after the invisible
 * marks are stripped, and nothing looser: a threshold is a score, and a score on a name is
 * the failure A5 and A6 are the two halves of.
 */
export function namesAgree(sheetName: string, personName: string): boolean {
  return normalizeName(sheetName) === normalizeName(personName)
}

/**
 * What the sheet is previewed against, read once by the service. Two maps rather than a
 * list because A6 is 456 rows: a scan per row over the population is the shape that turns
 * a preview into something an operator abandons.
 */
export type PopulationSnapshot = {
  /** By `person.national_id`. A live holder wins over an archived one (see `indexBy`). */
  byNationalId: ReadonlyMap<string, PopulationPerson>
  /** By `person.passport_no`, on the same rule. */
  byPassport: ReadonlyMap<string, PopulationPerson>
  /** §2.4's «identifier collision»: a live `person_identifier(kind = 'national_id')`. */
  identifierOwnerByNationalId: ReadonlyMap<string, string>
  identifierOwnerNameByNationalId: ReadonlyMap<string, string>
  /** Names for collision owners, kept separate from the matching vector. */
  personById: ReadonlyMap<string, PopulationPerson>
  knownJobTitleIds: ReadonlySet<string>
  /** A start date strictly before this is `start_date_too_old` (`asOf − 60 days`). */
  backdateFloor: BusinessDate
  /** The business date the window is measured from; also a row's default start date. */
  asOf: BusinessDate
}

/**
 * Indexes the population by one id column, preferring a NON-ARCHIVED holder when the same
 * value appears twice.
 *
 * It can appear twice: `person_national_id_live` (0103) is unique only over
 * `status <> 'archived'`, precisely so a merged duplicate does not block the survivor from
 * holding the national id. The live man is the one the operator is being asked about, and
 * an archived namesake behind him must not be what the preview names.
 */
function indexBy(
  people: readonly PopulationPerson[],
  column: 'national_id' | 'passport_no',
): Map<string, PopulationPerson> {
  const index = new Map<string, PopulationPerson>()
  for (const person of people) {
    const value = person[column]
    if (value === null) continue
    const held = index.get(value)
    if (!held) {
      index.set(value, person)
      continue
    }
    if (held.status === 'archived' && person.status !== 'archived') index.set(value, person)
  }
  return index
}

export function snapshotOf(args: {
  people: readonly PopulationPerson[]
  identifierOwners: ReadonlyArray<{ value: string; person_id: string; person_name_ar: string }>
  knownJobTitleIds: ReadonlySet<string>
  backdateFloor: BusinessDate
  asOf: BusinessDate
}): PopulationSnapshot {
  return {
    byNationalId: indexBy(args.people, 'national_id'),
    byPassport: indexBy(args.people, 'passport_no'),
    identifierOwnerByNationalId: new Map(
      args.identifierOwners.map((owner) => [owner.value, owner.person_id]),
    ),
    identifierOwnerNameByNationalId: new Map(
      args.identifierOwners.map((owner) => [owner.value, owner.person_name_ar]),
    ),
    personById: new Map(args.people.map((person) => [person.id, person])),
    knownJobTitleIds: args.knownJobTitleIds,
    backdateFloor: args.backdateFloor,
    asOf: args.asOf,
  }
}

/**
 * The id documents the sheet carries, deduplicated — what the service reads the population
 * with. The two key spaces stay apart: a national id and a passport number that happen to
 * be the same digits are not the same document.
 */
export function idDocumentsIn(rows: readonly MobilizationRow[]): {
  nationalIds: string[]
  passports: string[]
} {
  const nationalIds = new Set<string>()
  const passports = new Set<string>()
  for (const row of rows) {
    if (row.national_id !== null) nationalIds.add(row.national_id)
    if (row.id_or_passport !== null) passports.add(row.id_or_passport)
  }
  return { nationalIds: [...nationalIds], passports: [...passports] }
}

/** The job title ids the sheet names, for the one existence query. */
export function jobTitleIdsIn(rows: readonly MobilizationRow[]): string[] {
  return [...new Set(rows.flatMap((row) => (row.job_title_id === null ? [] : [row.job_title_id])))]
}

/**
 * The id values that appear on MORE THAN ONE row of this sheet. Every row in such a group
 * is `invalid` with `duplicate_row_in_batch` — not just the second one.
 *
 * Keeping the first and refusing the rest would be the server deciding which of two
 * identical entries is the real man, and it has nothing to decide that with: one of them
 * is usually a mistyped digit, and which one is a question for the person holding the
 * sheet. Refusing both puts the pair in front of him with its reason, which is what a
 * preview is for.
 */
function valuesSeenTwice(values: ReadonlyArray<string | null>): Set<string> {
  const seen = new Map<string, number>()
  for (const value of values) {
    if (value === null) continue
    seen.set(value, (seen.get(value) ?? 0) + 1)
  }
  return new Set([...seen].filter(([, times]) => times > 1).map(([value]) => value))
}

function repeatedWithinSheet(rows: readonly MobilizationRow[]): {
  nationalIds: ReadonlySet<string>
  passports: ReadonlySet<string>
} {
  return {
    nationalIds: valuesSeenTwice(rows.map((row) => row.national_id)),
    passports: valuesSeenTwice(rows.map((row) => row.id_or_passport)),
  }
}

/** A row's effective start date: what it says, or the preview's own day when it is silent. */
export function startDateOf(row: MobilizationRow, snapshot: PopulationSnapshot): BusinessDate {
  return row.start_date ?? snapshot.asOf
}

/**
 * The whole sheet, decided. One row in, one previewed row out, in the operator's own row
 * order — the commit diff is keyed on `row_no` and a preview that renumbered the sheet it
 * was given would make that diff meaningless.
 */
export function decideRows(
  rows: readonly MobilizationRow[],
  snapshot: PopulationSnapshot,
): MobilizationRowPreview[] {
  const repeated = repeatedWithinSheet(rows)
  return rows.map((row) => decideRow(row, snapshot, repeated))
}

function decideRow(
  row: MobilizationRow,
  snapshot: PopulationSnapshot,
  repeated: { nationalIds: ReadonlySet<string>; passports: ReadonlySet<string> },
): MobilizationRowPreview {
  const reasons = new Set<MobilizationInvalidReason>()

  // §2.4's refusals. They are collected rather than short-circuited: the operator
  // fixes the sheet, and a row that comes back saying only «no id document» when the title
  // is also wrong is a second round trip to the site.
  if (row.national_id === null && row.id_or_passport === null) reasons.add('no_id_document')
  if (row.job_title_id === null || !snapshot.knownJobTitleIds.has(row.job_title_id)) {
    reasons.add('unknown_job_title')
  }
  if (startDateOf(row, snapshot) < snapshot.backdateFloor) reasons.add('start_date_too_old')
  // `employment_contract.pay_rate` is NOT NULL, so a row with no daily rate cannot become
  // a contract — and the operator has to be told THAT HERE, in the preview he approves,
  // rather than at commit. Until `no_pay_rate` existed the refusal lived at commit time and
  // the operator got a different answer from the one he had signed off (P1-FIX-14,
  // CONVENTIONS §4).
  if (row.daily_rate === null) reasons.add('no_pay_rate')
  if (
    (row.national_id !== null && repeated.nationalIds.has(row.national_id)) ||
    (row.id_or_passport !== null && repeated.passports.has(row.id_or_passport))
  ) {
    reasons.add('duplicate_row_in_batch')
  }

  if (reasons.size > 0) {
    return {
      ...row,
      outcome: 'invalid',
      invalid_reasons: INVALID_REASON_ORDER.filter((reason) => reasons.has(reason)),
      matched_on: null,
      person_id: null,
      person_name_ar: null,
      candidate_person_id: null,
      candidate_person_name_ar: null,
      contract_id: null,
    }
  }

  const decided = {
    ...row,
    invalid_reasons: [] as MobilizationInvalidReason[],
    person_name_ar: null,
    candidate_person_name_ar: null,
    contract_id: null,
  }

  // The national id first: it is the merge scorer's strongest signal (0103's own comment)
  // and the key A6 turns on. Its identifier chain is consulted before the passport for the
  // same reason — both are evidence about the same document.
  const byColumn = row.national_id === null ? undefined : snapshot.byNationalId.get(row.national_id)
  if (byColumn) return { ...decided, ...verdictFor(row, byColumn), matched_on: 'national_id' }

  const collidingOwner =
    row.national_id === null
      ? undefined
      : snapshot.identifierOwnerByNationalId.get(row.national_id)
  if (collidingOwner) {
    // §2.4's «or an identifier collision». The chain says this national id is already
    // somebody's, and the row cannot be committed on top of it. There is no name to
    // compare — a chain carries a value, not a person's spelling — so this is never
    // `matched_existing`: an identifier collision is evidence, and evidence goes to a human.
    return {
      ...decided,
      outcome: 'duplicate_candidate',
      matched_on: 'national_id',
      person_id: null,
      person_name_ar: null,
      candidate_person_id: collidingOwner,
      candidate_person_name_ar:
        snapshot.identifierOwnerNameByNationalId.get(row.national_id ?? '') ??
        snapshot.personById.get(collidingOwner)?.name_ar ??
        null,
    }
  }

  const byPassport =
    row.id_or_passport === null ? undefined : snapshot.byPassport.get(row.id_or_passport)
  if (byPassport) return { ...decided, ...verdictFor(row, byPassport), matched_on: 'passport' }

  // Nothing matched. Row 5 of the gate's sheet lands here carrying a live man's name
  // EXACTLY and a national id nobody holds — he is a different man arriving on site, and
  // an implementation that scored names would have refused to mobilize him.
  return {
    ...decided,
    outcome: 'new_person',
    matched_on: null,
    person_id: null,
    person_name_ar: null,
    candidate_person_id: null,
    candidate_person_name_ar: null,
  }
}

/**
 * An id matched a person. Whether that is a verdict the server may reach.
 *
 *   draft or archived   → `duplicate_candidate` (spec §2.4). A draft is a man field
 *                         onboarding created and HR has not approved; a sheet row carrying
 *                         his id is two half-finished records of one arrival, and only HR
 *                         approval moves anybody out of `draft` (FR-EMP-8).
 *   live, name agrees   → `matched_existing`. He is being re-mobilized; commit adds a
 *                         contract and no second person.
 *   live, name differs  → `duplicate_candidate` (PD-41). Case A6 exactly: four rows whose
 *                         national ids matched active men under a second spelling. Under
 *                         §2.4's narrower reading each would have silently grown a contract.
 */
function verdictFor(
  row: MobilizationRow,
  person: PopulationPerson,
): Pick<
  MobilizationRowPreview,
  'outcome' | 'person_id' | 'person_name_ar' | 'candidate_person_id' | 'candidate_person_name_ar'
> {
  const live = person.status !== 'draft' && person.status !== 'archived'
  if (live && namesAgree(row.name_ar, person.name_ar)) {
    return {
      outcome: 'matched_existing',
      person_id: person.id,
      person_name_ar: person.name_ar,
      candidate_person_id: null,
      candidate_person_name_ar: null,
    }
  }
  return {
    outcome: 'duplicate_candidate',
    person_id: null,
    person_name_ar: null,
    candidate_person_id: person.id,
    candidate_person_name_ar: person.name_ar,
  }
}

/**
 * The four counts, all four keys always present — including the zeroes. An absent count
 * and a zero count look identical on a screen and mean different things about whether the
 * check ran, and an operator reading «452 جديد» has to be able to see that `invalid` is 0.
 */
export function countOutcomes(
  rows: ReadonlyArray<{ outcome: MobilizationOutcome }>,
): MobilizationPreviewCounts {
  const counts: MobilizationPreviewCounts = {
    new_person: 0,
    matched_existing: 0,
    duplicate_candidate: 0,
    invalid: 0,
  }
  for (const outcome of MOBILIZATION_OUTCOMES) {
    counts[outcome] = rows.filter((row) => row.outcome === outcome).length
  }
  return counts
}

/**
 * The operator's receipt: sha256 over the decisions, in row order, with the posting they
 * would be applied to.
 *
 * Row-by-row and not the counts, for the reason the gate spec gives: swap the outcomes of
 * two rows and all four counts are identical while two different men have been created.
 * `person_id` and `candidate_person_id` are in it because a row can keep its outcome and
 * change WHOM it is about — an archived duplicate merged into a survivor between preview
 * and commit is the same `duplicate_candidate` pointing at a different file.
 */
export function previewHash(args: {
  batchId: string
  siteId: string
  departmentId: string | null
  workPackageId: string | null
  attendanceType: AttendanceType
  asOf: BusinessDate
  rows: readonly MobilizationRowPreview[]
}): string {
  const canonical = JSON.stringify({
    batch_id: args.batchId,
    site_id: args.siteId,
    department_id: args.departmentId,
    work_package_id: args.workPackageId,
    attendance_type: args.attendanceType,
    as_of: args.asOf,
    total_row_count: args.rows.length,
    rows: args.rows
      .toSorted((a, b) => a.row_no - b.row_no)
      .map((row) => [
        row.row_no,
        row.outcome,
        row.matched_on,
        row.person_id,
        row.candidate_person_id,
        row.invalid_reasons,
      ]),
  })
  return createHash('sha256').update(canonical).digest('hex')
}
