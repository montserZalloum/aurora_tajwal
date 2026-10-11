import {
  DOMAIN_ERROR_CODES,
  DomainError,
  archiveLookupSchema,
  createBankSchema,
  createNationalitySchema,
  upsertDisbursementProfileSchema,
} from '@tajwal/contracts'
import { beforeEach, describe, expect, it } from 'vitest'
import { createDisbursementService } from '../../../src/kernel/identity/onboarding/index.js'
import {
  createLookupReferenceRegistry,
  createLookupService,
} from '../../../src/kernel/lookups/index.js'
import type { WriteContext } from '../../../src/platform/db/repository.js'
import { fixtureId } from '../../fixtures/p0/index.js'
import {
  ORG_VALID_FROM,
  type LookupsFixture,
  seedDisbursementFixture,
  seedLookupsFixture,
  seedPersonFixture,
} from '../../fixtures/p1/index.js'
import { ownerPool } from '../../setup.js'

/**
 * Phase-1 exit gate — gate.md §2, row `gates/p1/lookups.spec.ts` (`FR-EMP-6`,
 * requirements §7-7): "banks are a lookup with SWIFT; a disbursement profile with a
 * free-text bank name is rejected; archive keeps the row and blocks new references".
 *
 * The corpus is unusually concrete about why this row exists. Today the customer's
 * payment column holds **twelve spellings of the same banks**, mixed in with
 * «موقف للمخالصة» and «تمت المخالصة» — and «موقف للمخالصة» also turns up in the IBAN
 * column (requirements.md, `FR-PAY-17`(a) and (c)). The remediation list states it in one
 * line: «free-text bank names replaced by a bank lookup» (§362), and the screen catalogue
 * spells it in Arabic on A-6 — «والبنوك (قائمة مغلقة لا نص حر)». `FR-PAY-17`(c) then makes
 * the per-channel requirement explicit: bank ⇒ IBAN + Swift + **bank from a lookup, not
 * free text**. The failure this prevents is not untidiness. It is a payment that leaves
 * and does not arrive, because a name was typed twice, two different ways — and L8 adds
 * the sharper version of it, NBSP-polluted Swift codes that look correct on screen.
 *
 * So "never free text" is asserted here as three separate claims, because an
 * implementation can satisfy any one of them and still ship the defect:
 *
 *   THE TABLE gives free text nowhere to go. `person_disbursement_profile` has exactly
 *   one bank-shaped column and it is a foreign key. A migration that later adds
 *   `bank_name TEXT` "just for the import" is what this scan exists to fail on.
 *
 *   THE PAYLOAD refuses a bank transfer that names its bank in prose. A `bank` channel
 *   with an IBAN, a SWIFT and no `bank_id` is a 422 pointing at `bank_id`.
 *
 *   THE SERVICE refuses a NEW reference to a bank that has been archived, and — this is
 *   the half an archive usually gets wrong — keeps every EXISTING reference resolving.
 *   INV-10: the row stays, the next reference does not. An archive that blocks nothing is
 *   the whole failure mode; an archive that deletes is the other one, and it makes
 *   February's payment file unexplainable in March.
 *
 * Red until P1-T04 replaces the throwing factories in `api/src/kernel/lookups/index.ts`.
 * The schema and table claims are GREEN TODAY — migration 0102/0104 and
 * `packages/contracts` have landed — and each one carries a note saying what would turn
 * it red, because a scan nobody can break is a scan nobody should trust.
 */

/** The two banks `seedLookupsFixture` puts in the catalogue, with their real BICs. */
const AHLI_SWIFT = 'JONBJOAX'
const ARAB_SWIFT = 'ARABJOAX'

/** One of the twelve spellings the corpus column actually held, as free text. */
const BANK_AS_PROSE = 'البنك الأهلي الأردني'

const ARCHIVE_REASON = 'توقف التعامل مع هذا البنك — أرشفة من قائمة البنوك'

const CTX: WriteContext = {
  actorId: fixtureId('USERLOOKUPADMIN', 1),
  actorRole: 'super_admin',
  realm: 'staff',
  requestId: fixtureId('REQLOOKUPS', 1),
}

/** `noUncheckedIndexedAccess` makes `rows[0]` optional; a missing row is a failure. */
function only<T>(rows: readonly T[], what: string): T {
  const row = rows[0]
  if (row === undefined) throw new Error(`expected one ${what} and found none`)
  return row
}

