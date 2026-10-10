/**
 * The error envelope and the domain halts (CONVENTIONS §4, PRD §4.2).
 *
 * One envelope for every failure: `{ code, message_ar, message_en, details, trace_id }`.
 * Two of these are not errors in the ordinary sense but HALTS — the system refusing
 * to guess. `AmbiguousRuleResolution` is the important one: when two rules match a
 * subject at the same scope and priority, the engine stops and names both. It does
 * not fall back to the lower rule id. Ever. A tie-break that picks a winner produces
 * a number that is stable, plausible, and arbitrary — which is worse than a failure,
 * because nobody investigates a number that looks fine.
 */

import type { QueueKind } from './attendance/enums.js'
import type { PayslipHaltReason } from './payroll/enums.js'
import type { ClassificationCoverageStatus } from './classification/coverage.js'

export type ErrorEnvelope = {
  code: string
  message_ar: string
  message_en: string
  details?: Record<string, unknown>
  trace_id?: string
}

export const DOMAIN_ERROR_CODES = {
  /** Two rules tie on (scope_level, priority). 409, with both rule ids in details. */
  AmbiguousRuleResolution: 'AmbiguousRuleResolution',
  /** No rule of this kind matches the subject. 409 — a gap, not a default. */
  NoRuleResolves: 'NoRuleResolves',
  /** activate() without a dry-run report for the current version hash. 409. */
  DryRunRequired: 'DryRunRequired',
  /** activate() with a completeness report that still has errors. 409. */
  CompletenessErrors: 'CompletenessErrors',
  /** activate() by the same account that authored the set, when another exists. 409. */
  AuthorActivatorSame: 'AuthorActivatorSame',
  /** A write against a rule set that is no longer a draft. 409 (INV-15). */
  RuleSetFrozen: 'RuleSetFrozen',
  /**
   * RE-013 (26 Sep QA run). `activate()` on a draft whose `forked_from_id` is not
   * the set CURRENTLY active for its scope. 409, `details` names the version the
   * draft was forked from and the version that is active now — the only two facts
   * an author needs to decide whether to rebase or discard.
   */
  RuleSetStale: 'RuleSetStale',
  /**
   * `rebase()` (RE-013) found the same rule identity changed by both the stale
   * draft and the current active set since their common ancestor. 409 — neither
   * edit is silently discarded; `details.conflicts` names every colliding rule.
   */
  RuleSetRebaseConflict: 'RuleSetRebaseConflict',
  /** A repository call made without a ScopeContext. 500 — a bug, surfaced loudly. */
  MissingScopeContext: 'MissingScopeContext',
  /** A sensitive action attempted without a reason. 422. */
  ReasonRequired: 'ReasonRequired',
  /**
   * PD-673 R9 / study §12.0b (OD-6) E-2/E-3: «fingerprint-exempt» is a dated,
   * per-CONTRACT predicate, never the undated person flag alone — the flag AND a
   * `monthly` pay rate kind AND a `fixed_salary_no_premiums` policy resolved for
   * that contract on that date (§12.0). A write that would leave a flagged person
   * holding a live non-monthly contract, or give a flagged person a non-monthly
   * one, is refused: that combination is a CONFIGURATION CONFLICT (§12.0), not a
   * business case, and the contract stays attendance-based until HR clears the
   * flag or moves the contract to monthly fixed pay.
   *
   * 422, ONE message for both halves (E-2 on the person, E-3 on the contract):
   * «الإعفاء من البصمة يتطلب أجرًا شهريًا ثابتًا». `details` names the offending
   * contract ids and their pay rate kinds so the form can point at them.
   */
  FingerprintExemptRequiresFixedPay: 'FingerprintExemptRequiresFixedPay',
  /** Payroll start refused because one or more live attendance records lack current classification. 409. */
  ClassificationIncomplete: 'ClassificationIncomplete',
  /** PD-661: money or close refused while a cross-contract overlap remains unresolved. 409, no override. */
  CrossContractOverlapUnresolved: 'CrossContractOverlapUnresolved',
  /** Same Idempotency-Key, different request body. 422. */
  IdempotencyKeyConflict: 'IdempotencyKeyConflict',
  /** A payload failed its schema — targeting, parameters, scope_level. 422 with per-field details. */
  ValidationFailed: 'ValidationFailed',
  ImportTemplateImmutable: 'ImportTemplateImmutable',
  ImportTemplateNotFound: 'ImportTemplateNotFound',
  ImportTemplateVersionNotFound: 'ImportTemplateVersionNotFound',
  ImportTemplateArchived: 'ImportTemplateArchived',
  ImportPreviewNotFound: 'ImportPreviewNotFound',
  ImportPreviewExpired: 'ImportPreviewExpired',
  ImportPreviewClaimed: 'ImportPreviewClaimed',
  ImportPreviewInvalid: 'ImportPreviewInvalid',
  /** activate() while a completeness WARNING is still unacknowledged. 409. */
  WarningsUnacknowledged: 'WarningsUnacknowledged',
  /** Wrong login or password. 401 — deliberately indistinguishable between the two. */
  InvalidCredentials: 'InvalidCredentials',
  /** Too many failed attempts; the account is locked until `details.locked_until`. 429. */
  AccountLocked: 'AccountLocked',
  /** Correct credentials on a `suspended` account (a lapsed re-verification, a contract cascade) — 403 with the lapse message (PD-475). */
  AccountSuspended: 'AccountSuspended',
  /** The session row is revoked or expired. 401. */
  SessionInvalid: 'SessionInvalid',

  // ---------------------------------------------------------------- phase 1
  //
  // Every one of these is a refusal a gate row asserts on by CODE, so they belong in
  // the union rather than in each module's own string constant: `DomainError`'s
  // constructor takes a `DomainErrorCode`, and a code outside it can only be thrown by
  // casting — which is how two modules end up spelling one refusal two ways.

  /**
   * `POST /persons` with a national id a live person already holds. 409, carrying the
   * existing person's id in `details.candidate_person_id`.
   *
   * It OFFERS a merge candidate and never merges: two records sharing a national id are
   * evidence, and a machine may present evidence and may not reach a verdict (INV-8).
   * Case A5 is the other half of the same rule — two men with the identical NAME and
   * different national ids are two men, and nothing may propose joining them.
   */
  DuplicateNationalId: 'DuplicateNationalId',
  /**
   * A bulk commit whose preview hash no longer matches what the server would compute.
   * 409 (CONVENTIONS §4: no bulk change without a preview).
   *
   * The operator approved 452 new people and 4 duplicates; if the population moved
   * underneath that screen, applying it anyway would create something nobody looked at.
   * A bulk action that applies something other than what was previewed is worse than one
   * that fails.
   */
  PreviewStale: 'PreviewStale',
  /** A user editing their own roles, scopes or field visibility. 409 (spec §2.5). */
  SelfGrant: 'SelfGrant',
  /**
   * Inviting or relinking an `employee_self_service` login to a person who already has a
   * live ESS account. 409, `details.user_account_id` names the account already there, the
   * shape `LookupCodeExists` and `SiteCodeExists` use: the payload is well-formed but the
   * estate it lands on makes it a conflict, not a field the user mistyped.
   */
  EssPersonAlreadyLinked: 'EssPersonAlreadyLinked',
  /**
   * The session is valid and the principal may not do this. 403, never 401.
   *
   * A 401 here would send an honest client into a login loop it can never win: logging
   * in again produces the same principal and the same refusal. The distinction is the
   * difference between "who are you" and "not you".
   */
  PermissionDenied: 'PermissionDenied',
  /**
   * An in-place edit of a dated row whose validity has already begun. 409.
   *
   * A commercial contract that has started, an ACTIVE price list, an employment contract
   * whose rate is being changed without an effective date (case A8's undated memo, case
   * A9's hand-written 20 against a contract that says 40). The answer is always the same
   * shape — a successor row, a clone, or an override — and never a mutation of the row
   * the last invoice was raised under.
   */
  DatedRowStarted: 'DatedRowStarted',
  /** PD-619: an active overtime grant already covers this person or scope and dates. 409. */
  OvertimeGrantOverlap: 'OvertimeGrantOverlap',
  /**
   * `POST /sites` with a code another site already carries. 409, `details` = `{ code }`.
   * `site.code` is UNIQUE across every client (0101:108), so the refusal names the code and
   * not the client that holds it. The schema cannot see the other rows, which is why this is
   * a domain refusal and not a 422 — the same shape as `DeviceSerialExists`.
   */
  SiteCodeExists: 'SiteCodeExists',
  /**
   * `POST /clients` or `PUT /clients/{id}` with a code another client already carries
   * (archived ones included — `client.code` is UNIQUE, 0101:34, constraint
   * `client_code_key`). 409, `details` = `{ code }`; `SiteCodeExists`'s shape (E2E-003).
   */
  ClientCodeExists: 'ClientCodeExists',
  /**
   * `POST /lookups/{kind}` with a code the list already carries (archived rows included —
   * archiving keeps the row, INV-10). 409, `details` = `{ kind, code }`; `ClientCodeExists`'s
   * shape. Before PD-571 the raw `23505` reached A-6 as the generic server error.
   */
  LookupCodeExists: 'LookupCodeExists',
  /** A normalized live lookup name already exists. 409, details = { kind, name_ar }. */
  LookupNameExists: 'LookupNameExists',
  /** A live shift type name conflicts with a catalogue or site entry. 409. */
  ShiftTypeNameExists: 'ShiftTypeNameExists',
  /** A leave type kind already belongs to another live type in the legal entity. 409. */
  LeaveTypeKindExists: 'LeaveTypeKindExists',
  /** A normalized Arabic leave type name already belongs to another live type. 409. */
  LeaveTypeNameExists: 'LeaveTypeNameExists',
  /** A new reference to an archived lookup row. 409 — the row stays, the reference does not. */
  ArchivedReference: 'ArchivedReference',
  /**
   * Two person files that cannot be made into one. 409, naming the entity and the rows.
   *
   * Merging repoints every row of the merged man at the survivor, and some of those rows
   * are governed by exclusion constraints that were written about ONE person: both men
   * holding a contract at the same (site, department, job title) over overlapping dates,
   * two open disbursement profiles, the same tag over overlapping periods. Repointing makes
   * the two rows collide, and the database refuses — correctly, because the collision is a
   * real question («which of these two postings is the man's?») that a merge cannot answer.
   *
   * It exists so that question reaches the operator as a refusal that NAMES the rows,
   * instead of as the raw constraint failure a 500 renders. E-5's preview already reports
   * these under `conflicts`; this is what happens when somebody merges anyway.
   */
  MergeConflict: 'MergeConflict',
  /**
   * `resolve()` found more than one live identifier for a badge. 409, with every
   * candidate identifier id in `details`.
   *
   * Badge numbers are unique only within `(kind, scope, period)`, so a client badge and a
   * BioTime id can carry the same digits on one device. The punch is quarantined rather
   * than attributed to whichever row sorted first.
   */
  AmbiguousBadge: 'AmbiguousBadge',
  /** A resolver-visible identifier overlaps another identifier for the same value/scope/period. 409. */
  IdentifierConflict: 'IdentifierConflict',
  /** A resolver-visible identifier was submitted with the wrong scope shape. 422. */
  IdentifierScopeInvalid: 'IdentifierScopeInvalid',

  // ---------------------------------------------------------------- phase 2
  //
  // Rostering's refusals. Each is asserted by CODE in a gate row, so each belongs in the
  // union rather than in the module's own string constant — `DomainError`'s constructor
  // takes a `DomainErrorCode` and a code outside it can only be thrown by casting, which
  // is how two lanes come to spell one refusal two ways (PD-40's reasoning, applied again).
  //
  // Note what is NOT here. The flip's stale preview is `PreviewStale`, which phase 1
  // already defines for exactly this shape of refusal; `gate.md` writes it «StalePreview»
  // and one spelling of one refusal is worth more than matching a document's word order.

  /**
   * Two assignment segments claiming the same contract on the same day. 409, naming the
   * segment that is standing there (`details.conflicting_segment`).
   *
   * PRD-INV-3 is enforced by an EXCLUDE constraint, so the refusal is real before the API
   * sees it; this code is what turns a `23P01` into something R-5 can draw. The message
   * has to name the OTHER segment, because "overlap" on its own tells a user their drag
   * failed and not what it collided with — and an open-ended segment, which is the
   * default, silently blocks every later start until somebody closes it.
   */
  AssignmentOverlap: 'AssignmentOverlap',
  /**
   * An edit to the days of a GENERATED pattern. 409.
   *
   * A generated year is 403 rows derived from a cycle. Editing one is how a plan comes to
   * disagree with the cycle that produced it, silently, in a month nobody is looking at —
   * and the honest alternatives are both cheap: regenerate the cycle, or author a pattern
   * of your own and assign it.
   */
  GeneratedPattern: 'GeneratedPattern',
  /**
   * A pattern lookup by bare code, with no site and no period. 422.
   *
   * BR-14 makes identity `(code, site/department, period)` and the corpus says why: `M` is
   * 200 h at GAS and 168 h at Cementra in the same May 2026, and `KK` is 248 h in May and
   * 208 h in July at one Cementra department. A query without a period does not return the
   * wrong pattern — it returns A pattern, and nothing downstream can tell which.
   */
  PatternScopeRequired: 'PatternScopeRequired',
  /**
   * A flip effective before today, in Asia/Amman. 409.
   *
   * FR-ROS-6 is forward-only from the edit day. A backdated flip rewrites months that have
   * been approved, invoiced and paid — and the mechanism for changing those exists and is
   * called an override, precisely so that the change is visible as a decision rather than
   * as a roster that was always like that.
   */
  BackdatedFlip: 'BackdatedFlip',
  /**
   * Two special-period windows over the same scope, pattern and days. 409.
   *
   * `apply_special_period` resolves AT MOST ONE window per day (spec §2.4), and the
   * EXCLUDE constraint is what makes "at most one" true rather than "the first one the
   * planner happened to return".
   */
  SpecialPeriodOverlap: 'SpecialPeriodOverlap',
  /**
   * A personal pattern assigned to somebody other than the person it names. 409.
   *
   * Case B4: Phosphate's `KK` is «ناجح» and `F` is «طاعي» — patterns named after the men
   * who work them. Assigning one to a second person does not merely mislabel a roster; it
   * makes the pattern's name false for one of the two, and the name is how anybody finds it.
   */
  PersonalPatternMismatch: 'PersonalPatternMismatch',
  /**
   * `refresh_rostering_projection()` called with no transaction in scope. 500 — a bug,
   * surfaced loudly, exactly like `MissingScopeContext`.
   *
   * PRD-INV-2's second mechanism is that the refresh runs INSIDE the payroll run's own
   * transaction rather than asynchronously beside it, which is what makes a stale المطلوب
   * unable to reach money. A refresh that quietly opened its own transaction would satisfy
   * every test of the first mechanism and defeat the second.
   */
  TransactionRequired: 'TransactionRequired',
  /**
   * A `RefreshScope` whose `absenceReductionSeconds` carries a non-zero reduction across
   * more than one `periods` entry. 500 — a caller bug, surfaced loudly, exactly like
   * `TransactionRequired` beside it.
   *
   * `absenceReductionSeconds` is `Record<employment_contract_id, seconds>` with no period
   * in the key (P2-FIX-06), while `RefreshScope.periods` may hold several; 0207's walk
   * subtracts one number from every period and both faces it emits. A ZERO is
   * period-independent by definition and stays legal — `read.ts` and `drainRefreshQueue`
   * both send those every call — only a real, non-zero reduction spanning more than one
   * period is refused, because the real per-(contract, period) key belongs to phase 3.
   */
  RefreshScopeInvalid: 'RefreshScopeInvalid',

  // ---------------------------------------------------------------- phase 3
  //
  // Attendance's one refusal that a gate row asserts by CODE. The rest of phase 3's
  // refusals are 422s carrying `FieldError[]` from a Zod schema, or database constraints
  // that surface as themselves; neither needs a member here. This one is a domain rule with
  // no field to hang on and no constraint that can see it.

  /**
   * `requested_by = authorised_by` on `POST /api/overtime-authorizations`. 409.
   *
   * Third meeting §1.2: the man who asks for the overtime may not be the man who approves
   * it. `0303`'s `overtime_authorization_segregation` CHECK is the second line of defence
   * and not the only one — the refusal is raised in the service BEFORE the document is
   * stored, because a 23514 arriving after a successful object-store write leaves an
   * orphan in the bucket that no row will ever name.
   *
   * It is NOT `SelfGrant`. That code is phase 1's, for an actor granting himself a ROLE,
   * and reusing it would make one message answer two unrelated questions — the reasoning
   * PD-40 gives and phase 2 applied again above.
   */
  SegregationOfDuties: 'SegregationOfDuties',
  /**
   * A discretion above the resolved `discretion_ceiling_hours`, with no approved override.
   * 422, `details` = `DiscretionCeilingExceededDetails` (`record.ts:513-528`).
   *
   * `spec.md:438` / `record.ts:511`. `PUT /api/attendance/{id}` refuses a `discretion`
   * adjustment that would move payable seconds past the resolved ceiling unless
   * `override_id` names an approved one — the same shape `AmbiguousRuleResolution` and every
   * other halt take (PD-212).
   */
  DiscretionCeilingExceeded: 'DiscretionCeilingExceeded',
  /**
   * `POST /attendance/manual` on a (person, contract, entry_date) key that already has an
   * `attendance_record`, whatever the body shape. 409, `details` =
   * `AttendanceRecordExistsDetails` (`record.ts:370`).
   *
   * `spec.md:451` (PD-208). The caller's next move is `PUT /attendance/{id}`, which is why
   * the details carry the existing record's id and `version`.
   */
  AttendanceRecordExists: 'AttendanceRecordExists',
  /** A manual entry date is outside the contract's half-open effective window, or the contract is suspended. 422. */
  ContractNotEffective: 'ContractNotEffective',
  /** A from-to manual write intersects known attendance under another contract. 409. */
  AttendanceOverlap: 'AttendanceOverlap',
  /**
   * A typed or accepted segment overlaps an EFFECTIVE DEVICE segment (`device` or
   * `device_repaired`) of the same person. 409, study R7 / PD-256 amended: a from-to
   * correction no longer supersedes device evidence — superseding it is a T-6 act only, so the
   * only admissible next move is the repair screen.
   */
  DeviceSegmentExists: 'DeviceSegmentExists',
  /** A manual write would put one person's same-day total above 24 hours. 422. */
  PersonDayOver24h: 'PersonDayOver24h',
  /**
   * The §2.8 fold produced a negative base: Σ adjustments subtracts more than the record's
   * rounded `device_seconds` holds. 409, with `details` naming the record, the base and the
   * ordinal of the adjustment that crossed zero.
   *
   * It is NOT clamped to 0. `payable_seconds = 0` is a RECORDED zero-hour day (INV-7,
   * `0301:15-16`, `spec.md:379`) and PD-153 already counts three distinct meanings the value
   * carries; folding an arithmetic contradiction into it puts a fourth on the grid that no
   * operator can tell from a real zero. `CHECK (payable_seconds >= 0)` (`0301:46-47`) is the
   * second line of defence, not the first — the raw 23514 has no pg mapping in the envelope
   * filter and renders as a 500. 409 and not 500 because the state is reachable by a LEGITIMATE
   * operator action (a re-attribution or a later `rounding` rule moving the base under a standing
   * `correction`) and that actor can act on the refusal (PD-229).
   */
  PayableWentNegative: 'PayableWentNegative',
  /**
   * `PUT /attendance/{id}` with an `expected_version` the record has already moved past. 409,
   * `details` = `{ attendance_record_id, expected_version, current_version }`.
   *
   * Not `PreviewStale` (phase 1's FLIP preview, deliberately not generalised), not
   * `MergeConflict` (two person files) and not `IdempotencyKeyConflict` (the header key). The
   * offline channel answers the same condition as `conflict_queued` with a `sync_conflict`
   * queue item (`sync.service.ts`); this is the online half, and it is a domain refusal with
   * `message_ar`, not a bare Nest `ConflictException` (PD-251).
   */
  AttendanceRecordVersionConflict: 'AttendanceRecordVersionConflict',
  /**
   * `POST /attendance/{id}/accept-out-of-roster` against a record that is not out of roster,
   * or that a DIFFERENT supervisor has already accepted. 409, `details` =
   * `{ attendance_record_id, out_of_roster, out_of_roster_accepted_by }`.
   *
   * `0301:116-117`'s CHECK makes the first case a 23514 → 500 with a constraint name on
   * screen; `record.ts`'s «there is deliberately no un-accept» makes the second an overwrite of
   * a decision. Accepting twice as the SAME actor is a 200 no-op, not this refusal (PD-252).
   */
  NotOutOfRoster: 'NotOutOfRoster',
  /**
   * `POST /imports/{id}/rerun` against a batch that cannot be rerun: `superseded` (its
   * punches belong to the batch that replaced it) or not yet terminal (`received`,
   * `parsing`, `cleaning` — a rerun racing the first run). 409 (PD-318). A 422 would say
   * the BODY was wrong, and the body is fine; a 404 would say the batch is not there.
   */
  ImportBatchNotRerunnable: 'ImportBatchNotRerunnable',
  /**
   * `POST /daily-sheets/{id}/sign` against a sheet that is no longer `open` — the supervisor
   * (or, in phase 6, the client) has already signed it. 409 (PD-326), `details` =
   * `{ daily_sheet_id, status, supervisor_signed_by }`. A signature is an INSTANT
   * (`supervisor_signed_at`), so signing twice is not a no-op the way PD-252's second
   * out-of-roster acceptance is: a second signature would move the moment the sheet was
   * sealed, and the offline replay refuses the same condition with a `rejected` receipt.
   */
  DailySheetAlreadySigned: 'DailySheetAlreadySigned',
  /** A department-day cannot enter or advance approval until attendance decisions are final. */
  DailySheetNotReady: 'DailySheetNotReady',
  /** Attendance writes that would change a sheet after completed client approval are refused. */
  DailySheetImmutable: 'DailySheetImmutable',
  /**
   * `POST /devices` with a serial another device already carries. 409 (PD-329), `details` =
   * `{ serial }` and nothing else: `device.serial` is UNIQUE across legal entities (0304:33), so
   * the refusal says the sticker is taken and never which registry holds it. The schema cannot
   * see the other rows, which is why this is a domain refusal and not a 422 (`device.ts:80-85`).
   */
  DeviceSerialExists: 'DeviceSerialExists',
  /**
   * `PUT /devices/{id}` or `POST /devices/{id}/retire` against a device already retired. 409
   * (PD-329), `details` = `{ device_id, retired_at }`. INV-10: a retired device's row is evidence
   * and leaves the editable registry; the contract's own remedy for a wrong device is «retired
   * and re-enrolled» (`device.ts:136-144`), never edited in place.
   */
  DeviceRetired: 'DeviceRetired',

  // ---------------------------------------------------------------- phase 5
  //
  // Payroll's refusals and halts (spec §2.16–§2.19, §4). The three refusals are 409s a
  // route returns with a detail shape (`BlockingItems`, `SameActor`, `PeriodClosed`);
  // the four halts are the run's per-subject stops. All seven are asserted by CODE in a
  // gate row, so they belong in the union rather than in each module's own string
  // constant — `DomainError`'s constructor takes a `DomainErrorCode` and a code outside
  // it can only be thrown by casting (PD-40's reasoning, applied again).

  /**
   * `POST /payroll/runs` (or an override `apply`) against a closed accounting period.
   * 409. After close the path is فروقات — a `settlement_component` in the next period,
   * never an edit (spec §1.8, §2.18).
   */
  PeriodClosed: 'PeriodClosed',
  /**
   * A write that would change a PROPOSED month's attendance or classification inputs. 409.
   * A proposed month is frozen until its close proposal is withdrawn — the operator
   * withdraws first; nothing withdraws it for them (classification freshness, 30 Sep 2026).
   */
  PeriodProposed: 'PeriodProposed',
  /** T-6 cannot replace an existing manual, suggested, or posted attendance source. */
  ManualRecordExists: 'ManualRecordExists',
  /**
   * An adjustment, or a resolution that would move the base, on a record carrying an OPEN
   * `segment_conflict`. 409, `details` = `OpenSegmentConflictDetails`.
   *
   * PD-673 R8: «No adjustment may be posted on a record with an open `segment_conflict`
   * (409)». The hours the adjustment would add are computed on a base that the conflict is
   * about to change, so posting first means re-deciding the raise against a different day
   * than the supervisor was shown. The item id is in `details` because the operator's next
   * move is to resolve it on T-6, and naming it is the whole of the refusal's usefulness.
   */
  SegmentConflictOpen: 'SegmentConflictOpen',
  /**
   * A `segment_conflict` resolution that would leave an existing `discretion` above the
   * resolved BR-16 ceiling on the new base. 409, `details` = `DiscretionRecheckDetails`.
   *
   * PD-673 R8's second sentence: «a resolution that changes the effective seconds re-checks
   * existing discretions against the new base and is refused while one would exceed the
   * ceiling, until it is revised». This is NOT `DiscretionCeilingExceeded`: that code
   * answers «this raise is too large» (422, the request itself), and this one answers
   * «adopting the device would push a raise somebody already approved over the line» (409,
   * the request is legal and its consequence is not). Collapsing them would make the
   * operator hunt for an override to a decision they did not make.
   */
  DiscretionCeilingExceededOnResolution: 'DiscretionCeilingExceededOnResolution',
  /**
   * A typed replacement or an `edited` resolution that would make the day LONGER than the
   * device evidence behind it. 422, `details` = `EvidenceSpanDetails`.
   *
   * PD-673 R8: «A segment edit that lengthens time beyond its evidence (the device span, or
   * the originally accepted or typed segment) is refused and must be a `discretion`». The
   * evidence is a real machine's span; typing past it is not a correction of what happened,
   * it is a number somebody decided, and the model keeps that on the adjustment layer where
   * the ceiling and the note apply. The message names the discretions path.
   */
  SegmentExceedsEvidence: 'SegmentExceedsEvidence',
  /**
   * `propose-close` / `approve-close` while blocking review-queue items are open. 409,
   * `details` = `BlockingItems` (the items, each by kind WITH OWNER and its queue item id
   * — A-19). Spec §2.17.
   */
  BlockingItems: 'BlockingItems',
  /**
   * `approve-close` (or `release`) by the same actor who proposed (or held). 409, §7.3.
   */
  SameActor: 'SameActor',
  /**
   * A leave request approved against an EXHAUSTED balance (available ≤ 0, no direct
   * grant): nothing can be credited and `leave_request.days > 0` (0506) forbids a zero-day
   * approval. 409, `details.available` — the operator rejects or grants an unpaid type
   * (P5-FIX-13, PD-422).
   */
  LeaveBalanceExhausted: 'LeaveBalanceExhausted',
  /**
   * A period's bracket set is empty (spec §2.10). A HALT, not a silent default: nothing
   * is paid untaxed by default, and the tax line goes to
   * `review_queue(tax_brackets_missing)`.
   */
  TaxBracketsMissing: 'TaxBracketsMissing',
  /**
   * `rest_proration` found `roster_hours > nominal × employed_days` (spec §2.5). A halt:
   * the monthly model is the wrong model for this contract, and clamping the gap would
   * hide that. Raises `review_queue(roster_exceeds_nominal)`.
   */
  RosterExceedsNominal: 'RosterExceedsNominal',
  /**
   * The classification identity broke — a rollup whose buckets do not sum to actual
   * (spec §2.2, INV-1). A halt, never a repair: the run stops on the subject and a
   * human looks at the input.
   */
  ContinuityViolation: 'ContinuityViolation',
  /**
   * A person's summed net across sibling slips is negative (INV-12, spec §2.19). A halt
   * with the three reasoned decisions offered; the deduction is never partially applied
   * silently. Raises `review_queue(negative_net)`.
   */
  NegativeNet: 'NegativeNet',
  /** A carried negative-net decision is final once a payment run consumes its target input. 409. */
  NegativeNetDecisionLocked: 'NegativeNetDecisionLocked',
  /**
   * `GET /payments/files/{id}/export` — the bytes behind a payment file that cannot be
   * handed out as a live file: its stored object is absent from the volume, its digest no
   * longer equals the `payment_file.sha256` recorded when it was generated, or it has been
   * VOIDED (E2E-R02-011: a voided file is history, not a live download). 409, `details` =
   * `{ file_id, reason: 'missing' | 'hash_mismatch' | 'voided' }`.
   *
   * A payment file is EVIDENCE of what a bank received, so the download verifies the
   * digest on read and REFUSES rather than rebuilding content that would no longer be the
   * file that was transmitted: a regenerated file is a different claim about the past, and
   * a screen that silently produced one would make the recorded hash decoration.
   */
  PaymentFileUnavailable: 'PaymentFileUnavailable',
  /** PD-591: a zero-net instruction pays nobody and cannot open a positive suspense balance. */
  ZeroAmountInstruction: 'ZeroAmountInstruction',
  /**
   * PD-625: `reopen` of a closed period whose month holds only a NON-FINAL half of a
   * free-date cross-month cycle settlement (the settlement is booked in the cycle's END
   * month, PD-441). 409, `details` = `{ period_id, year_month, settlements: [{ settlement_id,
   * person_id, period_ref }] }`. No partial reopen and no implicit whole-cycle reopen.
   */
  CycleSettlementSpansPeriod: 'CycleSettlementSpansPeriod',
  /**
   * PD-626 (QA-163): `POST /departments/{id}/close` while live contracts or pattern
   * assignments depend on the department, or with a `closed_on` that predates dependent
   * records (contracts / assignments / attendance on or after it). 409, `details` =
   * `{ department_id, closed_on, contracts, assignments, attendance }` (counts). No cascade.
   */
  DepartmentHasDependents: 'DepartmentHasDependents',
  /**
   * PD-629: a payment-run START (free-date cycle) or a settlement `settle` whose
   * settlement-booking month — the settlement's `period_ref`, a cycle's END month (PD-441) —
   * is `proposed` or `closed` for a department involved. 409, `details` = `{ year_month,
   * periods: [{ period_id, department_id, status }] }`. `reopened` is not locked.
   */
  BookingMonthLocked: 'BookingMonthLocked',

  // ---------------------------------------------------------------- phase 6
  //
  // Workflow and portals' refusals (spec §2.2, §2.5, §2.8, §2.9). `SameActor` and
  // `BlockingItems` above are REUSED unchanged for this phase's close-policy segregation
  // and blocker gate (PD-458: `workflow.closeBlockers()` IS `collectBlockers()`, spec
  // §4's `CloseBlocked` IS `BlockingItems`, and spec §4's `ProposerIsApprover` is not a
  // second code) — nothing new is added here for either. None of the eight below has a
  // typed `DomainError` subclass: the house pattern (phase 2's `AssignmentOverlap`
  // onward, phase 3's `SegregationOfDuties`) is that a class exists where a detail
  // payload is complex enough to be worth constructing in one place; these eight carry
  // small, self-describing detail objects a route can build inline, the same way phase
  // 3's `NotOutOfRoster`/`DailySheetAlreadySigned` do.

  /**
   * `POST /approvals/{station}/batch` when the server-recomputed
   * `|subjects − flagged|` disagrees with the request's `expected_count`. 409,
   * `details = { current_count, flagged_count }` (spec §2.5 step 4). "The button's
   * number must be true" — a batch that approves something other than the count a
   * human looked at is worse than one that refuses.
   */
  CountMismatch: 'CountMismatch',
  /**
   * `POST /approvals/{station}/batch` over `workflow_setting.batch_view_threshold`
   * with no `station_view_receipt` by this actor for this scope inside
   * `view_receipt_ttl_minutes`. 409 (spec §2.5 step 5). "A batch above a configurable
   * size requires the actor to have viewed the exceptions list" — the receipt is what
   * makes that a checkable fact rather than an assumption.
   */
  ExceptionsNotViewed: 'ExceptionsNotViewed',
  /**
   * The second `approve` at a dual station (`allows_dual`) resolves to the SAME person
   * as the first, counting delegations by `coalesce(acting_for_user_id, actor_id)`. 409
   * (spec §2.2, §2.8). A dual station exists so two distinct people looked; one person
   * acting twice — directly or through a delegation — is the single-approver station
   * this one was deliberately configured NOT to be.
   */
  SameApproverTwice: 'SameApproverTwice',
  /**
   * `POST /delegations` for a `scope_ref` the delegator does not hold in their own
   * `data_scope`. 403 (spec §2.8). A delegation can only hand away authority the
   * delegator actually has — otherwise cover for one site quietly becomes cover for
   * every site the delegate can reach.
   */
  DelegationOutOfScope: 'DelegationOutOfScope',
  /**
   * `POST /delegations` between a staff and an external account. 422 (spec §1.2 PLAN,
   * §2.8; `delegation_same_realm`, 0603). The realm law (PD-34) is enforced twice on
   * purpose — a trigger stops the write, this code is what turns the resulting `23514`
   * into a refusal a form can bind to `to_user_id`.
   */
  DelegationCrossesRealm: 'DelegationCrossesRealm',
  /**
   * `POST /approvals/{station}/act|reject` when the subject's `current_station_id`
   * is not the station in the path. 409 (spec §2.2). The station moved (or was never
   * there) between the screen loading and the click; the retry is a fresh read, not a
   * replay of the same body.
   */
  NotAtStation: 'NotAtStation',
  /**
   * No `approval_chain` covers the subject on its `entry_date` (spec §2.1). 409 — a
   * configuration gap, not a default: a subject with nowhere to go must not silently
   * sit at `captured` forever with no station anybody can see it from.
   */
  ChainNotResolved: 'ChainNotResolved',
  /**
   * The caller holds neither the station's `role_id` nor a covering delegation for
   * this subject's scope and station. 403 (spec §2.2, §2.8). Distinct from the ordinary
   * `PermissionDenied`: the caller DOES hold `workflow.approval.act` — the station's
   * own role, not the route's permission, is what refuses here.
   */
  StationRoleMismatch: 'StationRoleMismatch',
  /** T-2 refuses to sign a daily sheet when its client's dated chain is absent or invalid. 409 (PD-651). */
  ApprovalChainMissing: 'ApprovalChainMissing',
  /** A chosen destination is not in allowedNext for the current station. 422 (PD-652). */
  InvalidNextStation: 'InvalidNextStation',
  /** Carry-through route claims an ineligible hop or stops while the actor can continue. 422 (PD-655). */
  InvalidRoute: 'InvalidRoute',
  /** The preparer origin corrects and sends again; it cannot reject the sheet. 409 (PD-653). */
  OriginCannotReject: 'OriginCannotReject',
  /** A daily sheet outside the caller's tenant or client scope is indistinguishable from a missing sheet. 404 (PD-651). */
  ApprovalSubjectNotFound: 'ApprovalSubjectNotFound',

  // ---------------------------------------------------------------- A-8 confirmation
  /**
   * `PUT /holidays/{id}`, `POST /holidays/{id}/archive`, `POST /holidays/unconfirm` or
   * `POST /holidays` (a new date) against a holiday BLOCK whose date falls in a month already PAID for a contract the
   * block affects — a `payslip.status = 'settled'` row (PD-374's only writer is
   * `SettlementService.settle()`) for a contract assigned on that date. 409, `details` =
   * the block's `HolidayImpact`. The hard lock is paid payroll and nothing softer: rosters,
   * classification and unpaid payroll are warned about (the impact endpoint) and then
   * recomputed. After payment the path is فروقات / a reopen — never a rewrite of the
   * calendar the money was computed from. Confirming is never refused by this code.
   */
  HolidayInPaidPayroll: 'HolidayInPaidPayroll',

  // ---------------------------------------------------------------- phase 7
  //
  // Billing's refusals and holds (spec §2.2, §2.6, §2.7, §4). `AmbiguousRuleResolution`
  // above is REUSED for the rate resolver's tie — it is the same engine, the same halt.
  // `NoBillingRate` is the §2.2 step-5 outcome: the line is HELD, never priced at zero;
  // it is a route refusal only when a caller asks to price a line that has no rate.

  /**
   * §2.2 precedence steps 1–4 resolved nothing for (contract, title, class, date). 409.
   * The line is HELD with `hold_reason = 'no_rate'` and a `billing_no_rate` queue item —
   * never a `0.0000` (PRD §5.8, «silent-zero must be impossible»).
   */
  NoBillingRate: 'NoBillingRate',
  /**
   * A write against an issued/credited/superseded invoice, or its lines. 409. The API
   * maps SQLSTATE `P7001` (the INV-19 triggers) to this code; corrections are NEW rows
   * (§2.7), never edits of the original.
   */
  InvoiceImmutable: 'InvoiceImmutable',
  /**
   * A credit-note approval by the preparer. 422. `credit_note_second_approver`
   * (`approved_by <> prepared_by`, 0704) is the schema half; this is the refusal a form
   * binds to the approver field (§6.6 B-6).
   */
  SecondApproverRequired: 'SecondApproverRequired',
  /** `POST /invoices/{id}/issue` while any source attendance day lacks a completed valid approval. 409. */
  ApprovalChainIncomplete: 'ApprovalChainIncomplete',
  /** `POST /invoices/{id}/issue` after its billing line approval basis has changed. 409. */
  BillingApprovalBasisChanged: 'BillingApprovalBasisChanged',
  /**
   * `POST /invoices/{id}/issue` with one or more source lines still `held` (INV-21). 409,
   * `details.count` names how many. A held line is never aggregated into an invoice.
   */
  HeldLines: 'HeldLines',
  /**
   * `POST /invoices/{id}/issue` while a `midnight_ph_choice` or `unauthorised_overtime`
   * queue item is open for a source record (spec §2.6). 409.
   */
  OpenQueueItems: 'OpenQueueItems',
  /**
   * `PUT /billing/lines/{id}/billable` (or a title override) against a line that is no
   * longer a draft. 409 — once invoiced the change is a correction (§2.5, §2.7).
   */
  UseCorrection: 'UseCorrection',

  // ---------------------------------------------------------------- phase 8
  /** A batch has control keys that are absent or unresolved at post time. 409. */
  ReconciliationIncomplete: 'ReconciliationIncomplete',
  /** A legal-entity-scoped opening-balance batch lookup has no matching row. 404. */
  OpeningBatchNotFound: 'OpeningBatchNotFound',
  /** A person is in a department whose accounting period has closed on or after cutover. 409. */
  OpeningBalanceAfterClose: 'OpeningBalanceAfterClose',
  /** A posted opening batch prevents legacy leave-opening writes. 409. */
  OpeningBatchPosted: 'OpeningBatchPosted',
  /** A stored paste preview has already been applied. 409. */
  PasteDiffAlreadyApplied: 'PasteDiffAlreadyApplied',
  /** Advance installment values do not sum exactly to the plan amount. 422. */
  InstallmentsDoNotSum: 'InstallmentsDoNotSum',
  /** A leave type cannot carry an opening balance into the next contract year. 422. */
  OpeningLeaveDoesNotCarry: 'OpeningLeaveDoesNotCarry',
  /** A transfer's source is dated before the cutover and needs the exception path. 422. */
  InFlightSourceBeforeCutover: 'InFlightSourceBeforeCutover',
  /** A hidden or masked field cannot participate in a filter, group, sort or total. 422. */
  FieldNotFilterable: 'FieldNotFilterable',
  /** A stored export contains fields the current reader may not see. 403. */
  ExportVisibilityNarrower: 'ExportVisibilityNarrower',
  /** The immutable stored row set no longer matches its checked export count. 409. */
  ExportRowsChanged: 'ExportRowsChanged',
  /** An export exceeds the supported workbook or archive limits. 413. */
  ExportTooLarge: 'ExportTooLarge',
  /** A report export could not be generated. 500, with diagnostics kept server-side. */
  ExportGenerationFailed: 'ExportGenerationFailed',
  /** A requested report export failed or its run has not succeeded. 409. */
  ReportExportUnavailable: 'ReportExportUnavailable',
  /** The print bundle is missing or stale at export time. 500. */
  PrintBundleMissing: 'PrintBundleMissing',

  // ---------------------------------------------------------------- coverage exceptions
  //
  // The temporary roster coverage exception (0745): a bounded, governed redistribution of
  // the hours a contract's roster already demands («24 ثم راحة تعويضية»). Requester and
  // approver refusals reuse `SegregationOfDuties` and `PeriodClosed`; these five are the
  // exception's own.

  /**
   * The proposed window's required hours differ from the roster's own over the same days.
   * 422, `details = { baseline_seconds, proposed_seconds, difference_seconds }`. A coverage
   * exception redistributes hours; one that adds them is overtime and one that removes them
   * is absence — neither may be filed under this name.
   */
  CoverageExceptionUnbalanced: 'CoverageExceptionUnbalanced',
  /**
   * The window cannot carry a coverage exception as requested: a date with no roster, a
   * public holiday, a special period that gives payroll and billing different hours, a day
   * list that is not exactly the window, or a distribution identical to the roster. 422,
   * `details.fields` names each offending date.
   */
  CoverageExceptionNotApplicable: 'CoverageExceptionNotApplicable',
  /**
   * The window starts further back than the configured past-dated limit. 409,
   * `details = { from_date, earliest_allowed, max_backdate_days }`.
   */
  CoverageExceptionTooOld: 'CoverageExceptionTooOld',
  /**
   * A pending or approved exception already covers one of the window's days for this
   * contract. 409, `details.conflicting_exception_id`.
   */
  CoverageExceptionOverlap: 'CoverageExceptionOverlap',
  /**
   * The roster under a pending request moved after it was filed (a flip, a holiday, an
   * assignment edit), so the balance it proved no longer holds. 409 on approve — the remedy
   * is a new request against today's roster.
   */
  CoverageExceptionStale: 'CoverageExceptionStale',
  /**
   * A decision that the request's current status does not allow (approve a rejected one,
   * revoke a pending one, cancel someone else's). 409, `details = { status }`.
   */
  CoverageExceptionState: 'CoverageExceptionState',
} as const

