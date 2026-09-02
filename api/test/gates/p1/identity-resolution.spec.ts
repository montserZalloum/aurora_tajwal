import { beforeEach, describe, expect, it } from 'vitest'
import {
  createIdentityResolver,
  type PendingInPunchLookup,
} from '../../../src/kernel/identity/index.js'
import { A1_ATTARAT_DEVICE, A1_BIOTIME_ID } from '../../../db/seed/p1/witnesses.js'
import { fixtureId } from '../../fixtures/p0/index.js'
import {
  seedIdentifierFixture,
  seedOrgFixture,
  seedPersonFixture,
  type OrgFixture,
} from '../../fixtures/p1/index.js'
import { ownerPool } from '../../setup.js'

/**
 * Phase-1 exit gate — gate.md §2, row `gates/p1/identity-resolution.spec.ts` (PRD §3.5,
 * phase-1 spec §2.1, quoted there behaviour-verbatim):
 *
 *   "the 06:00 out-punch of a night shift resolves although the badge's `valid_to` is that
 *    midnight (validity on `entry_date`); a badge reassigned on 2026-08-01 does not capture
 *    the 07-31 → 08-01 shift of the previous holder; a badge with two live owners in the
 *    same scope → `ambiguous_badge`; an unknown badge → `unknown_badge` and no person row
 *    is created".
 *
 * This is the hinge the whole attendance chain hangs on: phase 3 calls `resolve()` once per
 * punch, and every hour of every payslip downstream is attributed by whatever it answers.
 * Three of the four clauses are places where the OBVIOUS implementation is the wrong one,
 * and all three produce rows that look perfectly ordinary afterwards.
 *
 *   **(a) and (b) — validity is evaluated on the ENTRY DATE, never on `punched_at`.** The
 *   two clauses pull in opposite directions on purpose, and only the entry date satisfies
 *   both. A night shift entered on the 31st and left at 06:00 on the 1st is ONE shift and
 *   cannot have two owners: evaluating on `punched_at` loses the man whose badge expired at
 *   that midnight, and hands his last night to whoever was issued the badge the next
 *   morning. Neither failure raises anything — the hours simply land on the wrong payslip.
 *
 *   **(c) — ambiguity is quarantined, never guessed.** 0103's `person_identifier_one_live_owner`
 *   already makes two live owners of the same KIND in one scope impossible (it excludes on
 *   `kind` as well as value, scope and period), so the reachable ambiguity is ACROSS KINDS:
 *   BioTime ids run 8–68, a disjoint space from job numbers and nothing stops them
 *   colliding with a client's badge series (case A1). A client badge «12» and a BioTime id
 *   «12» on one device are both candidates of `kind IN (client_badge, biotime_id)`, and the
 *   resolver names both rather than taking whichever sorted first.
 *
 *   **(d) — a badge is never turned into a person by a machine** (requirements §7-13). An
 *   unknown badge is evidence into E-4's queue, and the queue is a human's.
 *
 * Red until P1-T07: `createIdentityResolver()` throws "P1-T07 has not run". The one
 * exception is the same-kind exclusion assertion in (c), which is GREEN today because
 * migration 0103 has landed — it is here so that a later "fix" loosening that constraint
 * (dropping `kind` from the key, say, to stop a badge being reused) fails this gate rather
 * than silently making the ambiguous case unreachable and this spec's (c) vacuous.
 *
 * What this file deliberately does NOT assert: whether a quarantine also writes an
 * `unresolved_badge_sighting` row. Phase 3's importer writes those (0104's header,
 * `UnresolvedBadgeService` has no `create` on purpose); pinning it here would invent a
 * contract for a component that does not exist yet.
 */

/** A1's Attarat reader — the corpus's own device, so the scope in these cases is a real one. */
const DEVICE = A1_ATTARAT_DEVICE

/**
 * The badge that changes hands. The digits are arbitrary; the DATE is not — a month start
 * is when a client reissues badges, and it is the boundary a night shift crosses.
 */
const BADGE = 'TB204'

/** The night the shift STARTS. BR-5's entry date for both punches of that shift. */
const SHIFT_ENTRY_DATE = '2026-07-31'

/** The in-punch, 19:00 on the 31st. */
const IN_PUNCH = '2026-07-31T19:00'

/** The out-punch, 06:00 the next morning — after the badge's `valid_to` midnight. */
const OUT_PUNCH = '2026-08-01T06:00'