async function refused(attempt: () => Promise<unknown>): Promise<DomainError> {
  let allowed: unknown
  try {
    allowed = await attempt()
  } catch (error) {
    if (error instanceof DomainError) return error
    throw error
  }
  throw new Error(
    `the reference was allowed (it returned ${JSON.stringify(allowed)}); it must be refused`,
  )
}

/**
 * Every string anywhere in `details`. The gate requires the refused id to be IN the
 * envelope — a 409 that says only "archived" sends the operator reading the whole
 * dropdown — without dictating whether P1-T04 calls the field `ids`, `lookup_ids` or
 * `references`, which is presentation and not contract.
 */
function stringsIn(value: unknown): string[] {
  if (typeof value === 'string') return [value]
  if (Array.isArray(value)) return value.flatMap(stringsIn)
  if (typeof value === 'object' && value !== null) {
    return Object.values(value as Record<string, unknown>).flatMap(stringsIn)
  }
  return []
}

async function countOf(sql: string, params: unknown[]): Promise<number> {
  // Counts come back from pg as STRINGS (the INT8 type-parser override in platform/db).
  const { rows } = await ownerPool().query<{ count: string }>(sql, params)
  return Number(rows[0]?.count ?? '0')
}

/** The columns of one table, so a scan can say what a table does and does not offer. */
async function columnsOf(table: string): Promise<string[]> {
  const { rows } = await ownerPool().query<{ column_name: string }>(
    `SELECT column_name FROM information_schema.columns
      WHERE table_schema = 'public' AND table_name = $1 ORDER BY column_name`,
    [table],
  )
  return rows.map((row) => row.column_name)
}

describe('A-6 · a bank is a LOOKUP with a SWIFT code (FR-EMP-6, §7-7)', () => {
  let lookups: LookupsFixture

  beforeEach(async () => {
    // Per TEST: setup.ts truncates in a `beforeEach`, so a `beforeAll` catalogue is gone
    // before the first case runs.
    lookups = await seedLookupsFixture()
  })

  it('lists the catalogue with each row\'s SWIFT code', async () => {
    const service = createLookupService()
    const banks = await service.list('banks')

    // The values come from the fixture, not from the implementation: two real Jordanian
    // BICs, which is the shape a payment file carries.
    const bySwift = Object.fromEntries(banks.map((bank) => [bank.name_ar, bank.swift]))
    expect(bySwift).toEqual({ 'البنك الأهلي': AHLI_SWIFT, 'البنك العربي': ARAB_SWIFT })
    expect(banks.map((bank) => bank.name_ar).sort()).toEqual(['البنك الأهلي', 'البنك العربي'])
    expect(
      banks.every((bank) => bank.archived_at === null),
      'a freshly seeded catalogue is entirely live',
    ).toBe(true)
  })

  it('carries a usage count, so the archive decision is taken with the number in view', async () => {
    // spec §4: "usage count in the list". Archiving a bank forty men are paid through is
    // a decision the operator can only take with the forty in front of them, and the
    // count and the refusal that follows must come from the SAME registry — otherwise the
    // dialog says zero and the next write is refused, or the reverse.
    const person = await seedPersonFixture({ n: 1 })
    await seedDisbursementFixture({ personId: person.id, bankId: lookups.bankIds[0] })

    const service = createLookupService()
    const banks = await service.list('banks')
    const counts = Object.fromEntries(banks.map((bank) => [bank.name_ar, bank.usage_count]))

    // One live disbursement profile names AHLI and nothing names ARAB. Both numbers come
    // from the fixture world above, never from what the implementation happened to count.
    expect(counts).toEqual({ 'البنك الأهلي': 1, 'البنك العربي': 0 })
  })

  it('validates the BIC instead of accepting whatever was typed', async () => {
    // GREEN TODAY — `swiftCode` shipped in packages/contracts. It would go red if the
    // regex were relaxed to `z.string()`, which is exactly the edit somebody makes when
    // an import row will not load. L8 in the corpus is the reason it must not be: the
    // sheets carry NBSP-polluted Swift codes that look perfect on screen.
    const bic = (swift: string | null): boolean =>
      createBankSchema.safeParse({ code: 'TEST', name_ar: 'بنك', swift }).success

    expect(bic(AHLI_SWIFT), 'eight characters').toBe(true)
    expect(bic('CBJOJOAXXXX'), 'eleven, with a branch suffix').toBe(true)
    expect(bic(null), 'several local banks are paid by IBAN alone').toBe(true)
    expect(bic('JONB JOAX'), 'a space is not part of a BIC').toBe(false)
    // \u00A0 written as an escape, not pasted: an invisible byte in a spec is a spec
    // nobody can review, and prettier or an editor would silently normalise it away.
    expect(bic('JONB\u00A0JOAX'), 'and neither is a non-breaking one (L8)').toBe(false)
    expect(bic('jonbjoax'), 'a BIC is upper case on the wire').toBe(false)
    expect(bic('البنك الأهلي'), 'and a name is not a code at all').toBe(false)
  })

  it('keeps nationality ISO codes required and visible', async () => {
    expect(createNationalitySchema.safeParse({ name_ar: 'أردني', name_en: null }).success).toBe(false)
    expect(createNationalitySchema.safeParse({ code: 'JOR', name_ar: 'أردني', name_en: null }).success).toBe(true)
    const rows = await createLookupService().list('nationalities')
    expect(rows.length).toBeGreaterThan(0)
    expect(rows.some((row) => row.code === 'JOR')).toBe(true)
  })

  it('refuses a duplicate nationality ISO code (the retained external identifier) with a handled 409', async () => {
    const service = createLookupService()
    const rows = await service.list('nationalities')
    expect(rows.length).toBeGreaterThan(0)
    const code = rows[0]!.code
    const duplicate = await refused(() => service.create('nationalities', {
      code,
      name_ar: 'اسم جنسية مختلف',
      name_en: null,
    }, CTX))

    expect(duplicate.code).toBe(DOMAIN_ERROR_CODES.LookupCodeExists)
    expect(duplicate.details?.['code']).toBe(code)
  })
})

