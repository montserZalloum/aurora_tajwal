import { createExternalUserService, runExternalReverifyLapse } from '../../../src/kernel/iam/phase1.js'
import { ROLE_ID } from '../access-control.js'
import { seedId } from '../ids.js'
import { ownerPool } from '../owner-pool.js'
import { clientId, userAccountId } from '../p1/keys.js'
import { departmentIdFor } from '../p1/org.js'
import { ANCHOR_NOW, CEMENTRA_ADMIN_LOGIN, LAPSED_DUE_AT, LAPSED_REP_LOGIN, seedInvitedPassword } from './keys.js'

/**
 * External accounts (spec §6, PD-450…PD-454; gate.md §3 items 1, 4, 8).
 *
 * Three accounts, three different write paths, each named at its call site:
 *
 *  - **U-171** (م. زياد حدادين) — **PD-190 CONTRADICTION, reported and stopped on**:
 *    `api/db/seed/p1/users.ts:191-214` (`loadUserLinks()`) ALREADY writes U-171's
 *    `external_user_link` row in full — `client_id`, `contact_email`,
 *    `sponsor_contact`, `verified_at = now() − 60 d`, `reverify_due_at = now() + 30 d`,
 *    `reverify_interval_days = 90` — its own comment citing *"spec §6's «reverify_due_at
 *    30 days out»"*. This brief asks for **60 days out**. The two cannot both be spec
 *    §6: phase 1's row is landed, gate-tested (`gates/p1/external-lifecycle.spec.ts`)
 *    and out of this task's file list (`p1/users.ts` is not `accounts.ts`, and
 *    `accounts.ts` is touchable only if U-171's realm/role changes — it does not). So
 *    this module does NOT re-insert or overwrite `verified_at`/`reverify_due_at`/
 *    `reverify_interval_days` — it only ADDS what phase 1's row lacks: `sponsor_user_id`
 *    (no column write for it in `users.ts`) and the three JPMC department-level
 *    `data_scope` rows (phase 1 grants U-171 only a CLIENT-level scope,
 *    `EXTRA_SCOPES['U-171']`, `p1/users.ts:76-77`).
 *  - **The Cementra `external_client_admin`** is a NEW account with no natural seed-data
 *    row behind it: `invited → active` THROUGH `ExternalUserService.invite()` +
 *    `.accept()` — the realm law, the token, `external_user_link` and the client scope
 *    all come from the service for free, and the validation is worth having.
 *  - **The lapsed JPMC rep** is also new and also invited/accepted through the service,
 *    then backdated (`reverify_due_at` set ten days before `ANCHOR_NOW`, spec §6/gate
 *    item 8) and lapsed by DRIVING `runExternalReverifyLapse` with a fixed clock — so
 *    the suspension, the session revocation and the `reverification_lapsed` audit/
 *    notification are the REAL job's output, not a hand-written imitation of it.
 *
 * `ExternalUserService.invite()`/`.accept()` mint their own `ulid()`; idempotency is a
 * `login` detection query before driving them, the same shape `p5/walk.ts`'s services
 * without an id seam use.
 */

const FIXED_CLOCK = { now: () => new Date(ANCHOR_NOW) }

/** U-140 (فادي النسور) — RBAC-mapped `project_manager` (`accounts.ts`: "PM owns the
 *  cost side"), scoped to `العملاء 1–4` which includes JPMC (CL-02). The commercial
 *  owner named at spec §6's own "pick and name it" for U-171's sponsor, and the actor
 *  ("by") that invites the new external accounts below — any staff account is
 *  unrestricted at the service layer (`assertActorSharesClient`), and this is the one
 *  the seed-data cast makes the closest fit to "JPMC's project manager". */
const COMMERCIAL_OWNER = userAccountId('U-140')

async function accountIdByLogin(login: string): Promise<string | null> {
  const { rows } = await ownerPool().query<{ id: string }>(
    `SELECT id FROM user_account WHERE login = $1 LIMIT 1`,
    [login],
  )
  return rows[0]?.id ?? null
}

/** U-171: `sponsor_user_id` (missing from phase 1's row) + the three JPMC mining/
 *  maintenance department scopes (the prototype's `SCOPED_DEPTS`, spec §6). Does NOT
 *  touch `verified_at`/`reverify_due_at`/`reverify_interval_days` — those are
 *  `p1/users.ts:191-214`'s, landed and out of scope (see this file's header). */
