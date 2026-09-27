SELECT json_build_object('count', count(*), 'rows', COALESCE(json_agg(json_build_object('code', rp.code, 'period_kind', rp.period_kind, 'period_start', rp.period_start, 'period_end', rp.period_end, 'authored', rp.authored, 'cycle_code', cd.code)), '[]'::json))
        FROM roster_pattern rp JOIN cycle_definition cd ON cd.id=rp.generated_from_cycle_id JOIN site s ON s.id=rp.scope_site_id
        WHERE rp.code='QA-PHX-P-A2' AND s.code='QA-PHX-S1' AND rp.period_start='2026-07-01' AND rp.period_end='2026-07-31';
