import { CLIENTS, SITES, WORK_PACKAGES, type Client } from '@tajwal/seed-data'
import { appPool } from '../../../src/platform/db/pool.js'
import {
  SEED_ACTOR,
  clientId,
  commercialContractId,
  decimal,
  departmentId,
  siteId,
  siteProfileId,
  workPackageId,
} from './keys.js'

/**
 * Step 1 of the phase-1 seed: `client`, `commercial_contract`, `site`, `department`,
 * `work_package` (spec §6, migration 0101).
 *
 * This is the skeleton everything else hangs off, and the only part of the seed that
 * has to invent anything: `packages/seed-data` gives sites a `departments: string[]`
 * and no codes, so the codes are DERIVED here (`CEM-D01`) rather than typed, which is
 * what keeps them stable across a re-seed.
 *
 * Two Cementra departments are seeded CLOSED. That is spec §6's own requirement and
 * the reason is worth restating: `department` is a DATED entity, not a lookup, and a
 * dated entity nothing exercises is a dated entity that quietly stops working. The two
 * are التشدير and الغسيل — the departments migration 0101's header names as «exactly
 * this shape» — added as extra rows rather than by closing two of the corpus's five,
 * because employees are assigned to all five and a man on a contract in a department
 * that closed before he started is a different defect from the one being demonstrated.
 * التعبئة and الشافطة come in beside them, open: case A3 is «monthly in التعبئة and
 * daily in الشافطة, simultaneously», and the witness needs both to exist.
 */

/** `Client.status` (the prototype's Arabic) onto `client.status`'s closed set. */
const CLIENT_STATUS: Record<Client['status'], string> = {
  'نشط': 'active',
  'قيد التجديد': 'renewing',
  'منتهٍ': 'ended',
}

/** FR-ROS-5a(c): a special month is billed at a VALUE or at a RATIO of one. */
const BILLING_FACE: Record<Client['specialMonthFace'], string> = {
  'قيمة': 'value',
  'نسبة': 'ratio',
}

/** `WorkPackage.status` onto `work_package.status`'s closed set. */
const WORK_PACKAGE_STATUS: Record<string, string> = {
  'نشطة': 'active',
  'مكتملة': 'completed',
  'معلّقة': 'suspended',
}

/**
 * The three sites the four ready-made profiles are named after (`site-profiles.ts`).
 * The other five carry no profile: a profile is PICKED and adjusted when a site is
 * configured (spec §1.4), and guessing one from a one-word `profile` string would put
 * a rule set behind five sites nobody chose it for.
 */
const PROFILE_BY_SITE: Record<string, string> = {
  JPMC: 'PHOSPHATE',
  GLD: 'GOLDEN',
  SHD: 'SHUTDOWN',
}

/** `SITES[].departments[i]` → its derived code. Written once; read by the witnesses too. */
export function departmentCode(site: string, index: number): string {
  return `${site}-D${String(index + 1).padStart(2, '0')}`
}

/** `SITES[].departments` names a department by POSITION; the derived code above depends on
 *  that position, so this is the one place a (site, Arabic name) pair becomes a department
 *  id — the same lookup `p1/persons.ts`'s own `departmentByName` map performs. Moved here
 *  (P3-FIX) from `p3/queue.ts`, which had no business being the module every OTHER phase-3
 *  loader reached into for an unrelated org lookup. */
export function departmentIdFor(site: string, name: string): string {
  const row = SITES.find((s) => s.id === site)
  if (!row) throw new Error(`departmentIdFor: unknown site "${site}"`)
  const index = row.departments.indexOf(name)
  if (index < 0) throw new Error(`departmentIdFor: department "${name}" not found at ${site}`)
  return departmentId(site, departmentCode(site, index))
}

/** The Cementra departments the corpus's forensic notes name and `SITES` does not carry. */
export const CEM_PACKING = 'CEM-PACK'
export const CEM_SUCTION = 'CEM-SUCT'
const CEM_SHREDDING = 'CEM-SHRD'
const CEM_WASHING = 'CEM-WASH'

type ExtraDepartment = {
  code: string
  nameAr: string
  /** `null` for a department that is still open. */
  closedOn: string | null
}

const CEM_EXTRA_DEPARTMENTS: readonly ExtraDepartment[] = [
  { code: CEM_PACKING, nameAr: 'التعبئة', closedOn: null },
  { code: CEM_SUCTION, nameAr: 'الشافطة', closedOn: null },
  { code: CEM_SHREDDING, nameAr: 'التشدير', closedOn: '2026-06-30' },
  { code: CEM_WASHING, nameAr: 'الغسيل', closedOn: '2026-04-30' },
]

