import { EMPLOYEES, WORK_PACKAGES, type Employee } from '@tajwal/seed-data'
import { employmentContractId, personId, reasonCodeId, userAccountId, workPackageId } from '../p1/keys.js'
import { departmentIdFor } from '../p1/org.js'
import { ownerPool } from '../owner-pool.js'
import { overtimeAuthorizationId, storedObjectKey } from './keys.js'
import { placeholderSha256, placeholderSizeBytes } from './placeholders.js'

/**
 * `overtime_authorization` — «الوقت الإضافي يُعتمد فقط بمستند مساند» (0303, FR-ATT-6 [C]).
 * Spec §6: "a few authorisations with a placeholder PDF document." Eight, covering every one
 * of the five `scope_kind` values and illustrating all three `ot_authorization` policy modes.
 *
 * INV-21, AS A WRITE ORDER, NOT A COMMENT — AND NOW ONE TRANSACTION FOR ALL EIGHT. `document_key`
 * is `NOT NULL REFERENCES stored_object(key)` — a row cannot exist without its object. Every
 * `stored_object` this loader writes still happens before the `overtime_authorization` row that
 * references it, but as ONE batched `INSERT … SELECT … FROM unnest(…)` for all eight objects,
 * followed by ONE batched insert for all eight authorisation rows, both on the SAME client
 * inside the SAME `BEGIN`/`COMMIT` — not eight separate transactions opening eight connections
 * for sixteen rows (the house pattern `p3/month.ts`'s own header argues for). A failure on
 * either statement rolls back BOTH, for every row, exactly as the old per-plan
 * `withTransaction()` did for one row at a time. `p3/imports.ts`'s stored-object placeholders
 * are the sibling convention this follows: a real `sha256` over a FABRICATED identity string
 * (never real bytes — there is no real PDF behind any of these eight), never `Math.random()`,
 * so the digest is identical on every re-seed — `placeholderSha256`/`placeholderSizeBytes` are
 * now the ONE shared implementation both loaders call (`./placeholders.js`), not two copies of
 * the same two functions. `original_name` says "PLACEHOLDER" outright so nobody mistakes the
 * object for a real upload if they ever list the bucket.
 *
 * `DO UPDATE`, SYMMETRICALLY. Both statements below write EVERY mutable column with
 * `ON CONFLICT … DO UPDATE SET`, matching `p3/estate.ts` and `p3/imports.ts`: a re-seed without
 * a reset lands the loader's CURRENT numbers on both the `stored_object` half and the row that
 * carries them, rather than updating the document and leaving a stale authorisation frozen at
 * whatever `INSERT … ON CONFLICT DO NOTHING` first wrote. `id`/`key` (the conflict targets) and
 * `created_at` are the only columns never rewritten — an id is identity, and `created_at` stays
 * the first-write instant.
 *
 * SEGREGATION (`overtime_authorization_segregation`, §7.3): `requested_by <> authorised_by` on
 * every row, using two different REAL seeded `user_account` ids (`USERS`,
 * `packages/seed-data/src/core.ts`) — never the same actor typed twice.
 *
 * AN AUTHORISATION DATED INSIDE ITS OWN WINDOW, CHECKED AT SEED TIME. `authorised_at`'s own
 * Amman calendar date now has to fall inside `[from_date, to_date]` — `loadOvertimeAuthorizations()`
 * refuses a plan that fails this, right beside the existing segregation check. Two real rows
 * used to fail it: `OTA-2605` took its `from_date` from a contract's 2024 employment start with
 * `to_date` 2026-12-31 — a 35-month standing authorisation, granted two and a half years
 * retroactively, which is exactly the abuse FR-ATT-6 exists to police, seeded as an unflagged
 * example of it — and `OTA-2602`'s `authorised_at` (2026-07-02) landed AFTER its own `to_date`
 * (2026-06-30). Both now carry real windows inside the demo period instead (see `buildPlans()`).
 *
 * THE GATE MOVED TWICE. PD-125 dropped it to `2026-08-01`; the P4-T14 repair then moved it to
 * `2026-01-01` (the corpus year start) because the seed now also carries May/July historical
 * witness rows (`p3/estate.ts`'s `OT_AUTHORIZATION_GATE_FROM`). With the gate at the year
 * start EVERY authorisation below — `OTA-2607` (July) included — sits inside the control, so
 * the loader demonstrates one revoked grant (its own story) rather than a pre-gate example;
 * the pre-gate behaviour itself is owned by `gate-from-date.spec.ts`, which sets its own date.
 *
 * `reason_code_id` HAS NO GOOD ANSWER HERE, AND RC-03 IS THE LEAST-BAD ONE. `REASON_CODES`
 * (`packages/seed-data/src/core.ts`, RC-01..RC-10) is entirely `تعديل دوام` / `تسوية` /
 * `استقطاع` / `إقفال` / `فوترة` flavoured — nothing in the catalogue means "why this overtime
 * was authorised". RC-03 (`موافقة شفوية من مهندس القسم` — a department engineer's verbal
 * approval) is the one that at least says "somebody approved this", so every row here uses it
 * except the one revocation, which uses RC-01 (`خطأ إدخال — تصحيح`) for the same reason. A
 * ninth reason code purpose-built for overtime authorisation is missing from the catalogue;
 * named in the phase report rather than stretched further.
 *
 * WHY EIGHT AND NOT NINE. A-17's own prototype (`app/src/pages/admin/A17OtAuthorisations.tsx`,
 * `AUTH_SEED`) ships nine (`OTA-2601`..`OTA-2609`). `OTA-2607` (ATR, `document: false`) is
 * UNREPRESENTABLE by construction here: `document_key NOT NULL` means "no document" is not a
 * row this schema can hold at all, prototype or not. This loader keeps its STORY — an ATR
 * authorisation that ends up cancelled — by seeding it as a normal authorisation that is later
 * `revoked` (a real document exists, then the grant is withdrawn), which is the nearest true
 * thing this schema can say. The other eight map one-for-one onto the prototype's remaining
 * eight rows, adjusted only where a CHECK forces a different number — see `hours_ceiling` below.
 *
 * CARRIED-FORWARD ITEM 35 IS LIVE, AND UNFIXABLE FROM THIS FILE. `overtime_authorization_
 * ceiling_not_exceeded` (`consumed_seconds <= hours_ceiling * 3600`) makes the prototype's own
 * `OTA-2603` (71 consumed / 60 ceiling) and `OTA-2608` (340 / 300) both unrepresentable: the
 * INSERT would violate the CHECK outright. Neither is "fixed" by inventing a bigger ceiling —
 * that would silently rewrite the department's own approved cap, which is not this loader's
 * decision to make. Instead: `OTA-2603` seeds at 54/60 (under the cap, a live authorisation
 * with headroom) and `OTA-2602` seeds at exactly 300/300 (at the cap, the honest "fully
 * consumed" state a schema WITH a ceiling can hold, standing in for the prototype's own
 * `OTA-2608`). The 17 h / 40 h of REAL overtime the prototype implied beyond each cap does not
 * vanish — it is exactly what phase 4's `classify` must clamp at the ceiling and route to
 * `unauthorised_overtime` rather than let the database reject (item 35's own words, restated as
 * an instruction the seed cannot carry out itself). See the phase report for the numbers.
 *
 * `status = 'expired'` GETS ONE ROW (minor finding e). Nothing else in this seed ever writes
 * that value — `OTA-2609`'s grant covers exactly one day (`person_day`, 2026-08-25), the
 * shortest-lived scope this schema has and the least contrived place to put a status that means
 * "this window is over": a single-day authorisation for a day that has already passed, as of
 * this loader's own write, IS expired, in a way a month-long or open-ended one is not yet.
 * Carried-forward item 34's own argument applies here too: a seeded example is not a writer of
 * the value, but it is the difference between a vocabulary entry nobody has ever seen on a real
 * row and one nobody can produce.
 *
 * THREE `ot_authorization` POLICY MODES, AS A DATA STORY — SEE THE PHASE REPORT FOR THE GAP.
 * The brief asks this loader to cover `required`, `required_above_threshold` and `not_required`
 * with authorisations. This file can only choose WHICH DEPARTMENTS get authorisations and
 * which do not — it cannot, and must not, author a new `ot_authorization` rule row: the system
 * rule set is ACTIVE and INV-15 freezes it (`system-rule-set.ts`'s own header), and every
 * department in the seeded rule set today resolves the SAME template default, `required`
 * (`rule-parameters.ts`'s `flavorOverride` has no branch for `ot_authorization`). So what
 * follows is DATA that TELLS the three-mode story, not a live policy split:
 *   - Cementra's `الصيانة الميكانيكية` — an authorisation exists, playing the `required` role.
 *   - AMCO's `الخدمات الفندقية` — an authorisation exists, playing `required_above_threshold`
 *     (framed in its own `note`, since nothing in this seed sets a real threshold for it).
 *   - Tadamon's `الجودة` — DELIBERATELY CARRIES NONE. This is the `not_required` illustration:
 *     visible as an absence a reader can find, not a rule anywhere that actually says so.
 * A real three-mode gate needs a `not_required` (and a thresholded) department-scoped rule in
 * a NEW draft on top of system-v1 — out of this file's lane; named here rather than implied.
 */

