/**
 * Billing contracts (phase-7 spec §1, §2 and §4): the closed vocabularies the 0701–0708
 * CHECKs list, the row schemas mirroring those migrations column for column (including the
 * `invoice_template.layout` JSONB), and the wire schemas of every `/billing`, `/invoices`,
 * `/credit-notes`, `/non-labor-*`, `/invoice-templates`, `/quotations`, `/profitability`
 * and `/coverage-commitment` route.
 *
 * Money and rates cross the wire as decimal STRINGS, durations as integer SECONDS (INV-5,
 * R-6); every list states its `total_row_count` and `totals` (INV-9, CONVENTIONS §4).
 * Nothing here prices — the resolvers, pricers and services are api/src's (T05–T12).
 *
 * REUSE, NOT REDECLARATION. `HOUR_CLASSES`/`HourClass` (org.ts), `CLASSIFICATION_SOURCES`
 * (classification/source.ts) and `CORRECTION_POLICIES` (org.ts) already exist; billing
 * imports them and adds only its own labels and the `none`-widened line enum. They are
 * deliberately not re-exported here, because the root barrel already exports them and a
 * second `export *` of one name is the ambiguity `payroll/enums.ts:55` documents.
 */
export * from './enums.js'
export * from './rows.js'
export * from './api.js'
