import type {
  CommitMobilizationBatchInput,
  CreateMobilizationBatchInput,
  CreateOnboardingInput,
  DisbursementProfile,
  DismissBadgeSightingInput,
  MapBadgeSightingInput,
  MarkForeignBadgeSightingInput,
  MobilizationCommitResult,
  MobilizationPreview,
  OcrSuggestions,
  OnboardingDraft,
  OnboardingListQuery,
  PersonDocument,
  RejectOnboardingInput,
  Targeting,
  UnresolvedBadgeListQuery,
  UnresolvedBadgeSighting,
  UpdateOnboardingInput,
  UploadDocumentInput,
  UpsertDisbursementProfileInput,
} from '@tajwal/contracts'
import type { BusinessDate } from '../../../platform/time.js'
import { DOMAIN_ERROR_CODES } from '@tajwal/contracts'

/**
 * kernel/identity/onboarding — field onboarding (E-7), bulk mobilization (E-8), person
 * documents, dated disbursement profiles, unresolved badge sightings (E-4), and phase
 * 0's deferred `site_profile.apply`.
 *
 * FR-EMP-8 and FR-EMP-9; phase-1 spec §1.3, §2.4, §2.7 and §4; migration
 * 0104_person_adjacent.sql, whose comments are the authority on every field name and
 * closed value set below. Signatures are fixed here so the P1-T02 gate specs can import
 * them today; the bodies are P1-T10.
 *
 * Five things in this module are easy to build wrongly, and each shape below exists to
 * make the wrong version harder to write than the right one.
 *
 * **A person enters at `draft` and stays there until a human says otherwise.** E-7
 * creates `onboarding_draft` and `person(status = 'draft')` together; the 0106 trigger
 * refuses an `employment_contract` for a draft person, and phase 5 will refuse to pay
 * one. HR approval is the act that assigns the master job number and moves him to
 * `probation` — the number is never the caller's to choose, because a job number two
 * callers can name is a job number two people can hold.
 *
 * **No bulk change without a preview** (CONVENTIONS §4). The preview is computed
 * server-side and commit applies EXACTLY what was previewed, keyed on the hash the
 * operator actually saw. Case A6 is the argument: the shutdown sheet went in as 456 rows
 * of which 452 were real people, and the four spelling variants were found by hand,
 * months later, in an advances aggregation, after eleven pairs had already been merged
 * by somebody reading names off a screen.
 *
 * **Matching is by national id or passport, and never by a name** (INV-8, cases A5 and
 * A6). سامي العموش appears twice under one spelling and is two men; four of A6's rows
 * are one man under two spellings. Name similarity may ANNOTATE a `duplicate_candidate`
 * row for a human to look at, and may never decide one — which is why no signature here
 * accepts a name as a matching input and `MOBILIZATION_MATCH_KEYS` has two members.
 *
 * **A disbursement profile is DATED, so a write is a successor and never an edit**
 * (FR-EMP-9). A man who moves from cash to a bank account in March must still be
 * explicable in February: phase 5's payment instruction reads the profile as-of the
 * settlement date, and a channel change that overwrote the row would rewrite last
 * month's payment file.
 *
 * **A badge is never turned into a person by a machine** (requirements §7-13). Phase 3's
 * importer WRITES `unresolved_badge_sighting` rows from quarantined punches; this module
 * owns the table, the E-4 screen and the three human actions on it. There is no `create`
 * on `UnresolvedBadgeService`, and that absence is deliberate.
 */

/**
 * 409 when commit carries the hash of a preview the population has moved out from under
 * (spec §2.4, `mobilization_batch.preview_hash`). A bulk action that applies something
 * other than what was previewed is worse than one that fails.
 *
 * Re-exported from `DOMAIN_ERROR_CODES` rather than declared as a literal here: the
 * refusal has to arrive in the one error envelope like every other, and a module-local
 * string is how one refusal comes to be spelled two ways.
 */