/**
 * The per-field shape of a 422. One array, so a form can bind errors to inputs
 * without parsing prose: `details.fields = [{ path, code, message_ar, message_en }]`.
 */
export type FieldError = {
  /** Dotted path into the submitted payload, e.g. `targeting.all.0.attr`, `parameters.salary`. */
  path: string
  code: string
  message_ar: string
  message_en: string
}

export type DomainErrorCode = (typeof DOMAIN_ERROR_CODES)[keyof typeof DOMAIN_ERROR_CODES]

export class DomainError extends Error {
  readonly code: DomainErrorCode
  readonly status: number
  readonly messageAr: string
  readonly details: Record<string, unknown>

  constructor(args: {
    code: DomainErrorCode
    status: number
    messageAr: string
    messageEn: string
    details?: Record<string, unknown>
  }) {
    super(args.messageEn)
    this.name = args.code
    this.code = args.code
    this.status = args.status
    this.messageAr = args.messageAr
    this.details = args.details ?? {}
  }

  toEnvelope(traceId?: string): ErrorEnvelope {
    return {
      code: this.code,
      message_ar: this.messageAr,
      message_en: this.message,
      details: this.details,
      ...(traceId ? { trace_id: traceId } : {}),
    }
  }
}

export type ClassificationIncompleteDetails = {
  /** Billing's refusal (PD-543) states the shared coverage status of the records it would bill. */
  status?: ClassificationCoverageStatus
  /** Billing's refusal: how many records the run selected. */
  records?: number
  missing: number
  stale: number
  halted: number
  /**
   * PD-673 R10: how many of the gaps are UNASSESSED DAYS rather than records — finished
   * rostered work days with no record whose day-facts state is `pending` or `not_assessed`.
   * Counted separately because there is no record id to name, and because the operator's two
   * remedies differ (record attendance, or resolve the day / configure the absence policy).
   */
  unassessed_days?: number
  gaps: Array<{
    contract: string
    /** Billing's refusal names the record; payroll's names the contract-day. */
    attendance_record_id?: string
    person_name_ar: string | null
    job_no: string | null
    date: string
    /**
     * `missing` / `stale` are RECORD gaps (0408). `unassessed_day` is the PD-673 R10 day gap:
     * a finished rostered work day with no attendance record at all, which post-cut-over no
     * record-keyed check can see.
     */
    gap: 'missing' | 'stale' | 'unassessed_day'
    halt: Record<string, unknown> | null
    /**
     * `unassessed_day` gaps only: the one-line operator instruction naming this person and
     * this date, so the UI can render «what to do» per row without re-deriving the day state.
     */
    message_ar?: string
  }>
  total_gaps: number
  scope?: Record<string, string | null>
}

