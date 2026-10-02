---
type: state
schema_version: 1
updated: 2026-10-01
evidence_revision: 41d78378
cohort: phosphate-2026-07
client: شركة مناجم الفوسفات الأردنية
month: 2026-07
current_batch: 1
batch_members: [R44, R51, R65, R46]
current_step: J-26
current_screen: كشف الدوام اليومي
pending:
  kind: action
  step: J-26
  text: "T-2: Review queues: Q-12/Q-13: owner chose to create a client-level approval chain; screen has no create button — awaiting decision to create via API"
expected_checkpoint: "badge «مقبول» on the row; payable > 0 after reclassification"
next_action: "J-22 — Q-07 decision / J-23"
environment:
  db: tajwal_fresh
  app: http://localhost:5273
  api: http://localhost:3200
  start: ".data/fresh.sh start|status (never reseed / reset this DB)"
  last_observed: "2026-10-01: 0 clients, 0 people, 0 leave types; draft profile PHOSPHATE present; U-160 suspended"
links:
  protocol: "[[README]]"
  journey: "[[JOURNEY]]"
  entities: "[[ENTITIES]]"
  cases: "[[CASES]]"
  batch: "[[BATCH-1]]"
  questions: "[[QUESTIONS]]"
  corrections: "[[CORRECTIONS]]"
  log: "[[LOG]]"
---

# Current state

**Standing rule:** talk to the learner about people by name only (عبدالله دويليب, عصام الطحان, فادي الشعيبات, هاني الطراونه), never by R-code or employee number. See [[README]].
**Standing rule:** name screens by their Arabic title, never by code (A-17, T-2…).

Batch 1 is prepared: inventory, case matrix and oracle are generated and checked against the verified scripts. Nothing has been entered in `tajwal_fresh` yet.

**Next single action:** J-01 — create the client (prepared verbatim at the end of [[JOURNEY]]).

Practiced cases: none. Open questions that affect upcoming steps: Q-05 and Q-06 (before J-05/J-06), Q-03 (J-07).