/**
 * The day the badge stops being the first man's and becomes the second's: his row is closed
 * AT this date and the successor opens ON it, half-open `[from, to)` so the two share zero
 * days. This is also the first man's `valid_to` in case (a), where there is no successor at
 * all — the badge simply expired.
 */
const REASSIGNMENT_DAY = '2026-08-01'

/** A fresh in-punch on the reassignment day: 08:00, no shift pending, a new owner. */
const NEXT_MORNING_PUNCH = '2026-08-01T08:00'

const BADGE_VALID_FROM = '2026-01-01'

/** Exclusion violation — `person_identifier_one_live_owner`. */
const EXCLUSION_VIOLATION = '23P01'

type Punch = Parameters<PendingInPunchLookup>[0]

/**
 * BR-5's callback, with a record of what it was asked.
 *
 * A callback rather than a query because the pairing state is phase 3's (`ResolverDeps`
 * says so). Recording the calls is not curiosity: an implementation that reads the date off
 * `punched_at` and never asks would still pass clause (a)'s mirror case by accident, and
 * the whole gate turns on the resolver having asked.
 */
function pendingInPunch(entryDate?: string): {
  lookup: PendingInPunchLookup
  calls: Punch[]
} {
  const calls: Punch[] = []
  return {
    calls,
    lookup: async (punch: Punch) => {
      calls.push(punch)
      return entryDate
    },
  }
}

async function countOf(sql: string, values: readonly unknown[] = []): Promise<number> {
  const { rows } = await ownerPool().query<{ count: string }>(sql, [...values])
  // Counts arrive from pg as STRINGS; read as a number this would be NaN and every
  // "nothing was created" assertion below would pass against anything.
  return Number(rows[0]?.count ?? '0')
}

describe('§3.5 (a) · the 06:00 out-punch of a night shift resolves on the entry date', () => {
  let org: OrgFixture
  let personId: string
  let identifierId: string

  beforeEach(async () => {
    org = await seedOrgFixture()
    const person = await seedPersonFixture({ n: 1, nameAr: 'عامل الوردية الليلية' })
    personId = person.id
    // The badge is valid [2026-01-01, 2026-08-01). It expires at the midnight this man's
    // last shift crosses — the ordinary shape of a contract ending on the last of the month.
    const identifier = await seedIdentifierFixture({
      n: 1,
      personId,
      kind: 'client_badge',
      value: BADGE,
      scopeDeviceSerial: DEVICE,
      validFrom: BADGE_VALID_FROM,
      validTo: REASSIGNMENT_DAY,
    })
    identifierId = identifier.id
  })

  it('resolves the out-punch although the badge expired at that midnight', async () => {
    const pending = pendingInPunch(SHIFT_ENTRY_DATE)
    const resolver = createIdentityResolver({ pendingInPunch: pending.lookup })

    const result = await resolver.resolve(DEVICE, org.siteId, BADGE, OUT_PUNCH)

    // `punched_at` is 2026-08-01T06:00 and the badge's validity ended at 2026-08-01. The
    // man entered on the 31st; one shift cannot have two owners, and the hours of that
    // night belong to the night it started.
    expect(result).toEqual({ status: 'resolved', person_id: personId, identifier_id: identifierId })
  })

  it('asked BR-5 for the entry date, with the punch it was given', async () => {
    const pending = pendingInPunch(SHIFT_ENTRY_DATE)
    const resolver = createIdentityResolver({ pendingInPunch: pending.lookup })

    await resolver.resolve(DEVICE, org.siteId, BADGE, OUT_PUNCH)

    expect(pending.calls, 'the entry date comes from the pairing state, not from the clock')
      .toHaveLength(1)
    expect(pending.calls[0]).toEqual({
      device_serial: DEVICE,
      raw_badge: BADGE,
      punched_at: OUT_PUNCH,
    })
  })

  it('resolves the in-punch of the same shift too', async () => {
    // The other half of the same night. No in-punch is pending for an in-punch, so the
    // entry date is the punch's OWN local date — 2026-07-31, inside the validity.
    const pending = pendingInPunch(undefined)
    const resolver = createIdentityResolver({ pendingInPunch: pending.lookup })

    const result = await resolver.resolve(DEVICE, org.siteId, BADGE, IN_PUNCH)

    expect(result).toEqual({ status: 'resolved', person_id: personId, identifier_id: identifierId })
  })

  it('reads the punch as an Asia/Amman wall clock, not as UTC', async () => {
    // BioTime exports a local stamp with NO zone (0103's comment on
    // `scope_device_serial`, CONVENTIONS §3). A 23:30 in-punch on the 31st is the 31st;
    // parsed as UTC and then converted to Asia/Amman it becomes 02:30 on the 1st, the
    // badge is expired, and the last half hour of a man's last night vanishes. The
    // failure is one line of code and is invisible in every row it produces.
    const pending = pendingInPunch(undefined)
    const resolver = createIdentityResolver({ pendingInPunch: pending.lookup })

    const result = await resolver.resolve(DEVICE, org.siteId, BADGE, '2026-07-31T23:30')

    expect(result).toEqual({ status: 'resolved', person_id: personId, identifier_id: identifierId })
  })

  it('does not resolve a punch whose own entry date is past the validity', async () => {
    // The control. Without it, "validity on the entry date" is indistinguishable from
    // "validity is not evaluated at all" — and an implementation that ignored `valid_to`
    // would pass every case above while handing a departed man's badge to nobody's
    // knowledge for the rest of the year.
    const pending = pendingInPunch(undefined)
    const resolver = createIdentityResolver({ pendingInPunch: pending.lookup })

    const result = await resolver.resolve(DEVICE, org.siteId, BADGE, NEXT_MORNING_PUNCH)

    expect(result).toEqual({ status: 'unknown_badge' })
  })
})