const CLASSIFICATION_INCOMPLETE_MESSAGES = {
  payroll: {
    ar: 'لا يمكن بدء الرواتب قبل اكتمال تصنيف أيام الدوام: أيام دوام لم تُحسم بعد، سجّل الحضور أو احسم اليوم من سياسة الغياب',
    en: 'payroll run start refused because classification coverage is incomplete: unassessed work days must be recorded or resolved by an absence policy',
  },
  billing: {
    ar: 'لا يمكن تشغيل الفوترة قبل اكتمال تصنيف أيام الدوام: أيام دوام لم تُحسم بعد، سجّل الحضور أو احسم اليوم من سياسة الغياب',
    en: 'billing run refused because classification coverage is incomplete: unassessed work days must be recorded or resolved by an absence policy',
  },
} as const

/**
 * Payroll start (PD-542) and a billing run (PD-543) refuse missing or stale live-day
 * classification with the blocking gaps. One code for both: the gap model is the same.
 */
export class ClassificationIncomplete extends DomainError {
  constructor(details: ClassificationIncompleteDetails, process: 'payroll' | 'billing' = 'payroll') {
    super({
      code: DOMAIN_ERROR_CODES.ClassificationIncomplete,
      status: 409,
      messageAr: CLASSIFICATION_INCOMPLETE_MESSAGES[process].ar,
      messageEn: CLASSIFICATION_INCOMPLETE_MESSAGES[process].en,
      details,
    })
  }
}

