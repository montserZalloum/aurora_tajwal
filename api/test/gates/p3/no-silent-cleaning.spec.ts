import {
  CLEANING_ACTIONS,
  CLEANING_RULES,
  CLEANING_STATES,
  gracePolicyParameters,
} from '@tajwal/contracts'
import { describe, expect, it } from 'vitest'
import { createCleaningEngine } from '../../../src/operations/attendance/index.js'
import {
  TRANSACTION_JULY,
  TRANSACTION_JULY_NATURAL_KEY_COLLISIONS,
} from '../../fixtures/corpus/index.js'
import {
  ensureCorpusDevicesFixture,
  seedAttendanceRuleLayer,
  seedCorpusPunchesFixture,
} from '../../fixtures/p3/index.js'
import { ownerPool } from '../../setup.js'

/**
 * `gate.md`:54, verbatim: «no `punch_event` leaves `cleaning_state = kept` without a
 * `cleaning_action` row naming it». spec.md §2.5 (`FR-ATT-3`, `FR-ATT-14`), its own closing
 * line (§2.5, `spec.md:275`): "Every action is a row; a test asserts no punch leaves `kept`
 * without one." This is that test.
 *
 * ## What this file is really guarding
 *
 * `0300:180-184` gives `punch_event.cleaning_state` a three-value CHECK — `kept`,
 * `collapsed_duplicate`, `discarded_noise` — and no fourth value. So the gate's own words are
 * narrower than spec.md §2.5's six-row rule table reads at a glance: only TWO of the eight
 * `CLEANING_RULES` ever move a punch OUT of `kept` (same-state duplicates → `collapsed`,
 * noise pairs → `discarded`). The other four rows of §2.5's table — orphan punches, over-long
 * spans, roster-aware pairing, punch-state alternation — write their own `cleaning_action` row
 * (`queued` / `flagged` / `paired` / `monitored`) while the punch involved STAYS `kept`: an
 * orphan waiting in the review queue has not left `kept`, it is waiting. **That distinction is
 * why the negative control below is scoped to `action IN ('collapsed', 'discarded')` rather
 * than to "no action row at all" — a kept punch legitimately carries the other four action
 * kinds, and a spec that forbade any action row on a kept punch would go red the day P3-T07
 * lands, for a reason that has nothing to do with silence.**
 *
 * The cheap version of this gate — count actions, count moved punches, assert the two totals
 * equal — passes against an engine that writes one generic action row per batch. What is
 * asserted instead is the JOIN, both directions: every punch that left `kept` has a
 * `cleaning_action` row naming ITS OWN id and carrying the rule/action pair that explains the
 * state it is now in (an anti-join, `NOT EXISTS`, never a count comparison); and no punch still
 * `kept` carries a `collapsed`/`discarded` row falsely claiming to have moved it.
 *
 * ## PD-128 — the natural key must not be allowed to masquerade as a cleaning action
 *
 * `TRANSACTION_JULY.expected.duplicates_within_3min` is **48** — a PRE-cleaning scan of the
 * 1,560-row FILE. Three of those 48 adjacencies are BYTE-IDENTICAL pairs (rows 202/203,
 * 1470/1471, 1662/1663 — `TRANSACTION_JULY_NATURAL_KEY_COLLISIONS`), and `0300`'s UNIQUE INDEX
 * on `(device_serial, raw_badge, punched_at, punch_state)` refuses the second of each outright,
 * before cleaning ever runs. So the database can hold only 1,557 of the file's 1,560 rows, and
 * `seedCorpusPunchesFixture` reports the three as `alreadyPresent` — `CleaningSummary`'s
 * `punch_events_already_present`, never a collapse. **At most 45 of the file's 48 duplicates
 * can ever be an actual `cleaning_action`, because three of them have no second row left to
 * collapse against.** A spec that asserted `duplicates_collapsed === 48` would be red forever
 * against a correct engine; one that let the rejected row's ABSENCE read as "collapsed" would
 * be the exact silence this gate exists to forbid, so that absence gets its own assertion
 * below rather than being folded into the JOIN. The 13 `noise_pairs_within_5min` are untouched
 * by this — none of the three collisions is a noise-pair shape (a same-STATE duplicate, not an
 * in/out pair), so 13 stays 13 with no station correction (`gate.md:111`, PD-128).
 *
 * ## R-27 — where every number below comes from
 *
 * Both counts this file uses (`duplicates_within_3min`, `noise_pairs_within_5min`) are read
 * from `TRANSACTION_JULY.expected` and from `TRANSACTION_JULY_NATURAL_KEY_COLLISIONS.length`,
 * never typed as a literal copied out of a doc comment — `punch.ts:26, 580-582, 732-733` and
 * `device.ts:768` carried a stale `49, 13, 172` for a phase after `enums.ts:122` already said
 * 148 one file away, which is the exact failure mode R-27 exists to prevent. Both constants
 * were re-read against the current tree while writing this file and agree with the numbers
 * this header quotes.
 *
 * ## PD-133 / R-1 — named, and why it does not bite this file
 *
 * PD-133 rules that `biotime_id` is SITE-scoped and `client_badge` is DEVICE-scoped identity.
 * This file never calls `seedCorpusIdentitiesFixture` — cleaning moves a punch's
 * `cleaning_state`, never its `person_id`, and `A.2.8`'s own caller list (the shared-surface
 * handoff) does not name `no-silent-cleaning`. Identity resolution is `resolution-entry-date`'s
 * territory (§2.4); this file's punches are deliberately left unresolved throughout.
 *
 * ## PD-147 / R-21 — ONE `it()`, and why
 *
 * `setup.ts`'s `truncateAll()` runs in a `beforeEach`, not a `beforeAll` — so a `beforeAll`
 * that imported the 1,560-row corpus once would be gone before a second `it()` ever ran. This
 * file imports the whole corpus exactly once, inside its one heavy test, exactly as `c1`, `c3`,
 * `pairing-rate`, `c5` and `c6` do for the same reason.
 *
 * ## The boundary against `c1` / `c3` / `pairing-rate`
 *
 * This file does NOT re-prove `c1`'s exact residue counts (45 collapsed, 13 discarded, 148
 * unpaired) or `c3`'s two pairing-rule totals (263 vs 265 midnight crossings) — those are
 * those files' own territory and re-asserting them here is exactly the kind of duplicate proof
 * PD-152/R-40 exist to forbid. What this file needs from the corpus is only the two numbers
 * that decide whether a `cleaning_action` row was owed at all, and it uses the full 1,560-row
 * import (rather than a hand-built handful of punches) because the invariant this gate makes
 * structural — "at THIS scale, across every rule the corpus actually exercises, nothing is
 * silent" — is not the same claim as "on three punches I hand-picked, nothing is silent".
 *
 * ## Where the red comes from
 *
 * `CleaningEngine` (`api/src/operations/attendance/cleaning.factories.ts`) throws
 * `owedBy('CleaningEngine', 'P3-T07')` — the sanctioned red. Everything after that call is
 * written against the FUTURE correct behaviour and is unreached until P3-T07 lands; it then
 * turns green with no edit to this file. The setup lines BEFORE that call — the natural-key
 * closure, the rejected rows never landing — are real, already-shipped migration behaviour and
 * are expected to be green today.
 *
 * ## A citation checked against the tree, and one real drift found
 *
 * `0300`'s natural-key UNIQUE INDEX sits at lines **192-193** — verified directly against the
 * migrated tree, and it agrees with every document that cites it (`DECISIONS.md` PD-128/PD-133,
 * the shared-surface handoff, `p3/index.ts`'s own doc comments). An earlier draft of this file
 * misread line 191's trailing comment as part of the index statement and reported a drift
 * against all four of those documents that does not exist; that claim is withdrawn here rather
 * than left standing. The real drift is one line over and in the other direction:
 * `cleaning_action`'s `action` CHECK (the six values) sits at `0300:268-269`, not the
 * `270-272` that `p3/index.ts`'s `seedCleaningActionFixture` doc comment cites — `270-272` is
 * the comment sitting just below it, on `parameter_value`.
 */