describe('§7-7 · a disbursement profile names a bank_id, never a bank name', () => {
  let lookups: LookupsFixture

  beforeEach(async () => {
    lookups = await seedLookupsFixture()
  })

  it('gives free text nowhere to live: the only bank column is the foreign key', async () => {
    // GREEN TODAY (migration 0104). It goes red the day a migration adds `bank_name` or
    // `bank_text` to make an import load — which is precisely how the customer's own
    // column came to hold twelve spellings of the same three banks.
    const bankish = (await columnsOf('person_disbursement_profile')).filter((column) =>
      column.includes('bank'),
    )
    expect(bankish, 'one bank column, and it is an id').toEqual(['bank_id'])

    const { rows } = await ownerPool().query<{ foreign_table: string; foreign_column: string }>(
      `SELECT ccu.table_name AS foreign_table, ccu.column_name AS foreign_column
         FROM information_schema.table_constraints tc
         JOIN information_schema.key_column_usage kcu
           ON kcu.constraint_name = tc.constraint_name
         JOIN information_schema.constraint_column_usage ccu
           ON ccu.constraint_name = tc.constraint_name
        WHERE tc.constraint_type = 'FOREIGN KEY'
          AND tc.table_schema = 'public'
          AND tc.table_name = 'person_disbursement_profile'
          AND kcu.column_name = 'bank_id'`,
    )
    const fk = only(rows, 'bank_id foreign key')
    expect([fk.foreign_table, fk.foreign_column]).toEqual(['bank', 'id'])
  })

  it('refuses a bank that is not in the catalogue with SQLSTATE 23503', async () => {
    // GREEN TODAY. The foreign key is what makes "from the lookup" true of the seed, the
    // importer and phase 3's replay as well as of the screen somebody remembered.
    const person = await seedPersonFixture({ n: 2 })

    await expect(
      ownerPool().query(
        `INSERT INTO person_disbursement_profile
           (id, person_id, channel, bank_id, iban, swift, valid_from, created_by)
         VALUES ($1, $2, 'bank', $3, $4, $5, $6::date, 'gate')`,
        [
          fixtureId('DSBMGHOST', 1),
          person.id,
          fixtureId('BANKGHOST', 1),
          'JO94CBJO0010000000000131000302',
          'CBJOJOAX',
          ORG_VALID_FROM,
        ],
      ),
    ).rejects.toMatchObject({ code: '23503' })
  })

  it('refuses a bank transfer that names its bank in prose, pointing at bank_id', async () => {
    // GREEN TODAY — `upsertDisbursementProfileSchema`'s superRefine. This is the clause
    // the corpus is about: a row with an IBAN, a SWIFT and «البنك الأهلي الأردني» typed
    // where the id belongs is exactly what today's column holds, and it must not parse.
    const named = upsertDisbursementProfileSchema.safeParse({
      channel: 'bank',
      bank_name: BANK_AS_PROSE,
      iban: 'JO94CBJO0010000000000131000302',
      swift: 'CBJOJOAX',
      account_name_en: 'HUSSAM AL ZOGHBY',
      valid_from: ORG_VALID_FROM,
    })

    expect(named.success, 'a bank named in prose is not a bank').toBe(false)
    const paths = named.success ? [] : named.error.issues.map((issue) => issue.path.join('.'))
    expect(paths, 'and the form is told which input is wrong').toContain('bank_id')

    // The positive control, and the reason the prose can never reach the table even from
    // a client that insists on sending it: the same payload with a real `bank_id` parses,
    // and the unknown key is not carried through.
    const proper = upsertDisbursementProfileSchema.safeParse({
      channel: 'bank',
      bank_name: BANK_AS_PROSE,
      bank_id: lookups.bankIds[0],
      iban: 'JO94CBJO0010000000000131000302',
      swift: 'CBJOJOAX',
      account_name_en: 'HUSSAM AL ZOGHBY',
      valid_from: ORG_VALID_FROM,
    })
    expect(proper.success).toBe(true)
    expect(
      proper.success ? Object.keys(proper.data) : [],
      'the free-text bank name is not part of the shape at all',
    ).not.toContain('bank_name')
  })

  it('refuses a NEW reference to an archived bank with 409 ArchivedReference', async () => {
    // The service half of «never free text»: the id has to name a bank that is still
    // offered. `assertReferenceable` is the one place that refusal lives, called by every
    // service that writes a lookup foreign key — kernel/identity for `nationality_id` and
    // `contract_type_id`, the disbursement write for `bank_id`.
    const service = createLookupService()
    await service.archive('banks', lookups.bankIds[1], archiveLookupSchema.parse({}), CTX)

    const error = await refused(() =>
      service.assertReferenceable('banks', [lookups.bankIds[1]]),
    )
    expect(error.code).toBe(DOMAIN_ERROR_CODES.ArchivedReference)
    expect(error.status).toBe(409)
    expect(
      stringsIn(error.details),
      'the envelope names the row, so the operator is not sent reading the dropdown',
    ).toContain(lookups.bankIds[1])
  })
})

