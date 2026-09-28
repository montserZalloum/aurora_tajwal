import type { ResolveResult } from '@tajwal/contracts'
import { beforeEach, describe, expect, it } from 'vitest'
import {
  A1_ATTARAT_DEVICE,
  A1_BIOTIME_ID,
  A1_CLIENT_BADGE,
  A1_JOB_NUMBER,
} from '../../../db/seed/p1/witnesses.js'
import {
  createIdentifierService,
  createIdentityResolver,
} from '../../../src/kernel/identity/index.js'
import type { ScopeContext } from '../../../src/kernel/iam/index.js'
import { fixtureId } from '../../fixtures/p0/index.js'
import {
  defaultLegalEntityId,
  seedIdentifierFixture,
  seedPersonFixture,
  witnessZoghby,
  type ZoghbyFixture,
} from '../../fixtures/p1/index.js'
import { ownerPool } from '../../setup.js'

/**
 * **Case A1** — «Hussam Al-Zoghby = 82308 internally = TB121 on Attarat device; BioTime
 * IDs 8–68 ≠ job numbers» ⇒ *four parallel ID chains ⇒ mapping table*
 * (`docs/requirements.md` §10 line 466; sources: Maint, FILO, Transaction).
 *
 * `gate.md` §2, row `cases/a/a01-four-id-chains.spec.ts`, verbatim:
 *
 *   > one person carries `internal_reference 82308`, `client_badge TB121` scoped to
 *   > `ATR-DEV-01`, `biotime_id 12` scoped to the Maint site, and a `statement_serial`;
 *   > `resolve()` returns the same person for TB121 on that device and for 12 on Maint;
 *   > TB121 on a *different* device returns `unknown_badge`; a second person may hold
 *   > `client_badge TB121` on another device (uniqueness within `(kind, scope, period)`
 *   > only)
 *
 * The corpus behind it: حسام appears in three of the customer's files under three
 * different numbers and never once under the same one. The Maint sheet knows him as
 * 82308, the client's Attarat reader knows him as TB121, the BioTime export knows him
 * as 12 — and the BioTime space runs 8–68, which is a *disjoint* numbering space from
 * job numbers and overlaps freely with a client's badge series. Reconciling the three
 * files was done by hand, by a person who happened to remember. That is the mapping
 * table this case demands, and every one of its four chains is scoped, because an
 * unscoped chain is precisely the assumption that broke: "TB121 is a person".
 *
 * What each layer of this file is:
 *
 *   **Green today.** The chain rows and the `person_identifier_one_live_owner` probes.
 *   Migration `0103_identity.sql` has landed, so the database already refuses a second
 *   live owner within one `(kind, scope, period)` and already permits everything wider.
 *   They are asserted anyway because A1's last clause is a statement about the SHAPE of
 *   that key: an edit that "tidied" it to `UNIQUE (kind, value)` — the obvious fix for
 *   anyone who has just seen the same badge twice — would delete this case from the
 *   model, and nothing else in the suite would notice.
 *
 *   **Red until P1-T05.** `IdentifierService.listFor` — one row per chain per period,
 *   carrying the scope, because E-4 cannot show which device a badge belongs to
 *   otherwise.
 *
 *   **Red until P1-T07.** `IdentityResolver.resolve`. Four assertions the corpus paid
 *   for: the two chains land on the same man; a badge on hardware it was never issued
 *   for is quarantined rather than guessed at; two devices carrying the same digits
 *   resolve to their own men; and the same digits under two KINDS in one scope is an
 *   `ambiguous_badge` naming both candidates, never a preference for one kind.
 *
 * `gates/p1/identity-resolution.spec.ts` owns the general resolution rules (entry-date
 * validity, badge reassignment, the never-create law). This file owns only what A1
 * proves: that the four chains exist, are scoped, and resolve as four.
 */

/** A morning punch inside every seeded badge's validity. Entry date = its own local date. */
const PUNCHED_AT = '2026-05-15T07:12:00'
const ENTRY_DATE = '2026-05-15'

/** The day حسام's Attarat badge is handed to somebody else, for the period probe. */
const BADGE_REASSIGNED_ON = '2026-08-01'

/** Another client's reader. Nothing named TB121 was ever issued for it. */
const FOREIGN_DEVICE = 'JPM-DEV-09'

/** Where the SECOND holder of TB121 punches — same digits, different hardware. */
const GOLDEN_DEVICE = 'GLD-DEV-07'