async function seedClients(): Promise<void> {
  const pool = appPool()
  for (const client of CLIENTS) {
    const status = CLIENT_STATUS[client.status]
    if (!status) throw new Error(`seed-data CLIENTS: unmapped status ${client.status}`)

    await pool.query(
      `INSERT INTO client (id, legal_entity_id, code, name_ar, name_en, status, created_by)
       VALUES ($1, default_legal_entity_id(), $2, $3, $4, $5, $6)
       ON CONFLICT DO NOTHING`,
      [clientId(client.id), client.id, client.name, client.nameEn, status, SEED_ACTOR],
    )

    // One contract per client (spec §6). A renewal is a SUCCESSOR row (0101), so the
    // two «قيد التجديد» clients still hold exactly one row today — the renewal is an
    // act, not a seeded fact.
    const face = BILLING_FACE[client.specialMonthFace]
    if (!face) throw new Error(`seed-data CLIENTS: unmapped face ${client.specialMonthFace}`)

    await pool.query(
      `INSERT INTO commercial_contract
         (id, legal_entity_id, client_id, code, valid_from, valid_to,
          special_month_billing_face, billable_default, client_approval_enabled,
          status, created_by)
       VALUES ($1, default_legal_entity_id(), $2, $3, $4::date, $5::date, $6, $7, $8, $9, $10)
       ON CONFLICT DO NOTHING`,
      [
        commercialContractId(client.contractNo),
        clientId(client.id),
        client.contractNo,
        client.from,
        client.to,
        face,
        client.billableDefault,
        client.clientApproval,
        status,
        SEED_ACTOR,
      ],
    )
  }
}

async function seedSites(): Promise<void> {
  const pool = appPool()
  for (const site of SITES) {
    const profile = PROFILE_BY_SITE[site.id]
    await pool.query(
      `INSERT INTO site
         (id, legal_entity_id, client_id, code, name_ar, name_en, geo_label,
          geo_lat, geo_lng, profile_id, tone, created_by)
       VALUES ($1, default_legal_entity_id(), $2, $3, $4, $5, $6, $7, $8, $9, $10, $11)
       -- The coordinates are the ONE column pair this upserts, and it upserts them because
       -- they arrived in P3-T04 on a database that already had its eight sites: a plain
       -- DO NOTHING would have left every existing install with the NULL geo that made the
       -- travel matrix uncomputable in the first place. Everything else is still first-write.
       ON CONFLICT (id) DO UPDATE SET geo_lat = EXCLUDED.geo_lat, geo_lng = EXCLUDED.geo_lng`,
      [
        siteId(site.id),
        clientId(site.client),
        site.id,
        site.name,
        site.nameEn,
        site.geo,
        site.lat,
        site.lng,
        profile ? siteProfileId(profile) : null,
        site.tone,
        SEED_ACTOR,
      ],
    )
  }
}

async function seedDepartments(): Promise<void> {
  const pool = appPool()
  const contractStart = new Map(CLIENTS.map((client) => [client.id, client.from]))

  for (const site of SITES) {
    // «opened at the contract's `valid_from`» (spec §6): the department did not exist
    // before there was a contract to work under.
    const openedOn = contractStart.get(site.client)
    if (!openedOn) throw new Error(`seed-data SITES: ${site.id} names no known client`)

    for (const [index, name] of site.departments.entries()) {
      await pool.query(
        `INSERT INTO department
           (id, legal_entity_id, site_id, code, name_ar, opened_on, created_by)
         VALUES ($1, default_legal_entity_id(), $2, $3, $4, $5::date, $6)
         ON CONFLICT DO NOTHING`,
        [
          departmentId(site.id, departmentCode(site.id, index)),
          siteId(site.id),
          departmentCode(site.id, index),
          name,
          openedOn,
          SEED_ACTOR,
        ],
      )
    }
  }

  const cementraOpenedOn = contractStart.get('CL-01')
  for (const extra of CEM_EXTRA_DEPARTMENTS) {
    await pool.query(
      `INSERT INTO department
         (id, legal_entity_id, site_id, code, name_ar, opened_on, closed_on, created_by)
       VALUES ($1, default_legal_entity_id(), $2, $3, $4, $5::date, $6::date, $7)
       ON CONFLICT DO NOTHING`,
      [
        departmentId('CEM', extra.code),
        siteId('CEM'),
        extra.code,
        extra.nameAr,
        cementraOpenedOn,
        extra.closedOn,
        SEED_ACTOR,
      ],
    )
  }
}

async function seedWorkPackages(): Promise<void> {
  const pool = appPool()
  for (const pkg of WORK_PACKAGES) {
    const status = WORK_PACKAGE_STATUS[pkg.status]
    if (!status) throw new Error(`seed-data WORK_PACKAGES: unmapped status ${pkg.status}`)

    await pool.query(
      `INSERT INTO work_package
         (id, legal_entity_id, client_id, commercial_contract_id, po_number, name,
          valid_from, valid_to, status, budget, created_by)
       VALUES ($1, default_legal_entity_id(), $2, $3, $4, $5, $6::date, $7::date, $8,
               $9::numeric, $10)
       ON CONFLICT DO NOTHING`,
      [
        workPackageId(pkg.id),
        clientId(pkg.clientId),
        commercialContractId(pkg.contractNo),
        pkg.poNumber,
        pkg.title,
        pkg.from,
        pkg.to,
        status,
        decimal(pkg.budget),
        SEED_ACTOR,
      ],
    )
  }
}

export async function loadOrg(): Promise<void> {
  await seedClients()
  await seedSites()
  await seedDepartments()
  await seedWorkPackages()
}
