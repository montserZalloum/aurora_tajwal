import { readFileSync, readdirSync } from 'node:fs'
import { join, relative } from 'node:path'
import { fileURLToPath } from 'node:url'
import { beforeEach, describe, expect, it } from 'vitest'
import {
  MASKED_VALUE,
  buildScopeContext,
  project,
  type ScopeContext,
  type Visibility,
} from '../../../src/kernel/iam/index.js'
import { fixtureId, seedUser } from '../../fixtures/p0/index.js'
import { ownerPool } from '../../setup.js'

/**
 * Phase-0 exit gate, gate.md §2 row `api/test/gates/p0/field-visibility.spec.ts`:
 * "`masked` → `'•••'` with metadata; `hidden` → key absent; the UI has no code path
 * that can un-mask (string search in `app/src` for the masked fields' raw keys in
 * render paths)".
 *
 * Red until P0-T07.
 *
 * Field visibility is projection filtering SERVER-SIDE (CONVENTIONS §4). The UI
 * reflects it; it never implements it. That sentence is the whole design, and the
 * reason for it is that a national ID, a registered social-security wage, a pay
 * rate and a bank account are the four fields in this system whose exposure is
 * irreversible. A client-side filter hides them from the screen and leaves them in
 * the response body, in the browser's memory, in the network tab and in whatever
 * the client caches — so the person who is not allowed to see them is one keypress
 * away from them.
 *
 * Hence the two shapes this spec pins down. `masked` sends the bullet string and
 * says so in metadata, because the screen still has to render a row and tell the
 * user why it is empty. `hidden` removes the KEY. Not null it — a null still tells
 * the reader the field exists, still lets a client branch on it, and still lets a
 * list of nulls and non-nulls answer a question nobody was allowed to ask.
 */

const DATE = '2026-05-15'

const HR_ROLE = 'hr'
const SUPERVISOR_ROLE = 'site_supervisor'

/**
 * The four sensitive fields the authorisation matrix names (spec §2.8:
 * `person.national_id`, `person.ss_registered_wage`, `employment_contract.pay_rate`
 * and the bank coordinates). Phase 1 creates the tables; the projection is proved
 * against a plain row now, so the control exists before the data does.
 */
const PERSON_ROW = {
  id: 'PERSON-0001',
  job_no: '10231',
  full_name: 'أحمد محمود العلي',
  national_id: '9881023456',
  iban: 'JO94CBJO0010000000000131000302',
  ss_registered_wage: '480.0000',
}

async function setVisibility(
  roleId: string,
  entity: string,
  field: string,
  visibility: Visibility,
): Promise<void> {
  await ownerPool().query(
    'INSERT INTO field_visibility (role_id, entity, field, visibility) VALUES ($1, $2, $3, $4)',
    [roleId, entity, field, visibility],
  )
}

/**
 * A session row, written as raw SQL so the context is built by `buildScopeContext`
 * and not by this test's idea of what a `Principal` looks like — whether roles
 * travel as codes or as ids is the implementation's business, and a gate that
 * guessed would be testing its own guess.
 */
async function openSession(userAccountId: string, n: number): Promise<string> {
  const id = fixtureId('SESSIONVIS', n)
  await ownerPool().query(
    `INSERT INTO session (id, user_account_id, realm, expires_at)
     VALUES ($1, $2, 'staff', now() + INTERVAL '8 hours')`,
    [id, userAccountId],
  )
  return id
}

