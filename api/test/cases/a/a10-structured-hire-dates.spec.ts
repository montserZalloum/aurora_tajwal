import { createPersonSchema } from '@tajwal/contracts'
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest'
import { A10_HIRE_DATE, A10_RAW_NAME } from '../../../db/seed/p1/witnesses.js'
import { fixtureId } from '../../fixtures/p0/index.js'
import {
  A10_CONTRACT_TAG_NAME,
  defaultLegalEntityId,
  witnessRajab,
  type RajabFixture,
} from '../../fixtures/p1/index.js'
import { ownerPool } from '../../setup.js'
import { createTestApp, type TestApp } from '../../support/app.js'

/**
 * Case A10 — رجب عبد الحميد, gate.md §2 row `a10-structured-hire-dates.spec.ts`:
 *
 *   "`person.hire_date` is `NOT NULL` (insert without it fails at the schema);
 *    `POST /persons` with `name_ar = \"رجب عبد الحميد سليمان 10-6-2026\"` → 422 pointing at
 *    `hire_date`; the witness person has `hire_date = 2026-06-10` and the tag «يوجد بصمة» on
 *    his contract (`applies_to` includes contract)"
 *
 * The corpus (requirements §10 A10; the Tadamon workbooks): there was no hire-date column.
 * The date was typed into the end of the man's name — «رجب عبد الحميد سليمان 10-6-2026» — so
 * end of service could not be computed for anybody, the name could not be used to look him
 * up, and «يوجد بصمه» was written in the margin beside some of the rows. The date was in the
 * file the whole time. It was in the wrong column, which is the same as not being there.
 *
 * FR-MIG-2 and FR-EMP-13 close it at two levels, and both are asserted here because each one
 * alone is escapable:
 *
 *   **The COLUMN is NOT NULL.** No import, no migration, no hand-written INSERT can produce
 *   a person without a hire date. This is the level that cannot be worked around, and it is
 *   the reason the assertion is on the SQLSTATE and not on a service's error message.
 *
 *   **The FORM refuses the string.** NOT NULL alone does not save anybody: the Tadamon
 *   operator would satisfy it by typing today's date and pasting the name unchanged, and the
 *   file would look correct and be wrong. So `createPersonSchema` rejects a `name_ar` holding
 *   a `d-m-yyyy` token and points the error at `hire_date` — at the field the value BELONGS
 *   in, not merely at the field that is wrong. That distinction is the difference between an
 *   error somebody obeys and an error somebody works around.
 *
 * **«يوجد بصمة» is a CONTRACT tag** (PD-10, third meeting §5.4). Not a person flag: زيد
 * (case A3) holds a monthly contract in التعبئة and a daily one in الشافطة at the same time,
 * and the fingerprint annotation is true of one post and not of the other. A tag on the
 * person would be a fact about a man that is only true of half his work.
 *
 * GREEN where the database enforces it — the NOT NULL and the tag rows are migrations 0103,
 * 0006 and 0104, all landed; the schema refusal is `packages/contracts`, also landed. Those
 * cases are the ones that will still be here after somebody «simplifies» the person form,
 * and each says below what would make it fail. RED at HTTP: there is no `POST /api/persons`
 * in the application yet, which is precisely the failure this project has already shipped
 * once — 826 tests green and no auth endpoints — so the route is asserted, not assumed.
 */

/** A national id nobody in the fixture population holds, for the HTTP control case. */
const FREE_NATIONAL_ID = '9990000099'

/** not_null_violation. The column is the assertion; the message is not. */
const NOT_NULL_VIOLATION = '23502'