export type CrossContractOverlapPersonDay = {
  queue_item_id: string
  person_id: string
  person_name_ar: string | null
  job_no: string | null
  entry_date: string
  entry_date_label: string
  employment_contract_ids: string[]
  attendance_record_ids: string[]
  contract_labels_ar: string[]
  overlap_seconds: number | null
}

export type CrossContractOverlapDetails = {
  operation: string
  person_days: CrossContractOverlapPersonDay[]
  /** Other gate refusals evaluated before this overlap refusal. */
  additional_blockers?: Array<{
    code: string
    details: Record<string, unknown>
  }>
}

/** PD-661's non-overridable refusal for money, close, and decision-only queue resolution. */
export class CrossContractOverlapUnresolved extends DomainError {
  constructor(details: CrossContractOverlapDetails) {
    super({
      code: DOMAIN_ERROR_CODES.CrossContractOverlapUnresolved,
      status: 409,
      messageAr: 'توجد ساعات حضور متداخلة بين عقود الشخص؛ صحّح الفترات وأعد التصنيف قبل المتابعة',
      messageEn:
        'cross-contract attendance overlap must be repaired and reclassified before this operation can continue',
      details,
    })
  }
}

/**
 * The halt. `details.rules` carries BOTH rule ids and `details.subject` the vector
 * that matched them, because the person who has to fix this needs to know which two
 * rules and for whom — not that "a conflict occurred".
 *
 * The two ids are sorted ascending (PD-25). That is a presentation decision, not a
 * precedence one: the message has to be reproducible in a test, a log line and a
 * screenshot, and two runs naming the same pair in different orders look like two
 * different faults. Nothing anywhere may read the order as "the winner".
 */