describe('INV-10 · archiving keeps the row and blocks only the NEXT reference', () => {
  let lookups: LookupsFixture
  let personId: string

  beforeEach(async () => {
    lookups = await seedLookupsFixture()
    const person = await seedPersonFixture({ n: 1 })
    personId = person.id
    // A live bank transfer through the bank that is about to be archived: the February
    // payment file that still has to be explicable in March.
    await seedDisbursementFixture({ personId, bankId: lookups.bankIds[0] })
  })

  it('sets archived_at, returns the row, and deletes nothing', async () => {
    const service = createLookupService()
    const archived = await service.archive(
      'banks',
      lookups.bankIds[0],
      archiveLookupSchema.parse({ reason: ARCHIVE_REASON }),
      { ...CTX, reason: ARCHIVE_REASON },
    )

    expect(archived.id).toBe(lookups.bankIds[0])
    expect(archived.archived_at, 'archived is a timestamp, not an absence').not.toBeNull()
    expect(archived.swift, 'and the row still says everything it said before').toBe(AHLI_SWIFT)

    // Read back from the table, not from the return value: a service that deleted the row
    // could still hand back the object it had just removed.
    expect(
      await countOf('SELECT count(*)::text AS count FROM bank WHERE id = $1', [
        lookups.bankIds[0],
      ]),
      'a lookup you can delete is a payslip you cannot explain two years later',
    ).toBe(1)
    expect(await countOf('SELECT count(*)::text AS count FROM bank', [])).toBe(2)
  })

  it('leaves the EXISTING disbursement profile resolving its bank', async () => {
    const service = createLookupService()
    await service.archive(
      'banks',
      lookups.bankIds[0],
      archiveLookupSchema.parse({ reason: ARCHIVE_REASON }),
      { ...CTX, reason: ARCHIVE_REASON },
    )

    const { rows } = await ownerPool().query<{ name_ar: string; swift: string }>(
      `SELECT b.name_ar, b.swift
         FROM person_disbursement_profile p JOIN bank b ON b.id = p.bank_id
        WHERE p.person_id = $1`,
      [personId],
    )
    const joined = only(rows, 'profile → bank')
    expect(joined.name_ar, 'last month\'s payment still names a real bank').toBe('البنك الأهلي')
    expect(joined.swift).toBe(AHLI_SWIFT)
  })

  it('keeps the archived row on the list, with the count that explains why', async () => {
    const service = createLookupService()
    await service.archive(
      'banks',
      lookups.bankIds[0],
      archiveLookupSchema.parse({ reason: ARCHIVE_REASON }),
      { ...CTX, reason: ARCHIVE_REASON },
    )

    // A-6 exists to explain the dropdowns; a row that vanishes explains nothing, and the
    // count is what tells the operator the archived row is still reachable from history.
    const listed = await service.list('banks', { includeArchived: true })
    const archived = listed.find((bank) => bank.id === lookups.bankIds[0])
    expect(archived, 'the archived bank is still listed').toBeDefined()
    expect(archived?.archived_at).not.toBeNull()
    expect(archived?.usage_count, 'one live profile still points at it').toBe(1)
  })

  it('still accepts a reference to a bank that is NOT archived', async () => {
    // The mirror image, and the reason it is here: `assertReferenceable` that threw for
    // every id would pass the refusal case above and make the disbursement tab unusable.
    // An archive that blocks everything is not safer than one that blocks nothing.
    const service = createLookupService()
    await service.archive(
      'banks',
      lookups.bankIds[0],
      archiveLookupSchema.parse({ reason: ARCHIVE_REASON }),
      { ...CTX, reason: ARCHIVE_REASON },
    )

    await expect(
      service.assertReferenceable('banks', [lookups.bankIds[1]]),
    ).resolves.toBeUndefined()
  })
})