/**
 * A reader at the Maintenance site. Deliberately NOT registered against any identifier:
 * the BioTime chain is scoped to the SITE, because the export carries no site identity
 * at all and the serial is all the importer will ever have.
 */
const MAINTENANCE_DEVICE = 'MNT-DEV-03'

const EXCLUSION_VIOLATION = '23P01'

/** No in-punch is pending, so BR-5 leaves the entry date as the punch's own local date. */
const NO_PENDING_IN_PUNCH = async (): Promise<string | undefined> => undefined

/**
 * A staff context that may read persons and identifiers, assembled by hand. Nothing in
 * this file is about authorisation (`authz/matrix*.spec.ts` owns that), and a context
 * built from a real session would make these cases fail for a reason A1 is not about.
 */
async function readerContext(): Promise<ScopeContext> {
  const legalEntityId = await defaultLegalEntityId()
  return {
    principal: {
      userAccountId: fixtureId('ACCTA1', 1),
      realm: 'staff',
      roles: ['hr_officer'],
      permissions: ['identity.person.read', 'identity.identifier.read'],
      legalEntityId,
    },
    scopes: [{ kind: 'legal_entity', ref: legalEntityId }],
    asOf: ENTRY_DATE,
  }
}

/**
 * The resolved half of the union. A quarantine here is not "an assertion failed" — it
 * is a punch nobody can attribute to a person, so the failure says which quarantine
 * came back rather than leaving the implementer to guess.
 */
function resolvedTo(result: ResolveResult): { person_id: string; identifier_id: string } {
  if (result.status !== 'resolved') {
    throw new Error(
      `expected the badge to resolve, got ${result.status}; an unattributable punch is ` +
        'a day of somebody\'s pay that no report can explain',
    )
  }
  return result
}

/**
 * The ambiguous half. Reports the person a guessing implementation picked, because
 * "expected ambiguous_badge" alone would not tell anyone WHICH kind it silently
 * preferred — and the preference, not the failure, is the defect.
 */
function ambiguousIds(result: ResolveResult): readonly string[] {
  if (result.status !== 'ambiguous_badge') {
    const chose = result.status === 'resolved' ? ` and chose person ${result.person_id}` : ''
    throw new Error(`expected ambiguous_badge, got ${result.status}${chose}`)
  }
  return result.identifier_ids
}

async function countPersons(): Promise<number> {
  const { rows } = await ownerPool().query<{ count: string }>(
    'SELECT count(*)::text AS count FROM person',
  )
  return Number(rows[0]?.count ?? '0')
}

async function countIdentifiers(): Promise<number> {
  const { rows } = await ownerPool().query<{ count: string }>(
    'SELECT count(*)::text AS count FROM person_identifier',
  )
  return Number(rows[0]?.count ?? '0')
}

type ChainRow = {
  kind: string
  value: string
  scope_device_serial: string | null
  scope_site_id: string | null
}

async function chainsOf(personId: string): Promise<Map<string, ChainRow>> {
  const { rows } = await ownerPool().query<ChainRow>(
    `SELECT kind, value, scope_device_serial, scope_site_id
       FROM person_identifier
      WHERE person_id = $1
        AND valid_to IS NULL
      ORDER BY kind`,
    [personId],
  )
  return new Map(rows.map((row) => [row.kind, row]))
}

/**
 * The second man on the same digits. A1's last clause made concrete: TB121 is not a key,
 * it is a number printed on a card, and two clients print the same numbers.
 */
async function seedSecondBadgeHolder(): Promise<{ personId: string; identifierId: string }> {
  const person = await seedPersonFixture({ n: 7, nameAr: 'حامل الشارة على جهاز آخر' })
  const badge = await seedIdentifierFixture({
    id: fixtureId('CHANA1', 1),
    personId: person.id,
    kind: 'client_badge',
    value: A1_CLIENT_BADGE,
    scopeDeviceSerial: GOLDEN_DEVICE,
  })
  return { personId: person.id, identifierId: badge.id }
}