export class AmbiguousRuleResolution extends DomainError {
  constructor(args: { kind: string; subject: Record<string, unknown>; rules: [string, string] }) {
    const rules = [...args.rules].sort() as [string, string]
    super({
      code: DOMAIN_ERROR_CODES.AmbiguousRuleResolution,
      status: 409,
      messageAr: `قاعدتان متساويتان في النطاق والأولوية لنوع ${args.kind} — لا يمكن الترجيح`,
      messageEn:
        `two rules tie on (scope_level, priority) for kind ${args.kind}; ` +
        'resolution halts rather than picking one',
      details: { kind: args.kind, subject: args.subject, rules },
    })
  }
}

export class NoRuleResolves extends DomainError {
  constructor(args: { kind: string; subject: Record<string, unknown> }) {
    super({
      code: DOMAIN_ERROR_CODES.NoRuleResolves,
      status: 409,
      messageAr: `لا توجد قاعدة من نوع ${args.kind} تنطبق على هذه الفئة`,
      messageEn: `no rule of kind ${args.kind} matches the subject`,
      details: { kind: args.kind, subject: args.subject },
    })
  }
}

/** One offending contract, named by the refusal so the form can point at it. */
export type FingerprintExemptOffendingContract = {
  employment_contract_id: string
  pay_rate_kind: string
  /** `live` for a contract in force on the date, `amended` for the successor being written. */
  relation: 'live' | 'being_created' | 'being_amended'
}