// ------------------------------------------------------------------------------ constants

const AMMAN_OFFSET = '+03:00' // Jordan: fixed UTC+3, no DST since February 2022

const BUCKET = 'overtime-authorizations'

function firstAt(site: string): Employee {
  const found = EMPLOYEES.find((e) => e.siteId === site)
  if (!found) throw new Error(`authorisations seed: no employee at ${site}`)
  return found
}

/** The second distinct employee at a site — CEM needs two for its two `person_day` rows. */
function secondAt(site: string, excludeJobNo: string): Employee {
  const found = EMPLOYEES.find((e) => e.siteId === site && e.jobNo !== excludeJobNo)
  if (!found) throw new Error(`authorisations seed: no second employee at ${site}`)
  return found
}

// ---------------------------------------------------------------------------- one authorisation

type AuthPlan = {
  code: string // e.g. "OTA-2601" — used for the id, the object name and the placeholder identity
  scopeKind: 'person_day' | 'person_period' | 'contract_period' | 'department_period' | 'work_package'
  scopeRef: string
  departmentId: string
  fromDate: string
  toDate: string
  hoursCeiling: string // NUMERIC(10,2) — a decimal STRING (INV-5), never a JS number
  consumedSeconds: number
  reasonCodeId: string
  requestedBy: string
  authorisedBy: string
  authorisedAt: string
  note: string
  status: 'authorised' | 'revoked' | 'expired'
  revokedBy?: string
  revokedAt?: string
  revokeReasonCodeId?: string
  revokeNote?: string
  /** How many "pages" the placeholder document pretends to be — just varies the
   *  deterministic `size_bytes` so eight placeholders are not byte-identical either. */
  pages: number
}