describe('A1 · four parallel ID chains, one man', () => {
  let zoghby: ZoghbyFixture

  beforeEach(async () => {
    // Seeded per TEST: `setup.ts` truncates in a `beforeEach`, so a `beforeAll` fixture
    // would be gone before the first `it` and every assertion below would be about an
    // empty database.
    zoghby = await witnessZoghby()
  })

  it('carries all four chains on one man, each in its own scope', async () => {
    // GREEN TODAY (migration 0103). The values are the corpus's, imported from
    // `db/seed/p1/witnesses.ts` rather than retyped, so the seed the demo runs on and
    // the fixture this suite runs on cannot drift apart on the numbers that ARE the case.
    const chains = await chainsOf(zoghby.personId)
    expect([...chains.keys()]).toEqual([
      'biotime_id',
      'client_badge',
      'internal_reference',
      'statement_serial',
    ])

    // 82308 — the chain that is also the master job number, written in the same
    // transaction as the person so the four chains are uniform from the first row (§2.2).
    expect(chains.get('internal_reference')?.value).toBe(A1_JOB_NUMBER)
    expect(chains.get('internal_reference')?.scope_device_serial).toBeNull()
    expect(chains.get('internal_reference')?.scope_site_id).toBeNull()

    // TB121 — scoped to the Attarat reader and to nothing else. The scope is what makes
    // the number safe to store: unscoped, it is a claim about the whole estate.
    expect(chains.get('client_badge')?.value).toBe(A1_CLIENT_BADGE)
    expect(chains.get('client_badge')?.scope_device_serial).toBe(A1_ATTARAT_DEVICE)
    expect(chains.get('client_badge')?.scope_site_id).toBeNull()

    // 12 — scoped to the Maintenance SITE, not to a device, because the BioTime export
    // carries a serial and no site identity at all (0103's own comment on the column).
    expect(chains.get('biotime_id')?.value).toBe(A1_BIOTIME_ID)
    expect(chains.get('biotime_id')?.scope_device_serial).toBeNull()
    expect(chains.get('biotime_id')?.scope_site_id).toBe(zoghby.maintenanceSiteId)

    // The fourth chain: the serial the client's statement calls him by. It resolves
    // nothing — it is how a payroll line on paper is traced back to a person.
    expect(chains.get('statement_serial')?.value).toBe(`ST-${A1_JOB_NUMBER}`)

    // Two sites, one man: Maintenance is not where his contract is. A model that hung
    // the BioTime id off the contract's site would have had nowhere to put this row.
    expect(zoghby.maintenanceSiteId).not.toBe(zoghby.siteId)

    const { rows } = await ownerPool().query<{ master_job_number: string | null }>(
      'SELECT master_job_number FROM person WHERE id = $1',
      [zoghby.personId],
    )
    expect(rows[0]?.master_job_number).toBe(A1_JOB_NUMBER)
  })

  it('lists all four chains for the one person, with their scopes', async () => {
    // RED until P1-T05. `listFor` returns one row per chain per PERIOD — never one per
    // person — and it must carry `scope_device_serial` / `scope_site_id`, because E-4's
    // whole job is telling a human WHICH device a badge belongs to before they map it.
    const identifiers = createIdentifierService()
    const chains = await identifiers.listFor(zoghby.personId, await readerContext())

    expect(chains.map((chain) => chain.kind).toSorted()).toEqual([
      'biotime_id',
      'client_badge',
      'internal_reference',
      'statement_serial',
    ])
    const badge = chains.find((chain) => chain.kind === 'client_badge')
    expect(badge?.value).toBe(A1_CLIENT_BADGE)
    expect(badge?.scope_device_serial).toBe(A1_ATTARAT_DEVICE)
    const biotime = chains.find((chain) => chain.kind === 'biotime_id')
    expect(biotime?.value).toBe(A1_BIOTIME_ID)
    expect(biotime?.scope_site_id).toBe(zoghby.maintenanceSiteId)
    expect(chains.every((chain) => chain.person_id === zoghby.personId)).toBe(true)
  })

  it('resolves TB121 on Attarat and BioTime 12 at Maintenance to the SAME man', async () => {
    // RED until P1-T07. This is the sentence the case exists for. Two readers, two
    // numbering spaces, two scopes — one person id. Until this passes, the Maint sheet
    // and the BioTime export are two populations that only a human can reconcile, which
    // is the state the customer is actually in.
    const resolver = createIdentityResolver({ pendingInPunch: NO_PENDING_IN_PUNCH })

    const byBadge = resolvedTo(
      await resolver.resolve(A1_ATTARAT_DEVICE, zoghby.siteId, A1_CLIENT_BADGE, PUNCHED_AT),
    )
    const byBiotime = resolvedTo(
      await resolver.resolve(
        MAINTENANCE_DEVICE,
        zoghby.maintenanceSiteId,
        A1_BIOTIME_ID,
        PUNCHED_AT,
      ),
    )

    expect(byBadge.person_id).toBe(zoghby.personId)
    expect(byBiotime.person_id).toBe(zoghby.personId)
    expect(byBiotime.person_id, 'the two chains are one man').toBe(byBadge.person_id)

    // Which ROW answered matters as much as which person: E-4 and the audit trail name
    // the identifier, and a resolver that returned the person off the wrong chain would
    // be indistinguishable here from one that guessed.
    expect(byBadge.identifier_id).toBe(zoghby.identifierIds.clientBadge)
    expect(byBiotime.identifier_id).toBe(zoghby.identifierIds.biotimeId)
    expect(byBadge.identifier_id).not.toBe(byBiotime.identifier_id)
  })

  it('quarantines TB121 on a device it was never issued for, and creates nobody', async () => {
    // RED until P1-T07. The scope is load-bearing or it is decoration. A resolver that
    // matched on `value` alone would answer حسام here — a punch at another client's site
    // credited to a man who was not there, which is the exact shape of the hours the
    // corpus could not explain.
    const resolver = createIdentityResolver({ pendingInPunch: NO_PENDING_IN_PUNCH })
    const personsBefore = await countPersons()
    const identifiersBefore = await countIdentifiers()

    const result = await resolver.resolve(
      FOREIGN_DEVICE,
      zoghby.siteId,
      A1_CLIENT_BADGE,
      PUNCHED_AT,
    )

    expect(result.status).toBe('unknown_badge')
    // The union is discriminated so a caller CANNOT read a person off a quarantine; the
    // runtime shape has to agree with the type, or a `body.person_id` somewhere downstream
    // reads `undefined` and writes it to a payslip.
    expect(result).not.toHaveProperty('person_id')

    // §7-13: a badge is never turned into a person by a machine. E-4 exists precisely so
    // that a human does it, with the punch history in front of them.
    expect(await countPersons(), 'a quarantine never creates a person').toBe(personsBefore)
    expect(await countIdentifiers(), 'nor an identifier').toBe(identifiersBefore)
  })

  it('accepts a second man holding TB121 on another device', async () => {
    // GREEN TODAY. The insert is the assertion: `person_identifier_one_live_owner` keys
    // on the scope, so the same digits on two readers are two legitimate rows. The
    // customer's clients each number their own cards from 1; a schema that forbade this
    // would force somebody to invent a fake badge number, and the fake one is what would
    // end up on the punch.
    const other = await seedSecondBadgeHolder()

    const { rows } = await ownerPool().query<{ person_id: string; scope_device_serial: string }>(
      `SELECT person_id, scope_device_serial
         FROM person_identifier
        WHERE kind = 'client_badge' AND value = $1
        ORDER BY scope_device_serial`,
      [A1_CLIENT_BADGE],
    )
    expect(rows).toHaveLength(2)
    expect(rows.map((row) => row.scope_device_serial)).toEqual([A1_ATTARAT_DEVICE, GOLDEN_DEVICE])
    expect(rows.map((row) => row.person_id).toSorted()).toEqual(
      [zoghby.personId, other.personId].toSorted(),
    )
  })

  it('resolves TB121 to a different man on each of the two devices', async () => {
    // RED until P1-T07. The behavioural half of the clause above, and the one that would
    // be silently wrong: with two live TB121 rows in the estate, a resolver keyed on the
    // value alone would return `ambiguous_badge` for BOTH devices and quarantine two
    // sites' attendance, while one keyed on the value and the lowest id would credit
    // every punch to one of the two men. Both look like ordinary rows afterwards.
    const other = await seedSecondBadgeHolder()
    const resolver = createIdentityResolver({ pendingInPunch: NO_PENDING_IN_PUNCH })

    const atAttarat = resolvedTo(
      await resolver.resolve(A1_ATTARAT_DEVICE, zoghby.siteId, A1_CLIENT_BADGE, PUNCHED_AT),
    )
    // The site is irrelevant to a device-scoped chain, and is passed unchanged on purpose:
    // the row must be found by its device, not rescued by a matching site.
    const atGolden = resolvedTo(
      await resolver.resolve(GOLDEN_DEVICE, zoghby.siteId, A1_CLIENT_BADGE, PUNCHED_AT),
    )

    expect(atAttarat.person_id).toBe(zoghby.personId)
    expect(atGolden.person_id).toBe(other.personId)
    expect(atAttarat.person_id).not.toBe(atGolden.person_id)
    expect(atGolden.identifier_id).toBe(other.identifierId)
  })

  it('keys the live-owner constraint on (kind, scope, period) and on nothing wider', async () => {
    // GREEN TODAY (migration 0103). Four probes, one per axis of the key: three inserts
    // that must be ACCEPTED and one that must be refused. Sabotage check — narrowing the
    // EXCLUDE to `(value, period)`, or adding `UNIQUE (kind, value)`, fails probes 1, 3
    // and 4; widening it to accept a same-device overlap fails probe 2.
    const rival = await seedPersonFixture({ n: 11, nameAr: 'حامل على جهاز آخر' })
    const intruder = await seedPersonFixture({ n: 12, nameAr: 'ازدواج على نفس الجهاز' })
    const successor = await seedPersonFixture({ n: 13, nameAr: 'الحامل التالي للشارة' })

    // 1 · another DEVICE, same kind, same digits, same period — accepted.
    await expect(
      seedIdentifierFixture({
        id: fixtureId('CHANA1', 2),
        personId: rival.id,
        kind: 'client_badge',
        value: A1_CLIENT_BADGE,
        scopeDeviceSerial: GOLDEN_DEVICE,
      }),
    ).resolves.toMatchObject({ personId: rival.id, value: A1_CLIENT_BADGE })

    // 2 · the SAME device over an overlapping period — refused by the database, not by a
    // service check, so a path that forgets to look still cannot write it.
    await expect(
      seedIdentifierFixture({
        id: fixtureId('CHANA1', 3),
        personId: intruder.id,
        kind: 'client_badge',
        value: A1_CLIENT_BADGE,
        scopeDeviceSerial: A1_ATTARAT_DEVICE,
      }),
    ).rejects.toMatchObject({ code: EXCLUSION_VIOLATION })

    // 3 · another KIND on the same device — accepted. BioTime ids run 8–68 and a client's
    // badge series may sit anywhere; the schema does not pretend the two spaces are
    // disjoint, which is why the resolver has to quarantine the collision (next case).
    await expect(
      seedIdentifierFixture({
        id: fixtureId('CHANA1', 4),
        personId: intruder.id,
        kind: 'biotime_id',
        value: A1_CLIENT_BADGE,
        scopeDeviceSerial: A1_ATTARAT_DEVICE,
      }),
    ).resolves.toMatchObject({ kind: 'biotime_id' })

    // 4 · the same device and kind over a period that starts where حسام's ends —
    // accepted. `[from, to)`: reassigning a badge is closing one row and opening another,
    // which is what lets the previous holder's old punches keep resolving to him.
    await ownerPool().query('UPDATE person_identifier SET valid_to = $2::date WHERE id = $1', [
      zoghby.identifierIds.clientBadge,
      BADGE_REASSIGNED_ON,
    ])
    await expect(
      seedIdentifierFixture({
        id: fixtureId('CHANA1', 5),
        personId: successor.id,
        kind: 'client_badge',
        value: A1_CLIENT_BADGE,
        scopeDeviceSerial: A1_ATTARAT_DEVICE,
        validFrom: BADGE_REASSIGNED_ON,
      }),
    ).resolves.toMatchObject({ personId: successor.id })
  })

  it('quarantines the same digits under two kinds in one scope, naming both', async () => {
    // RED until P1-T07, and the reason clause 4 is worth having. BioTime 12 is حسام at
    // Maintenance; nothing stops the client's own reader there issuing a card numbered 12
    // to somebody else, because the two numbering spaces were never coordinated. The two
    // rows are both legal (probe 3 above) and both match the same punch — one by site,
    // one by device — so the resolver must hand a human the conflict rather than prefer a
    // kind. `gates/p1/identity-resolution.spec.ts` owns the general rule; this is A1's own
    // collision, in A1's own scope.
    const impostor = await seedPersonFixture({ n: 14, nameAr: 'بطاقة العميل رقم ١٢' })
    const clash = await seedIdentifierFixture({
      id: fixtureId('CHANA1', 6),
      personId: impostor.id,
      kind: 'client_badge',
      value: A1_BIOTIME_ID,
      scopeDeviceSerial: MAINTENANCE_DEVICE,
    })
    const personsBefore = await countPersons()

    const resolver = createIdentityResolver({ pendingInPunch: NO_PENDING_IN_PUNCH })
    const result = await resolver.resolve(
      MAINTENANCE_DEVICE,
      zoghby.maintenanceSiteId,
      A1_BIOTIME_ID,
      PUNCHED_AT,
    )

    // EVERY candidate, not the first two and not the lowest id: the human deciding needs
    // the whole conflict in front of them or they will decide it twice.
    expect(ambiguousIds(result).toSorted()).toEqual(
      [zoghby.identifierIds.biotimeId, clash.id].toSorted(),
    )
    expect(await countPersons(), 'a quarantine never creates a person').toBe(personsBefore)
  })
})