describe('A-6 · one registry defines what a "use" is', () => {
  let lookups: LookupsFixture

  beforeEach(async () => {
    lookups = await seedLookupsFixture()
  })

  it('knows which column points at a bank, and at a nationality, and at a contract type', async () => {
    // The count on the archive dialog and the rule that refuses the next reference read
    // the SAME registry. Two lists would drift the first time a phase adds a column, and
    // the drift is silent: the dialog reports zero uses for a row forty men depend on.
    const registry = createLookupReferenceRegistry()

    expect(
      registry.forKind('banks').map((ref) => `${ref.table}.${ref.column}`),
      'requirements §7-7, expressed as a foreign key the registry can find',
    ).toContain('person_disbursement_profile.bank_id')
    expect(registry.forKind('nationalities').map((ref) => `${ref.table}.${ref.column}`)).toContain(
      'person.nationality_id',
    )
    expect(
      registry.forKind('contract-types').map((ref) => `${ref.table}.${ref.column}`),
    ).toContain('employment_contract.contract_type_id')
    expect(registry.forKind('allowance-types').map((ref) => `${ref.table}.${ref.column}`)).toContain('contract_allowance.allowance_type_id')
    expect(registry.forKind('settlement-categories').map((ref) => `${ref.table}.${ref.column}`)).toContain('payslip_line.settlement_category_id')
    expect(registry.forKind('non-labor-kinds').map((ref) => `${ref.table}.${ref.column}`)).toContain('non_labor_item.kind_id')
    expect(
      registry.forKind('banks').every((ref) => ref.kind === 'banks'),
      'forKind returns this kind and no other',
    ).toBe(true)
  })

  it('declares no reference to a column that does not exist', async () => {
    // The registry is a hand-written map, so it can name a column a later migration
    // renamed or dropped. Nothing would fail loudly: the usage count would simply read
    // zero for every row of that kind, and the archive dialog would invite an operator to
    // retire a bank that half the payroll is paid through.
    const registry = createLookupReferenceRegistry()
    const declared = registry.all()
    expect(declared.length, 'the registry is not empty').toBeGreaterThan(0)

    const missing: string[] = []
    for (const reference of declared) {
      if (!(await columnsOf(reference.table)).includes(reference.column)) {
        missing.push(`${reference.table}.${reference.column} (${reference.kind})`)
      }
    }
    expect(missing, 'every declared reference points at a real column').toEqual([])
  })

  it('counts a use through the registry, not through a hand-written query', async () => {
    // The behavioural half of the case above: a bank with two live profiles counts two,
    // and the number moves with the fixture rather than with the implementation.
    const first = await seedPersonFixture({ n: 3 })
    const second = await seedPersonFixture({ n: 4 })
    // Distinct `n`: `seedDisbursementFixture` derives its primary key from it, so two
    // calls at the default would collide on one id rather than seed two profiles.
    await seedDisbursementFixture({ n: 3, personId: first.id, bankId: lookups.bankIds[1] })
    await seedDisbursementFixture({ n: 4, personId: second.id, bankId: lookups.bankIds[1] })

    const service = createLookupService()
    const banks = await service.list('banks')
    const arab = banks.find((bank) => bank.name_ar === 'البنك العربي')
    expect(arab?.usage_count).toBe(2)
    expect(banks.find((bank) => bank.name_ar === 'البنك الأهلي')?.usage_count).toBe(0)
  })
})