export const PREVIEW_STALE_CODE = DOMAIN_ERROR_CODES.PreviewStale

// ------------------------------------------------------------ the ObjectStore port

/**
 * The bytes half of a multipart upload. Documents are image or PDF and at most 10 MB
 * (spec §7); the caller has already read the part, so this is a value and not a stream —
 * a 10 MB ceiling is what makes that affordable, and it keeps the interface testable
 * without a running HTTP server.
 */
export type UploadedFile = {
  bytes: Uint8Array
  /** The part's own header. A client-declared type is a claim; the stored object is the fact. */
  contentType: string
  originalName: string | null
}

/** What the store hands back: exactly the `stored_object` columns a document row needs. */
export type StoredObjectRef = {
  /** `person_document.object_key` REFERENCES `stored_object(key)`. */
  key: string
  bucket: string
  sha256: string
  sizeBytes: number
  contentType: string
}

/**
 * The ObjectStore port (PD-2, third meeting §5.5). Phase 0 shipped the DECISION and the
 * ledger table — `stored_object`, migration 0008 — but no TypeScript module: files go to
 * a local volume on a disk separate from the database's, because a single VPS has no
 * MinIO and the database disk must never fill with photographs of identity documents.
 *
 * Declared here as the narrow port the document paths need, rather than left implicit.
 * If a later phase ships `platform/objects/`, this interface is the shape it should
 * satisfy and this declaration moves there — one definition, not two that drift.
 */
export interface ObjectStore {
  /** Writes the bytes to the volume and the `stored_object` ledger row, in that order. */
  put(input: {
    bucket: string
    file: UploadedFile
    uploadedBy: string
  }): Promise<StoredObjectRef>

  /** Reads them back out of the volume. The bytes never pass through the database. */
  get(key: string): Promise<{ bytes: Uint8Array; contentType: string }>
}

// -------------------------------------------------------------------- OCR assist

/**
 * OCR assistance for E-7 (spec §1.3, §2.4). An INTERFACE, with a stub implementation
 * that returns the fields the prototype shows — name, national id, birth date,
 * nationality — because a real provider is a LATER ADAPTER and nothing in phase 1
 * depends on which one it turns out to be.
 *
 * The Civil Status API is a FEATURE FLAG WITH NO IMPLEMENTATION. It is named in the
 * requirements and nothing here calls it: no method, no adapter, no branch. A flag with
 * a plausible stub behind it is indistinguishable at the screen from a working
 * integration, and the first person to discover the difference would be an engineer in
 * the field trusting a national id nobody verified.
 *
 * Every suggestion carries a confidence and an `accepted` flag: the engineer confirms a
 * weak reading before it becomes a person's national id. A suggestion is never a verdict,
 * whatever the number says.
 */
export interface OcrAssist {
  suggest(document: PersonDocument): Promise<OcrSuggestions>
}

// ------------------------------------------------------------ P1-T10: onboarding

/**
 * What approval produced. Returned rather than left for the caller to re-read, because
 * the master job number is assigned inside the same transaction that flips the person to
 * `probation` and writes `person_identifier(kind = 'internal_reference')` (spec §2.2), and
 * a caller that had to go looking for it could observe the person between the two.
 */
export type OnboardingApproval = {
  draft: OnboardingDraft
  personId: string
  /** Assigned here, never reused, never edited (spec §2.2). */
  masterJobNumber: string
}

/**
 * E-7's flow, in the order the screen walks it: create → upload → OCR → correct →
 * submit → approve or reject (spec §2.4). The site engineer is on a tablet in the field
 * and HR is at a desk; the draft is the handover between them.
 */
export interface OnboardingService {
  /** `GET /onboarding?status=` — HR's review queue. `total_row_count` spans the set (INV-9). */
  list(query: OnboardingListQuery): Promise<{ rows: OnboardingDraft[]; total_row_count: number }>

  get(id: string): Promise<OnboardingDraft>