/**
 * E-2 (§12.0b) — the person write — and E-3 — the contract write — are the same
 * refusal about the same configuration conflict (§12.0), so they are ONE class with
 * ONE Arabic message: an operator who is told two different things for one fault will
 * assume there are two.
 *
 * 422, never 409: nothing here is a state clash to retry. `details.contracts` names
 * every offending contract with its pay rate kind, because the remediation (§12.0b) is
 * either «clear the flag» or «move these contracts to monthly fixed pay» and the person
 * doing it needs to know WHICH contracts, not that something is wrong.
 */
export class FingerprintExemptRequiresFixedPay extends DomainError {
  constructor(args: {
    personId: string
    contracts: readonly FingerprintExemptOffendingContract[]
    /** Which write was refused, for the English message and the spec that pins it. */
    refusal: 'E-2' | 'E-3'
  }) {
    super({
      code: DOMAIN_ERROR_CODES.FingerprintExemptRequiresFixedPay,
      status: 422,
      messageAr: 'الإعفاء من البصمة يتطلب أجرًا شهريًا ثابتًا',
      messageEn:
        `${args.refusal}: «fingerprint-exempt» is fixed monthly pay only (PD-673 R9, study ` +
        '§12.0). The flag, a non-monthly pay rate kind and the dated policy are one ' +
        'predicate; a person flagged exempt on a daily/hourly contract is a CONFIGURATION ' +
        'CONFLICT and the contract stays attendance-based. Clear the flag, or move these ' +
        'contracts to monthly pay under the fixed_salary_no_premiums policy.',
      details: {
        field: args.refusal === 'E-2' ? 'fingerprint_exempt' : 'pay_rate_kind',
        refusal: args.refusal,
        person_id: args.personId,
        contracts: args.contracts,
      },
    })
  }
}

// ------------------------------------------------------------------ phase 5
//
// The payroll refusals and halts, each a `DomainError` with `message_ar`/`message_en`
// exactly as the two above: the code alone is not an answer a screen can show, and the
// detail payload is the shape the route's 409 documents.

/** A write against a closed accounting period. 409 — فروقات is the path, never an edit. */
export class PeriodClosed extends DomainError {
  constructor(args: { periodId: string; yearMonth: string; status: string }) {
    super({
      code: DOMAIN_ERROR_CODES.PeriodClosed,
      status: 409,
      messageAr: `الفترة المحاسبية ${args.yearMonth} مقفلة — بعد الإقفال المسار هو الفروقات، لا تعديل`,
      messageEn:
        `accounting period ${args.yearMonth} is ${args.status}; after close the path is ` +
        'settlement components (فروقات), never an edit',
      details: { period_id: args.periodId, year_month: args.yearMonth, status: args.status },
    })
  }
}

/**
 * A write that would change a PROPOSED month's attendance/classification inputs. 409 — the
 * month is frozen until the close proposal is withdrawn; the refusal never withdraws it.
 */
export class PeriodProposed extends DomainError {
  constructor(args: { periodId: string; yearMonth: string }) {
    super({
      code: DOMAIN_ERROR_CODES.PeriodProposed,
      status: 409,
      messageAr: `الفترة المحاسبية ${args.yearMonth} مقترحة للإقفال — اسحب اقتراح الإقفال أولاً ثم أعد المحاولة`,
      messageEn:
        `accounting period ${args.yearMonth} is proposed for close; withdraw the close proposal first`,
      details: { period_id: args.periodId, year_month: args.yearMonth, status: 'proposed' },
    })
  }
}

/** Open blocking items stop the close. 409, with the items (kind, owner, queue item). */
export class BlockingItems extends DomainError {
  constructor(args: {
    items: Array<{
      /** PD-624: `unapproved_days` is the one blocker kind that is not a queue kind. */
      kind: QueueKind | 'unapproved_days'
      owner_role: string
      owner_permission?: string | null
      owner_role_name_ar?: string | null
      subject?: string | null
      queue_item_id: string
      halt_reason?: PayslipHaltReason | null
      day_count?: number
      days?: Array<{
        attendance_record_id: string
        person_name_ar: string | null
        job_no: string | null
        entry_date: string
        status: string
        station_name_ar: string | null
      }>
    }>
  }) {
    super({
      code: DOMAIN_ERROR_CODES.BlockingItems,
      status: 409,
      messageAr: `لا يمكن إقفال الفترة — ${args.items.length} بنداً حاجباً مفتوحاً`,
      messageEn: `the period cannot close while ${args.items.length} blocking item(s) are open`,
      details: { items: args.items },
    })
  }
}

