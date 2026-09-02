import { seedId } from '../ids.js'

/**
 * The corpus witness persons — the ten men and the one batch that case group A is
 * about (`docs/requirements.md` §10, lines 462–477).
 *
 * These are not test fixtures. They are seeded into the DEV database by `pnpm db:seed`
 * so that E-1, E-2 and E-3 open on the exact records the acceptance cases argue about,
 * and so a demonstration to the customer shows their own data rather than a synthetic
 * approximation of it. `api/test/fixtures/p1/` builds the same people independently for
 * the specs, because a spec that depends on the global seed is a spec that fails when
 * somebody edits the seed for an unrelated reason.
 *
 * The ids are derived, not random (see `seedId`): the same key always produces the same
 * id, so a bookmark, a screenshot or a bug report naming حسام's person id still resolves
 * after a re-seed.
 *
 * Every name here is a real string from the customer's workbooks. They are the people
 * whose records broke, and the breakage is the specification:
 *
 *   A1  حسام الزغبي        82308 internally, TB121 on the Attarat device, BioTime 12 at
 *                          Maintenance — four parallel ID chains, one man.
 *   A2  عتويل علي سالم      two live Cementra Other contracts at 1.25 and 2.25 hourly,
 *                          the rates SWAPPING between May and July while the source
 *                          sheet claimed 2.25 for both (س53).
 *   A3  زيد المشاقبة       monthly in التعبئة and daily in الشافطة, simultaneously, in
 *                          two files at once.
 *   A4  four «M» persons   billed at Cementra Other and paid from another site
 *                          entirely — cross-site assignment.
 *   A5  سامي العموش ×2     the identical name string on two different men. One row was
 *                          invisible to the totals and الدوام read the wrong man's hours.
 *                          The merge scanner must propose NOTHING for this pair.
 *   A6  the 456-row batch  452 real people, four spelling variants of men already there.
 *   A7  سامر / علاء فواز    trainees on «تدريب التعبئة» — an ordinary job title, not an
 *                          entity of their own (FR-EMP-14, س47).
 *   A8  the scaffolder     «فني سقايل من 29-4»: the memo day is paid at the OLD rate, so
 *                          the successor row starts 04-30 and the two share zero days.
 *   A9  نورالدين احمد r418  contract rate 40, hand-paid 20, −313.33 — an OVERRIDE against
 *                          the contract, never an edit of it (س59).
 *   A10 رجب عبد الحميد     hire date 2026-06-10, which the Tadamon sheet kept INSIDE the
 *                          name string, plus the «يوجد بصمة» annotation as a contract tag.
 */

/** A witness person's stable id. The key is the case id plus a short slug. */
export function witnessPersonId(key: string): string {
  return seedId('person', `witness:${key}`)
}

/** A witness contract's stable id, keyed within its person. */
export function witnessContractId(personKey: string, n: number): string {
  return seedId('employment_contract', `witness:${personKey}:${n}`)
}

/** A witness identifier's stable id, keyed by person and chain kind. */
export function witnessIdentifierId(personKey: string, kind: string): string {
  return seedId('person_identifier', `witness:${personKey}:${kind}`)
}

/**
 * The witness keys, one per case. `A4_M` and `A5_AMMOUSH` are families rather than
 * individuals and carry an index; everything else is a single person.
 */
export const WITNESS_KEYS = {
  a1_zoghby: 'a1-hussam-al-zoghby',
  a2_atwil: 'a2-atwil-ali-salem',
  a3_mashaqbeh: 'a3-zaid-al-mashaqbeh',
  a4_cross_site: 'a4-cross-site-m',
  a5_ammoush: 'a5-sami-al-ammoush',
  a7_samer: 'a7-samer-fawaz',
  a7_alaa: 'a7-alaa-fawaz',
  a8_scaffolder: 'a8-scaffolder',
  a9_nooreddin: 'a9-nooreddin-ahmad',
  a10_rajab: 'a10-rajab-abdelhamid',
} as const

export type WitnessKey = (typeof WITNESS_KEYS)[keyof typeof WITNESS_KEYS]

/**
 * The identifier values case A1 turns on. TB121 is the badge on the Attarat device;
 * 12 is a BioTime id at Maintenance, from a numbering space that is DISJOINT from job
 * numbers (BioTime ids run 8–68). 82308 is the master job number, and it is also a
 * `person_identifier` row of kind `internal_reference`, so all four chains are uniform.
 */
export const A1_JOB_NUMBER = '82308'
export const A1_CLIENT_BADGE = 'TB121'
export const A1_ATTARAT_DEVICE = 'ATR-DEV-01'
export const A1_BIOTIME_ID = '12'

/** Case A2's four rates, as exact decimal strings — never as JS numbers (INV-5). */
export const A2_MAY_RATES = ['1.2500', '2.2500'] as const
export const A2_JULY_RATES = ['2.2500', '1.2500'] as const

/** Case A8's dates. The memo says 29-4; the new rate starts the DAY AFTER (DD-9). */
export const A8_MEMO_DATE = '2026-04-29'
export const A8_EFFECTIVE_FROM = '2026-04-30'

/** Case A9: the contract says 40 a day, the hand-written sheet paid 20. */
export const A9_CONTRACT_RATE = '40.0000'
export const A9_APPLIED_RATE = '20.0000'

/** Case A10: the date that was living inside the name string. */
export const A10_HIRE_DATE = '2026-06-10'
export const A10_RAW_NAME = 'رجب عبد الحميد سليمان 10-6-2026'

/** Case A6: 456 rows submitted, 452 real people, four spelling variants. */
export const A6_BATCH_ROWS = 456
export const A6_TRUE_PERSONS = 452
export const A6_DUPLICATE_VARIANTS = 4