// ------------------------------------------------------------------------------- the plans

function buildPlans(): AuthPlan[] {
  const empCEM = firstAt('CEM')
  const empCEM2 = secondAt('CEM', empCEM.jobNo)
  const empJPMC = firstAt('JPMC')
  const empGAS = firstAt('GAS')
  const empTAD = firstAt('TAD')
  const empATR = firstAt('ATR')

  const shutdownPkg = WORK_PACKAGES.find((w) => w.id === 'WP-CL-01-2') // "حزمة الشت داون السنوي"
  if (!shutdownPkg) throw new Error('authorisations seed: no shutdown work package WP-CL-01-2')

  return [
    // 1. department_period — Cementra, mechanical maintenance. Plays "required" in the
    //    three-mode story (see header) — every OT hour in this department needs a grant.
    {
      code: 'OTA-2601',
      scopeKind: 'department_period',
      scopeRef: departmentIdFor('CEM', 'الصيانة الميكانيكية'),
      departmentId: departmentIdFor('CEM', 'الصيانة الميكانيكية'),
      fromDate: '2026-08-01',
      toDate: '2026-08-31',
      hoursCeiling: '400.00',
      consumedSeconds: 362 * 3600,
      reasonCodeId: reasonCodeId('RC-03'),
      requestedBy: userAccountId('U-121'), // سامي العبادي، مشرف الموقع
      authorisedBy: userAccountId('U-133'), // ريم الشوابكة، مديرة الموارد البشرية
      authorisedAt: `2026-08-01T08:30:00${AMMAN_OFFSET}`,
      note: 'ذروة صيانة دورية قبل موسم الشت داون — تفويض على مستوى القسم لكامل آب',
      status: 'authorised',
      pages: 1,
    },
    // 2. department_period — AMCO housekeeping. Plays "required_above_threshold" (there is
    //    no live per-department threshold rule behind this today — see the header).
    {
      code: 'OTA-2606',
      scopeKind: 'department_period',
      scopeRef: departmentIdFor('AMCO', 'الخدمات الفندقية'),
      departmentId: departmentIdFor('AMCO', 'الخدمات الفندقية'),
      fromDate: '2026-08-01',
      toDate: '2026-08-31',
      hoursCeiling: '250.00',
      consumedSeconds: 198 * 3600,
      reasonCodeId: reasonCodeId('RC-03'),
      requestedBy: userAccountId('U-160'), // هبة القضاة — نطاقها المسجَّل يشمل AMCO
      authorisedBy: userAccountId('U-133'),
      authorisedAt: `2026-08-01T09:10:00${AMMAN_OFFSET}`,
      note: 'موسم إشغال الفنادق الصيفي — يغطي فقط الساعات فوق حد التفعيل الدوري لهذا القسم',
      status: 'authorised',
      pages: 1,
    },
    // 3. work_package — Cementra/SHD's shared client, the shutdown package. Consumed is
    //    CLAMPED to the ceiling (340→300 in the prototype) — item 35, see header. Its window
    //    is set inside آب 2026 rather than inherited from `shutdownPkg`'s own April–June
    //    seed-data dates (see the header's "AN AUTHORISATION DATED INSIDE ITS OWN WINDOW"
    //    paragraph): nothing ties `[from_date, to_date]` to the referenced package's own
    //    operating dates, and this loader would rather seed a live, post-gate, in-period
    //    row than a historically "accurate" one nobody can see the effect of in this demo.
    {
      code: 'OTA-2602',
      scopeKind: 'work_package',
      scopeRef: workPackageId(shutdownPkg.id),
      departmentId: departmentIdFor('SHD', 'السقالات'),
      fromDate: '2026-08-01',
      toDate: '2026-08-31',
      hoursCeiling: '300.00',
      consumedSeconds: 300 * 3600, // at the cap — see header on the prototype's 340/300
      reasonCodeId: reasonCodeId('RC-03'),
      requestedBy: userAccountId('U-104'),
      authorisedBy: userAccountId('U-133'),
      authorisedAt: `2026-08-01T08:00:00${AMMAN_OFFSET}`,
      note: 'أمر تشغيل حزمة الشت داون السنوي — نافذة آب الحالية؛ السقف مستهلك بالكامل؛ أي إضافي بعده بلا تغطية',
      status: 'authorised',
      pages: 2,
    },
    // 4. person_day — GAS, an emergency generator repair.
    {
      code: 'OTA-2604',
      scopeKind: 'person_day',
      scopeRef: personId(empGAS.jobNo),
      departmentId: departmentIdFor('GAS', empGAS.department),
      fromDate: '2026-08-20',
      toDate: '2026-08-20',
      hoursCeiling: '4.00',
      consumedSeconds: 4 * 3600,
      reasonCodeId: reasonCodeId('RC-03'),
      requestedBy: userAccountId('U-121'),
      authorisedBy: userAccountId('U-104'),
      authorisedAt: `2026-08-20T21:15:00${AMMAN_OFFSET}`,
      note: 'إصلاح عطل طارئ بمولد الطاقة أثناء التشغيل — إفادة مشرف الموقع',
      status: 'authorised',
      pages: 1,
    },
    // 5. contract_period — Tadamon, a standing OT contract addendum for production line 2.
    //    `fromDate` used to be the contract's own 2024 employment start — a 35-month
    //    authorisation granted two and a half years retroactively (see the header's
    //    "AN AUTHORISATION DATED INSIDE ITS OWN WINDOW" paragraph). It now starts at the
    //    gate itself: a standing addendum effective FROM THE CONTROL, never before it.
    {
      code: 'OTA-2605',
      scopeKind: 'contract_period',
      scopeRef: employmentContractId(empTAD.contracts[0]!.id),
      departmentId: departmentIdFor('TAD', empTAD.department),
      fromDate: '2026-08-01',
      toDate: '2026-12-31',
      hoursCeiling: '150.00',
      consumedSeconds: 64 * 3600,
      reasonCodeId: reasonCodeId('RC-03'),
      requestedBy: userAccountId('U-104'),
      authorisedBy: userAccountId('U-133'),
      authorisedAt: `2026-08-05T10:00:00${AMMAN_OFFSET}`,
      note: 'إضافي تعاقدي دائم لخط الإنتاج 2 — ملحق عقد ساري من بداية ضابط الاعتماد',
      status: 'authorised',
      pages: 3,
    },
    // 6. person_day — Cementra's second employee, a small exceptional grant. EXPIRED (minor
    //    finding e): the shortest-lived scope this schema has, for a single day that has
    //    already passed as of this loader's own write — see the header.
    {
      code: 'OTA-2609',
      scopeKind: 'person_day',
      scopeRef: personId(empCEM2.jobNo),
      departmentId: departmentIdFor('CEM', empCEM2.department),
      fromDate: '2026-08-25',
      toDate: '2026-08-25',
      hoursCeiling: '6.00',
      consumedSeconds: 2 * 3600,
      reasonCodeId: reasonCodeId('RC-03'),
      requestedBy: userAccountId('U-133'),
      authorisedBy: userAccountId('U-121'),
      authorisedAt: `2026-08-25T07:45:00${AMMAN_OFFSET}`,
      note: 'دعم فريق المختبر بعد ضغط عمل استثنائي على فحوصات الدفعة — طلب استثنائي موقَّع؛ يوم واحد، انتهى',
      status: 'expired',
      pages: 1,
    },
    // 7. person_period — JPMC, a first-half-of-August shift-coverage grant. CLAMPED under
    //    its own ceiling (71/60 in the prototype is unrepresentable — item 35, see header).
    {
      code: 'OTA-2603',
      scopeKind: 'person_period',
      scopeRef: personId(empJPMC.jobNo),
      departmentId: departmentIdFor('JPMC', empJPMC.department),
      fromDate: '2026-08-01',
      toDate: '2026-08-15',
      hoursCeiling: '60.00',
      consumedSeconds: 54 * 3600, // under the cap — see header on the 71/60 prototype figure
      reasonCodeId: reasonCodeId('RC-03'),
      requestedBy: userAccountId('U-121'),
      authorisedBy: userAccountId('U-133'),
      authorisedAt: `2026-08-01T08:00:00${AMMAN_OFFSET}`,
      note: 'تغطية نقص كادر في الخدمات الفندقية خلال ذروة الإشغال — موافقة المشرف المباشر',
      status: 'authorised',
      pages: 1,
    },
    // 8. person_period — Attarat, REVOKED. A real document exists (INV-21 leaves no other
    //    option); the grant itself was withdrawn after the fact — see header on why this
    //    replaces the prototype's `document: false` OTA-2607. The one deliberately
    //    HISTORICAL row (a July window): with the gate at the 2026 year start it is inside
    //    the control, so its story is the revocation itself, not a pre-gate exemption.
    {
      code: 'OTA-2607',
      scopeKind: 'person_period',
      scopeRef: personId(empATR.jobNo),
      departmentId: departmentIdFor('ATR', empATR.department),
      fromDate: '2026-07-15',
      toDate: '2026-07-31',
      hoursCeiling: '40.00',
      consumedSeconds: 40 * 3600,
      reasonCodeId: reasonCodeId('RC-03'),
      requestedBy: userAccountId('U-121'),
      authorisedBy: userAccountId('U-104'),
      authorisedAt: `2026-07-15T08:00:00${AMMAN_OFFSET}`,
      note: 'تغطية غياب مفاجئ لأحد الفنيين',
      status: 'revoked',
      revokedBy: userAccountId('U-133'),
      revokedAt: `2026-08-03T09:20:00${AMMAN_OFFSET}`,
      revokeReasonCodeId: reasonCodeId('RC-01'),
      revokeNote: 'تبيَّن لاحقًا أن الغياب كان مخططًا له ولا يستوجب تفويضًا استثنائيًا — تراجع عن الاعتماد',
      pages: 1,
    },
  ]
}

