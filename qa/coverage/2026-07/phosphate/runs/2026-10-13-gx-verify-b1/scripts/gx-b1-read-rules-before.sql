BEGIN READ ONLY;
SELECT COALESCE(json_agg(row_to_json(x)), '[]'::json)::text
FROM (
  SELECT rs.id AS set_id, rs.version, rs.status, r.id AS rule_id, r.kind,
         r.priority, r.targeting, r.parameters, rt.code AS template, r.notes
    FROM rule r
    JOIN rule_set rs ON rs.id = r.rule_set_id
    JOIN rule_template rt ON rt.id = r.template_id
   WHERE r.kind IN ('rest_day_multiplier', 'income_tax')
     AND r.archived_at IS NULL
     AND (rs.status = 'active' OR rs.id = '01M4KNB6TCZRZ1RMWE8YZZY7QE')
   ORDER BY rs.status, rs.version, r.kind, r.priority DESC
) x;
SELECT COALESCE(json_agg(row_to_json(s)), '[]'::json)::text
FROM (
  SELECT rs.id, rs.kind, rs.status, rs.version, rs.forked_from_id,
         rs.effective_from, rs.effective_to, count(r.id)::int AS rule_count,
         array_agg(DISTINCT r.kind ORDER BY r.kind) FILTER (WHERE r.id IS NOT NULL) AS kinds
    FROM rule_set rs
    LEFT JOIN rule r ON r.rule_set_id = rs.id AND r.archived_at IS NULL
   WHERE rs.id IN ('bb972d7eb886d0b68320bf2da8', '01M4KNB6TCZRZ1RMWE8YZZY7QE')
   GROUP BY rs.id
   ORDER BY rs.version
) s;
ROLLBACK;
