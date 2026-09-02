import { USERS, type User } from '@tajwal/seed-data'
import { appPool } from '../../../src/platform/db/pool.js'
import { seedId } from '../ids.js'
import { clientId, personId, personIdentifierId, siteId, userAccountId } from './keys.js'
import { insertIdentifiers, insertPersons, internalReferenceKey } from './persons.js'

/**
 * Step 8 of the phase-1 seed: the phase-0 accounts gain their `person_id` / `client_id`
 * links, and the one «ممثل العميل» gains the `external_user_link` that starts his
 * re-verification clock (spec §6, migration 0105).
 *
 * **This is what makes the realm law true of the seeded data.** «external requires a
 * client, staff never accepts one» (spec §2.5) is deliberately NOT a CHECK — 0105's
 * header explains why: phase 0 seeded U-171 at a time when `client` did not exist, so a
 * CHECK added in 0105 would have failed against every already-seeded database, and
 * adding it `NOT VALID` would have been worse. The law is enforced in the invite path
 * and made true HERE, which makes this the only thing standing between «the law holds»
 * and «the law holds except for the one account that predates it».
 *
 * **The staff accounts get a person.** `user_account.person_id` means «this login
 * belongs to that man», and `USERS` is the customer's own list of their office staff:
 * they are people of the legal entity, and the identity register is where a person
 * lives. Their `person` rows are derived from the account — one per staff account, job
 * numbers in a reserved 88xxx band that no other seeded population uses — rather than
 * matched by NAME against the 240 site workers, which is precisely the join INV-8 and
 * case A5 exist to forbid. They hold no employment contract: Tajwal's own payroll is
 * not what this system runs.
 *
 * The external rep is NOT given a person. He is an employee of the CLIENT, and the fact
 * that nothing in Tajwal's HR events can ever deactivate him is the entire reason
 * `external_user_link` carries a clock.
 */

/**
 * The `data_scope` rows every seeded account needs to see anything at all (P1-FIX-08).
 *
 * `scoped()` FAILS CLOSED: an account with no `data_scope` row for a dimension the entity
 * carries is ANDed with `FALSE`, not waved through. Step 8 of spec §6 asks for «scopes
 * from `scope` strings mapped to sites/clients» and the first pass of this loader wrote
 * none, so a full `db:seed` left a database holding 261 persons in which every login saw
 * zero of them: `GET /persons` answered `{rows: [], total_row_count: 0}`, E-1 was empty
 * and manual gate §3.1 («press F3, type 82308 → حسام's file opens») could not pass for
 * any seeded account. The whole phase-1 gate suite missed it because every fixture writes
 * its own scope rows — the seed was the one caller that had none.
 *
 * The mapping is written out per account rather than derived from `USERS.scope`, and that
 * is deliberate: those strings are PROSE the client wrote («العملاء 1–4», «قراءة فقط —
 * الكل», «الجولدن + AMCO»). Parsing prose into an access grant is a name-keyed join
 * wearing a different hat, and a mis-parse here widens what somebody can see rather than
 * breaking loudly. Every account also holds the `legal_entity` scope, because that is the
 * dimension `employment_contract` queries scope on and the narrower rows are ANDed with
 * it, not substituted for it.
 */
const DEFAULT_LEGAL_ENTITY_ID = '00000000000000000000000000'

type SeededScope = { kind: 'legal_entity' | 'client' | 'site'; ref: string }

const EXTRA_SCOPES: Record<string, SeededScope[]> = {
  // فادي النسور, محاسب فوترة — «العملاء 1–4».
  'U-140': [
    { kind: 'client', ref: clientId('CL-01') },
    { kind: 'client', ref: clientId('CL-02') },
    { kind: 'client', ref: clientId('CL-03') },
    { kind: 'client', ref: clientId('CL-04') },
  ],
  // م. خلدون المجالي, مهندس قسم — «التعدين — شفت A» at الفوسفات — الشيدية. Scoped to the
  // SITE and not to the one department: the departments are dated rows and a department
  // that closes and reopens is a NEW row with the same code (spec §1.1), so a scope
  // pinned to today's row would silently stop resolving the day it reopens.
  'U-112': [{ kind: 'site', ref: siteId('JPMC') }],
  // سامي العبادي, مشرف موقع — «الصيانة الميكانيكية» at سمنترا. Same reasoning.
  'U-121': [{ kind: 'site', ref: siteId('CEM') }],
  // هبة القضاة, مدخلة بيانات — «الجولدن + AMCO».
  'U-160': [
    { kind: 'site', ref: siteId('GLD') },
    { kind: 'site', ref: siteId('AMCO') },
  ],
  // م. زياد حدادين, ممثل العميل — «اعتماد كشوف JPMC», the external realm's own client.
  'U-171': [{ kind: 'client', ref: clientId('CL-02') }],
  // U-104 (محاسب رواتب, «كل المواقع»), U-133 (مدير الموارد البشرية, «كل المواقع») and
  // U-152 (مدقّق داخلي, «قراءة فقط — الكل») hold the estate; the legal-entity row every
  // account gets IS that scope, and what an auditor may DO with it is a role question,
  // not a scope one.
}