  /**
   * `POST /onboarding` — creates the draft AND `person(status = 'draft')` in one
   * transaction. `hire_date` is required although almost nothing else is: case A10 is a
   * corpus where the hire date lived INSIDE the name string, so nobody could compute end
   * of service, and a column that is sometimes absent becomes a column that is parsed out
   * of a name.
   */
  create(input: CreateOnboardingInput, by: string): Promise<OnboardingDraft>

  /** `PUT /onboarding/{id}` — the engineer's corrections after OCR: a subset, not a replacement. */
  update(id: string, input: UpdateOnboardingInput, by: string): Promise<OnboardingDraft>

  /**
   * `POST /onboarding/{id}/documents` (multipart). The bytes go to the ObjectStore and
   * `person_document` stores only the key. The row hangs off the draft's PERSON, so the
   * documents survive approval without being moved.
   */
  uploadDocument(
    id: string,
    input: UploadDocumentInput,
    file: UploadedFile,
    by: string,
  ): Promise<PersonDocument>

  /**
   * `POST /onboarding/{id}/ocr` — runs `OcrAssist.suggest` over an uploaded document and
   * stores the result in `onboarding_draft.ocr_suggestions`. It fills a form; it does not
   * write a person.
   */
  ocr(id: string, documentId: string, by: string): Promise<OcrSuggestions>

  /** `POST /onboarding/{id}/submit` — no body: the draft's own fields ARE the payload. */
  submit(id: string, by: string): Promise<OnboardingDraft>

  /**
   * `POST /onboarding/{id}/approve` — no body. Assigns the master job number and moves the
   * person `draft` → `probation`, which is what turns him into somebody who can hold a
   * contract (`gates/p1/draft-person-guard.spec.ts` asserts both halves).
   */
  approve(id: string, by: string): Promise<OnboardingApproval>

  /**
   * `POST /onboarding/{id}/reject {reason}`. Mandatory in the sense §5.8 means it — the
   * engineer on the far end has to know what to photograph again, and
   * `onboarding_draft_rejection_has_reason` says the same thing in the schema.
   */
  reject(id: string, input: RejectOnboardingInput, by: string): Promise<OnboardingDraft>
}

// ---------------------------------------------------------- P1-T10: mobilization

/**
 * E-8, «كشف المباشرات» (spec §2.4). Two calls and a hash between them.
 *
 * `create` computes the PREVIEW server-side and stores it on `mobilization_batch`. A
 * client never proposes an outcome; a client that sends one is sending an opinion, and
 * the preview is not an opinion. The four outcomes divide on ONE question — would
 * committing this row be a decision the server is entitled to make?
 *
 *   new_person          no id matched anything. Commit creates the person and contract.
 *   matched_existing    a national id or passport matched a LIVE person AND the name
 *                       agrees. The row is that man being re-mobilized; commit adds a
 *                       contract and no second person.
 *   duplicate_candidate an id matched, but committing would be a GUESS: the id belongs
 *                       to a draft or archived person, or an identifier collides, or —
 *                       case A6 — the id matches a live person while the NAME is spelled
 *                       differently. Never committed; the row stays on the batch with its
 *                       candidate id for a human to settle.
 *   invalid             no id document, unknown job title, a start date older than
 *                       today − 60 days, or a duplicate row within the sheet itself.
 *
 * The third limb of `duplicate_candidate` reconciles spec §2.4 with gate.md's A6 row,
 * which disagreed: §2.4 defines the outcome as draft-or-archived only, while A6 requires
 * four rows whose national ids match ACTIVE persons to come back as duplicate_candidate
 * and stay uncommitted (PD-41). A6 is what actually happened — 456 rows went in, 452 were
 * real people, and the four spelling variants were found by hand months later in an
 * advances aggregation. Under §2.4's narrower reading those four would have been
 * `matched_existing` and would have silently grown a contract each.
 *
 * Using the name here does NOT violate INV-8. INV-8 forbids a free-text string producing
 * a terminal verdict, and this is the opposite: the name difference is what STOPS the
 * server reaching a verdict and hands the row to a person. Name similarity may escalate
 * to review; it may never decide an identity, and it never enters `matched_on` or a score.
 *
 * `commit` applies EXACTLY those outcomes and nothing else. It carries the preview hash
 * and refuses a stale one with 409 `PreviewStale` — if somebody created one of
 * these people in the meantime, the population has moved and the operator has to look
 * again. `duplicate_candidate` and `invalid` rows are never committed; they stay on the
 * batch with their candidate id for a human to settle (A6: 452 committed, 4 left).
 */