describe('phase-0 gate · masked fields leave the server as bullets', () => {
  let ctx: ScopeContext

  beforeEach(async () => {
    const user = await seedUser({
      id: fixtureId('ACCTHR', 1),
      realm: 'staff',
      login: 'hr.officer',
      roles: [{ code: HR_ROLE, permissions: ['identity.person.read'] }],
    })
    const roleId = user.roleIds[0] ?? ''
    await setVisibility(roleId, 'person', 'full_name', 'visible')
    await setVisibility(roleId, 'person', 'national_id', 'masked')
    await setVisibility(roleId, 'person', 'iban', 'masked')
    await setVisibility(roleId, 'person', 'ss_registered_wage', 'hidden')
    await setVisibility(roleId, 'employment_contract', 'pay_rate', 'masked')
    ctx = await buildScopeContext(await openSession(user.id, 1), DATE)
  })

  it('replaces the value with the bullet string', () => {
    const projected = project('person', PERSON_ROW, ctx)
    expect(projected.national_id).toBe(MASKED_VALUE)
    expect(projected.iban).toBe(MASKED_VALUE)
  })

  it('leaves no trace of the real value anywhere in the payload', () => {
    // The assertion that matters more than the one above: a masked field that keeps a
    // last-four, a length, a hash or a shadow copy under another key has not been
    // masked, it has been decorated. Serialising the whole projection and searching it
    // is the only form of this check that cannot be satisfied by moving the value.
    const projected = project('person', PERSON_ROW, ctx)
    const wire = JSON.stringify(projected)
    expect(wire).not.toContain(PERSON_ROW.national_id)
    expect(wire).not.toContain(PERSON_ROW.iban)
    expect(wire).not.toContain(PERSON_ROW.iban.slice(-4))
  })

  it('names the masked fields in metadata, so the screen can say why the row is empty', () => {
    // spec §2.8 asks for `masked: true` metadata alongside the bullets. This gate fixes
    // where it lives: a `_masked` map from field name to true. Without it the client
    // cannot tell "masked for you" from "not recorded", and A-13's preview cannot show
    // an administrator what a role actually sees.
    const projected = project('person', PERSON_ROW, ctx)
    expect(projected._masked).toEqual({ national_id: true, iban: true })
  })

  it('passes visible fields and unconfigured fields through untouched', () => {
    // `job_no` has no `field_visibility` row at all. The default is visible: the table
    // configures what is restricted, not what is permitted, because the alternative is
    // a screen that goes blank the day someone adds a column.
    const projected = project('person', PERSON_ROW, ctx)
    expect(projected.full_name).toBe(PERSON_ROW.full_name)
    expect(projected.job_no).toBe(PERSON_ROW.job_no)
    expect(projected.id).toBe(PERSON_ROW.id)
  })

  it('does not mutate the row it was given', () => {
    // The projection runs in the response serialiser, over rows other code may still be
    // holding — a payroll calculation, a second projection for a different reader. A
    // masking function that edited its input in place would silently blank a number
    // mid-run, and the symptom would appear somewhere else entirely.
    const row = { ...PERSON_ROW }
    project('person', row, ctx)
    expect(row.national_id).toBe(PERSON_ROW.national_id)
    expect(row.ss_registered_wage).toBe(PERSON_ROW.ss_registered_wage)
  })
})

describe('phase-0 gate · hidden fields lose their key, not their value', () => {
  let ctx: ScopeContext

  beforeEach(async () => {
    const user = await seedUser({
      id: fixtureId('ACCTHR', 2),
      realm: 'staff',
      login: 'hr.officer',
      roles: [{ code: HR_ROLE, permissions: ['identity.person.read'] }],
    })
    const roleId = user.roleIds[0] ?? ''
    await setVisibility(roleId, 'person', 'ss_registered_wage', 'hidden')
    await setVisibility(roleId, 'person', 'national_id', 'masked')
    ctx = await buildScopeContext(await openSession(user.id, 2), DATE)
  })

  it('removes the key entirely', () => {
    const projected = project('person', PERSON_ROW, ctx)
    expect('ss_registered_wage' in projected).toBe(false)
    expect(Object.keys(projected)).not.toContain('ss_registered_wage')
  })

  it('does not null the field, which would still confirm it exists', () => {
    // A null is an answer. Over a list it is a very good answer: which employees have a
    // registered wage recorded and which do not is exactly the sort of thing a reader
    // without the permission should not be able to compile.
    const projected = project('person', PERSON_ROW, ctx)
    expect(Object.values(projected)).not.toContain(null)
    expect(projected.ss_registered_wage).toBeUndefined()
  })

  it('does not name the hidden field in the metadata either', () => {
    // Masked metadata exists so the UI can explain a bullet. A hidden field has nothing
    // to explain, and listing it would put the field name back on the wire — the same
    // leak in a smaller envelope.
    const projected = project('person', PERSON_ROW, ctx)
    expect(JSON.stringify(projected)).not.toContain('ss_registered_wage')
  })

  it('is scoped to the entity it was configured for', () => {
    // `field_visibility` is keyed (role, entity, field). The same field name on another
    // entity is a different decision, and a projection that matched on the field name
    // alone would either over-hide across the schema or, worse, under-hide when the
    // matrix is filled in per entity as spec §2.8 requires.
    const contractRow = { id: 'CONTRACT-0001', pay_rate: '2.5000', ss_registered_wage: '480.0000' }
    const projected = project('employment_contract', contractRow, ctx)
    expect(projected.ss_registered_wage).toBe('480.0000')
    expect(projected.pay_rate).toBe('2.5000')
  })
})