describe('§3.5 (b) · a badge reassigned on 2026-08-01 does not capture the previous shift', () => {
  let org: OrgFixture
  let previousHolderId: string
  let previousIdentifierId: string
  let newHolderId: string
  let newIdentifierId: string

  beforeEach(async () => {
    org = await seedOrgFixture()
    const previous = await seedPersonFixture({ n: 1, nameAr: 'الحامل السابق' })
    const next = await seedPersonFixture({ n: 2, nameAr: 'الحامل الجديد' })
    previousHolderId = previous.id
    newHolderId = next.id

    // Two rows, one badge, adjacent periods. Reassignment is CLOSE + OPEN and never an
    // edit of the value or the scope (`IdentifierService.updateValidity` takes validity and
    // nothing else): editing the row in place would rewrite history for every punch already
    // resolved through it, and this case is precisely the history it would rewrite.
    previousIdentifierId = (
      await seedIdentifierFixture({
        n: 1,
        personId: previousHolderId,
        kind: 'client_badge',
        value: BADGE,
        scopeDeviceSerial: DEVICE,
        validFrom: BADGE_VALID_FROM,
        validTo: REASSIGNMENT_DAY,
      })
    ).id
    newIdentifierId = (
      await seedIdentifierFixture({
        n: 2,
        personId: newHolderId,
        kind: 'client_badge',
        value: BADGE,
        scopeDeviceSerial: DEVICE,
        validFrom: REASSIGNMENT_DAY,
        validTo: null,
      })
    ).id
  })

  it('gives the 07-31 → 08-01 night to the previous holder', async () => {
    const pending = pendingInPunch(SHIFT_ENTRY_DATE)
    const resolver = createIdentityResolver({ pendingInPunch: pending.lookup })

    const result = await resolver.resolve(DEVICE, org.siteId, BADGE, OUT_PUNCH)

    expect(result).toEqual({
      status: 'resolved',
      person_id: previousHolderId,
      identifier_id: previousIdentifierId,
    })
  })

  it('does not call the reassignment ambiguous — the two rows share zero days', async () => {
    // `[from, to)` is what makes this a resolution and not a conflict: the predecessor is
    // closed AT 2026-08-01 and the successor opens ON it. An implementation that read the
    // range as closed on both ends would quarantine every reassignment in the estate on the
    // handover day, which is a false halt — unusable, not safe.
    const pending = pendingInPunch(SHIFT_ENTRY_DATE)
    const resolver = createIdentityResolver({ pendingInPunch: pending.lookup })

    const result = await resolver.resolve(DEVICE, org.siteId, BADGE, OUT_PUNCH)

    expect(result.status, 'one badge, two owners, no overlapping day').toBe('resolved')
  })

  it('gives the next morning to the new holder', async () => {
    // The mirror. Without it, "does not capture the previous shift" would be satisfied by a
    // resolver that always returned the OLDEST row — correct on this shift and wrong on
    // every punch the new man makes for the rest of his employment.
    const pending = pendingInPunch(undefined)
    const resolver = createIdentityResolver({ pendingInPunch: pending.lookup })

    const result = await resolver.resolve(DEVICE, org.siteId, BADGE, NEXT_MORNING_PUNCH)

    expect(result).toEqual({
      status: 'resolved',
      person_id: newHolderId,
      identifier_id: newIdentifierId,
    })
  })
})