export interface MobilizationService {
  /**
   * `POST /mobilization/batches` → the preview. `asOf` is the business date the 60-day
   * backdate window is measured from, passed IN rather than read from a clock here:
   * business dates are Asia/Amman and `platform/time.ts` is the one place that decides
   * what day it is (CONVENTIONS §3), and a spec that has to wait for midnight to test a
   * boundary is a spec nobody runs.
   */
  create(
    input: CreateMobilizationBatchInput,
    by: string,
    asOf: BusinessDate,
  ): Promise<MobilizationPreview>

  /** `GET /mobilization/batches/{id}` — the same preview, re-read, hash included. */
  get(batchId: string): Promise<MobilizationPreview>

  /**
   * `POST /mobilization/batches/{id}/commit {preview_hash}`, in ONE transaction: persons
   * at `probation`, contracts with the batch's `attendance_type` and the row's daily rate
   * (`pay_rate_kind = 'daily'`), identifiers, and the readiness flags as contract tags
   * where the tag exists.
   */
  commit(
    batchId: string,
    input: CommitMobilizationBatchInput,
    by: string,
  ): Promise<MobilizationCommitResult>
}

// -------------------------------------------------- P1-T10: documents and money out

/**
 * `person_document` (spec §1.3, §4). Reads of a person's documents are audited like
 * every other person read (§7.3) — the list of what a man's file contains is itself
 * information about him.
 */
export interface DocumentService {
  list(personId: string, by: string): Promise<PersonDocument[]>

  /** `POST /persons/{id}/documents` (multipart) — the same ObjectStore path E-7 uses. */
  upload(
    personId: string,
    input: UploadDocumentInput,
    file: UploadedFile,
    by: string,
  ): Promise<PersonDocument>

  /** `POST /documents/{id}/verify` — a human confirms the scan is what it claims to be. */
  verify(documentId: string, by: string): Promise<PersonDocument>

  /**
   * Sets `archived_at`. INV-10: a superseded document is archived and never deleted —
   * a passport scan that was replaced is still the evidence behind the identity that was
   * accepted at the time. Nothing else in this module writes that column.
   */
  archive(documentId: string, by: string, reason: string): Promise<PersonDocument>
}

/**
 * `person_disbursement_profile` (FR-EMP-9, spec §1.3). Dated, with a gist EXCLUDE over
 * `(person_id, daterange(valid_from, valid_to, '[)'))`: there is exactly one profile live
 * on any day and no gaps between successors, because a gap is a settlement with no
 * payment channel.
 *
 * The per-channel required fields (bank → iban + swift; wallet → provider + phone;
 * exchange_house → house) are validated by the payload schema and again here, not by a
 * CHECK: the rule is per channel, the channels will grow, and a constraint that has to be
 * migrated every time a payment method is added is a constraint people work around.
 */
export interface DisbursementService {
  /**
   * The profile live on `asOf` — the shape phase 5's payment instruction reads with the
   * settlement date. `undefined` when the person has none, which is a real state and not
   * an error: a man mobilized this morning has no channel yet.
   */
  get(personId: string, asOf: BusinessDate): Promise<DisbursementProfile | undefined>

  /** Every version, newest first. E-2's disbursement tab shows the change as history. */
  history(personId: string): Promise<DisbursementProfile[]>