async function linkU171(): Promise<void> {
  const account = userAccountId('U-171')
  const { rowCount } = await ownerPool().query(
    `SELECT 1 FROM external_user_link WHERE user_account_id = $1`,
    [account],
  )
  if ((rowCount ?? 0) === 0) {
    throw new Error(
      'linkU171: no external_user_link row for U-171 — p1/users.ts:loadUserLinks() was expected to have created it; did phase 1 seed run first?',
    )
  }
  await ownerPool().query(
    `UPDATE external_user_link SET sponsor_user_id = COALESCE(sponsor_user_id, $2)
      WHERE user_account_id = $1`,
    [account, COMMERCIAL_OWNER],
  )
  for (const name of ['التعدين — شفت A', 'التعدين — شفت B', 'الصيانة المركزية']) {
    const departmentId = departmentIdFor('JPMC', name)
    await ownerPool().query(
      `INSERT INTO data_scope (id, user_account_id, scope_kind, scope_ref, granted_by, valid_from)
       VALUES ($1, $2, 'department', $3, 'seed', '2026-01-01'::date)
       ON CONFLICT (id) DO NOTHING`,
      [seedId('data_scope', `${account}:department:${departmentId}`), account, departmentId],
    )
  }
}

/** The Cementra `external_client_admin` — invited → active through the lifecycle
 *  service (spec §6). Returns its `user_account.id`. */
async function ensureCementraAdmin(): Promise<string> {
  const existing = await accountIdByLogin(CEMENTRA_ADMIN_LOGIN)
  if (existing) return existing
  const basePassword = process.env.SEED_DEFAULT_PASSWORD
  if (!basePassword) {
    throw new Error('SEED_DEFAULT_PASSWORD is not set — copy .env.example to .env and set it')
  }
  const service = createExternalUserService({ clock: FIXED_CLOCK })
  const issued = await service.invite(
    {
      realm: 'external',
      client_id: clientId('CL-01'),
      login: CEMENTRA_ADMIN_LOGIN,
      display_name: 'مديرة حسابات سمنترا',
      contact_email: 'accounts-admin@cementra.example.jo',
      sponsor_user_id: null,
      roles: [ROLE_ID('external_client_admin')],
      scopes: [],
    },
    COMMERCIAL_OWNER,
  )
  await service.accept(issued.user.id, { token: issued.token, password: seedInvitedPassword(basePassword) })
  return issued.user.id
}

/** The lapsed JPMC rep (spec §6, M6, gate item 8): invited → active → backdated →
 *  lapsed by the real daily job with a fixed clock. */
async function ensureLapsedRep(): Promise<void> {
  let id = await accountIdByLogin(LAPSED_REP_LOGIN)
  if (!id) {
    const basePassword = process.env.SEED_DEFAULT_PASSWORD
    if (!basePassword) {
      throw new Error('SEED_DEFAULT_PASSWORD is not set — copy .env.example to .env and set it')
    }
    const service = createExternalUserService({ clock: FIXED_CLOCK })
    const issued = await service.invite(
      {
        realm: 'external',
        client_id: clientId('CL-02'),
        login: LAPSED_REP_LOGIN,
        display_name: 'ممثل JPMC — منتهي التحقق',
        contact_email: 'lapsed-rep@jpmc.example.jo',
        sponsor_user_id: COMMERCIAL_OWNER,
        roles: [ROLE_ID('external_client_rep')],
        scopes: [],
      },
      COMMERCIAL_OWNER,
    )
    await service.accept(issued.user.id, { token: issued.token, password: seedInvitedPassword(basePassword) })
    id = issued.user.id
  }
  // Backdate the clock the real cadence would have advanced (accept() set it to
  // ANCHOR_NOW + the contract's cadence) — ten days before ANCHOR_NOW, spec §6/gate
  // item 8. A plain UPDATE of an INPUT column, not a fabricated output: the lapse
  // itself is left to the real job, driven below.
  await ownerPool().query(
    `UPDATE external_user_link SET reverify_due_at = $2::timestamptz
      WHERE user_account_id = $1 AND reverify_due_at IS DISTINCT FROM $2::timestamptz`,
    [id, LAPSED_DUE_AT],
  )
}

export async function loadExternal(): Promise<void> {
  await linkU171()
  await ensureCementraAdmin()
  await ensureLapsedRep()
  // Idempotent by construction (`runExternalReverifyLapse`'s own doc comment): a
  // second run finds the lapsed rep already `suspended` and U-171/the admin still
  // future-dated, so it reports an empty `suspended` list and writes nothing twice.
  await runExternalReverifyLapse({ clock: FIXED_CLOCK })
}