describe('§3.5 (c) · two live owners in one scope quarantine as ambiguous_badge', () => {
  let org: OrgFixture
  let badgeHolderId: string
  let clientBadgeId: string

  beforeEach(async () => {
    org = await seedOrgFixture()
    const holder = await seedPersonFixture({ n: 1, nameAr: 'حامل بطاقة العميل' })
    badgeHolderId = holder.id
    // A client badge whose digits fall inside BioTime's own 8–68 space (case A1). Nothing
    // in the client's hardware prevents this, and normalising it away was never an option:
    // the two spaces belong to two different systems that share one reader.
    clientBadgeId = (
      await seedIdentifierFixture({
        n: 1,
        personId: badgeHolderId,
        kind: 'client_badge',
        value: A1_BIOTIME_ID,
        scopeDeviceSerial: DEVICE,
        validFrom: BADGE_VALID_FROM,
      })
    ).id
  })

  it('names BOTH candidates when a client badge and a BioTime id collide on one device', async () => {
    const other = await seedPersonFixture({ n: 2, nameAr: 'صاحب رقم البصمة' })
    const biotimeId = (
      await seedIdentifierFixture({
        n: 2,
        personId: other.id,
        kind: 'biotime_id',
        value: A1_BIOTIME_ID,
        scopeDeviceSerial: DEVICE,
        validFrom: BADGE_VALID_FROM,
      })
    ).id

    const pending = pendingInPunch(undefined)
    const resolver = createIdentityResolver({ pendingInPunch: pending.lookup })
    const result = await resolver.resolve(DEVICE, org.siteId, A1_BIOTIME_ID, IN_PUNCH)

    expect(result.status).toBe('ambiguous_badge')
    // EVERY candidate, so the human deciding sees the whole conflict rather than the half
    // the resolver happened to keep. Order is not part of the contract — which of two
    // equals is named first is meaningless — so the assertion is on the pair.
    const identifierIds =
      result.status === 'ambiguous_badge' ? [...result.identifier_ids] : []
    expect(identifierIds.toSorted()).toEqual([clientBadgeId, biotimeId].toSorted())
  })

  it('ambiguates against a SITE-scoped chain too, not only a device-scoped one', async () => {
    // §2.1: a candidate is a row "whose scope matches (device or site)". A BioTime export
    // carries no site identity at all, so its ids are registered against the site the device
    // was registered under (A1: BioTime 12 at Maintenance). A resolver that compared only
    // `scope_device_serial` would find one candidate here and attribute the punch — the
    // failure mode this clause exists to prevent, arrived at from the other direction.
    const other = await seedPersonFixture({ n: 3, nameAr: 'صاحب رقم البصمة بالموقع' })
    const siteScopedId = (
      await seedIdentifierFixture({
        n: 3,
        personId: other.id,
        kind: 'biotime_id',
        value: A1_BIOTIME_ID,
        scopeDeviceSerial: null,
        scopeSiteId: org.siteId,
        validFrom: BADGE_VALID_FROM,
      })
    ).id

    const pending = pendingInPunch(undefined)
    const resolver = createIdentityResolver({ pendingInPunch: pending.lookup })
    const result = await resolver.resolve(DEVICE, org.siteId, A1_BIOTIME_ID, IN_PUNCH)

    expect(result.status).toBe('ambiguous_badge')
    const identifierIds =
      result.status === 'ambiguous_badge' ? [...result.identifier_ids] : []
    expect(identifierIds.toSorted()).toEqual([clientBadgeId, siteScopedId].toSorted())
  })

  it('cannot be reached within ONE kind — 0103 excludes that at the schema', async () => {
    // GREEN TODAY, and it is what makes the two cases above the RIGHT construction of this
    // clause. `person_identifier_one_live_owner` excludes on
    // (kind, value, scope_device_serial, scope_site_id, period), so a second live
    // `client_badge` «12» on this device is not a case the resolver can ever see: the
    // database refuses to record it. Writing clause (c) as two same-kind rows would have
    // produced a spec that fails in its own fixture and proves nothing about resolution.
    //
    // This assertion fails the day somebody drops `kind` from that key — at which point the
    // ambiguity above stops being the reachable one and this gate must be rewritten, not
    // quietly weakened.
    await expect(
      seedIdentifierFixture({
        n: 4,
        personId: (await seedPersonFixture({ n: 4 })).id,
        kind: 'client_badge',
        value: A1_BIOTIME_ID,
        scopeDeviceSerial: DEVICE,
        validFrom: BADGE_VALID_FROM,
      }),
    ).rejects.toMatchObject({ code: EXCLUSION_VIOLATION })
  })

  it('creates nobody while quarantining', async () => {
    const other = await seedPersonFixture({ n: 2, nameAr: 'صاحب رقم البصمة' })
    await seedIdentifierFixture({
      n: 2,
      personId: other.id,
      kind: 'biotime_id',
      value: A1_BIOTIME_ID,
      scopeDeviceSerial: DEVICE,
      validFrom: BADGE_VALID_FROM,
    })
    const before = await countOf('SELECT count(*)::text AS count FROM person')

    const pending = pendingInPunch(undefined)
    const resolver = createIdentityResolver({ pendingInPunch: pending.lookup })
    await resolver.resolve(DEVICE, org.siteId, A1_BIOTIME_ID, IN_PUNCH)

    expect(await countOf('SELECT count(*)::text AS count FROM person')).toBe(before)
  })
})