  /**
   * `PUT /persons/{id}/disbursement` — a SUCCESSOR from `valid_from`, closing the
   * predecessor at that same date so `[from, to)` leaves zero overlapping days. There is
   * no `valid_to` on the payload: an operator who could set one could also leave a gap.
   */
  upsert(
    personId: string,
    input: UpsertDisbursementProfileInput,
    by: string,
  ): Promise<DisbursementProfile>
}

// ----------------------------------------------------- P1-T10: unresolved badges

/**
 * E-4's unresolved badges (spec §1.3, §4). PHASE 3 WRITES THE ROWS — its importer
 * quarantines a punch it cannot place and records the badge as evidence; phase 1 owns the
 * table, the screen and these three human actions. There is no `create` here on purpose:
 * a badge is never turned into a person by a machine (requirements §7-13).
 */
export interface UnresolvedBadgeService {
  /** `GET /identity/unresolved-badges?site=&status=`; E-4 sorts the queue by `punch_count`. */
  list(query: UnresolvedBadgeListQuery): Promise<{
    rows: UnresolvedBadgeSighting[]
    total_row_count: number
  }>

  /**
   * `POST …/{id}/map {person_id, valid_from}` — creates a `person_identifier` scoped to
   * the SIGHTING's own device with the validity a human chooses. `valid_from` is his
   * choice and not `first_seen_at`: a badge handed over last Tuesday must not silently
   * claim the punches of the man who carried it before
   * (`gates/p1/identity-resolution.spec.ts`).
   */
  map(id: string, input: MapBadgeSightingInput, by: string): Promise<UnresolvedBadgeSighting>

  /**
   * `POST …/{id}/mark-foreign` — another company's badge, seen on our device. The row
   * stays as `foreign_candidate` rather than being dismissed, because the same badge will
   * be back tomorrow and the count of how often is what gets a device moved.
   */
  markForeign(
    id: string,
    input: MarkForeignBadgeSightingInput,
    by: string,
  ): Promise<UnresolvedBadgeSighting>

  /**
   * `POST …/{id}/dismiss {reason}` — these punches belong to nobody. The one action here
   * that ends the evidence, so the reason is mandatory: «تم» on a badge that punched
   * forty times is the kind of record that is questioned a year later with nobody left
   * to ask.
   */
  dismiss(
    id: string,
    input: DismissBadgeSightingInput,
    by: string,
  ): Promise<UnresolvedBadgeSighting>
}

// ------------------------------------------- P1-T10: site_profile.apply (deferred)

/**
 * The placeholder token a site profile's rules carry instead of a real site. Phase 0's
 * seed writes it as the VALUE of a `site` condition; `apply()` finds a profile's rules by
 * this token and by nothing else.
 */
export const PROFILE_SITE_TOKEN = '$PROFILE'

/** What `siteProfileApply` produced. A-9 lists the draft; A-12 runs the check on it. */
export type SiteProfileApplication = {
  /** The successor DRAFT of the active system rule set the rules were copied into. */
  ruleSetId: string
  siteId: string
  /**
   * How many copied rules had their placeholder condition rewritten. Zero is a FAILURE,
   * never a quiet success: a profile that retargets nothing has just been copied
   * estate-wide (see the note on `retargetProfileTargeting`).
   */
  retargetedRuleCount: number
}

