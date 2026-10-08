---
type: state
schema_version: 1
updated: 2026-10-03
evidence_revision: 65680925
cohort: phosphate-2026-07
client: شركة مناجم الفوسفات الأردنية
month: 2026-07
current_batch: 1
batch_members: [R44, R51, R65, R46]
current_step: J-29
current_screen: قسيمة الراتب
pending:
  kind: action
  step: J-26
  text: "J-29: payslip of فادي read and matches DB; owner decides which finding to chase next"
expected_checkpoint: "badge «مقبول» on the row; payable > 0 after reclassification"
next_action: "J-29 — owner chooses next: (a) SS enrolment of the 4 + ss_wage_bound, (b) advance-instalment finding, (c) park the 102 deduction (no UI)"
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

Batch 1 is in progress: J-01…J-25 done (client, people, contracts, punches, leave, rest-day acceptance, OT authorisation, queues cleared, July sheets signed). Days stay `captured` because no approval chain exists.

**Next single action:** J-26 — create the client approval chain in «سلاسل الاعتماد» (screen now supports it). Open: Q-12 (station roles), Q-04, Q-10, Q-11 for payroll.