describe('§3.5 (d) · an unknown badge quarantines and creates nobody', () => {
  let org: OrgFixture

  beforeEach(async () => {
    org = await seedOrgFixture()
    // A populated estate: one man with a badge of his own. "No person was created" against
    // an empty database is a sentence about an empty database.
    const person = await seedPersonFixture({ n: 1, nameAr: 'عامل معروف' })
    await seedIdentifierFixture({
      n: 1,
      personId: person.id,
      kind: 'client_badge',
      value: BADGE,
      scopeDeviceSerial: DEVICE,
      validFrom: BADGE_VALID_FROM,
    })
  })

  it('answers unknown_badge for digits nobody holds', async () => {
    const pending = pendingInPunch(undefined)
    const resolver = createIdentityResolver({ pendingInPunch: pending.lookup })

    const result = await resolver.resolve(DEVICE, org.siteId, '7741', IN_PUNCH)

    expect(result).toEqual({ status: 'unknown_badge' })
  })

  it('creates no person and no identifier — requirements §7-13', async () => {
    // The rule the customer's own history argues for: a badge is never turned into a person
    // by a machine. The punch becomes evidence in E-4's queue and a human maps it, with the
    // validity HE chooses — «badge handed over last Tuesday» is a fact no importer can know.
    const personsBefore = await countOf('SELECT count(*)::text AS count FROM person')
    const identifiersBefore = await countOf(
      'SELECT count(*)::text AS count FROM person_identifier',
    )

    const pending = pendingInPunch(undefined)
    const resolver = createIdentityResolver({ pendingInPunch: pending.lookup })
    await resolver.resolve(DEVICE, org.siteId, '7741', IN_PUNCH)

    expect(await countOf('SELECT count(*)::text AS count FROM person')).toBe(personsBefore)
    expect(await countOf('SELECT count(*)::text AS count FROM person_identifier')).toBe(
      identifiersBefore,
    )
    expect(
      await countOf('SELECT count(*)::text AS count FROM person_identifier WHERE value = $1', [
        '7741',
      ]),
      'the unknown digits are not written down as an identity claim',
    ).toBe(0)
  })

  it('quarantines rather than falling back on a badge from another scope', async () => {
    // The same digits, live, on a DIFFERENT device: `person_identifier` is unique only
    // within (kind, scope, period), so this row is somebody else's badge and not a near
    // miss. A resolver that widened its search when it found nothing would attribute one
    // client's punch to another client's man.
    const elsewhere = await seedPersonFixture({ n: 2, nameAr: 'عامل جهاز آخر' })
    await seedIdentifierFixture({
      id: fixtureId('CHANOTHERDEV', 1),
      personId: elsewhere.id,
      kind: 'client_badge',
      value: '7741',
      scopeDeviceSerial: 'JPM-DEV-09',
      validFrom: BADGE_VALID_FROM,
    })

    const pending = pendingInPunch(undefined)
    const resolver = createIdentityResolver({ pendingInPunch: pending.lookup })

    expect(await resolver.resolve(DEVICE, org.siteId, '7741', IN_PUNCH)).toEqual({
      status: 'unknown_badge',
    })
  })
})