describe('R10 · name-only lookups are unique while live', () => {
  beforeEach(async () => {
    await seedLookupsFixture()
  })

  const cases = [
    ['contract-types', { name_ar: 'نوع اختبار L4', name_en: null }],
    ['banks', { name_ar: 'بنك اختبار L4', name_en: null, swift: null }],
    ['allowance-types', { name_ar: 'بدل اختبار L4', kind: 'allowance', taxable: false, prorated: true }],
    ['settlement-categories', { name_ar: 'فئة اختبار L4', sign: 1 }],
    ['non-labor-kinds', { name_ar: 'نوع عمالي اختبار L4' }],
    ['exchange-houses', { name_ar: 'صرافة اختبار L4', name_en: null }],
  ] as const

  it.each(cases)('%s accepts a name without a code and refuses live duplicates in Arabic', async (kind, input) => {
    const service = createLookupService()
    const name = input.name_ar
    const created = await service.create(kind, input as never, CTX)
    expect(created.name_ar).toBe(name)

    const duplicate = await refused(() => service.create(kind, input as never, CTX))
    expect(duplicate.code).toBe(DOMAIN_ERROR_CODES.LookupNameExists)
    expect(duplicate.status).toBe(409)
    expect(duplicate.messageAr).toContain(name)

    await service.archive(kind, created.id, { reason: null }, CTX)
    const replacement = await service.create(kind, input as never, CTX)
    expect(replacement.name_ar).toBe(name)

    const unarchive = await refused(() => service.unarchive(kind, created.id, { reason: null }, CTX))
    expect(unarchive.code).toBe(DOMAIN_ERROR_CODES.LookupNameExists)
    expect(unarchive.messageAr).toContain(name)
  })

  it.each(cases)('%s searches by name and orders name matches by name', async (kind, input) => {
    const service = createLookupService()
    const first = { ...input, name_ar: `${input.name_ar} A` }
    const last = { ...input, name_ar: `${input.name_ar} Z` }
    await service.create(kind, first as never, CTX)
    await service.create(kind, last as never, CTX)
    const rows = await service.list(kind, { q: `${input.name_ar} ` })
    expect(rows).toHaveLength(2)
    expect(rows.map((row) => row.name_ar)).toEqual([first.name_ar, last.name_ar])
  })
})


// ── §7-7 applied twice more: the BIC and the house (0611) ──────────────────
//
// The bank became a lookup because a name typed twice two different ways is a payment
// file that bounces. Two fields on the same row were still typed after that:
//
//   · the SWIFT, which is what the payment file actually carries, and which L8 shows
//     arriving NBSP-polluted — correct on screen, wrong on the wire;
//   · the exchange house, free text against the channel I1 puts 346 of 456 shutdown rows
//     on and I6 puts 141,220 JOD through with no coordinates at all.
//
// Both are now derived from, or chosen from, the catalogue. The claim under test is not
// "the form has a select" — it is that the SERVICE writes the catalogue's value whatever
// the caller sends, because the form is one caller and the importer, the seed and phase
// 3's replay are the others.

