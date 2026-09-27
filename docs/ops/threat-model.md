# Threat model — P0 (spec §7, PRD §7.3)

Scope, per spec §7: perimeter is the VPS behind nginx; assets are payroll and
national-ID data; the external realm is the internet-facing surface; the
payment-file path (phase 5) is the highest-value target once it exists; sessions
and cookie policy; secrets in the environment, never in tables.

**This document names what is NOT mitigated as plainly as what is.** A threat
model that only lists controls is marketing. Every finding below is grounded in
the code as it stands on 2026-09-02, with a file reference — not a hypothetical.

## 1. Assets

| Asset | Why it matters |
|---|---|
| National ID, salary, bank coordinates | field-visibility-maskable data (PRD §7.3); the reason this document exists |
| Attendance and payroll figures | money-producing, court-evidence grade (PRD §7.4, "records are potential court evidence") |
| Session/authentication material | the key to every other asset in this table |
| Rule sets and their activation history | wrong values here are wrong pay for ~1,100 people, silently |
| The audit log itself | the only record of who saw or changed anything; its own integrity is an asset |
| Attachments (scanned authorisations, generated payslips, import files) | see `docs/ops/capacity.md` §4 — also evidentiary (AD-3) |
| (phase 5, not yet built) The payment file | see §5 — the highest-value single target once it exists |

## 2. Perimeter and trust boundaries

```
  internet
     │
     ▼
  ┌─────────────────────────────────────────────┐
  │  nginx (ops/nginx.conf)  — the ONLY internet-  │
  │  facing process. Terminates HTTP, reverse-     │
  │  proxies /api/*, serves the app's static build.│
  └───────────────────┬─────────────────────────┘
                       │ compose-internal network, not published
                       ▼
  ┌─────────────────────────────────────────────┐
  │  api (NestJS) — SessionGuard on every route    │
  │  but /api/health, /api/openapi.json            │
  └───────────────────┬─────────────────────────┘
                       │ compose-internal network, not published
                       ▼
  ┌─────────────────────────────────────────────┐
  │  postgres — owner role (DDL, migrations) and   │
  │  app role (no DELETE on business tables, no    │
  │  UPDATE on append-only ones — INV-10)          │
  └─────────────────────────────────────────────┘
```

**All three tiers run on the same physical VPS** (DD-2). This diagram draws
network boundaries between containers; it does not draw a boundary between
failure domains. Root on the VPS is root over app, database and (unless
`BACKUP_OFFSITE_TARGET` is configured — see `docs/ops/capacity.md` §8) every
locally-staged backup, all at once. There is no second machine anywhere in this
architecture. This is a stated consequence of DD-2's cost/hosting decision, not
an oversight — but it belongs in a threat model exactly because it is a single
point of compromise for confidentiality, integrity and availability together.

## 3. Actors

| Actor | Realm | Reaches |
|---|---|---|
| Staff (payroll accountant, HR, ops, finance, admin — 8 roles) | `staff` | everything the role/scope/field matrix grants (PRD §7.3, tested by `api/test/authz/matrix*.spec.ts`) |
| Client rep (external portal) | `external` | the `portals` module only, own site/company data — `EXTERNAL_PERMISSION_MODULES` in `api/src/kernel/iam/index.ts` names the module allowlist explicitly, so a module gains external reach only by being named there |
| Unauthenticated internet traffic | none | `/api/health`, `/api/openapi.json`, the app's static shell, and the login endpoint itself |
| An operator with VPS root | — | everything (§2) |

## 4. Realm separation — MITIGATED, and tested as an attack, not a spec

PRD §7.3: "a client rep can never be granted a staff scope by configuration
error." This is not merely asserted here — `api/src/kernel/iam/index.ts`'s
`AuthService.can()` doc comment states the property directly: **"realm check
precedes role check. A session in the external realm can never satisfy a staff
permission, even if a staff role row was inserted for it directly — which the
gate test does, on purpose."** `api/test/gates/p0/auth.spec.ts` (gate.md) exercises
exactly that: insert a staff role row directly against an external-realm session
and confirm the permission still fails. That is the right shape for a security
control's test — attempt the bypass, not just check the happy path — and it is
green as of this document.