/** The approver is the proposer (or the releaser the holder). 409, §7.3 segregation. */
export class SameActor extends DomainError {
  constructor(args: { periodId?: string; subjectId?: string; actorId: string }) {
    super({
      code: DOMAIN_ERROR_CODES.SameActor,
      status: 409,
      messageAr: 'لا يجوز أن يكون المعتمِد هو مقدِّم الطلب (فصل المهام)',
      messageEn: 'the approver must be a different actor from the proposer (segregation of duties)',
      details: {
        ...(args.periodId ? { period_id: args.periodId } : {}),
        ...(args.subjectId ? { subject_id: args.subjectId } : {}),
        actor_id: args.actorId,
      },
    })
  }
}

/** No bracket set for the period. A halt — nothing is paid untaxed by default. */
export class TaxBracketsMissing extends DomainError {
  constructor(args: { personId: string; period: string }) {
    super({
      code: DOMAIN_ERROR_CODES.TaxBracketsMissing,
      status: 409,
      messageAr: `لا توجد شرائح ضريبة دخل للفترة ${args.period} — لا يُدفع أي راتب دون ضريبة`,
      messageEn: `no income-tax brackets exist for ${args.period}; nothing is paid untaxed by default`,
      details: { person_id: args.personId, period: args.period },
    })
  }
}

/** `roster_hours > nominal × employed_days` — the monthly model is the wrong model. */
export class RosterExceedsNominal extends DomainError {
  constructor(args: { personId: string; employmentContractId: string; period: string }) {
    super({
      code: DOMAIN_ERROR_CODES.RosterExceedsNominal,
      status: 409,
      messageAr: 'ساعات الروستر تتجاوز اليوم المعياري — النموذج الشهري غير مناسب لهذا العقد',
      messageEn: 'roster hours exceed the nominal day; the monthly model is wrong for this contract',
      details: {
        person_id: args.personId,
        employment_contract_id: args.employmentContractId,
        period: args.period,
      },
    })
  }
}

/** The classification identity broke. A halt, never a repair. */
export class ContinuityViolation extends DomainError {
  constructor(args: { subject: Record<string, unknown>; reason?: string }) {
    super({
      code: DOMAIN_ERROR_CODES.ContinuityViolation,
      status: 409,
      messageAr: 'انقطاع في التصنيف — المجاميع لا تساوي الفعلي، والمراجعة البشرية مطلوبة',
      messageEn:
        'the classification identity is broken — a rollup whose buckets do not sum to ' +
        'actual is a halt, never a repair',
      details: { subject: args.subject, ...(args.reason ? { reason: args.reason } : {}) },
    })
  }
}

/** A person's summed net across sibling slips is negative (INV-12). A halt. */
export class NegativeNet extends DomainError {
  constructor(args: { personId: string; period: string; summedNet: string }) {
    super({
      code: DOMAIN_ERROR_CODES.NegativeNet,
      status: 409,
      messageAr:
        `صافي الراتب السالب للفترة ${args.period} على مستوى الشخص — يوقف حتى قرار موثّق بعذر`,
      messageEn:
        'the person\'s summed net across sibling slips is negative (INV-12); the person ' +
        'halts into review_queue(negative_net) until a reasoned decision is recorded',
      details: { person_id: args.personId, period: args.period, summed_net: args.summedNet },
    })
  }
}

/** A carried negative-net amount has already entered a completed payment version. */
export class NegativeNetDecisionLocked extends DomainError {
  constructor(args: { overrideId: string; targetPeriod: string }) {
    super({
      code: DOMAIN_ERROR_CODES.NegativeNetDecisionLocked,
      status: 409,
      messageAr: `لا يمكن إبطال قرار الترحيل بعد احتساب شهر ${args.targetPeriod}`,
      messageEn: `the carry decision cannot be voided after its target month ${args.targetPeriod} was computed for payment`,
      details: { override_id: args.overrideId, target_period: args.targetPeriod, reason: 'carry_consumed' },
    })
  }
}

// ------------------------------------------------------------------ phase 7
//
// Billing's refusals and holds (spec §2.2, §2.6, §2.7, §4), each a `DomainError` with
// `message_ar`/`message_en` exactly as the phase-5 set above. `AmbiguousRuleResolution`
// is REUSED for the rate resolver's tie — same engine, same halt, no second code.

/**
 * §2.2 steps 1–4 resolved nothing. A HOLD, not a zero: the line keeps its class and its
 * quantity and is written `status = held, hold_reason = 'no_rate', billable = false`, with
 * a `billing_no_rate` queue item. Thrown only when a caller asks to price a line that has
 * no rate — the run itself holds the line.
 */
export class NoBillingRate extends DomainError {
  constructor(args: {
    commercialContractId: string
    billingTitleId: string | null
    hourClass: string
    workDate: string
  }) {
    super({
      code: DOMAIN_ERROR_CODES.NoBillingRate,
      status: 409,
      messageAr:
        'لا يوجد سعر بيع لهذا البند وصنف الساعة — يُحتجز السطر ولا يُسعَّر بصفر (PRD §5.8)',
      messageEn:
        'no sale rate resolves for this (contract, title, hour class, date); the line is ' +
        'held with hold_reason = no_rate and a billing_no_rate queue item — never a zero',
      details: {
        commercial_contract_id: args.commercialContractId,
        billing_title_id: args.billingTitleId,
        hour_class: args.hourClass,
        work_date: args.workDate,
      },
    })
  }
}

/**
 * A write against an issued (or later) invoice or its lines (INV-19). The API maps
 * SQLSTATE `P7001` — every INV-19 trigger in 0704 — to this code. The remedy is a
 * correction: a NEW adjusting line onto a credit note or the next period's invoice (§2.7).
 */
export class InvoiceImmutable extends DomainError {
  constructor(args: { invoiceId: string; status?: string; reason?: string }) {
    super({
      code: DOMAIN_ERROR_CODES.InvoiceImmutable,
      status: 409,
      messageAr:
        'الفاتورة صادرة — لا تُعدَّل؛ التغيير مساره إشعار دائن أو تسوية الفترة التالية (INV-19)',
      messageEn:
        'the invoice is issued (or later) and immutable (INV-19); a later change is a ' +
        'credit note or a next-period adjustment, never an edit',
      details: {
        invoice_id: args.invoiceId,
        ...(args.status ? { status: args.status } : {}),
        ...(args.reason ? { reason: args.reason } : {}),
      },
    })
  }
}

/** A credit-note approval by its preparer (spec §1.2, §6.6 B-6). 422. */
export class SecondApproverRequired extends DomainError {
  constructor(args: { preparedBy: string; approvedBy: string; creditNoteId?: string }) {
    super({
      code: DOMAIN_ERROR_CODES.SecondApproverRequired,
      status: 422,
      messageAr: 'المعتمِد يجب أن يكون شخصاً مختلفاً عن مُعِدّ الإشعار الدائن (فصل المهام)',
      messageEn:
        'the second approver must be a different person from the credit note preparer ' +
        '(segregation of duties, §6.6 B-6)',
      details: {
        prepared_by: args.preparedBy,
        approved_by: args.approvedBy,
        ...(args.creditNoteId ? { credit_note_id: args.creditNoteId } : {}),
      },
    })
  }
}

/** One or more source attendance days lack a completed, current full-chain approval (PD-657). 409. */
export class ApprovalChainIncomplete extends DomainError {
  constructor(args: { count: number; reasonCounts: Readonly<Record<string, number>>; invoiceId?: string }) {
    super({
      code: DOMAIN_ERROR_CODES.ApprovalChainIncomplete,
      status: 409,
      messageAr: `اعتماد الكشوف اليومية لم يكتمل لكل السجلات المصدرية (${args.count})`,
      messageEn: `${args.count} source attendance day(s) do not have current completed approval`,
      details: {
        count: args.count,
        reason_counts: args.reasonCounts,
        ...(args.invoiceId ? { invoice_id: args.invoiceId } : {}),
      },
    })
  }
}

/** A billing line was priced under an approval cycle older than the current completed cycle. 409. */
export class BillingApprovalBasisChanged extends DomainError {
  constructor(args: { count: number; invoiceId?: string }) {
    super({
      code: DOMAIN_ERROR_CODES.BillingApprovalBasisChanged,
      status: 409,
      messageAr: 'تغيّر الكشف بعد تشغيل الفوترة — أعِد تشغيل الفوترة',
      messageEn: 'the attendance sheet changed after the billing run; run billing again',
      details: {
        count: args.count,
        reason: 'changed_since_billing_run',
        ...(args.invoiceId ? { invoice_id: args.invoiceId } : {}),
      },
    })
  }
}