describe('phase-0 gate · two roles disagreeing resolve to the more restrictive', () => {
  let ctx: ScopeContext

  beforeEach(async () => {
    const user = await seedUser({
      id: fixtureId('ACCTBOTHROLES', 3),
      realm: 'staff',
      login: 'hr.supervisor',
      roles: [
        { code: HR_ROLE, permissions: ['identity.person.read'] },
        { code: SUPERVISOR_ROLE, permissions: ['identity.person.read'] },
      ],
    })
    const [hrRole = '', supervisorRole = ''] = user.roleIds
    // HR may see both; the supervisor role may see neither.
    await setVisibility(hrRole, 'person', 'national_id', 'visible')
    await setVisibility(hrRole, 'person', 'ss_registered_wage', 'visible')
    await setVisibility(supervisorRole, 'person', 'national_id', 'masked')
    await setVisibility(supervisorRole, 'person', 'ss_registered_wage', 'hidden')
    ctx = await buildScopeContext(await openSession(user.id, 3), DATE)
  })

  it('takes the narrowest visibility any of the roles allows', () => {
    // Permissions union; visibility does not. Roles accumulate over a career — someone
    // covers a site for a month, someone helps out in HR during a run — and if the
    // widest role won, the way to see a national ID would be to collect roles. The
    // narrowest winning is the reading that cannot be gamed by accumulation.
    const projected = project('person', PERSON_ROW, ctx)
    expect(projected.national_id).toBe(MASKED_VALUE)
    expect('ss_registered_wage' in projected).toBe(false)
  })
})

// ---------------------------------------------------------------- the client
//
// The other half of the gate row: "the UI has no code path that can un-mask".
//
// What this proves: that no file under `app/src` names one of the four sensitive
// fields by the key the API would send it under, except the prototype screens that
// still read `app/src/data` — and those are listed one by one, so a NEW occurrence
// anywhere in the client turns this red; and that the client contains no helper
// whose name suggests recovering a raw value.
//
// What it does not prove: that the client cannot display something it was given.
// Only the projection above does that, and it is the real control — a masked field
// arrives as bullets and a hidden one does not arrive at all, so there is nothing
// on the client left to un-mask. This search is a tripwire for the case where
// someone adds a second read path that bypasses `project()`; it is a grep, it
// cannot see through a computed property name, a spread or a rename, and it should
// never be mistaken for the enforcement.

const APP_SRC = fileURLToPath(new URL('../../../../app/src', import.meta.url))

const SENSITIVE_KEYS = ['national_id', 'ss_registered_wage', 'pay_rate', 'iban'] as const

/**
 * The screens that still render `packages/seed-data` through `app/src/data`, as
 * CONVENTIONS §6 allows until each is wired. They are enumerated rather than
 * pattern-matched so the exemption cannot quietly grow.
 *
 * A-13, E-2 and E-5 left this list when phase 1 wired them (P1-FIX-26); P-10 left it
 * when phase 5 wired it (P5-T23 — the server now decides what `iban` holds); S-1 is
 * phase 6's.
 */
// Empty since P6-T13 wired S-1 (`useMe()`/`useMySlip()` — the server decides what
// `national_id`/`iban` hold, PD-25); the list stays so the two assertions below keep
// their shape for the next prototype screen.
const UNWIRED_PROTOTYPE_SCREENS: string[] = []

/** `import … from '../../data'` or `'../../data/employees'`, or the seed-data package. */
const READS_PROTOTYPE_DATA = /from\s+'(?:(?:\.\.\/)+data(?:\/[^']*)?|@tajwal\/seed-data)'/

