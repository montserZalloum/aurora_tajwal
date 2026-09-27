/**
 * The two derived attributes of the targeting vector, as SQL — shared by the completeness
 * check's cohort source (`cohort-source.ts`) and the runtime subject builder
 * (`rule-subject.ts`), so the subject a rule is CHECKED against and the subject it is
 * RESOLVED against cannot drift apart (PRD §4.6: «the cohort must be the resolver's own
 * subject, not a convenient subset of it»).
 *
 * Both take a half-open window `[from, to)` as SQL expressions: the cohort source passes
 * the period's month, the runtime builder passes one day (`on_date`, `on_date + 1`). An
 * interval that intersects `[d, d + 1)` is exactly an interval live on `d`, so a day is
 * a one-day period and there is one definition of «live» for both.
 */

/**
 * The commercial contract a contract-placement bills against: the work package's when
 * the placement bills against one (FR-BIL-9), otherwise the client's contract live in the
 * window — `LIMIT 1` rather than joined, so a client holding two live contract versions
 * cannot silently double a row. `wp` and `s` are the work_package and site aliases.
 */
export function commercialContractSql(wp: string, s: string, from: string, to: string): string {
  return `COALESCE(${wp}.commercial_contract_id, (
           SELECT cc.id
             FROM commercial_contract cc
            WHERE cc.client_id = ${s}.client_id
              AND cc.valid_from < ${to}
              AND (cc.valid_to IS NULL OR cc.valid_to > ${from})
            ORDER BY cc.valid_from DESC, cc.id
            LIMIT 1
         ))`
}

/**
 * `LEFT JOIN LATERAL (…) <alias> ON true` yielding `<alias>.codes`: the tag codes live in
 * the window, contract tags ∪ person tags, from `tag_membership` (PD-33, PD-10). There is
 * deliberately no `employment_contract.tags[]` column — a denormalised copy could only drift.
 */
export function tagCodesLateralSql(
  alias: string,
  contractId: string,
  personId: string,
  from: string,
  to: string,
): string {
  return `LEFT JOIN LATERAL (
      SELECT COALESCE(array_agg(DISTINCT t.code ORDER BY t.code), ARRAY[]::text[]) AS codes
        FROM tag_membership tm
        JOIN tag t ON t.id = tm.tag_id
       WHERE ((tm.subject_kind = 'contract' AND tm.subject_ref = ${contractId})
              OR (tm.subject_kind = 'person' AND tm.subject_ref = ${personId}))
         AND tm.valid_from < ${to}
         AND (tm.valid_to IS NULL OR tm.valid_to > ${from})
    ) ${alias} ON true`
}