describe('§7-7 · the coordinates are derived from the catalogue, never typed', () => {
  let lookups: LookupsFixture
  let personId: string

  beforeEach(async () => {
    lookups = await seedLookupsFixture()
    personId = (await seedPersonFixture({ n: 5 })).id
  })

  const bankTransfer = (overrides: Record<string, unknown> = {}) =>
    upsertDisbursementProfileSchema.parse({
      channel: 'bank',
      bank_id: lookups.bankIds[0],
      iban: 'JO94CBJO0010000000000131000302',
      account_name_en: 'ATWIL ALI SALEM',
      valid_from: ORG_VALID_FROM,
      ...overrides,
    })

  it('saves a bank transfer that names only the bank, and stores the bank\'s own BIC', async () => {
    // The save that could not succeed before: the payload has no `swift` key at all, and
    // the only bank-shaped thing in it is the id. What lands on the row is `bank.swift`.
    const saved = await createDisbursementService().upsert(personId, bankTransfer(), CTX.actorId)

    expect(saved.bank_id).toBe(lookups.bankIds[0])
    expect(saved.swift, 'the BIC is not the one on the chosen bank\'s catalogue row').toBe(
      AHLI_SWIFT,
    )

    // Read back through the service, so the assertion is about the ROW and not about the
    // object the write happened to return.
    const live = await createDisbursementService().get(personId, ORG_VALID_FROM)
    expect(live?.swift).toBe(AHLI_SWIFT)
  })

  it('ignores a SWIFT a caller sends anyway, and writes the catalogue\'s', async () => {
    // A client that keeps sending the old field must not be able to put a BIC on a man\'s
    // profile that the bank does not have — which is the whole failure L8 records, and
    // the reason this is enforced in the service and not only in the form.
    const forged = { ...bankTransfer(), swift: 'WRONGJOA' } as Parameters<
      ReturnType<typeof createDisbursementService>['upsert']
    >[1]

    const saved = await createDisbursementService().upsert(personId, forged, CTX.actorId)
    expect(saved.swift, 'a typed BIC reached the row').toBe(AHLI_SWIFT)
  })

  it('leaves the BIC null for a bank paid by IBAN alone, rather than refusing the save', async () => {
    // `bank.swift` is nullable and phase 5\'s `bankChannelDataSchema` marks it nullish:
    // several local banks are paid by IBAN alone. Requiring a SWIFT of the PAYLOAD — which
    // is what the schema used to do — made those banks unusable the moment the operator
    // stopped being allowed to invent one.
    const noBic = fixtureId('BANKNOBIC', 1)
    await ownerPool().query(
      `INSERT INTO bank (id, name_ar, swift) VALUES ($1, 'بنك بلا سويفت', NULL)
       ON CONFLICT DO NOTHING`,
      [noBic],
    )

    const saved = await createDisbursementService().upsert(
      personId,
      bankTransfer({ bank_id: noBic }),
      CTX.actorId,
    )
    expect(saved.bank_id).toBe(noBic)
    expect(saved.swift).toBeNull()
  })

  it('takes the exchange house from the catalogue and stores its name as a snapshot', async () => {
    const saved = await createDisbursementService().upsert(
      personId,
      upsertDisbursementProfileSchema.parse({
        channel: 'exchange_house',
        exchange_house_id: lookups.exchangeHouseIds[0],
        valid_from: ORG_VALID_FROM,
      }),
      CTX.actorId,
    )

    expect(saved.exchange_house_id).toBe(lookups.exchangeHouseIds[0])
    // The NAME is derived, for the reason the BIC is: phase 5 copies the coordinates into
    // `payment_instruction.channel_data` at creation and never re-reads them (PD-375), so
    // the row has to carry the name that was true the day it was written.
    expect(saved.exchange_house).toBe('العلاونة للصرافة')
  })

  it('refuses an exchange-house transfer that names its house in prose', () => {
    // The corpus column\'s own failure mode, one channel over. A house typed where the id
    // belongs must not parse, and the form must be told WHICH input is wrong.
    const named = upsertDisbursementProfileSchema.safeParse({
      channel: 'exchange_house',
      exchange_house: 'العلاونة للصرافة',
      valid_from: ORG_VALID_FROM,
    })
    expect(named.success, 'a house named in prose is not a house').toBe(false)
    const paths = named.success ? [] : named.error.issues.map((issue) => issue.path.join('.'))
    expect(paths).toContain('exchange_house_id')
  })

  it('refuses a NEW reference to an archived house, and keeps the existing one resolving', async () => {
    const lookupService = createLookupService()
    const disbursement = createDisbursementService()

    // A man already paid through the house that is about to be retired.
    const existing = await disbursement.upsert(
      personId,
      upsertDisbursementProfileSchema.parse({
        channel: 'exchange_house',
        exchange_house_id: lookups.exchangeHouseIds[1],
        valid_from: ORG_VALID_FROM,
      }),
      CTX.actorId,
    )

    await lookupService.archive(
      'exchange-houses',
      lookups.exchangeHouseIds[1],
      archiveLookupSchema.parse({ reason: 'أُغلق الفرع' }),
      { ...CTX, reason: 'أُغلق الفرع' },
    )

    // INV-10, both halves. The row stays and the man keeps being paid…
    const live = await disbursement.get(personId, ORG_VALID_FROM)
    expect(live?.id).toBe(existing.id)
    expect(live?.exchange_house).toBe('الخالدي للصرافة')

    // …and the NEXT reference is refused, with the id in the envelope.
    const second = await seedPersonFixture({ n: 6 })
    const error = await refused(() =>
      disbursement.upsert(
        second.id,
        upsertDisbursementProfileSchema.parse({
          channel: 'exchange_house',
          exchange_house_id: lookups.exchangeHouseIds[1],
          valid_from: ORG_VALID_FROM,
        }),
        CTX.actorId,
      ),
    )
    expect(error.code).toBe(DOMAIN_ERROR_CODES.ArchivedReference)
    expect(error.status).toBe(409)
    expect(stringsIn(error.details)).toContain(lookups.exchangeHouseIds[1])
  })

  it('refuses a house that is not in the catalogue at all, pointing at exchange_house_id', async () => {
    const error = await refused(() =>
      createDisbursementService().upsert(
        personId,
        upsertDisbursementProfileSchema.parse({
          channel: 'exchange_house',
          exchange_house_id: fixtureId('EXCHGHOST', 1),
          valid_from: ORG_VALID_FROM,
        }),
        CTX.actorId,
      ),
    )
    expect(error.status).toBe(422)
    expect(stringsIn(error.details)).toContain('exchange_house_id')
  })

  it('does not book a house against a channel that is not paid through one', async () => {
    // A form that has just switched «شركة صرافة» → «حوالة بنكية» still holds the house it
    // was showing a moment ago. The row must not keep it: `usage_count` counts the
    // profiles pointing at a house, and it is the number the archive dialog is decided
    // on — a branch that closed last year must not read eight men still on it.
    const saved = await createDisbursementService().upsert(
      personId,
      bankTransfer({ exchange_house_id: lookups.exchangeHouseIds[0] }),
      CTX.actorId,
    )

    expect(saved.channel).toBe('bank')
    expect(saved.exchange_house_id, 'a bank transfer booked a use of an exchange house').toBeNull()
    expect(saved.exchange_house).toBeNull()

    const house = (await createLookupService().list('exchange-houses')).find(
      (row) => row.id === lookups.exchangeHouseIds[0],
    )
    expect(house?.usage_count, 'the archive dialog would count a bank transfer as a use').toBe(0)
  })

  /**
   * The behaviour 0611 must NOT have changed. One channel live on any day, a change is a
   * successor, and the predecessor is closed at the successor\'s own `valid_from` — which
   * is what lets phase 5 read the profile that was live on a settlement date.
   */
  it('still writes a dated successor, leaving both rows readable as-of their own days', async () => {
    const disbursement = createDisbursementService()

    const first = await disbursement.upsert(personId, bankTransfer(), CTX.actorId)
    const second = await disbursement.upsert(
      personId,
      upsertDisbursementProfileSchema.parse({
        channel: 'exchange_house',
        exchange_house_id: lookups.exchangeHouseIds[0],
        valid_from: '2026-03-01',
      }),
      CTX.actorId,
    )

    expect(second.id, 'the successor overwrote its predecessor').not.toBe(first.id)

    // February still pays into the bank, with the BIC that was true in February.
    const inFebruary = await disbursement.get(personId, '2026-02-15')
    expect(inFebruary?.id).toBe(first.id)
    expect(inFebruary?.channel).toBe('bank')
    expect(inFebruary?.swift).toBe(AHLI_SWIFT)

    // March pays through the house. `[from, to)`: 03-01 belongs to the successor, and the
    // predecessor\'s last covered day is 02-28 — zero overlapping days and zero gap.
    const onTheDay = await disbursement.get(personId, '2026-03-01')
    expect(onTheDay?.id).toBe(second.id)
    expect(onTheDay?.channel).toBe('exchange_house')

    const { rows } = await ownerPool().query<{ count: string }>(
      `SELECT count(*)::text AS count FROM person_disbursement_profile WHERE person_id = $1`,
      [personId],
    )
    expect(Number(only(rows, 'profile count').count), 'the chain is two rows, not one').toBe(2)
  })

  it('still refuses a second profile starting on a day one already starts on', async () => {
    const disbursement = createDisbursementService()
    await disbursement.upsert(personId, bankTransfer(), CTX.actorId)

    const error = await refused(() =>
      disbursement.upsert(
        personId,
        upsertDisbursementProfileSchema.parse({
          channel: 'exchange_house',
          exchange_house_id: lookups.exchangeHouseIds[0],
          valid_from: ORG_VALID_FROM,
        }),
        CTX.actorId,
      ),
    )
    // A channel change is a successor from a LATER date, never an edit of the row that
    // already starts today — `[from, to)` with from = to is a zero-length period.
    expect(error.code).toBe(DOMAIN_ERROR_CODES.DatedRowStarted)
    expect(error.status).toBe(409)
  })
})
