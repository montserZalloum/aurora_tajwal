# B-money — `code` inventory: price_list, invoice_template, non_labor_item, non_labor_kind, allowance_type, settlement_category, bank, exchange_house

Read-only analysis, repo `/Users/montaser/projects/corex-customers/tajwal`, 10 Oct 2026. Paths are repo-relative. Line numbers are as read; "≈" = from a grep range, not individually opened.

## 0. Summary table

| Entity | `code` today | Real-world business id? | Role of code in logic | Treatment | Confidence |
|---|---|---|---|---|---|
| price_list | NOT unique, NOT immutable (draft edit + clone override) | INTERNAL-ONLY (seed codes are prototype ids `PL-CL-01`; client talks in contract + year; `name_ar` was added 0715 as the human label) | **VERSION-KEY**: "same (legal_entity, owner contract, code) = same list lineage" in 5 hand-copied SQL sites | REPLACE WITH SERIES (`price_list_series`), pointers re-aimed at series, DROP `code` | high |
| invoice_template | `UNIQUE (legal_entity_id, code, valid_from)` | INTERNAL-ONLY (never shown in any UI; seed code `INVOICE-CL-01`, Arabic name is the label) | **VERSION-KEY only** in `prepareVersionRange`; nothing looks a template up by code | REPLACE WITH SERIES (`invoice_template_series`) + DROP `code`; fixes a latent "successor version silently drops the template" bug | high on direction, medium on UI impact |
| non_labor_item | partial UNIQUE live `(contract, code)` | UNCLEAR → treat as BUSINESS-IDENTIFIER (typed by the user as the item number, shown in B-3 grid and usage picker) | **VERSION-KEY** + uniqueness | REPLACE version-key role with `item_series_id`; KEEP `code` as a *user-visible item number on the series* (not as a join key) | medium |
| non_labor_kind | `UNIQUE`, immutable | INTERNAL-ONLY (seed `MATERIAL/TOOLS/EQUIPMENT/SCAFFOLDING/REFRACTORY`; user-extensible, no literal in logic) | none (A-6 display/search/sort, seed-id key) | DROP COLUMN (seed keeps a local key) | high |
| allowance_type | `UNIQUE`, immutable | INTERNAL-ONLY (prototype `AL-0x`/`DD-0x`; prefix duplicates `kind`) | none (A-6 display/search/sort, seed-id key) | DROP COLUMN (flag: if finance later needs a GL/earning code add it as a deliberate external-code column) | medium-high |
| settlement_category | `UNIQUE`, immutable | INTERNAL-ONLY (enum-looking `HOURS_DIFF…` but no literal anywhere in logic; `sign` carries semantics) | none | DROP COLUMN | high |
| bank | `UNIQUE`, immutable | INTERNAL-ONLY. External ids are `swift` (keep; nullable) and the IBAN. Client sheets name banks by free Arabic/English spelling, never by code | none (A-6 display/search/sort, seed-id key). **Bank file prints `bank_id`** (an opaque hash/ULID) | DROP COLUMN `code`; KEEP `swift`; FIX file columns (print SWIFT/IBAN etc., not `bank_id`) | high on drop, medium on file format (needs the customer's bank format) |
| exchange_house | `UNIQUE`, immutable | INTERNAL-ONLY (`EXH-ALW`… invented; file already prints the name snapshot) | none | DROP COLUMN (replace the duplicate guard with a unique-name index) | high |

Surprises (details in sections): (1) price_list lineage is *coded by a mutable, non-unique text*, and a draft's `code` can be edited — which orphans the lineage and silently creates a pricing gap; (2) the lineage SQL is hand-copied in rate-resolver, run/service, completeness checker, quotations (4 files, 6+ sites) and they must stay byte-consistent; (3) invoice_template version is pinned by id on the contract, so a new template version silently reverts the invoice to the empty default layout; (4) the bank transfer CSV literally prints `bank_id` (internal hash) and omits the SWIFT it already stores; (5) three lookups (allowance-types, settlement-categories, non-labor-kinds) have empty reference registries so `usage_count` is always 0 although tables reference them; (6) quotation acceptance falls back to `contract.code` as a price-list code.

---

## 1. price_list

### 1.1 Schema
- Column: `api/db/migrations/0102_lookups_and_price_lists.sql:160-175` — `code TEXT NOT NULL` (line 164, **no UNIQUE, no index**), `valid_from/valid_to`, `status` (`draft|active|superseded`), `cloned_from_id TEXT REFERENCES price_list(id)`, `CHECK price_list_valid_range`. Only index: `price_list_contract (commercial_contract_id, valid_from DESC)` (0102:175).
- No EXCLUDE / UNIQUE on `(code, valid_from)` anywhere (grep of all migrations: `ALTER TABLE price_list` only in 0715; no later index). The phase-1 spec/PD-500 say "A-4 keys versions on (code, valid_from)" but the DB never enforces it; overlap is detected at read time as `AmbiguousRuleResolution`.
- `0715_price_list_name.sql:2-14`: adds `name_ar NOT NULL`; **backfills `name_ar = 'قائمة أسعار ' || client name`, falling back to `code`** (0715:10); `price_list_name_ar_not_blank`.
- Pointers into it: `commercial_contract.price_list_id` (0101, FK added at 0102 tail `commercial_contract_price_list_fk`) and `department.price_list_override_id` (FK `department_price_list_override_fk`). Both name a *version id* but are semantically read as "the lineage of the version I point at" (PD-500).
- COMMENTs stating rulings: `0102:177-182` ("An ACTIVE price list is immutable … changing a rate means cloning to a new list with a later valid_from"); `price_list_item` COMMENT 0102:≈203 (hour_class closed). 0108/0707/0710/1159 only touch `price_list_item` (live-cell unique index, person_id, unconfirmed, nullable grade), not `code`.
- Read models/views: none reference `price_list.code` (grep of `0802_p8_read_models.sql`, `0840`: no hit).
- Docs ruling: `docs/phases/DECISIONS.md:815` PD-499 ("the new version keeps the source's code … source becomes superseded") and `:816` PD-500 ("A price list is a LINEAGE: pointers name (contract, code) through the version they point at … A-4 keys versions on (code, valid_from)").

### 1.2 References (non-test)
**VERSION-KEY / IDENTITY-LOOKUP (the core)**
- `api/src/money/billing/pricing/rate-resolver.ts`
  - `:155-175` `lineageFromPointer` reads `pl.code` of the pointed version (SELECT at :165) and builds a `{legal_entity, owner contract, code}` lineage.
  - `:178-212` `lineageVersionInForce`: cache key includes `lineage.code` (:186); `WHERE pl.code = $3` (:195) + `status <> 'draft'` + half-open date window; >1 row → `AmbiguousRuleResolution{kind:'price_list', subject.code}` (:203-210).
  - `:215-240` `departmentOverrideLineage` (dept pointer → lineage).
  - `:244-310` `contractPriceList`: pointer path = lineage (:252-259); **no-pointer path** `SELECT DISTINCT pl.code … NOT EXISTS (department d JOIN price_list department_pl … AND department_pl.code = pl.code) ORDER BY pl.code` (:263-282) = "contract's in-force lists minus lineages claimed by a department override"; then `lineageVersionInForce` per code (:287-300); >1 survivors → ambiguous.
  - `:400-430` `departmentPriceListItem` uses lineage → version → `priceListItem()`.
- `api/src/money/billing/run/service.ts:529` (rule/price snapshot SELECT includes `pl.code`), `:2505-2575` monthly lump-sum path: `JOIN price_list pl ON … pl.code = pointer.code` (:2521 and :2566), `pointer.code AS lineage_code` (:2556), ambiguity check kind `price_list_lineage` (:2540).
- `api/src/kernel/rules/completeness/checker.ts:250-322` (completeness/gap report; comment "rate-resolver.ts:190-232 …"): `contract_lineage_codes` CTE (:250-284, `pointer.code`, `available.code`, `department_pointer.code = available.code` at :282), `current_contract_lists` (`pl.code = lineage.code` :293, GROUP BY code :297), `department_override_lists` (`current_override.code = pointer.code` :315, GROUP BY :319). **Hand-mirrored copy of the resolver; drift = false gap/false clean report.**
- `api/src/money/billing/quotations/service.ts`: `loadPriceListSource` (:475-530: `lineageCode = contract.price_list_code` :491; `AND ($4 IS NULL OR p.code = $4)` ≈:508; dept exclusion `department_list.code = p.code` :511; `ORDER BY p.code` :515), contract SELECT `pointed_price_list.code AS price_list_code` (:548), plan `priceListCode: source?.code ?? contract.price_list_code ?? contract.code` (:661 — **falls back to the contract's own code as the list code**), accept passes `code: plan.priceListCode` (:999).
- `api/src/kernel/org/price-list.service.ts`: column list :69; supersede-by-`cloned_from_id` helper :125-175 (explicit link, but **not used for resolution**); `create` INSERT with `input.code`, `name_ar ?? code` :381-386; `update` (draft only) `SET … code = $3 …` :411-418 (code editable on a draft, also `commercial_contract_id`); `clone` `input.code ?? source.code` :456-459 (a clone may *change* the code, i.e. leave the lineage); `cloneAndApply` takes `source.code` or `input.code` for a first list :505-562; item copy md5-key (no code).
- `api/src/kernel/org/index.ts:335` ("The lineage code for a first list; existing versions keep the source code").
- `api/src/kernel/org/commercial-contract.service.ts:77,125,204`: those are *contract* codes (INSERT/UPDATE of `commercial_contract.code`) — out of scope, but note the successor copies `price_list_id` pointer (:182) verbatim.

**CONSTRAINT**: none on `price_list.code` (gap noted above).

**CONTRACT/Zod**: `packages/contracts/src/org.ts:518-531` `createPriceListSchema{code, name_ar?}`; `:532-533` update = create; `:536-546` `clonePriceListSchema{code?}` (comment: "(code, valid_from) is what tells the two versions apart"); `:548-560` `PriceListRow.code`; `audit.ts:249,300` entity label only.

**DISPLAY / SEARCH / INPUT (app)**
- `app/src/pages/admin/A04PriceLists.tsx`: INPUT create form `code` (:277-291, input :762 placeholder `PL-…`), activate re-sends `code: selectedList.code` (:327), grid col key `code` (:377-381 `<Code>{list.code}</Code>` under `name_ar`), matrix header (:550), audit/ref ids `refId={selectedList?.code}` (:699, :782, :817), activation dialog (:806).
- `app/src/pages/admin/A01Clients.tsx:185-187` picker option hint `${list.code} · status · dates`, `keywords: ${list.id} ${list.code}` (SEARCH), `:343` cell `{list.name_ar} <Code>{list.code}</Code>`.
- `app/src/pages/admin/A02Sites.tsx:133,411` (despite name `priceListCode()` it returns `name_ar`; dept override column).
- E-3 / B-7 / A-12 screens use ids only (grep `code` near price list: none).

**SEED-KEY**: `api/db/seed/p1/price-lists.ts:63-80` `code = list.id` (= `PL-${client.id}` from `packages/seed-data/src/billing.ts:170-172`), id = `priceListId(list.id)` = `seedId('price_list', code)` (`api/db/seed/p1/keys.ts:63`); `p7/catalog.ts:137-138` and `p7/quotations.ts:174-215` (`priceListId('PL-CL-07')`, clones with `source.code`, `cloned_from_id`), `p7/price-lists.ts:38`. `packages/seed-data/src/core.ts:67-73` also carries a *different* code set (`priceList: 'PL-CEM-26'…`) never loaded (dead data, inconsistent with `PL-CL-01`).

**HARNESS**: `tools/e2e/actions/a1.ts:76-106` (picks a price-list option by `hasText: priceListCode`), `a4.ts:38-147` (`createPriceList{code}`, `activatePriceList{priceListCode}` finds the `a4-row` by code text), `smoke.ts:201-274` (reads `pl.code`, `WHERE pl.code='…'`).

**EXPORT/PRINT/IMPORT-MATCH**: none (no invoice/print/Excel template prints or matches a price-list code; `merge/movers.ts:1097-1111` handles `price_list_item.person_id` only).

### 1.3 Test footprint
~41 hits/9 files in `api/test`, ~39/5 in `app/test` (a01.spec.tsx `choosePriceList(root, code: RegExp)` :1812-1824, a04.spec.tsx), 3/2 `packages/contracts/test`, 25/3 `tools/e2e`. Fixture helpers taking a code: `api/test/fixtures/p1/index.ts:631-641` (`PL-${suffixOf(n)}`), `api/test/fixtures/p7/analysis-world.ts:364-399` (`seedDepartmentOverride({code})` → id `DPL-${code}` — **the dept override lineage is faked by choosing a distinct code**), `api/test/money/billing/line-pricer.spec.ts:151-175` (`insertPriceListVersion({code,validFrom,validTo,status})`), `quotation-accept.spec.ts:167`, `profiles-complete-billing.spec.ts`, `run-line-kinds.spec.ts`, `rate-precedence.spec.ts`, `inout/exempt-billing-r13.spec.ts`.

### 1.4 Business-identifier evidence
INTERNAL-ONLY. `docs/requirements.md:67` ("Commercial contract (annual price list, …)") — a price list is an annual attachment of a contract; no document in `docs/files-sent-from-them`, meeting notes, requirements or PRD names a price-list number (`grep PL-` hits only phase-8 `TPL-` report templates; seed ids). `docs/phases/phase-1/spec.md:39` lists `code` plainly; `0715` had to *invent* a Arabic `name_ar` because the code was not human-meaningful; `docs/handoffs/2026-09-20-human-names-inventory.md:34,36` lists price-list ids/codes shown to humans as a defect to fix. Ops guide: `docs/operations-guide/OPEN_QUESTIONS.md:9` Q-04 shows operator types "code, valid-from, optional end" (no external numbering).

### 1.5 Hardcoded literals
No literal list codes in `src`. Hidden hazards: (a) `quotations/service.ts:661` uses the *contract* code as default list code; (b) test fixture fakes department-override lineage by differing code; (c) completeness checker mirrors resolver by prose comment ("rate-resolver.ts:190-232") — drift-prone.

### 1.6 Mutability and what breaks
- API/UI: `PUT /price-lists/:id` (draft only) can change `code` AND `commercial_contract_id` (`price-list.service.ts:411`, A-4 full-body PUT). `POST /price-lists/:id/clone` accepts a new `code`. Both are reachable from the contracts schema even though A-4 UI only sends the original code on activate.
- Break: a clone whose code differs becomes a *different lineage*: activation closes the source via `cloned_from_id` (`supersedePriceListSource`) but the contract pointer still resolves "lineage = old code", so after the source's `valid_to` no version is in force → rate falls through to employment-contract rate / gap; the no-pointer path instead produces **two lineages** → `AmbiguousRuleResolution`. No DB constraint prevents this.

### 1.7 Proposed treatment — REPLACE WITH SERIES, DROP `code`
Design (preserve every behaviour of the lineage):
- New `price_list_series(id, legal_entity_id, owner_commercial_contract_id NOT NULL REFERENCES commercial_contract, created_at)`. `price_list.series_id NOT NULL REFERENCES price_list_series`. Owner stays the contract that created the series (chain semantics: `priceListOwnerInContractChainSql` keeps working against `series.owner_commercial_contract_id`; successor contracts keep pointing at the predecessor's series — as today by "owner chain").
- Re-aim pointers at the **series**: `commercial_contract.price_list_series_id`, `department.price_list_override_series_id` (rename from `price_list_id`/`price_list_override_id`). Today's "pointer to a version, interpret as lineage" becomes explicit. UI pickers list series (label = latest version `name_ar`) or keep listing versions and send `series_id` of the chosen version.
- Version selection ("in force on d"): `WHERE series_id = $1 AND status <> 'draft' AND valid_from <= d AND (valid_to IS NULL OR d < valid_to)`; >1 row stays `AmbiguousRuleResolution` (tests pin kinds `price_list` and `price_list_lineage`). Optionally add `EXCLUDE USING gist (series_id WITH =, daterange(valid_from, valid_to,'[)') WITH &&) WHERE (status <> 'draft')` — behaviour change (insert-time 409 instead of read-time ambiguity); decide explicitly, then drop/adjust ambiguity tests.
- "Department override replacing the contract list": no-pointer path becomes `NOT EXISTS (SELECT 1 FROM department d WHERE d.price_list_override_series_id = s.id)` over series, instead of code equality over lists (**edge:** today `department_pl.code = pl.code` can match across different owner contracts in the chain by coincidence; with series ids it matches only the same series — confirm with a test against predecessor-owned override lists).
- "New version closes previous": `clone` copies `series_id` from the source; `cloned_from_id` stays the explicit predecessor link; `update`/activate keeps `supersedePriceListSource`. `series_id` and `commercial_contract_id` become immutable on update (drop from `updatePriceListSchema`). Drop `code` from create/clone/update schemas; first list creates a series (`cloneAndApply` null source :505-562; `input.code` goes away).
- Billing run matching (`run/service.ts:2521,2566`): join on `pl.series_id = cc_pointer_series`; `lineage_code` field in the lump-sum row becomes `series_id` (used only in that module, check `ManualSubject` extension at :2550). Completeness checker :250-322 re-written to series ids (and, better, share one SQL builder with the resolver).
- Human label: `name_ar` already exists (0715) and is the display; A-4/A-1 hints use `name_ar` + `valid_from→valid_to` + contract code instead of `<Code>{code}</Code>`; keep a sticky ordering by `name_ar, valid_from`.
- Data migration: (1) `INSERT price_list_series` per distinct `(legal_entity_id, commercial_contract_id, code)` in `price_list` (this is exactly the groups the resolver forms today, so no price changes); (2) `UPDATE price_list SET series_id`; (3) re-point `commercial_contract.price_list_id` and `department.price_list_override_id` to `series_id` of the version they pointed at (new columns; keep old FK until cutover); (4) pre-flight query: groups where `cloned_from_id` chains cross groups (clone with changed code) or contain overlapping non-draft windows — report, fix by hand before cutover; (5) `ALTER … DROP COLUMN code` last; seeds keep `priceListId(list.id)` hashing a *seed-local* key (ids already in DBs must not change).
- Call sites that must change: rate-resolver.ts (:155-310, 400-430, cache keys), run/service.ts (:529, 2505-2575), checker.ts (:250-322), quotations/service.ts (:475-530, 543-548, 661, 999), price-list.service.ts (:69, 381-386, 411-418, 456-459, 505-562), kernel/org/index.ts:335, commercial-contract.service.ts (pointer columns, successor copy :182), department.service.ts:43-123 (override pointer), contracts org.ts (:518-560, contract & department schemas), app A04/A01/A02, e2e a1/a4/smoke, fixtures p1/p7, line-pricer.spec, seeds p1/p7, docs PD-499/500 (supersede with a new PD).

### 1.8 GitNexus
- `createRateResolverImpl` — **CRITICAL** (15 impacted; d1=3, d2=6, d3=6; 6 modules; process `classify` in billing/reconciliation/classifier.ts, 7 affected processes).
- `lineageVersionInForce` — LOW (3 impacted, 2 direct, module Pricing; callers `contractPriceList`, `departmentPriceListItem`).
- `contractPriceList` — LOW (1 direct: `resolve`).
- `loadPriceListSource` — LOW (5; buildAcceptancePlan, accept, acceptPreview; modules Quotations, Org).
- `cloneAndApply` — ambiguous (2 symbols, both LOW: 3 and 2 impacted).
- Note: low graph numbers understate risk because the lineage is duplicated as raw SQL text in run/service, checker, quotations; the graph cannot see SQL text.

---

## 2. invoice_template

### 2.1 Schema
- `api/db/migrations/0704_invoices_templates_credit_notes.sql:48-66`: `code TEXT NOT NULL` (:52), `commercial_contract_id` NULL = shared, `layout JSONB`, `valid_from/valid_to`, `CONSTRAINT invoice_template_code_version UNIQUE (legal_entity_id, code, valid_from)` (:66; comment :63-65 "A code names one template of a legal entity as of a start date; the (code, valid_from) pair is what tells versions apart (the price_list idiom, 0102)"). No EXCLUDE for overlap; services close the predecessor manually.
- `commercial_contract.invoice_template_id` (0101:59) had free text first; FK added NOT VALID in 0704 tail. `invoice.template_id` FK (0704). COMMENTs 0704:≈70-80 ("a template edited after an invoice was issued never rewrites that invoice — `issued_snapshot`").
- No later migration touches `code`; no view/read model references it.
- Ruling: `docs/phases/DECISIONS.md:948` PD-680 (template ownership follows the contract chain, like price lists), `:840` PD-536.

### 2.2 References
- **VERSION-KEY**: `api/src/money/billing/templates/invoice-template.service.ts` — `TEMPLATE_COLUMNS` (:30-32), `prepareVersionRange(tx, code, validFrom, …)` (:126-170: `WHERE legal_entity_id … AND code = $2` selects "same code" rows, errors on same `valid_from` duplicate :147, closes predecessor :154-163, rejects successor overlap :165-169), `mapTemplate` (:78-95 `code`), `create` (:259-296 INSERT incl. code), `update` (:298-388: **code is editable**; `beforeCode` :312; same-valid_from update may rename code :323-345; later-valid_from creates a successor *with `input.code`* :362-388, and closes the predecessor only `if input.code === beforeCode` :350).
- **IDENTITY/LOOKUP by id only**: `api/src/money/billing/invoices/service.ts:1204-1241` `resolveTemplateId` (contract's `invoice_template_id` or explicit request; `in_force` + `applies_to_contract` through `priceListOwnerInContractChainSql`), `:1326-1335` `loadTemplateLayout` by id; `kernel/org/commercial-contract.service.ts:184,220` successor copies the pointer id.
- **CONTRACT**: `packages/contracts/src/billing/rows.ts:156` (`invoiceTemplateRowSchema.code: z.string().min(1)`), `billing/api.ts:552-559` (`invoiceTemplateWriteSchema.code`). Layout `header_fields: ['contract_code','period']` is *contract* code, not template code.
- **DISPLAY/SEARCH/SORT/INPUT**: none. `app/src/pages/billing/B02InvoiceBuilder.tsx:75-98,130` shows `template.name_ar`, sections, footer only; `A01Clients.tsx:766` shows the template id. There is no template admin screen ("configuration, not a screen", 0704 header). `list()` (:223-257) orders/filters without code (`TEMPLATE_COLUMNS` only).
- **SEED-KEY**: `api/db/seed/p7/catalog.ts:62-93` — id `seedId('invoice_template', client.id)`, `code = INVOICE-${client.id}`, `name_ar = client.invoiceTemplate` (Arabic name from `packages/seed-data/src/core.ts:67-73`).
- EXPORT/PRINT/IMPORT: none (invoice number is `INV-YYYY-NNNN`, unrelated).

### 2.3 Test footprint
`api/test`: 1 file/1 hit mentioning template code (most template tests build via the service/seed); app/test 0; contracts 0; e2e 0. Fixtures taking code: none dedicated.

### 2.4 Evidence
INTERNAL-ONLY: `docs/phases/phase-7-billing/spec.md:86-90` lists `code` with no business meaning; third-meeting §3 ("templates are configuration, not a screen"); `docs/screens.md:41` A-1 lists "invoice template" as a *choice*, by name; seed Arabic names («قالب الإسمنت…»). No client document names a template number.

### 2.5 Hardcoded literals
None for the code. **Latent bug (hidden by the id-pinned pointer):** a new version via `update` (later `valid_from`) gets a new id; `commercial_contract.invoice_template_id` still points at the old id; `resolveTemplateId` (non-explicit) returns `null` when the old row is not in force for the period (`invoices/service.ts:1237-1241`) and `loadTemplateLayout(null)` returns the **empty default layout** (:1329) — the invoice silently loses the client's template layout. PD-680 only solved ownership, not the version hop.

### 2.6 Mutability
Editable via `PUT` (:323-345 same valid_from, not yet started; :362-388 successor). Changing code on a successor starts a *new chain* and leaves the old row open-ended (predecessor closing guarded by `input.code === beforeCode`, :350) → two live "templates" overlapping in time under different codes; nothing detects it.

### 2.7 Proposed treatment — REPLACE WITH SERIES, DROP `code`
- `invoice_template_series(id, legal_entity_id, owner_commercial_contract_id NULL /*shared*/ , created_at)`; `invoice_template.series_id NOT NULL`; replace UNIQUE with `UNIQUE (series_id, valid_from)` and (recommended) `EXCLUDE USING gist (series_id WITH =, daterange(valid_from,valid_to,'[)') WITH &&)`.
- `commercial_contract.invoice_template_series_id` replaces `invoice_template_id`; `resolveTemplateId` = "version of that series in force for the invoice period" (fixes 2.5 bug). Explicit request path (B-2 picker, `invoices/service.ts:1204`) can still pass a series id (or a version id and derive its series).
- `prepareVersionRange` becomes series-based (`WHERE series_id = $1`), `update` forbids changing `series_id`/`commercial_contract_id`; `code` removed from `invoiceTemplateWriteSchema`/`RowSchema` (+ `InvoiceTemplateRow`), seeds use a seed-local key for ids.
- Data migration: series per distinct `(legal_entity_id, code)` (that is exactly today's version grouping); owner contract = the (single) `commercial_contract_id` of its versions or NULL; pre-flight: groups mixing different `commercial_contract_id` values (scope drift) must be split/rejected; contract pointer → series of the pointed version; `invoice.template_id` unchanged (pins the exact version used; `issued_snapshot` keeps the layout).
- Call sites: invoice-template.service.ts (all), invoices/service.ts:1204-1241,1326-1335 (+ callers of `resolveTemplateId`), commercial-contract.service.ts:184,220, contracts billing rows/api + contract/commercial-contract schemas, B02InvoiceBuilder (picker by series), A01Clients.tsx:766 (display name not id), seed p7/catalog.ts:62-93.

### 2.8 GitNexus
`prepareVersionRange` — LOW (4 impacted, create/update ×2). `resolveTemplateId` — **HIGH** (10 impacted; Invoices, Corrections, Merge modules; callers aggregateDraftScope, buildPreview, approveSupersede, createDraft).

---

## 3. non_labor_item

### 3.1 Schema
`api/db/migrations/0706_non_labor.sql:26-52`: `code TEXT NOT NULL` (:31), `commercial_contract_id` NOT NULL, `kind_id → non_labor_kind`, `valid_from/valid_to`, `retired_at`. `CREATE UNIQUE INDEX non_labor_item_code_live ON non_labor_item (commercial_contract_id, code) WHERE retired_at IS NULL` (:53-55; comment E19d: "A retired item keeps its code … a price change is a retired row and a new one"). COMMENT TABLE (:57-60) states the same ruling. FK targets: `non_labor_usage.non_labor_item_id`, `invoice_line.non_labor_item_id` (0704 / 0706 tail). Spec said `UNIQUE (commercial_contract_id, code)` (`docs/phases/phase-7-billing/spec.md:67-70`). No view/read model uses it (profitability reads via id, `profitability/service.ts:1137-1145`).

### 3.2 References
- **VERSION-KEY**: `api/src/money/billing/non-labor/non-labor.service.ts` — `itemColumns` :47; `prepareItemVersion` :273-318 (`AND code = $3 AND retired_at IS NULL`; same-date duplicate error :295; closes predecessor and sets `retired_at` :301-305; overlap :313), `listItems` orderBy `['code ASC','valid_from DESC','id ASC']` :335 (SORT), `createItem` INSERT :350-370 (code), `updateItem` :396-500 (same-date update `SET code=$2` :428-435 — **editable**; later-date: retire old + insert successor with `input.code` :471-500).
- **Usage binds the VERSION ROW by id**: `recordUsage` :560-600 selects `WHERE id = $1 AND valid_from <= used_on AND (valid_to …)` → "no item is in force on used_on" (:584). A late-entered usage for an earlier date therefore needs the *old* version id; the picker must know which row. Price is read from the row (`unit_rate`), not from the price list.
- `api/src/money/billing/run/service.ts:612` snapshot SELECT includes `nli.code`; `rate-resolver.ts:436-455` `nonLaborItem()` by id; `invoices/service.ts:461-472` display `nli.description_ar` (NOT code).
- **CONTRACT**: `packages/contracts/src/billing/rows.ts:299` (`code: z.string().min(1)` on the row), billing/api.ts item write schema (code).
- **DISPLAY/SEARCH/INPUT**: `app/src/pages/billing/B03NonLabor.tsx:27,51,66,135` (form), `:199` grid col `الرمز`, `:348` required input «الرمز», `:396` usage picker label `{item.code} · {item.description_ar}`.
- **SEED**: `api/db/seed/p7/catalog.ts:36-60` — id `seedId('non_labor_item', ${clientId}:${code})`, `code = item.code` (`NL-001…NL-010`, `packages/seed-data/src/billing.ts:96-107`).
- No export/PDF prints the item code (invoice lines use description).

### 3.3 Footprint
api/test: 4 files/6 hits (item code), app/test 1/1, contracts 0, e2e 0. No dedicated fixture helper taking `code`; specs insert rows directly (check `run-line-kinds`, `profitability` specs).

### 3.4 Evidence
UNCLEAR → BUSINESS-IDENTIFIER-ish: the code is user-typed (B-3 required field), shown in the usage picker, and non-labor catalogues (materials, rented equipment) normally carry item numbers; but seeds are prototype `NL-0xx` and no client document in `docs/files-sent-from-them` carries item codes (only AMCO PDF/xlsx; no strings found). Third meeting §4.6 lists kinds, not item numbers (`phase-7 spec` :71-77).

### 3.5 Hardcoded literals
None. Hidden hazards: version chain depends on user retyping the *same* code on a successor; a typo creates a second item and (because only `retired_at IS NULL` rows are unique-checked) leaves the previous version live until its own `valid_to`.

### 3.6 Mutability
Editable (same-date edit, or successor with different code). If the code changes: old row retired, new chain starts, usages keep pointing to the old id (history intact), but the UI list/ordering splits the item in two.

### 3.7 Proposed treatment — REPLACE version-key role with `item_series_id`; KEEP user-visible item number
- `non_labor_item_series(id, legal_entity_id, commercial_contract_id, code /* item number, UNIQUE per contract among live series */ , kind_id, created_at)`; `non_labor_item.series_id NOT NULL`. Per-version columns: description, uom, unit_rate, cost_rate, valid_from/valid_to, retired_at. Keep the live-uniqueness as `UNIQUE (series_id, valid_from)` + EXCLUDE on non-overlap; `code` lives once on the series (editable there, never a join key; changing it doesn't split history).
- `non_labor_usage` keeps `non_labor_item_id` (the price-bearing version) and gains/derives `series_id`; picker offers series, service resolves the version in force on `used_on` (removes the "which row do I pick" problem for late entries).
- If the owner wants zero retained codes: make `series.code` nullable/optional ("رقم الصنف"); do **not** drop without a client answer.
- Data migration: series per `(legal_entity_id, commercial_contract_id, code)` across *all* rows (retired included; same grouping the service uses); pre-flight: groups with different `kind_id` across versions (kind then per version or must be unified).
- Call sites: non-labor.service.ts (:47,273-318,335,350-500,560-600), run/service.ts:612, rate-resolver.ts:436-455, contracts rows/api, B03NonLabor.tsx (:27-135,199,348,396), seeds p7/catalog.ts, 0706 index.

### 3.8 GitNexus
`prepareItemVersion` — LOW (4; createItem/updateItem; modules Non-labor, Payroll).

---

## 4. non_labor_kind

- Schema: `0102:87-93` (`code TEXT NOT NULL UNIQUE`); COMMENT :95-98 ("Phase 7's non_labor_item.kind … A-6 owns every lookup editor"). Referenced by `non_labor_item.kind_id` (0706:32-33 comment "never an enum").
- Refs: `api/src/kernel/lookups/lookup-catalogue.service.ts` (generic: create columns `['code','name_ar']`; list `ORDER BY code` :236, paged `orderBy ['code ASC','id ASC']` :277, search `code ILIKE` :232/:261, uniqueness error `LookupCodeExists` :336-343, update excludes code :104-108); `non-labor.service.ts:176` `assertKind` (id + `archived_at IS NULL`); contracts `lookups.ts:293-298` (`createNonLaborKindSchema{code,…}`, update omits code); `index.ts:468`; app `A06Lookups.tsx:140-319,478-479 (readonly code in edit),578` (DISPLAY/INPUT/SORT), `B03NonLabor.tsx` uses `kind_id` + `name_ar`; seeds `api/db/seed/p1/lookups.ts:115-121,236-245` and `p7/catalog.ts:16-30` (two copies of the same `NON_LABOR_KINDS` map with codes `MATERIAL/TOOLS/EQUIPMENT/SCAFFOLDING/REFRACTORY`), key `p1/keys.ts:56`.
- **Registry gap:** `REFERENCES` (`lookup-catalogue.service.ts` ≈126-190) has **no entry** for `non-labor-kinds` (comment says "no referencing table in this phase") but `non_labor_item.kind_id` exists since 0706 → `usage_count` always 0; archive is not blocked by the registry (only `assertKind` blocks *new* use).
- Tests: api/test 8 files/23 hits (mostly lookup CRUD `lookups` gates + fixtures `p1/index.ts:577` inserts `('EQUIP','معدات'),('MATERIAL','مواد')`); app/test 2/9 (`a06.spec.tsx:385-389` fixture rows with codes).
- Evidence: INTERNAL-ONLY. Seeded kinds come from the prototype's Arabic kind names (`NON_LABOR_KIND_CODE` maps Arabic → code, `p7/catalog.ts:16-20`); third meeting §4.6 lists kinds in prose (asset·material·rented_equipment…) and the seeded codes don't even match that list (TOOLS/EQUIPMENT vs tool/rented_equipment). Real people use «مواد / آليات / سقالات / حراريات».
- Literals: none (`grep MATERIAL|SCAFFOLDING|REFRACTORY` in `api/src`, `app/src`: 0).
- Mutability: immutable by API/UI (`updateNonLaborKindSchema` omits code; A-6 shows it read-only) — fix a bad code by archiving. No downstream impact.
- Treatment: **DROP COLUMN `code`** (also drop `LookupCodeExists` path for this kind; replace duplicate guard with `UNIQUE (lower(btrim(name_ar)))`); keep the seed's local key to compute the same deterministic ids. If the owner wants a handle for future "kind = scaffolding" logic, add a semantic enum column only when such logic exists (none today).
- Migration notes: check name duplicates first; A-6 table loses the `الرمز` column; search becomes name-only; `LOOKUP_CONFIG` createColumns for this kind = `['name_ar']`.

---

## 5. allowance_type

- Schema: `0102:58-66` (`code TEXT NOT NULL UNIQUE`, `kind` CHECK widened by `0109_allowance_type_deduction.sql:20-21` to `allowance|reimbursement|bonus|deduction`, `taxable`, `prorated`). COMMENT TABLE :68-70 ("The catalogue only … no amount lives here"); 0109 header (:1-18) records the customer catalogue of 5 `AL-…` + 5 `DD-…` codes and that the `DD-/AL-` prefix was the only way to tell a deduction (since replaced by `kind`). FK users: `contract_allowance.allowance_type_id` (0513:31, EXCLUDE no-overlap 0513:≈44-52, made NULLABLE by 0736:33).
- Refs: generic lookup service (createColumns `['code','name_ar','kind','taxable','prorated']`; same list/search/sort/duplicate sites as §4); contracts `lookups.ts:160-189`; app `A06Lookups.tsx:96,184,281,498`; `identity.ts:1094`, `payroll/rows.ts:331` carry only `allowance_type_id`; `contract.repository.ts:779-781,848-868,934`, `contract.service.ts:1259` copy the id on amend. **No logic reads `allowance_type.code`** (the allowance calculator reads `scope`, per 0736 comment; no UI picks an allowance type except A-6).
- Seed: `api/db/seed/p1/lookups.ts:202-221` `allowanceTypeId(type.code)`; source `packages/seed-data/src/core.ts:154-165` (`AL-01…AL-05`, `DD-01…DD-05`); the `allowanceKind()` comment (lookups.ts ≈83-103) documents that the code prefix once encoded kind.
- Registry gap: no `allowance-types` entry in `REFERENCES` though `contract_allowance.allowance_type_id` exists → `usage_count` 0.
- Tests: api/test 12 files/25 hits (lookup gates + contract-allowance specs), app/test 3/24 (`a06.spec.tsx`), contracts 0. Fixtures: `api/test/fixtures/p1/index.ts` seeds lookup rows by explicit ids/codes.
- Evidence: INTERNAL-ONLY / UNCLEAR for GL. Client payroll sheets (`docs/files-sent-from-them/*Salary*.xlsx` shared strings: «بدلات», «بدل الاجازة الرسمية», «بدل اضافي») identify allowances by Arabic name; no `AL-/DD-` strings. Prototype origin (`seed-data` is generated). If finance/accounting export needs earning codes that is a *new external code*, not this one.
- Literals: none in src (`grep "'(AL|DD)-"` finds only unrelated `DD-8` decision tags).
- Mutability: immutable. 
- Treatment: **DROP COLUMN `code`**; `kind` already carries the semantics the AL/DD prefix did. Uniqueness: `UNIQUE (lower(btrim(name_ar)))` among non-archived. Keep seed-local key for deterministic ids. Mention optional `external_code` column only if finance asks.

---

## 6. settlement_category

- Schema: `0102:73-85` (`code TEXT NOT NULL UNIQUE`, `sign SMALLINT CHECK (−1,1)`); COMMENT on `sign` :81-85. FK: `payslip_line.settlement_category_id` (`0504_payslip.sql:120`, CHECK `line_type <> 'settlement_component' OR settlement_category_id IS NOT NULL` :146).
- Read models: `0802_p8_read_models.sql:668,680` and `0840_fixed_payslip_statement_contract.sql:17,30` LEFT JOIN `settlement_category sc` and select **only `sc.name_ar`** as `line_label_ar` (COALESCE with line_type). Code is not exposed in any view — good, nothing to rebuild except dropping the column.
- Refs: `api/src/money/payroll/slip-totals.ts:72` joins for `sign` only; `allowances/components.service.ts:184-200,339,371,406-414,446-456,502-517,552-579` (by id; note: existence check `SELECT id, sign … WHERE id=$1` does **not** check `archived_at`); `payroll/run/reads.ts:77`; generic lookup service as in §4; contracts `lookups.ts:196-221`; app `P07Settlements.tsx:61-142,183` (picker by `name_ar`, default `categories[0]?.id`), `A06Lookups.tsx`; seeds `p1/lookups.ts:105-113,223-233` (`HOURS_DIFF, RATE_DIFF, ADMIN_DEDUCTION, BONUS, PRIOR_MONTH, INTERNAL_TRANSFER`), `p1/keys.ts:55`; `packages/seed-data/src/payroll.ts:249` (SETTLEMENTS use Arabic category names).
- Registry gap: no `settlement-categories` entry in `REFERENCES` though `payslip_line` references it.
- Tests: api/test 5 files/25 hits, app/test 6/20 (a06.spec fixtures `:377-380`), contracts 1/1.
- Evidence: INTERNAL-ONLY. Source is the prototype's Arabic category strings; the English enum-style codes were invented by the seed (`SETTLEMENT_CATEGORIES` map); the migration comment says the sheets read «فئات المخالصة» as signed lines (name + sign).
- Literals: **none** — no `'PRIOR_MONTH'`/`'HOURS_DIFF'` etc. in `api/src`, `app/src`, `packages/contracts/src`, `tools/e2e` (grep). Categories are user-picked, so the code cannot be a system constant today. If the engine later auto-generates a "prior-month correction" component, add a semantic enum column then.
- Mutability: code immutable; `sign` editable (`updateSettlementCategorySchema`) — flipping it changes `readSlipTotals` for *existing* lines whose category is looked up live (`slip-totals.ts:72`), i.e. history re-derives (`rederiveSlipTotals`) — an existing risk independent of the code field; consider freezing sign on the line.
- Treatment: **DROP COLUMN `code`**; unique name guard; seeds keep local keys. 

---

## 7. bank

### 7.1 Schema
- `0102:43-51` `bank(id, code NOT NULL UNIQUE, name_ar, name_en, swift, archived_at, created_at)`; COMMENT :53-56 (requirement §7-7: lookup, never free text, so the payment file cannot be built from a typed bank name). `person_disbursement_profile.bank_id TEXT REFERENCES bank(id)` (`0104:32`), `.swift` (0104:34; derived from `bank.swift` at write; comment 0611 end), COMMENT 0104:56-59.
- Phase-1 spec **has no `code` for bank** (`docs/phases/phase-1-org-identity-access/spec.md:178` `bank(id, name_ar, name_en, swift, archived_at NULL)`; phase-5 spec :356 same). The column was added by migration 0102 only.
- `swift` is nullable, not unique ("several local banks are paid by IBAN alone", `contracts/src/lookups.ts:119-141` regex `^[A-Z]{6}[A-Z0-9]{2}([A-Z0-9]{3})?$`).

### 7.2 References
- IDENTITY by id everywhere: `api/src/kernel/identity/onboarding/disbursement.service.ts:67-69,118-143` (`SELECT swift FROM bank WHERE id`; `assertReferenceable('banks',[bankId])` :142), `disbursement.repository.ts:198-199`; payment layer `api/src/money/disbursement/instruction.service.ts:89-96` copies `bank_id, iban, swift, account_name` into `channel_data` (PD-375 snapshot); validation `packages/contracts/src/payroll/channels.ts:33-40,73-78` (`bank_id` required, `swift` nullish).
- **EXPORT/PRINT (key finding):** `api/src/money/disbursement/file.service.ts:70-102` — bank row = `[csvField(data['bank_id']), iban, account_name, amount]`, header `'bank_id,iban,account_name,amount'` (:91). `bank_id` is the internal id (seed: 26-hex sha256 digest `seedId('bank',code)`; prod: ULID). The file carries **no SWIFT/BIC, no bank name, no currency, no reference** although `channel_data.swift` is available. No bank can ingest this as a transfer instruction; it reads as an internal export. Byte-pinned by test `api/test/gates/p5/payment-file-download.spec.ts:73-77` (`"GATE-BANK"`), `payment-file-void.spec.ts:64`.
- Docs: no bank file format specified anywhere (`docs/requirements.md:229` FR-PAY-17(c) only demands "bank ⇒ IBAN + Swift + bank from a lookup"; PRD §payment file at PRD.md:143,196,972,2243 says "payment file export"; PRD:2384 "matching every bank file format"). **Open question for the customer: which bank/portal upload format (e.g. corporate bulk-payroll template) the file must match.** Typical required columns: beneficiary name, IBAN (or account), bank/BIC, amount, currency (JOD), payment reference/narrative, sometimes beneficiary id/branch.
- **SEED-KEY:** `api/db/seed/p1/lookups.ts:151-162` (`bankId(bank.code)`, `swift` mandatory), `p1/persons.ts:100,400` (`bankCodeByName`, `bankId(code)`), `p1/keys.ts:52`. Source `packages/seed-data/src/core.ts:109-116` (`AHLI, ARBK, HBTF, CAB, ETIH, JOIB` + SWIFT).
- **DISPLAY/SEARCH/SORT:** `lookup-catalogue.service.ts:232,236,261,277` (A-6 only), `A06Lookups.tsx:260,317,319,478,578`. E-2 picker shows `bank.name_ar` only (`E02EmployeeFile.tsx:938-939`, retired-bank handling :203-220, :948-966); BIC shown from catalogue not from code.
- IMPORT-MATCH: none by code. Migration/paste tool takes `disbursed_channel` enum only (`surfaces/migration/paste/parsers.ts:118`; `contracts/migration/plan.ts:42,116`). Client Excel sheets give bank by free name (variants «بنك الاسكان» vs «بنك الإسكان للتجارة والتمويل», «Bank al Etihad» vs «بنك الاتحاد», plus banks absent from the 6 seeded: «بنك صفوة الإسلامي», «بنك القاهرة عمان») — `docs/files-sent-from-them/{Phosphate,Cementra,GAS,Maint,Shutdown,Tadamon}*.xlsx` shared strings.

### 7.3 Footprint
api/test 18 files/80 hits (`bank_id` in channel specs, lookup specs, `payment-file-*`), app/test 5/29 (`a06.spec.tsx`, `e02.spec.tsx` use `BANKS`), contracts 1/2, e2e 0. Fixture helpers: `seedLookupsFixture` (p1/index.ts, ~:570-600 inserts bank rows with ids/codes), `seedPaymentInstructionFixture({channelData:{bank_id:…}})`, `seedBankInstruction(accountName)` (payment-file-void/download).

### 7.4 Evidence
INTERNAL-ONLY (code). EXTERNAL identifiers = SWIFT/BIC (keep) and IBAN (on the person). The IBAN embeds the bank's 4-letter code (first 4 letters of BIC for most banks) — a real, derivable external id that makes our `AHLI/ARBK…` codes redundant. DECISIONS `PD-43` (archived lookup excluded from default list) and `PD-357` (channel codes ASCII `bank|cash|exchange_house|wallet` — **these are system constants, KEEP**, unrelated to bank.code).

### 7.5 Literals / bugs
`bank_id` printed in the bank CSV (see 7.2). `swift` stored per profile *and* in `channel_data`, but never printed. No bank-name snapshot in `channel_data` (a rename of the bank after filing is invisible; exchange_house already keeps a name snapshot).

### 7.6 Mutability
`code` immutable (update schema omits it). Drift risk is nil; the field is only a seed/A-6 handle.

### 7.7 Proposed treatment
- **DROP COLUMN `bank.code`**; KEEP `swift` (external id, nullable); add dedupe guards `UNIQUE (lower(btrim(name_ar)))` WHERE `archived_at IS NULL` and `UNIQUE (swift) WHERE swift IS NOT NULL AND archived_at IS NULL` (pre-flight: duplicates). Lookup list sorts by `name_ar`; A-6 hides الرمز for banks; `createBankSchema` loses `code`.
- **Payment file:** replace header with a real one once the customer's format is known; minimum sensible default: `beneficiary_name,iban,swift_bic,amount,currency,reference` (+ bank name snapshot). Source `swift`, `account_name`, `iban` from `channel_data`; add `bank_name` snapshot to `channel_data` at creation (like `exchange_house`). `channel_data.bank_id` stays (FK integrity / PD-375 snapshot, required field in `REQUIRED_CHANNEL_FIELDS`) but is not printed. Update `payment-file-download.spec.ts` byte pin; PD-574/575/589 (file voiding, sha256) unaffected. **Needs owner/customer decision before change.**
- Data migration: `ALTER TABLE bank DROP COLUMN code` after confirming nothing external stored bank.code; seeds keep `BANKS[].code` in `packages/seed-data` as a *seed key only* so `seedId('bank', key)` still yields the existing ids (otherwise re-seeding duplicates banks and breaks `person_disbursement_profile.bank_id`).
- Call sites: lookup-catalogue.service.ts (LOOKUP_CONFIG createColumns for banks `['name_ar','name_en','swift']`, list/search/orderBy), contracts lookups.ts:134-141, A06Lookups.tsx (columns/forms/lifecycle dialog), seeds p1/lookups.ts:151-162 & p1/persons.ts:100,400, file.service.ts:70-102 (+ its tests), a06.spec/e02.spec fixtures, `api/test/fixtures/p1/index.ts` bank inserts, `LookupCodeExists` handling for banks.

### 7.8 GitNexus
`fileContent` (file.service.ts) — LOW (1 direct: `generate`; 1 process). `PgLookupService` (shared by all lookup kinds) — **CRITICAL** (31 impacted, 7 modules incl. Org, Onboarding, Rules, Seed, P1, Run); but dropping `code` touches only `LOOKUP_CONFIG`/list/search/uniqueness inside it.

---

## 8. exchange_house

- Schema: `0611_exchange_house_lookup.sql:31-38` (`code NOT NULL UNIQUE`, `name_ar`, `name_en`, `archived_at`), COMMENT :40-45; `person_disbursement_profile.exchange_house_id → exchange_house(id)` (0611:47-48) and the existing TEXT `exchange_house` = name snapshot "AS OF THIS ROW'S WRITE" (0611 COMMENTs :50-62: "The ID is what the operator chooses … the TEXT is the snapshot the payment file carries"; no backfill).
- Refs: `disbursement.service.ts:75-76,158-180` (`SELECT name_ar FROM exchange_house WHERE id` → snapshot text; `assertReferenceable('exchange-houses',…)` :180), `disbursement.repository.ts:32-56,198-199`; `instruction.service.ts:98-99` `{ exchange_house: profile.exchange_house }` (the NAME text); `file.service.ts:83-84,94-95` prints that name + `recipient_reference`; registry `lookup-catalogue.service.ts:146-155` (`exchange-houses` → `person_disbursement_profile.exchange_house_id`, `liveWhere null`; pre-0611 text-only rows not counted); generic lookup sites as §4; contracts `lookups.ts:228-241`; app `E02EmployeeFile.tsx:201` (`useLookup('exchange-houses')`, picker by name), `A06Lookups.tsx`; seeds `p1/lookups.ts:164-199` (`seedExchangeHouses`, `linkSeededExchangeHouses` matches **by exact `name_ar`**, never by code), `p1/persons.ts:407` (`exchangeHouseId(houseOf(index).code)`), `p1/keys.ts:53`; `packages/seed-data/src/core.ts:128-132` (`EXH-ALW`, `EXH-KHL`, `EXH-SHQ`).
- Footprint: api/test 3 files/26 hits (disbursement-profile + payment-file specs, lookups), app/test 3/16 (e02/a06), contracts 0, e2e 0.
- Evidence: INTERNAL-ONLY — requirements and cases name the house by name only («علاونة», case I6 141,220 JOD, I1 346/456 rows: `requirements.md:229`, `0611` header). The channel enum `exchange_house` (PD-357) is a system constant (KEEP) and must not be confused with this lookup's code.
- Literals: none for house codes (the string `'exchange_house'` is the channel constant).
- Mutability: code immutable; name editable *with the snapshot design protecting filed payments*.
- Treatment: **DROP COLUMN `code`**; add `UNIQUE (lower(btrim(name_ar))) WHERE archived_at IS NULL` (preserves the "can't register the same house twice" guard that `code UNIQUE` only approximated); seeds keep local key for ids; `linkSeededExchangeHouses` unchanged (already name-based). Data migration trivial (no FK/view uses code). Call sites: lookup-catalogue.service.ts (config/list/search/sort/dup error), contracts lookups.ts:228-241, A06Lookups.tsx, seeds p1/lookups.ts:164-176 & p1/persons.ts:407, fixtures/specs creating houses with `code`.

---

## 9. Cross-cutting notes for the refactor

1. **Lookup `code` handling is one generic implementation** (`api/src/kernel/lookups/lookup-catalogue.service.ts` + `lookups.controller.ts` + `packages/contracts/src/lookups.ts` + `app/src/pages/admin/A06Lookups.tsx`). Dropping code from the four tables here (plus nationality/contract_type/job_title/grade/reason kinds if the wider refactor drops them) means making `code` per-kind optional in `LOOKUP_CONFIG.createColumns`, in the `ORDER BY code` (:236, :277) and `ILIKE` search (:232, :261), the `LookupCodeExists` handler (:336-343, contracts `errors.ts:171`) and A-6 columns. The comment `contracts/src/lookups.ts:86-91` ("code … the stable handle the seeds, the customer's own sheets and every export join on") is not true for these four tables — no export or sheet joins on it.
2. **PRD-INV-8** ("No join is keyed on a name", `docs/PRD.md` INV table) and `LookupListQuery.q` doc ("A filter, never a join key (INV-8)", `lookups/index.ts:100`) already state the policy; price_list and the two versioned catalogues violate its spirit.
3. **Seed ids are hashes of codes** (`api/db/seed/ids.ts:seedId`, keys.ts:52-64). If any DB column named `code` disappears, keep the code as a seed-local constant so deterministic ids are unchanged (re-seeding on existing DBs relies on `ON CONFLICT DO NOTHING` keyed by those ids).
4. **Usage registries are incomplete** for allowance-types, settlement-categories, non-labor-kinds (usage_count 0). Fix independently of the `code` work (add `REFERENCES` entries: `contract_allowance.allowance_type_id`, `payslip_line.settlement_category_id`, `non_labor_item.kind_id`) — otherwise the archive dialog under-warns.
5. **Test impact** of the whole B-money set is concentrated in: price_list (≈41 api + 39 app + 25 e2e hits), bank (80 api + 29 app), lookups gate specs (shared). Fixtures to update first: `api/test/fixtures/p1/index.ts` (lookup + price_list inserts), `api/test/fixtures/p7/analysis-world.ts` (department override), `api/test/money/billing/line-pricer.spec.ts` (insertPriceListVersion), `app/test/pages/a06.spec.tsx`, `a01.spec.tsx`, `a04.spec.tsx`, `e02.spec.tsx`, `tools/e2e/actions/a1.ts|a4.ts|smoke.ts`.
6. **Suggested order:** (a) price_list series (highest value, fixes real fragility), (b) invoice_template series (fixes silent default-layout bug), (c) non_labor_item series, (d) payment-file columns (needs customer input), (e) lookup `code` drops in one pass.
