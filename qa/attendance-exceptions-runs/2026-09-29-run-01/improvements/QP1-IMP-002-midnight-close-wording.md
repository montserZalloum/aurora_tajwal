# QP1-IMP-002 — Align midnight choice close wording with A-19

The A-19 configured `midnight_ph_choice` queue SLA has `blocks_close=false` in this QA stack. Phase-4 spec §2.3 makes close blocking conditional on that queue SLA. PRD §5.4.3 says the choice occurs “before close” without stating the configuration condition. Clarify the PRD wording so operators do not infer an unconditional blocker.

This is a documentation observation, not an owner ruling. The predecision P-11 read could not resolve the June scope option and is UNVERIFIED; no close was attempted. Evidence: `data/QB06-midnight-inventory.json`, `screenshots/qb07-june-readiness-undecided.png`, A-19 read in `data/` from Lane A.
