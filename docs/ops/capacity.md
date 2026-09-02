# Capacity — the 320 GB HDD, table by table

Owner: whoever is on call for this VPS. Source data: PRD §7.1 (volumes), §7.4 (the
three growth tables), DD-2 / third meeting §5.5 (the hardware), DD-13 (retention).
Measurements below marked **measured** were taken against the seeded `tajwal_dev`
database on 2026-09-02 (24 seed tables, `resolution_trace` carrying 240 real trace
rows from the golden monthly case). Everything else is an **estimate**, labelled as
one, because PRD does not give a number for it — this document says so rather than
inventing false precision.

**This is not a reassuring document.** DD-13 shipped "indefinite retention,
cold-tier partitions never dropped" as the default. That means there is no lever in
this system that ever frees disk space. Every table below only grows. The only
question this document can usefully answer is *how fast*, and *what it costs when
it stops being free* — not *whether* it fills, because on an indefinite-retention
policy with no purge, it always eventually does.

## 1. The hardware, plainly

One Hostinger VPS. 16 GB RAM. **320 GB — spinning HDD, not SSD/NVMe** (DD-2). The
application and the database run on the same box. There is no second machine, no
managed Postgres, no managed backup service, no block-storage add-on to bolt on
later without also buying more compute (checked against Hostinger's current public
catalog — see §5). Whatever this document says will fill the disk is the whole
capacity story; there is no "just add a bigger disk" without a VPS-tier change.

**A disk does not need to reach 100% to fail.** Postgres needs working room for
WAL, temp files and `VACUUM`; conventional guidance is to treat 80% used as the
real ceiling, not 100%. This document budgets to that 80% line (256 GB), not to
320 GB.

## 2. What's already spoken for (not available for growth)

| Item | GB | Basis |
|---|---:|---|
| Safety headroom (20% of 320 GB, never to be touched) | 64.0 | standard Postgres-on-a-disk guidance |
| OS, Docker engine, container images, logs | 10.0 | rough allowance for a single-VPS deploy |
| Starting database size at go-live (schema, seed, opening balances, activated rule sets) | 5.0 | estimate — re-measure once go-live seed data is final |
| One-time onboarding attachment bulk (see §4) | 2.2 | estimate |
| **Reserved, subtotal** | **81.2** | |
| **Usable growth budget** | **≈ 235** | 320 − 81.2, rounded down |

## 3. The three growth tables PRD §7.4 names, on the database disk

Sizes below are **all-in**: heap + indexes + TOAST, the number that actually
consumes disk, not the logical JSON size.