/** The date the seeded grants open — the same fixed day the staff register opens. */
const SCOPE_VALID_FROM = '2020-01-01'

/** The 88xxx band: office staff, disjoint from the 240 site workers and the witnesses. */
function staffJobNumber(user: User): string {
  const digits = user.id.replace(/\D/g, '')
  return `88${digits}`
}

/** A staff account's person id, keyed on the ACCOUNT rather than on a job number. */
function staffPersonId(user: User): string {
  return personId(`staff:${user.id}`)
}

/** The corpus records «نشط» / «موقوف» on the account; the person carries the same state. */
function personStatusOf(user: User): string {
  return user.status === 'نشط' ? 'active' : 'suspended'
}

/** The client the one seeded rep approves sheets for (spec §6, manual gate step 11). */
const EXTERNAL_REP_CLIENT = 'CL-02'

/**
 * The date the staff register opens. Every seeded account predates the corpus year, so
 * a fixed date rather than a computed one: `hire_date` is NOT NULL (FR-MIG-2) and a
 * derived «today» would change the row on every re-seed.
 */
const STAFF_HIRE_DATE = '2020-01-01'

async function grantScopes(user: User): Promise<void> {
  const pool = appPool()
  const scopes: SeededScope[] = [
    { kind: 'legal_entity', ref: DEFAULT_LEGAL_ENTITY_ID },
    ...(EXTRA_SCOPES[user.id] ?? []),
  ]
  for (const scope of scopes) {
    await pool.query(
      `INSERT INTO data_scope (id, user_account_id, scope_kind, scope_ref, granted_by, valid_from)
       VALUES ($1, $2, $3, $4, 'seed', $5::date)
       ON CONFLICT (id) DO NOTHING`,
      [
        seedId('data_scope', `${user.id}:${scope.kind}:${scope.ref}`),
        userAccountId(user.id),
        scope.kind,
        scope.ref,
        SCOPE_VALID_FROM,
      ],
    )
  }
}

export async function loadUserLinks(): Promise<void> {
  const pool = appPool()
  const staff = USERS.filter((user) => user.role !== 'ممثل العميل')
  const reps = USERS.filter((user) => user.role === 'ممثل العميل')

  await insertPersons(
    staff.map((user) => ({
      id: staffPersonId(user),
      jobNumber: staffJobNumber(user),
      nameAr: user.name,
      nameEn: null,
      nationalId: null,
      nationalityCode: 'JOR',
      hireDate: STAFF_HIRE_DATE,
      birthDate: null,
      gender: null,
      status: personStatusOf(user),
      ssWage: null,
      ssEnrolled: true,
      fingerprintExempt: true,
      phone: null,
    })),
  )

  // The job number is a chain here too — spec §2.2's «the four chains are uniform»
  // applies to the register, not only to the people on site.
  await insertIdentifiers(
    staff.map((user) => ({
      id: personIdentifierId(internalReferenceKey(staffJobNumber(user))),
      personId: staffPersonId(user),
      kind: 'internal_reference',
      value: staffJobNumber(user),
      deviceSerial: null,
      scopeSiteId: null,
      validFrom: STAFF_HIRE_DATE,
      validTo: null,
    })),
  )

  for (const user of staff) {
    // A staff account carrying a client is a staff session that looks external, so
    // client_id is left alone: the «العملاء 1–4» scope on U-140 is a DATA SCOPE, which
    // is phase 0's `data_scope`, not a column on the account.
    await pool.query('UPDATE user_account SET person_id = $2 WHERE id = $1 AND person_id IS NULL', [
      userAccountId(user.id),
      staffPersonId(user),
    ])
  }

  for (const user of USERS) await grantScopes(user)

  for (const rep of reps) {
    await pool.query('UPDATE user_account SET client_id = $2 WHERE id = $1 AND client_id IS NULL', [
      userAccountId(rep.id),
      clientId(EXTERNAL_REP_CLIENT),
    ])

    // §5.8: SILENCE DEACTIVATES. `verified_at` without `reverify_due_at` is refused by
    // 0105's CHECK, and an account with neither is one that never lapses — the exact
    // hole the table was created to close. The rep was verified sixty days ago on the
    // contract's own ninety-day cadence (`commercial_contract.external_reverify_days`,
    // copied at invitation time rather than read live), which leaves him due in thirty
    // — spec §6's «`reverify_due_at` 30 days out» with the interval still the
    // contract's, rather than a thirty-day cadence invented for the seed.
    await pool.query(
      `INSERT INTO external_user_link
         (user_account_id, client_id, contact_email, sponsor_contact, verified_at,
          reverify_due_at, reverify_interval_days, invited_by, invited_at)
       VALUES ($1, $2, $3, $4, now() - interval '60 days', now() + interval '30 days',
               90, 'seed', now() - interval '60 days')
       ON CONFLICT DO NOTHING`,
      [
        userAccountId(rep.id),
        clientId(EXTERNAL_REP_CLIENT),
        `${rep.id.toLowerCase()}@client.example`,
        rep.name,
      ],
    )
  }
}