/** `import … from '../../api/persons'` — the generated client a wired screen uses. */
const READS_THE_API_CLIENT = /from\s+'[^']*\bapi(?:\/[^']*)?'/

/** Names that would only exist in order to turn a masked value back into a real one. */
const UNMASKING_NAMES = /\b(?:unmask|unmasked|revealRaw|showRaw|rawValue|plaintext|decrypt)\b/i

type ClientFile = { path: string; source: string }

function clientSources(): ClientFile[] {
  const found: ClientFile[] = []
  const stack: string[] = [APP_SRC]
  while (stack.length > 0) {
    const dir = stack.pop()
    if (dir === undefined) continue
    for (const entry of readdirSync(dir, { withFileTypes: true })) {
      const full = join(dir, entry.name)
      if (entry.isDirectory()) stack.push(full)
      else if (entry.name.endsWith('.ts') || entry.name.endsWith('.tsx')) {
        found.push({
          path: relative(APP_SRC, full).replaceAll('\\', '/'),
          source: readFileSync(full, 'utf8'),
        })
      }
    }
  }
  return found
}

function sensitiveKeysIn(source: string): string[] {
  return SENSITIVE_KEYS.filter((key) => new RegExp(`\\b${key}\\b`).test(source))
}

describe('phase-0 gate · the client has no way to un-mask', () => {
  it('reads a client tree at all', () => {
    // A walk that silently found nothing would make every assertion below vacuous.
    const files = clientSources()
    expect(files.length, `no sources under ${APP_SRC}`).toBeGreaterThan(50)
  })

  it('names a sensitive field only over data the SERVER decided to send', () => {
    // REWRITTEN IN P1-FIX-26, and the reason is worth having in front of the next reader.
    //
    // This case used to forbid a sensitive KEY from appearing anywhere outside the
    // enumerated prototype screens. That was satisfiable exactly as long as no screen
    // showing a person was wired — and wiring E-2 is phase 1's job. A wired employee file
    // must name `national_id`: rendering it, as «•••» or as the value or not at all
    // depending on what `project()` decided, IS the screen's job (PD-26), and a rule that
    // makes doing that job an offence is a rule that gets deleted rather than obeyed the
    // first time it bites.
    //
    // What survives wiring, and is the thing the case was always about, is WHERE the value
    // comes from. `app/src/data` is the prototype's fake population — real-looking national
    // ids and IBANs that no server ever masked. A file may read that, or it may name a
    // sensitive field; it may not do both. The exemption list is the screens still waiting
    // for their phase, and a screen leaves it by being wired, not by being edited.
    const both = clientSources()
      .filter(
        (file) =>
          sensitiveKeysIn(file.source).length > 0 &&
          READS_PROTOTYPE_DATA.test(file.source) &&
          !UNWIRED_PROTOTYPE_SCREENS.includes(file.path),
      )
      .map((file) => `${file.path} (${sensitiveKeysIn(file.source).join(', ')})`)
      .toSorted()

    expect(
      both,
      'this file names a sensitive field AND reads the prototype population: the value it ' +
        'renders is a fake one no server ever decided to mask',
    ).toEqual([])
  })

  it('lets the prototype exemption expire the moment a screen is wired', () => {
    // The other direction, and the one that keeps the list from becoming a permanent
    // amnesty. A screen on it must STILL be reading fake data and must NOT be wired: the
    // day it is wired it takes its sensitive keys across into a world where the server
    // decides what they hold, and it has no business on this list any more. Being deleted
    // or cleaned up is fine; being on the list while wired is not.
    const stillExempt = clientSources().filter(
      (file) =>
        UNWIRED_PROTOTYPE_SCREENS.includes(file.path) && sensitiveKeysIn(file.source).length > 0,
    )
    expect(
      stillExempt.length,
      'the exemption list names screens that no longer need it — take them off it',
    ).toBe(UNWIRED_PROTOTYPE_SCREENS.length)
    for (const file of stillExempt) {
      expect(
        READS_THE_API_CLIENT.test(file.source),
        `${file.path} is wired to the API and still names ${sensitiveKeysIn(file.source).join(', ')}`,
      ).toBe(false)
      expect(
        READS_PROTOTYPE_DATA.test(file.source),
        `${file.path} no longer reads the prototype data and should not be exempt`,
      ).toBe(true)
    }
  })

  it('contains no helper for recovering a raw value', () => {
    const offenders = clientSources()
      .filter((file) => UNMASKING_NAMES.test(file.source))
      .map((file) => file.path)
      .sort()
    expect(offenders).toEqual([])
  })
})