/**
 * Rewrites one rule's targeting for a real site, and the single easiest thing in this
 * phase to get wrong.
 *
 * Spec §1.4 says a profile's rules "target the placeholder attribute `site = '$PROFILE'`".
 * THE SHIPPED SEED DOES NOT WRITE THAT. PD-32: `api/db/seed/site-profiles.ts` writes
 * `{ all: [{ attr: 'site', op: 'not_in', value: ['$PROFILE'] }] }`, because read as `eq`
 * the condition matches no cohort the completeness check enumerates — every seeded person
 * carries a real site id — and all four shipped profiles would fail their own
 * completeness check with a gap on every kind, while gate.md requires the opposite.
 *
 * So the rule is: find the condition by the `$PROFILE` TOKEN in its value, whatever the
 * operator, wherever it sits in the (nested) targeting tree, and REPLACE THE WHOLE
 * CONDITION with `{ attr: 'site', op: 'eq', value: <siteId> }`. Not "flip the operator",
 * not "add a narrowing condition beside it".
 *
 * What happens if this is written as a search for `op === 'eq'`: nothing matches, the
 * successor draft carries `site not_in ['$PROFILE']` unchanged, and because no real site
 * is ever literally `'$PROFILE'` that condition is TRUE FOR EVERY SITE. The copied rules
 * are site-scoped (`scope_level = 3`), so they would outrank the system rules for the
 * whole estate. Completeness would pass, the dry run would look plausible, and the first
 * activation would retarget every site in the company to one client's profile.
 */
export function retargetProfileTargeting(_targeting: Targeting, _siteId: string): Targeting {
  throw new Error(
    'P1-T10 has not run: profile retargeting is declared but not implemented',
  )
}

/**
 * `POST /site-profiles/{id}/apply {site_id}` — phase 0's deferred endpoint (spec §2.7,
 * guardrail 4). Copies the profile's rules into a SUCCESSOR DRAFT of the active system
 * rule set, retargeted onto the real site by `retargetProfileTargeting`, and stops there:
 * the normal completeness → dry run → activate path follows through the existing rules
 * services, with the same guardrails and the same segregation of duties. `apply()` never
 * activates anything.
 *
 * Sensitive and audited (§2.7), hence `by` and `reason` alongside the two ids the brief
 * names: applying a profile rewrites how a site is paid, and 422 `ReasonRequired` is the
 * same refusal every other sensitive action gets.
 *
 * P1-T10 may move this body to `api/src/kernel/rules/site-profile.apply.ts` (its file
 * list in tasks.md) and re-export it from here; the declaration lives with the rest of
 * P1-T10 so `gates/p1/site-profile-apply.spec.ts` has one import to make.
 */
export function siteProfileApply(
  _profileRuleSetId: string,
  _siteId: string,
  _by: string,
  _reason: string,
): Promise<SiteProfileApplication> {
  throw new Error('P1-T10 has not run: site_profile.apply is declared but not implemented')
}

// ------------------------------------------------------------------ factories
//
// The gate specs call these. Each body throws from the FACTORY rather than returning an
// object of throwing methods, the way `kernel/rules` does. Parameters are `_`-prefixed
// only because `noUnusedParameters` is on (tsconfig.base.json) and nothing reads them
// yet; the names without the underscore are the contract, and the implementer drops the
// underscore along with the throw.

export function createOnboardingService(_deps: {
  objects: ObjectStore
  ocr: OcrAssist
}): OnboardingService {
  throw new Error('P1-T10 has not run: field onboarding is declared but not implemented')
}

/**
 * The stub provider: the fields the E-7 prototype shows, with confidences, and no network
 * call. It is the ONLY implementation phase 1 ships, and the interface above is what a
 * real provider will later satisfy.
 */
export function createStubOcrAssist(): OcrAssist {
  throw new Error('P1-T10 has not run: the OCR stub is declared but not implemented')
}

export function createMobilizationService(): MobilizationService {
  throw new Error('P1-T10 has not run: bulk mobilization is declared but not implemented')
}

export function createDocumentService(_deps: { objects: ObjectStore }): DocumentService {
  throw new Error('P1-T10 has not run: person documents are declared but not implemented')
}

export function createDisbursementService(): DisbursementService {
  throw new Error(
    'P1-T10 has not run: disbursement profiles are declared but not implemented',
  )
}

export function createUnresolvedBadgeService(): UnresolvedBadgeService {
  throw new Error(
    'P1-T10 has not run: unresolved badge sightings are declared but not implemented',
  )
}