describe('A10 · the hire date lived inside the name', () => {
  let rajab: RajabFixture
  let app: TestApp

  beforeAll(async () => {
    app = await createTestApp()
  })

  afterAll(async () => {
    await app.close()
  })

  beforeEach(async () => {
    // Per TEST: `setup.ts` truncates in a `beforeEach`, so a `beforeAll` world would be gone.
    rajab = await witnessRajab()
  })

  it('refuses a person with no hire date, at the schema', async () => {
    // Attempted as the violation rather than grepped for, the way INV-10 does it: the claim
    // is about the DATABASE, and only the database can answer it. `legal_entity_id` and
    // `status` have defaults, `name_ar` is supplied — so `hire_date` is the only thing
    // missing, and 23502 naming that column is the whole assertion.
    await expect(
      ownerPool().query('INSERT INTO person (id, name_ar) VALUES ($1, $2)', [
        fixtureId('PNODT', 1),
        'عامل بلا تاريخ تعيين',
      ]),
    ).rejects.toMatchObject({ code: NOT_NULL_VIOLATION, column: 'hire_date' })

    // The control: the identical insert WITH a hire date succeeds. Without it, a person
    // table that refused every insert for some other reason would pass the case above.
    await expect(
      ownerPool().query('INSERT INTO person (id, name_ar, hire_date) VALUES ($1, $2, $3::date)', [
        fixtureId('PWTHD', 1),
        'عامل بتاريخ تعيين',
        A10_HIRE_DATE,
      ]),
    ).resolves.toBeDefined()
  })

  it('refuses a name carrying a date token and points the error at hire_date', async () => {
    // The Tadamon string itself, through the schema the form and the endpoint share. GREEN
    // today (`createPersonSchema` is landed) and it fails the moment the `superRefine` is
    // dropped, or the moment somebody «helpfully» moves the issue's path to `name_ar`.
    const refused = createPersonSchema.safeParse({
      name_ar: A10_RAW_NAME,
      hire_date: A10_HIRE_DATE,
    })

    expect(refused.success).toBe(false)
    const issues = refused.success ? [] : refused.error.issues
    expect(
      issues.map((issue) => issue.path.join('.')),
      'the useful instruction is where the value belongs, not that the name is wrong',
    ).toContain('hire_date')

    // The control, and the reason the check has to be about the TOKEN: the same man, the
    // same payload, with the date taken out of his name, is accepted. A rule that refused
    // every Arabic name containing digits would pass the case above and block half the
    // workforce, whose names carry «1» as a disambiguator (case A2, عتويل ... «1»).
    const accepted = createPersonSchema.safeParse({
      name_ar: 'رجب عبد الحميد سليمان',
      hire_date: A10_HIRE_DATE,
    })
    expect(accepted.success).toBe(true)
  })

  it('answers POST /persons with 422 naming hire_date, and accepts the cleaned name', async () => {
    const { agent } = await app.asStaff()

    const refused = await agent
      .post('/api/persons')
      .send({ name_ar: A10_RAW_NAME, hire_date: A10_HIRE_DATE, national_id: FREE_NATIONAL_ID })

    expect(refused.status).toBe(422)
    expect(refused.body.code).toBe('ValidationFailed')
    const fields = (refused.body.details?.fields ?? []) as Array<{ path: string }>
    expect(
      fields.map((field) => field.path),
      'the form binds the message to the field the operator has to fill in',
    ).toContain('hire_date')

    // Nothing was written. A 422 that had already inserted the person would leave the estate
    // with the very row the case exists to prevent.
    const { rows: after } = await ownerPool().query<{ count: string }>(
      'SELECT count(*)::text AS count FROM person WHERE name_ar = $1',
      [A10_RAW_NAME],
    )
    expect(Number(after[0]?.count ?? '0')).toBe(0)

    // …and the route is real. This is the half that a spec asserting only the refusal would
    // miss: `POST /api/persons` returning 404 also «refuses» the bad payload, and this
    // project has shipped exactly that failure before.
    const created = await agent
      .post('/api/persons')
      .send({
        name_ar: 'رجب عبد الحميد سليمان',
        hire_date: A10_HIRE_DATE,
        national_id: FREE_NATIONAL_ID,
      })
    expect(created.status).toBeLessThan(300)
    expect(created.body.hire_date).toBe(A10_HIRE_DATE)
  })

  it('keeps the witness’s date in the column and out of his name', async () => {
    const { rows } = await ownerPool().query<{ name_ar: string; hire_date: string }>(
      "SELECT name_ar, to_char(hire_date, 'YYYY-MM-DD') AS hire_date FROM person WHERE id = $1",
      [rajab.personId],
    )

    expect(rows[0]?.hire_date).toBe(A10_HIRE_DATE)
    expect(rows[0]?.hire_date).toBe(rajab.hireDate)
    // The name is the man's name. The exported raw string is kept beside him precisely so
    // this comparison is possible: the sheet's version DOES carry the token, and his row
    // does not — which is what «structured» means here.
    expect(rows[0]?.name_ar).not.toMatch(/\d{1,2}-\d{1,2}-\d{4}/)
    expect(A10_RAW_NAME, 'the corpus string is the hazard, and it is kept as evidence').toMatch(
      /\d{1,2}-\d{1,2}-\d{4}/,
    )
    // The date in the name and the date in the column are the same day, which is what makes
    // the corpus row recoverable at all — and what a migration would have to prove.
    expect(A10_RAW_NAME).toContain('10-6-2026')
  })

  it('carries «يوجد بصمة» on his CONTRACT, not on him', async () => {
    const { rows } = await ownerPool().query<{
      name_ar: string
      applies_to: string[]
      subject_kind: string
      subject_ref: string
    }>(
      `SELECT t.name_ar, t.applies_to, m.subject_kind, m.subject_ref
         FROM tag t
         JOIN tag_membership m ON m.tag_id = t.id
        WHERE t.id = $1`,
      [rajab.tagId],
    )

    expect(rows).toHaveLength(1)
    expect(rows[0]?.name_ar).toBe(A10_CONTRACT_TAG_NAME)
    // PD-10: `applies_to` is closed to person/contract/record/department at the schema
    // (`tag_applies_to_is_closed`), and this tag is declared for contracts.
    expect(rows[0]?.applies_to).toContain('contract')
    expect(rows[0]?.subject_kind).toBe('contract')
    expect(rows[0]?.subject_ref).toBe(rajab.contractId)

    // And not on the man. زيد (A3) holds a monthly contract in التعبئة and a daily one in
    // الشافطة simultaneously; «يوجد بصمة» is true of one post and not of the other, so a
    // person-level membership would be a fact that is only half true — and a rule targeting
    // the tag would then pay him the wrong way on one of the two.
    const { rows: onThePerson } = await ownerPool().query<{ count: string }>(
      `SELECT count(*)::text AS count
         FROM tag_membership
        WHERE tag_id = $1 AND subject_kind = 'person'`,
      [rajab.tagId],
    )
    expect(Number(onThePerson[0]?.count ?? '0')).toBe(0)

    // The membership is DATED (AD-2), so a rule targeting the tag resolves as-of a date and
    // not as-of now: the fingerprint reader was installed on a day, and June's payroll must
    // still be explicable in September.
    const { rows: dated } = await ownerPool().query<{ valid_from: string }>(
      "SELECT to_char(valid_from, 'YYYY-MM-DD') AS valid_from FROM tag_membership WHERE id = $1",
      [rajab.tagMembershipId],
    )
    expect(dated[0]?.valid_from).toBe(A10_HIRE_DATE)
  })

  it('hangs the whole witness off one legal entity, the way every scoped row does', async () => {
    // A quiet guard on the fixture the other five cases stand on: if رجب were ever seeded
    // under a second legal entity, every scoped query in this file would still pass and the
    // ones in `scoped-external-rep.spec.ts` would fail for a reason nobody could locate.
    const legalEntityId = await defaultLegalEntityId()
    const { rows } = await ownerPool().query<{ person: string; contract: string }>(
      `SELECT p.legal_entity_id AS person, c.legal_entity_id AS contract
         FROM person p JOIN employment_contract c ON c.person_id = p.id
        WHERE p.id = $1`,
      [rajab.personId],
    )
    expect(rows[0]?.person).toBe(legalEntityId)
    expect(rows[0]?.contract).toBe(legalEntityId)
  })
})
