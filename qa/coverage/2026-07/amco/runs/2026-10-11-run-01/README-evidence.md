Large read-backs are compressed to keep the commit small: `sql.tar.gz` (1,456 read-only SQL outputs, formerly `sql/`),
`compare/comparison*.json.gz`, and the attempt-1 / r2 copies in `system/*.json.gz`. The final `system/{attendance,billing,payslips,invoice}.json`
stay uncompressed so `qa/coverage/tools/compare_hours.py` can be rerun. Traces (`*.zip`) and `auth/` are local only (.gitignore).