| Table | Rows/year | Bytes/row | GB/year | Basis |
|---|---:|---:|---:|---|
| `resolution_trace` | 900,000 (PRD §7.4: one trace per payslip line × 3 versions, 25,000 lines/month × 12 × 3) | 2,367 B | **2.13** | **measured**: `resolution_trace_2026_09` is 568 kB (384 kB heap + 152 kB GIN index on `subject_ref` + 32 kB TOAST) for 240 rows = 2,367 B/row all-in |
| `punch_event` (phase 3, not yet built) | 1,000,000 (PRD §7.4: ~80k/month ⇒ ~1M/year) | ≈400 B | **0.40** | estimate from the phase-3 column list (migration 0007's comment, PRD §3.2.4): ~13 narrow text/timestamp/enum columns plus a natural-key index; no real table exists yet to measure |
| `audit_event` | see below | 380 B | **0.06 – 0.86+** | **measured** row (1 seed row, before/after JSONB): 292 B logical ≈ 380 B on partition disk incl. per-partition overhead |

`audit_event` is PRD §7.4's own word: **"unbounded — it records reads as well as
writes."** Two scenarios, because the API does not exist yet to measure against:

- **Write-only** (creates/updates/approvals/logins — the events every other table's
  volume already implies): ≈150,000/year → **0.06 GB/year**. This undercounts what
  PRD §7.3 promises ("all access to person-identifying data is audited, including
  reads of the employee file by non-owning roles").
- **Per-request PII-read auditing** (one `audit_event` per API call that returns
  masked/maskable fields, not one per row rendered): ~60 staff × ~150 such
  requests/business day × ~250 business days ≈ 2.25M/year → **0.86 GB/year**.
- **Not modelled, flagged instead**: if the interceptor ever logs a read **per row**
  rather than per request — e.g. one `audit_event` for each of the 456 rows the
  monthly attendance grid renders — this table's growth is 1–2 orders of magnitude
  higher than either number above. Nothing in the code today decides this either
  way. **This is an implementation decision, not a capacity assumption, and it
  needs to be made explicitly before phase 1 wires real reads** — see the open
  point in the report this document ships with.

This document uses the **per-request** figure (0.86 GB/year) going forward, as the
one that actually matches what PRD §7.3 commits to.

Sanity check on the migration's own numbers: `partitions.spec.ts` and
`partition-job-idempotent.spec.ts` (both green) prove the runway mechanism works;
they say nothing about how full each partition gets, which is what this section is
for.

## 4. Attachments — the volume the customer already warned about

Third meeting §5.5, verbatim: *scanned authorisation documents "eat the disk faster
than everything that came before them."* PRD gives **no row count and no size** for
any of this — it is entirely estimate, and it is the single largest and least
certain line in this document.

| Source | Volume/year | Size each | GB/year | Basis |
|---|---:|---:|---:|---|
| OT-authorisation scans (§1.2: mandatory attachment per authorisation) | ~5,400 (≈450/month, 13 sites) | 1.5 MB | **8.10** | estimate — no customer number exists; order-of-magnitude only |
| Generated payslip PDFs (phase 8) | 13,200 (1,100 employees × 12) | 200 KB | **2.64** | estimate from PRD §7.1 payslip-line volume |
| BioTime import files retained as evidence (AD-3: immutable, never deleted) | 156 (13 sites × 12) | 1.5 MB | **0.23** | estimate from §7.1 punch volume ÷ sites |
| New-hire onboarding documents (ID/contract/bank letter) | ~110/year (turnover, ongoing) | 2 MB | **0.22** | estimate |
| Monthly client/site reports (phase 7–8) | 156 (13 × 12) | 700 KB | **0.11** | estimate |
| **Attachments subtotal** | | | **≈ 11.3** | |

The one-time onboarding bulk for the ~1,100 employees already on staff at go-live
(≈2.2 GB) is already reserved in §2, not counted again here.

**Read this table as a floor, not a ceiling.** Every number in it is an estimate
built to be defensible, not to be scary or to be safe — and the one qualitative
data point that exists (the customer's own words) says this category is *larger*
than a naive estimate, not smaller. A 2–3× miss on OT-authorisation volume or scan
resolution is well within plausible range for a workforce this size across 13 sites.

## 5. Put together: when the disk fills

| Scenario | GB/year (DB + attachments) | Usable budget | Years | Approx. date from 2026-09-02 |
|---|---:|---:|---:|---|
| **Base case** (§3's per-request audit figure, §4 as written) | 2.13 + 0.40 + 0.86 + 0.12* + 0.30† + 11.3 = **15.1** | 235 GB | 15.6 | **~22 March 2042** |
| **Pessimistic** (attachments run 2.5× §4 — the direction the customer's own comment points) | 3.81 + 28.3 = **32.1** | 235 GB | 7.3 | **~31 December 2033** |

\* `attendance_record` (phase 3, ~20k–34k person-days/month, PRD §7.1): ~300,000
rows/year × ~400 B ≈ 0.12 GB/year, estimated from its column shape, not yet built.
† Placeholder for phase 5–7 money/billing tables not yet schemad — settlements,
payslip lines, invoices. NUMERIC columns are compact; 0.3 GB/year is a deliberately
loose allowance, not a measurement.

**Neither date is the headline. The gap between them is.** A factor-of-2 uncertainty
in one unquantified input (attachment volume) moves the fill date by **eight
years**. That is not this document being imprecise for lack of effort — it is the
honest state of a capacity model whose dominant term has no PRD number behind it.
The fix is not a better guess; it is **measuring real attachment growth for the
first 6–12 months of production and rerunning this document** before trusting
either date past that point.

**What to actually do about it, regardless of which date turns out right:** put a
capacity check on the calendar for **early 2029** (roughly a third of the way to
the pessimistic date) — re-run `du`/`pg_total_relation_size` against the real
partitions, recompute this table with real numbers, and decide then whether the
pessimistic or the base case is closer to reality. Waiting until the disk is
actually full is not a plan; DD-13 guarantees there is no natural pressure-release
valve to buy time once it happens.

## 6. What it costs, in money, when it happens

DD-13's "indefinite retention, cold partitions never dropped" means the only lever
that exists when this disk fills is **more disk** — never deletion. On this
hosting provider that is not a small ask: Hostinger sells storage bundled with
compute, not as a standalone add-on (checked against its current public VPS
catalog, 2026-09). The tier above the 16 GB RAM one is:

| | Current (16 GB RAM tier) | Next tier up | Delta |
|---|---:|---:|---:|
| RAM | 16 GB | 32 GB | +16 GB (not needed, forced anyway) |
| Storage | 200 GB NVMe (current catalog — **does not match DD-2's 320 GB HDD**, see below) | 400 GB NVMe | +200 GB |
| Renewal price | $28.99/mo | $49.99/mo | **+$21.00/mo ≈ +$252/year** |

So the annual cost of indefinite retention, once it bites, is **at minimum
≈$252/year**, forced to buy compute the system does not need in order to get disk
it does. That is the honest floor; it excludes migration downtime, the operational
risk of a same-day scramble instead of a planned window, and whatever the
pessimistic scenario in §5 does to the timeline.

**A flag worth raising on its own**: Hostinger's current public catalog no longer
sells a 16 GB RAM / spinning-HDD plan at all — every current tier is NVMe. DD-2's
"320 GB spinning HDD" describes either a legacy SKU or a specific quote no longer
on the public price list. That is worth confirming directly with Hostinger before
relying on this document's §5 dates: a forced migration off an EOL plan is a
capacity event of its own, unrelated to how full the disk actually is.

## 7. Attachments are on a separate volume — but not a separate disk

`docker-compose.prod.yml` mounts the database (`tajwal-pgdata`) and the attachments
volume (`tajwal-attachments`) as two distinct Docker named volumes, per third
meeting §5.5's instruction to keep them apart. **Read that for what it actually
buys**: on a single-HDD VPS, two Docker volumes are two directories on the *same*
320 GB filesystem unless the operator additionally partitions the disk and points
each volume at its own partition/LVM device via `docker volume create --opt
device=...`. Until that operator step happens, an attachments volume that fills
unexpectedly fast (§4's whole point) can still starve Postgres of disk space on the
very next `INSERT` — the separation in the compose file is a namespacing
convenience today, not the capacity firewall third meeting §5.5 asked for. This is
recorded here rather than silently assumed solved by the compose file's shape.

## 8. Backups eat this disk too, if staged locally

`ops/backup.sh` stages a dump, a manifest and an attachments tarball on the same
disk before (optionally) shipping them off-box. A full `pg_dump` plus a full
attachments tarball, staged locally even briefly, is itself GBs of transient
consumption on the box this document is trying to keep from filling. If
`BACKUP_OFFSITE_TARGET` is not configured — the exact condition `ops/backup.sh`
warns about loudly — the staging directory (`.backups/` by default) accumulates
every run's output forever, with nothing in this task's scope pruning it. Rotate or
prune `BACKUP_STAGING_DIR` on the VPS, or this document's own §5 numbers are
optimistic by however many backup generations pile up.