describe('no-silent-cleaning — gate.md:54', () => {
  describe('the window this file runs under is shown, not assumed (spec.md §3, `grace_policy`)', () => {
    it('the schema default and the seeded system rule set agree on the two windows §2.5 uses', async () => {
      // Pinned so a renamed enum value fails loudly HERE, in a cheap assertion, rather than
      // silently matching nothing in the raw SQL string literals used further down this file.
      expect(CLEANING_STATES).toEqual(['kept', 'collapsed_duplicate', 'discarded_noise'])
      expect(CLEANING_RULES).toEqual(
        expect.arrayContaining(['same_state_duplicate', 'noise_pair']),
      )
      expect(CLEANING_ACTIONS).toEqual(expect.arrayContaining(['collapsed', 'discarded']))

      // spec.md §2.5's table gives two defaults — 3 min, 5 min. Read from the schema rather
      // than typed as literals, because "the file should show the parameter it ran under
      // rather than assume the default silently" is the brief's own line, and a gate about
      // declared behaviour that silently assumes a default is arguing against itself.
      const schemaDefault = gracePolicyParameters.parse({})
      expect(schemaDefault.duplicate_window_minutes).toBe(3)
      expect(schemaDefault.noise_pair_minutes).toBe(5)

      // And the value actually in force in a fresh database is READ BACK from the real,
      // activated system rule set — not merely assumed to equal the schema's own default,
      // which would be true even if the seed had never run at all.
      await seedAttendanceRuleLayer()
      const { rows } = await ownerPool().query<{ parameters: Record<string, unknown> }>(
        `SELECT r.parameters
           FROM rule r
           JOIN rule_set rs ON rs.id = r.rule_set_id
          WHERE r.kind = 'grace_policy'
            AND rs.kind = 'system'
            AND rs.status = 'active'
            AND r.archived_at IS NULL`,
      )
      expect(rows, 'no active system grace_policy rule — is the rule layer seeded?').toHaveLength(1)
      const seededRaw = (rows[0]?.parameters ?? {}) as Record<string, unknown>
      // The RAW column value, before `gracePolicyParameters.parse` fills in its own defaults —
      // `buildRuleParameters` (`api/db/seed/rule-parameters.ts:130`) writes `schema.parse({})`
      // for `grace_policy` with no flavor override, so parsing the column and parsing `{}`
      // reduce to the same defaults either way. Asserting the raw value first is what makes a
      // seed that wrote an empty object fail here instead of passing for the wrong reason.
      expect(seededRaw.duplicate_window_minutes).toBe(schemaDefault.duplicate_window_minutes)
      expect(seededRaw.noise_pair_minutes).toBe(schemaDefault.noise_pair_minutes)
      const seeded = gracePolicyParameters.parse(seededRaw)
      expect(seeded.duplicate_window_minutes).toBe(schemaDefault.duplicate_window_minutes)
      expect(seeded.noise_pair_minutes).toBe(schemaDefault.noise_pair_minutes)
    })
  })

  describe('every departure from `kept` is named, and nothing still `kept` is falsely claimed', () => {
    // ONE test (PD-147/R-21): `setup.ts` truncates every business table before EACH test, so
    // a `beforeAll` import of the 1,560-row corpus would be gone before a second `it()` ran.
    // Everything this invariant needs — the import, the engine run, both halves of the JOIN —
    // therefore happens once, here.
    it('the corpus, once: import, clean, and require the JOIN both directions', async () => {
      await ensureCorpusDevicesFixture()
      const imported = await seedCorpusPunchesFixture(TRANSACTION_JULY.punches)

      // Real, shipped, migration-level behaviour — expected GREEN today, not the file's red.
      // PD-128's closed identity, through the real ingest path: 1,560 offered, 1,557 land,
      // 3 are the file's own byte-identical duplicates and are already present, never
      // collapsed. Quoted from the corpus accessors (R-27), never from a doc comment.
      expect(TRANSACTION_JULY.punches.length).toBe(TRANSACTION_JULY.expected.punches)
      expect(imported.alreadyPresent).toBe(TRANSACTION_JULY_NATURAL_KEY_COLLISIONS.length)
      expect(imported.inserted + imported.alreadyPresent).toBe(TRANSACTION_JULY.punches.length)

      // PD-128's ceiling, computed rather than typed as a bare literal: of the file's own
      // duplicate count, the ones the database could never hold twice are subtracted first.
      const collapsibleCeiling =
        TRANSACTION_JULY.expected.duplicates_within_3min -
        TRANSACTION_JULY_NATURAL_KEY_COLLISIONS.length
      expect(collapsibleCeiling).toBe(45)

      // THE MASQUERADE CHECK the brief asks for by name: a natural-key rejection must not
      // read as a cleaning action because it left no row behind to check. The REJECTED half
      // of each byte-identical pair (the second `rows` entry — Postgres keeps the first
      // occurrence of a multi-row INSERT and skips the rest under `ON CONFLICT DO NOTHING`)
      // must correspond to NO `punch_event` row at all — there is no id for any
      // `cleaning_action` to name, which is the correct silence, not a violation of it.
      for (const collision of TRANSACTION_JULY_NATURAL_KEY_COLLISIONS) {
        const [keptRow, rejectedRow] = collision.rows
        const { rows: stillOffered } = await ownerPool().query(
          'SELECT 1 FROM punch_event WHERE import_batch_id = $1 AND source_row_no = $2',
          [imported.importBatchId, rejectedRow],
        )
        expect(
          stillOffered,
          `row ${rejectedRow} is the file's own byte-identical duplicate (PD-128) and must ` +
            'never land as its own punch_event — if it did, it would need its own ' +
            'cleaning_action row and this file would be silently asserting the wrong shape',
        ).toHaveLength(0)

        // POSITIVE CONTROL: without this, a bug that left `source_row_no` NULL or renumbered
        // on ingest would make BOTH queries in this loop return zero rows, and the assertion
        // above would pass for the wrong reason. Pin that the FIRST half of the same pair IS
        // present, so an absent `rejectedRow` is known to mean "correctly refused", not
        // "source_row_no is broken and nothing in this loop means anything".
        const { rows: keptPresent } = await ownerPool().query(
          'SELECT 1 FROM punch_event WHERE import_batch_id = $1 AND source_row_no = $2',
          [imported.importBatchId, keptRow],
        )
        expect(
          keptPresent,
          `row ${keptRow} is the FIRST half of the byte-identical pair and must be present — ` +
            'its absence would mean source_row_no is not doing its job in this batch',
        ).toHaveLength(1)
      }

      // The behaviour past this line is P3-T07's. `createCleaningEngine()` throws
      // `owedBy('CleaningEngine', 'P3-T07')` — the sanctioned red, not a fixture complaint:
      // the barrel itself saying the decision does not exist yet. Everything below is written
      // against the FUTURE correct behaviour and turns green the day P3-T07 lands, unedited.
      const engine = createCleaningEngine()
      const summary = await engine.clean(imported.importBatchId, 1)

      // NON-VACUITY, not the exact residue. `c1` owns `duplicates_collapsed === 45` and
      // `noise_pairs_discarded === 13` BY NAME (PD-128: "`c1` asserts ... `duplicates_collapsed
      // === 45`"), and this file's own boundary section above says it does not re-prove `c1`'s
      // residue counts — pinning those same two figures here would breach that boundary and
      // duplicate exactly the proof PD-152/R-40 exist to forbid. What the JOIN below actually
      // needs is only that something moved in each direction; a silent zero here would make
      // every assertion past this point vacuously true against an engine that cleaned nothing.
      expect(
        summary.duplicates_collapsed,
        'nothing collapsed — the JOIN below would be checking an empty set for this rule',
      ).toBeGreaterThan(0)
      expect(
        summary.noise_pairs_discarded,
        'nothing discarded — the JOIN below would be checking an empty set for this rule',
      ).toBeGreaterThan(0)

      // THE JOIN. For every punch that left `kept`, an EXISTS: a `cleaning_action` row from
      // this exact run naming THIS punch's id, whose rule/action pair is the one that
      // explains the state it is now in. Expressed as an anti-join (rows that fail to find
      // one), never as a count comparison — a count-equality check passes against one
      // generic action row per batch, which is the cheap version this file exists to refuse.
      const { rows: silent } = await ownerPool().query<{ id: string; cleaning_state: string }>(
        `SELECT pe.id, pe.cleaning_state
           FROM punch_event pe
          WHERE pe.import_batch_id = $1
            AND pe.cleaning_state <> 'kept'
            AND NOT EXISTS (
                  SELECT 1
                    FROM cleaning_action ca
                   WHERE ca.import_batch_id = pe.import_batch_id
                     AND ca.run_no = 1
                     AND pe.id = ANY (ca.punch_event_ids)
                     AND (
                           (pe.cleaning_state = 'collapsed_duplicate'
                              AND ca.rule = 'same_state_duplicate' AND ca.action = 'collapsed')
                        OR (pe.cleaning_state = 'discarded_noise'
                              AND ca.rule = 'noise_pair' AND ca.action = 'discarded')
                         )
                )`,
        [imported.importBatchId],
      )
      expect(
        silent,
        'a punch left `kept` with no `cleaning_action` row naming the rule that moved it — ' +
          'exactly the silence gate.md:54 exists to forbid',
      ).toEqual([])

      // The anti-join above is only meaningful if it had rows to find in the first place —
      // guard the vacuous case where nothing moved and the query trivially finds nothing.
      const { rows: movedRows } = await ownerPool().query<{ cleaning_state: string; n: string }>(
        `SELECT cleaning_state, count(*)::text AS n
           FROM punch_event
          WHERE import_batch_id = $1 AND cleaning_state <> 'kept'
          GROUP BY cleaning_state`,
        [imported.importBatchId],
      )
      const movedByState = Object.fromEntries(movedRows.map((r) => [r.cleaning_state, Number(r.n)]))
      expect(movedByState.collapsed_duplicate ?? 0).toBe(summary.duplicates_collapsed)
      expect(movedByState.discarded_noise ?? 0).toBe(summary.noise_punches_discarded)

      // Every row that moved a punch also NAMES THE PARAMETER VALUE it used. A report that
      // said "collapsed" without saying "by what margin" is a cheaper, different silence —
      // `0300:270-272`'s own comment on `parameter_value` is why the column exists at all.
      const { rows: unnamed } = await ownerPool().query(
        `SELECT 1
           FROM cleaning_action
          WHERE import_batch_id = $1
            AND run_no = 1
            AND rule IN ('same_state_duplicate', 'noise_pair')
            AND parameter_value IS NULL`,
        [imported.importBatchId],
      )
      expect(unnamed, 'a cleaning_action moved a punch without recording the parameter value it used').toEqual(
        [],
      )

      // THE NEGATIVE CONTROL. A punch still `kept` must never carry a `collapsed`/`discarded`
      // row — the only two actions that assert a state departure — falsely claiming to have
      // moved it. It MAY still carry `queued`/`flagged`/`paired`/`monitored` (the header's
      // "what this file is really guarding" section explains why that is not a violation),
      // which is exactly why this query is scoped to the two departure actions and not to
      // "any action row at all".
      const { rows: falseClaims } = await ownerPool().query<{ id: string }>(
        `SELECT pe.id
           FROM punch_event pe
           JOIN cleaning_action ca
             ON ca.import_batch_id = pe.import_batch_id
            AND ca.run_no = 1
            AND pe.id = ANY (ca.punch_event_ids)
            AND ca.action IN ('collapsed', 'discarded')
          WHERE pe.import_batch_id = $1
            AND pe.cleaning_state = 'kept'`,
        [imported.importBatchId],
      )
      expect(
        falseClaims,
        'a punch still `kept` carries an action row claiming to have collapsed or discarded it',
      ).toEqual([])

      // And the negative control is not vacuous either: the overwhelming majority of the
      // 1,557 landed punches are still `kept` — the case that matters is common, not the
      // corner the JOIN above already covers.
      const { rows: keptRows } = await ownerPool().query<{ n: string }>(
        `SELECT count(*)::text AS n
           FROM punch_event
          WHERE import_batch_id = $1 AND cleaning_state = 'kept'`,
        [imported.importBatchId],
      )
      expect(Number(keptRows[0]?.n ?? 0)).toBeGreaterThan(0)
    })
  })
})
