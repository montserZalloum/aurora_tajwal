# Scope and environment — GF QA lane A

- Date: 16 Oct 2026 (Asia/Amman)
- Worktree: `/Users/montaser/projects/corex-customers/tajwal-qa-work/wt-gf-qa-a`
- Branch: `qa/gf-verify-a`
- API/app ports: 3741 / 4941; both lane-owned processes were stopped and the ports are clear.
- QA database prefix: `tajwal_qa_gfva_`
- Run folder: `qa/coverage/gf-verify/runs/2026-10-16-qa-a/`

## Isolated databases

All writes and UI journeys targeted lane-prefixed QA clones. Source coverage snapshots were read-only. The lane-created databases remain available for orchestrator cleanup:

- `tajwal_qa_gfva_gold05_may`
- `tajwal_qa_gfva_gold05_may_before_G79`
- `tajwal_qa_gfva_gold05_may_after_G79`
- `tajwal_qa_gfva_gold05_may_after_g80`
- `tajwal_qa_gfva_g60_imported05`
- `tajwal_qa_gfva_g54_jpmc07`
- `tajwal_qa_gfva_jpmc07_jul`
- `tajwal_qa_gfva_gas05_may`
- `tajwal_qa_gfva_g64_gas05`
- `tajwal_qa_gfva_cemo07`
- `tajwal_qa_gfva_cemo07_jul`
- `tajwal_qa_gfva_maint05_open`
- `tajwal_qa_gfva_maint05_settled` (source remains open; name reflects intended test, not its state)
- `tajwal_qa_gfva_maint05_world2`
- `tajwal_qa_gfva_maint05_world3`
- `tajwal_qa_gfva_shut0405_approved`
- `tajwal_qa_gfva_shut0405_world`
- `tajwal_qa_gfva_g86_shutdown`
- `tajwal_qa_gfva_g82_comp05`

## Scope limits

- Retests covered G-79, G-80, G-60/G-58, G-54, G-64, G-82, G-84 annual and G-86.
- No sick-leave behavior was tested while another lane changes it.
- No live database, `tajwal_dev`, shared QA environment or other lane’s process was used.
- API and app processes started by this lane were stopped. Databases are intentionally retained for the orchestrator.
- No push or merge was performed.