// -------------------------------------------------------------------------- the batched insert

/** `stored_object` and `overtime_authorization`, ALL eight of each, in ONE transaction on ONE
 *  client — see the header's "INV-21, AS A WRITE ORDER" paragraph for why this replaced eight
 *  separate `withTransaction()` calls. */
async function insertAll(plans: readonly AuthPlan[]): Promise<void> {
  if (plans.length === 0) return

  const objectKeys = plans.map((p) => storedObjectKey(BUCKET, `${p.code}.pdf`))

  const client = await ownerPool().connect()
  try {
    await client.query('BEGIN')

    // 1. The objects, FIRST (INV-21) — one statement for all eight.
    await client.query(
      `INSERT INTO stored_object
         (key, bucket, sha256, size_bytes, content_type, original_name, uploaded_by, uploaded_at)
       SELECT r.key, $7, r.sha256, r.size_bytes, 'application/pdf', r.original_name, r.uploaded_by,
              r.uploaded_at::timestamptz
         FROM unnest($1::text[], $2::text[], $3::int[], $4::text[], $5::text[], $6::timestamptz[])
              AS r(key, sha256, size_bytes, original_name, uploaded_by, uploaded_at)
       ON CONFLICT (key) DO UPDATE SET
         sha256        = EXCLUDED.sha256,
         size_bytes    = EXCLUDED.size_bytes,
         original_name = EXCLUDED.original_name,
         uploaded_by   = EXCLUDED.uploaded_by,
         uploaded_at   = EXCLUDED.uploaded_at`,
      [
        objectKeys,
        plans.map((p) => placeholderSha256(`tajwal-seed:ot-authorization-placeholder:${p.code}`)),
        plans.map((p) => placeholderSizeBytes(4096, 512, p.pages)),
        plans.map((p) => `${p.code}-PLACEHOLDER-DOCUMENT.pdf`), // makes the placeholder obvious
        plans.map((p) => p.requestedBy),
        plans.map((p) => p.authorisedAt),
        BUCKET,
      ],
    )

    // 2. The rows, SECOND — never the other way round. `created_at` is each row's own
    //    `authorised_at`, never the column's own now() default.
    await client.query(
      `INSERT INTO overtime_authorization
         (id, scope_kind, scope_ref, department_id, from_date, to_date, hours_ceiling,
          consumed_seconds, document_key, reason_code_id, requested_by, authorised_by,
          authorised_at, note, status, revoked_by, revoked_at, revoke_reason_code_id,
          revoke_note, created_at)
       SELECT r.id, r.scope_kind, r.scope_ref, r.department_id, r.from_date::date, r.to_date::date,
              r.hours_ceiling::numeric, r.consumed_seconds, r.document_key, r.reason_code_id,
              r.requested_by, r.authorised_by, r.authorised_at::timestamptz, r.note, r.status,
              r.revoked_by, r.revoked_at::timestamptz, r.revoke_reason_code_id, r.revoke_note,
              r.authorised_at::timestamptz
         FROM unnest($1::text[], $2::text[], $3::text[], $4::text[], $5::text[], $6::text[],
                     $7::text[], $8::int[], $9::text[], $10::text[], $11::text[], $12::text[],
                     $13::text[], $14::text[], $15::text[], $16::text[], $17::text[], $18::text[],
                     $19::text[])
              AS r(id, scope_kind, scope_ref, department_id, from_date, to_date, hours_ceiling,
                   consumed_seconds, document_key, reason_code_id, requested_by, authorised_by,
                   authorised_at, note, status, revoked_by, revoked_at, revoke_reason_code_id,
                   revoke_note)
       ON CONFLICT (id) DO UPDATE SET
         scope_kind            = EXCLUDED.scope_kind,
         scope_ref             = EXCLUDED.scope_ref,
         department_id         = EXCLUDED.department_id,
         from_date             = EXCLUDED.from_date,
         to_date                = EXCLUDED.to_date,
         hours_ceiling          = EXCLUDED.hours_ceiling,
         consumed_seconds       = EXCLUDED.consumed_seconds,
         document_key           = EXCLUDED.document_key,
         reason_code_id         = EXCLUDED.reason_code_id,
         requested_by           = EXCLUDED.requested_by,
         authorised_by          = EXCLUDED.authorised_by,
         authorised_at          = EXCLUDED.authorised_at,
         note                   = EXCLUDED.note,
         status                 = EXCLUDED.status,
         revoked_by             = EXCLUDED.revoked_by,
         revoked_at             = EXCLUDED.revoked_at,
         revoke_reason_code_id  = EXCLUDED.revoke_reason_code_id,
         revoke_note            = EXCLUDED.revoke_note`,
      [
        plans.map((p) => overtimeAuthorizationId(p.code)),
        plans.map((p) => p.scopeKind),
        plans.map((p) => p.scopeRef),
        plans.map((p) => p.departmentId),
        plans.map((p) => p.fromDate),
        plans.map((p) => p.toDate),
        plans.map((p) => p.hoursCeiling),
        plans.map((p) => p.consumedSeconds),
        objectKeys,
        plans.map((p) => p.reasonCodeId),
        plans.map((p) => p.requestedBy),
        plans.map((p) => p.authorisedBy),
        plans.map((p) => p.authorisedAt),
        plans.map((p) => p.note),
        plans.map((p) => p.status),
        plans.map((p) => p.revokedBy ?? null),
        plans.map((p) => p.revokedAt ?? null),
        plans.map((p) => p.revokeReasonCodeId ?? null),
        plans.map((p) => p.revokeNote ?? null),
      ],
    )

    await client.query('COMMIT')
  } catch (error) {
    await client.query('ROLLBACK')
    throw error
  } finally {
    client.release()
  }
}