Field-level visibility (masked/hidden salary, national ID, bank coordinates) is
enforced server-side as projection filtering (`api/test/gates/p0/field-visibility.spec.ts`,
gate.md: "the UI has no code path that can un-mask" — checked by grepping
`app/src` for the masked fields' raw keys in render paths). **MITIGATED**, with a
test that would fail if a screen tried to route around it.

## 5. The payment-file path — the highest-value target, not yet built

Phase 5. `PRD-INV-13`: a held («موقف») amount must never enter a payment file —
payment file generation reads `status = normal` only, held amounts post to a
visible suspense balance. Segregation of duties is required between hold/release,
close proposal/approval, and advance approval/voucher issuance (PRD §7.3).

**Why this is the highest-value target**: every other asset in this document is
either informational (who gets audited for looking at what) or correctable after
the fact (a wrong figure can be recomputed from a snapshot, PRD §7.4). A payment
file that reaches a bank cannot be recalled the same way — PRD §11 names this
directly: *"a payment file has already been transmitted to the bank. What is
recallable, what becomes a suspense balance, what becomes next month's
فروقات."* An attacker (or a bug) that reaches this path before the segregation-of-duties
and INV-13 controls exist has a one-way door that nothing later in the pipeline
can close.

**This document cannot assess a control that has no code yet.** What it can say
now: PRD §7.7's **external penetration test is scoped to the client portal and the
payment-file path specifically, before P9** — after the path exists, not before —
and that scoping decision should be re-confirmed against whatever phase 5 actually
builds, not assumed still correct three phases later.

## 6. Sessions and cookies

**Design** (PD-3): signed cookie (`tajwal_session`, `api/src/platform/http/session.guard.ts`)
carrying a session id; the Postgres row is the source of truth — a revoked or
expired row invalidates a still-cryptographically-valid signature. 12-hour TTL
(`SESSION_TTL_HOURS`), login lockout after 5 failures for 15 minutes (`PD-27`,
`LOGIN_MAX_FAILURES` / `LOGIN_LOCK_MINUTES`), both overridable, in
`api/src/kernel/iam/index.ts`. Sessions live in Postgres, not Redis — PD-2's
consequence of the single-VPS decision.

**NOT MITIGATED — read this one carefully, it is the sharpest finding in this
document.**

1. **The signing secret silently defaults to a hardcoded value.**
   `api/src/platform/http/session.guard.ts`:
   ```ts
   export function sessionSecret(): string {
     return process.env.SESSION_SECRET ?? 'tajwal-dev-session-secret'
   }
   ```
   Nothing in this codebase checks `NODE_ENV` before falling back — unlike
   `api/src/platform/db/config.ts`'s `required()`, which throws if `DATABASE_URL`
   is missing, `sessionSecret()` throws for nothing and silently signs every
   cookie with a string that is sitting in this file, in this public-facing
   repository, forever. **If a production deploy forgets `SESSION_SECRET` in
   `.env.production`, every session cookie on the internet-facing site is signed
   with a secret anyone who has read this file already knows**, and a forged
   cookie for any user id would carry a valid signature. `docker-compose.prod.yml`
   requires `.env.production` to exist and documents `SESSION_SECRET` as a
   required value to generate fresh, but nothing *enforces* that at the
   application layer the way `DATABASE_URL` is enforced. This is an operator
   discipline gap today, not a code defect this task is scoped to fix — but it
   should become one before go-live: `sessionSecret()` should refuse to start (or
   refuse outside `NODE_ENV=test`/`development`) rather than default, the same
   shape `dbConfig()` already uses.

2. **No cookie-setting code exists in this tree yet.** `session.guard.ts` reads
   `req.signedCookies['tajwal_session']`; nothing in `api/src` currently calls
   `res.cookie(...)` to *set* it — there is no login controller wired yet (a grep
   for `auth`/`login` controllers under `api/src` returns nothing beyond
   `AuthService`'s abstract interface and the rate-limit constants). That means
   the attributes that actually make this cookie safe — `HttpOnly` (already
   implied by using `signedCookies`, but must be set explicitly when the cookie is
   issued), `Secure`, and `SameSite` — are **not yet decided in code**, only in
   this document's recommendation: `HttpOnly`, `Secure`, `SameSite=Strict` (staff
   and the client portal are both same-site flows; there is no legitimate
   cross-site cookie use here).

3. **`Secure` cannot be turned on until TLS exists, and TLS does not exist yet.**
   `ops/nginx.conf` terminates plain HTTP (documented in its own header comment).
   A `Secure` cookie flag on a plain-HTTP deployment means the browser refuses to
   send the cookie at all — so whoever wires the login controller is stuck
   between two bad states (`Secure` and broken, or working and sent in
   cleartext) **until TLS certificates are provisioned as an operator step**.
   These two gaps compound: fix TLS first, then set `Secure` when wiring the
   cookie, not the other way around.

## 7. Secrets

PRD §7.3: *"secrets (device credentials, bank file keys) in a managed secret
store, never in configuration tables."* **Partially mitigated, and honestly
short of the promise**: secrets are correctly kept out of the database (no
`secrets` table exists; `SESSION_SECRET`, `APP_DATABASE_PASSWORD`,
`POSTGRES_PASSWORD` all travel through environment variables —
`docker-compose.prod.yml`'s `env_file: .env.production`, never baked into an
image or a migration). That satisfies "never in tables."

It does **not** satisfy "managed secret store." PD-2 is explicit that this
deployment has no managed services of any kind — no Redis, no MinIO, and (by the
same logic) no Vault, no cloud KMS, no managed secrets manager. What exists
instead is a plaintext `.env.production` file on the VPS's own disk, readable by
anyone with root or a misconfigured backup/log pipeline, with no access audit, no
automatic rotation, and no distinction between "the API's database password" and
"a future bank-file signing key" beyond which line of the file it's on. This is
the same trade-off DD-2 already made for Redis and MinIO, applied here for the
first time to something PRD §7.3 explicitly asked to be handled differently. It
is named here rather than left for whoever wires phase 5's bank-file keys to
discover on their own.

## 8. Availability, backup and the RPO the PRD promises but this hardware cannot keep

PRD §7.6 states **RPO ≤ 15 minutes via streaming replication + WAL archiving**.
DD-2 gives this system **one VPS with no second machine to replicate to.**
Streaming replication needs a replica; there is not one, and PD-2's whole premise
is that there will not be one for v1. `ops/backup.sh` is a `pg_dump` snapshot, run
on whatever cadence a cron job gives it (the sample in `docker-compose.prod.yml`
is nightly) — **its RPO is "since the last backup ran," which is hours, not
minutes**, unless WAL archiving to the off-box target is set up separately (not
built by this task; `ops/backup.sh` does not do continuous WAL shipping).

This is not a defect in `ops/backup.sh` — a base-dump-plus-WAL-archive setup is a
larger undertaking than one task's scope, and nothing in P0-T18's brief asked for
continuous WAL shipping. It is recorded here because **PRD §7.6's number and this
hardware's actual capability are not the same number**, and an operator reading
only the PRD would plan around 15 minutes of exposure when the honest figure,
today, is "however long since the last cron run." Closing that gap (continuous
WAL archiving to the off-box target, or accepting a longer RPO in writing) is an
open decision, not a solved one.

## 9. Audit log integrity and the volume it creates

`audit_event` is append-only at the grant level (`INV-10`: no `UPDATE`/`DELETE`
for the application role) — the audit trail cannot be edited by anything running
as the app. It can still be **read** by anyone with database owner access (the
same access migrations and this task's own scripts use), which is unavoidable on
a single-VPS deployment with no separate audit-log shipping target. Whether
`audit_event` logs a PII read once per request or once per row is not yet decided
in code — see `docs/ops/capacity.md` §3, which treats it as a capacity question;
it is also a security question, because under-auditing (once per request when the
promise is "every read") silently narrows what PRD §7.3 committed to. The same
implementation decision closes both documents' open point.

## 10. Rate limiting, and what "rate limiting on login" does not cover

Spec §7 promises "rate limiting on login" — delivered (`PD-27`, §6 above),
scoped to the login endpoint specifically. `ops/nginx.conf`, as authored by this
task, adds **no general request rate limiting, no WAF, and no IP reputation
filtering** at the perimeter. Every other authenticated endpoint is protected only
by the session/permission/scope layers, not by request volume. On a 16 GB VPS
this also has a resource-exhaustion angle: a burst of expensive requests (a large
paginated export, a profitability report over three years of history — PRD §7.1's
own < 60 s budget) from a small number of authenticated accounts has no perimeter
throttle to fall back on if application-layer limits are ever bypassed or absent
for a given endpoint. Not mitigated; not scoped to this task either — named so it
is a decision, not a gap nobody chose.

## 11. Data residency — the open question this document cannot close

DD-2's own row in `docs/phases/DECISIONS.md` carries an explicit open question:
*"Jordanian personal data hosted in Germany — is there a regulatory
commitment?"*, addressed to counsel, unresolved as of this document. This threat
model treats the hosting location as a given (per DD-2) and does not attempt a
legal answer it is not positioned to give. It is listed here because a threat
model that discusses national-ID data at length while staying silent on where
that data physically sits would be a worse document than one that names the gap
and moves on.

## 12. Summary — mitigated vs. not, in one table

| Area | Status | Where |
|---|---|---|
| Realm separation (external ↛ staff) | **Mitigated, tested as a bypass attempt** | `kernel/iam/index.ts`, `auth.spec.ts` |
| Field-level masking | **Mitigated, tested with a UI-source grep** | `field-visibility.spec.ts` |
| Login rate limiting | **Mitigated** | `PD-27`, `kernel/iam/index.ts` |
| Append-only audit log | **Mitigated at the grant level** | migration 0002, `INV-10` |
| Secrets out of tables | **Mitigated** | env vars only, no `secrets` table |
| Secrets in a *managed* store | **Not mitigated** — PD-2 has no managed services | §7 |
| Session secret has a production floor | **Not mitigated** — silent hardcoded default | §6.1 |
| Cookie attributes (`Secure`/`SameSite`) | **Not decided** — no login controller wired yet | §6.2–6.3 |
| TLS at the perimeter | **Not mitigated** — plain HTTP in `ops/nginx.conf` | §6.3, `ops/nginx.conf` header |
| RPO ≤ 15 min (PRD §7.6) | **Not achievable as specified** on this hardware | §8 |
| Payment-file segregation of duties | **Not yet built** (phase 5) | §5 |
| General rate limiting / WAF | **Not mitigated** | §10 |
| Data-residency legal question | **Open, addressed to counsel** | §11, DD-2 |