/** One or more source lines are still `held` at issue time (INV-21, spec §2.6). 409. */
export class HeldLines extends DomainError {
  constructor(args: { count: number; holdReasons?: readonly string[]; invoiceId?: string }) {
    super({
      code: DOMAIN_ERROR_CODES.HeldLines,
      status: 409,
      messageAr: `لا يمكن إصدار الفاتورة — ${args.count} سطراً محتجزاً ينتظر الحل (INV-21)`,
      messageEn:
        `the invoice cannot issue while ${args.count} held line(s) wait to be resolved ` +
        '(INV-21)',
      details: {
        count: args.count,
        ...(args.holdReasons ? { hold_reasons: args.holdReasons } : {}),
        ...(args.invoiceId ? { invoice_id: args.invoiceId } : {}),
      },
    })
  }
}

/** A `midnight_ph_choice` or `unauthorised_overtime` queue item is open for a source record (spec §2.6). 409. */
export class OpenQueueItems extends DomainError {
  constructor(args: { count: number; kinds?: readonly string[]; invoiceId?: string }) {
    super({
      code: DOMAIN_ERROR_CODES.OpenQueueItems,
      status: 409,
      messageAr: `لا يمكن إصدار الفاتورة — ${args.count} بند مراجعة مفتوح على سجلاتها`,
      messageEn:
        `the invoice cannot issue while ${args.count} review-queue item(s) are open for ` +
        'its source records',
      details: {
        count: args.count,
        ...(args.kinds ? { kinds: args.kinds } : {}),
        ...(args.invoiceId ? { invoice_id: args.invoiceId } : {}),
      },
    })
  }
}

/** An in-place edit of a non-draft line. 409 — once invoiced the change is a correction (§2.5, §2.7). */
export class UseCorrection extends DomainError {
  constructor(args: { billingLineId: string; status?: string }) {
    super({
      code: DOMAIN_ERROR_CODES.UseCorrection,
      status: 409,
      messageAr:
        'السطر لم يعد مسوّدة — التعديل بعد الفوترة مساره تسوية مرتبطة بالسطر الأصلي (INV-19)',
      messageEn:
        'the line is no longer a draft; after invoicing the path is a correction that ' +
        'adjusts the original, never an edit (INV-19)',
      details: {
        billing_line_id: args.billingLineId,
        ...(args.status ? { status: args.status } : {}),
      },
    })
  }
}

// ------------------------------------------------------------------ phase 8

export class ReconciliationIncomplete extends DomainError {
  constructor(keys: readonly string[]) {
    super({
      code: DOMAIN_ERROR_CODES.ReconciliationIncomplete,
      status: 409,
      messageAr: 'لا يمكن ترحيل الأرصدة — توجد مفاتيح مطابقة ناقصة أو غير محسومة',
      messageEn: 'opening balances cannot post while reconciliation keys are missing or unresolved',
      details: { keys: [...keys] },
    })
  }
}

export class OpeningBatchNotFound extends DomainError {
  constructor(batchId: string) {
    super({
      code: DOMAIN_ERROR_CODES.OpeningBatchNotFound,
      status: 404,
      messageAr: 'دفعة الأرصدة الافتتاحية غير موجودة',
      messageEn: 'opening balance batch not found',
      details: { batch_id: batchId },
    })
  }
}

export class OpeningBatchPosted extends DomainError {
  constructor(batchId: string) {
    super({
      code: DOMAIN_ERROR_CODES.OpeningBatchPosted,
      status: 409,
      messageAr: 'رُحّلت دفعة الأرصدة الافتتاحية — استخدم مسار الفروقات للقيود اللاحقة',
      messageEn: 'an opening balance batch has posted; use the adjustment path for later entries',
      details: { batch_id: batchId },
    })
  }
}

export class OpeningBalanceAfterClose extends DomainError {
  constructor(args: { periodId: string; yearMonth: string; status: string }) {
    super({
      code: DOMAIN_ERROR_CODES.OpeningBalanceAfterClose,
      status: 409,
      messageAr: `الفترة المحاسبية ${args.yearMonth} مقفلة — للأرصدة اللاحقة استخدم مسار الفروقات أو التجاوز`,
      messageEn: `accounting period ${args.yearMonth} is ${args.status}; route later balances through فروقات (adjustments) or overrides (تجاوز)`,
      details: { period_id: args.periodId, year_month: args.yearMonth, status: args.status },
    })
  }
}

export class PasteDiffAlreadyApplied extends DomainError {
  constructor(diffId: string) {
    super({
      code: DOMAIN_ERROR_CODES.PasteDiffAlreadyApplied,
      status: 409,
      messageAr: 'طُبّق فرق اللصق مسبقاً',
      messageEn: 'this stored paste diff has already been applied',
      details: { diff_id: diffId },
    })
  }
}

export class InstallmentsDoNotSum extends DomainError {
  constructor(args: { amount: string; installment_total: string }) {
    super({
      code: DOMAIN_ERROR_CODES.InstallmentsDoNotSum,
      status: 422,
      messageAr: 'مجموع الأقساط لا يساوي مبلغ السلفة',
      messageEn: 'opening balance installments do not sum exactly to the plan amount',
      details: args,
    })
  }
}

export class OpeningLeaveDoesNotCarry extends DomainError {
  constructor(leaveTypeId: string) {
    super({
      code: DOMAIN_ERROR_CODES.OpeningLeaveDoesNotCarry,
      status: 422,
      messageAr: 'نوع الإجازة لا يسمح بترحيل الرصيد الافتتاحي',
      messageEn: 'this leave type does not carry balances into the contract year',
      details: { leave_type_id: leaveTypeId },
    })
  }
}

export class InFlightSourceBeforeCutover extends DomainError {
  constructor(args: { source_ref: Record<string, unknown>; as_of_date: string }) {
    super({
      code: DOMAIN_ERROR_CODES.InFlightSourceBeforeCutover,
      status: 422,
      messageAr: 'مرجع التحويل الداخلي يسبق تاريخ القطع — سجّله كبند مراجعة أو فرق',
      messageEn: 'the in-flight transfer source predates cutover; route it to review or adjustment',
      details: args,
    })
  }
}

export class FieldNotFilterable extends DomainError {
  constructor(args: { field: string; use: 'filter' | 'group_by' | 'sort' | 'totals'; visibility?: string }) {
    super({
      code: DOMAIN_ERROR_CODES.FieldNotFilterable,
      status: 422,
      messageAr: `الحقل ${args.field} غير متاح في هذا الجزء من تعريف التقرير`,
      messageEn: `semantic field ${args.field} cannot be used for ${args.use}`,
      details: args,
    })
  }
}

export class ExportVisibilityNarrower extends DomainError {
  constructor(runId: string) {
    super({
      code: DOMAIN_ERROR_CODES.ExportVisibilityNarrower,
      status: 403,
      messageAr: 'صلاحية رؤية الحقول الحالية أضيق من صلاحية التصدير المحفوظ',
      messageEn: 'the stored export contains fields outside the current caller visibility',
      details: { run_id: runId },
    })
  }
}

export class ExportRowsChanged extends DomainError {
  constructor(runId: string) {
    super({
      code: DOMAIN_ERROR_CODES.ExportRowsChanged,
      status: 409,
      messageAr: 'تغيّرت صفوف التشغيل أثناء إنشاء التصدير',
      messageEn: 'stored report rows changed while the export was being generated',
      details: { run_id: runId },
    })
  }
}

export class ExportTooLarge extends DomainError {
  constructor(runId: string) {
    super({
      code: DOMAIN_ERROR_CODES.ExportTooLarge,
      status: 413,
      messageAr: 'حجم التقرير يتجاوز الحد المدعوم لملف Excel',
      messageEn: 'the report exceeds the supported Excel export limits',
      details: { run_id: runId },
    })
  }
}

export class ExportGenerationFailed extends DomainError {
  constructor(runId: string) {
    super({
      code: DOMAIN_ERROR_CODES.ExportGenerationFailed,
      status: 500,
      messageAr: 'تعذّر إنشاء ملف التقرير',
      messageEn: 'the report export could not be generated',
      details: { run_id: runId },
    })
  }
}

export class ReportExportUnavailable extends DomainError {
  constructor(args: { run_id: string; format?: 'xlsx' | 'pdf'; code: string }) {
    super({
      code: DOMAIN_ERROR_CODES.ReportExportUnavailable,
      status: 409,
      messageAr: 'التصدير المطلوب غير متاح حالياً',
      messageEn: 'the requested report export is unavailable',
      details: args,
    })
  }
}

export class PrintBundleMissing extends DomainError {
  constructor(_bundlePath?: string) {
    super({
      code: DOMAIN_ERROR_CODES.PrintBundleMissing,
      status: 500,
      messageAr: 'ملفات الطباعة غير مبنية أو غير موجودة',
      messageEn: 'the compiled print bundle is missing',
    })
  }
}