export async function loadOvertimeAuthorizations(): Promise<void> {
  const plans = buildPlans()
  for (const plan of plans) {
    if (plan.requestedBy === plan.authorisedBy) {
      throw new Error(`authorisations seed: ${plan.code} names the same actor twice`)
    }
    const ceilingSeconds = Math.round(Number(plan.hoursCeiling) * 3600)
    if (plan.consumedSeconds > ceilingSeconds) {
      throw new Error(
        `authorisations seed: ${plan.code} consumed ${plan.consumedSeconds}s exceeds its own ` +
          `${plan.hoursCeiling}h ceiling — overtime_authorization_ceiling_not_exceeded would reject it`,
      )
    }
    if (plan.scopeKind === 'department_period' && plan.scopeRef !== plan.departmentId) {
      throw new Error(`authorisations seed: ${plan.code} is department_period but scope_ref != department_id`)
    }
    if (plan.scopeKind === 'person_day' && plan.fromDate !== plan.toDate) {
      throw new Error(`authorisations seed: ${plan.code} is person_day but from_date != to_date`)
    }
    // An authorisation dated outside the window it grants is either backdated past the point
    // anyone could have relied on it, or issued for a period that had already closed — both
    // are the abuse FR-ATT-6 exists to police (see the header's "AN AUTHORISATION DATED INSIDE
    // ITS OWN WINDOW" paragraph). `authorisedAt`'s leading `YYYY-MM-DD` IS its own Amman
    // calendar date: every literal here is written as Amman wall-clock + an explicit `+03:00`
    // offset, never as a UTC instant, so slicing the string is exact — no timezone conversion
    // needed or wanted.
    const authorisedDate = plan.authorisedAt.slice(0, 10)
    if (authorisedDate < plan.fromDate || authorisedDate > plan.toDate) {
      throw new Error(
        `authorisations seed: ${plan.code} authorised_at (${authorisedDate}) falls outside its ` +
          `own [${plan.fromDate}, ${plan.toDate}] window`,
      )
    }
  }
  await insertAll(plans)
}
