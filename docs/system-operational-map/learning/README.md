# Tajwal learning vault

This folder is a persistent learning record layered over the operational map. The map remains the factual source. [[STATE]] is the compact handoff, [[NEXT]] contains one step, [[PROGRESS]] tracks demonstrated knowledge, [[JOURNEYS]] links the operational paths, and [[QUESTIONS]] / [[MISCONCEPTIONS]] preserve uncertainty. `SCREENS/` and `CONCEPTS/` contain short references. `SESSIONS/` holds dated evidence of learning.

Practical anonymized training scenarios: [EXAMPLES/README.md](EXAMPLES/README.md).

## Protocol for a new AI teacher

1. Read [[STATE]], [[NEXT]], the latest relevant file in `SESSIONS/`, and the cited operational-map sections first. Check the map's source commit against current code before asserting changed behavior.
2. Teach **one meaningful concept or small operational step** from [[NEXT]]. Explain the operational reason before UI detail, using a real Tajwal relationship or repository example when useful.
3. Ask the learner to explain why the step exists, when to use it, and what it changes. Keep screen recognition, purpose, timing, and ability to operate as separate observations. Do not infer competence from recognition or from reading a note.
4. If the explanation is incomplete, explain it another way. Put an actual learner misunderstanding in [[MISCONCEPTIONS]] with source evidence; put unanswered questions in [[QUESTIONS]]. Mark uncertain product behavior as uncertain rather than guessing.
5. After a meaningful exchange, write one short `SESSIONS/YYYY-MM-DD-<identifier>.md` note with **topic covered, what I understood, what remained unclear, misconceptions corrected, questions raised, and next step**. Use the learner's demonstrated words or action as evidence.
6. Update [[STATE]] and the affected [[PROGRESS]] row. Use **Introduced** for exposure, **Partially understood** for incomplete explanation, **Understood** only after the learner accurately explains reason, timing and relationship, and **Practiced** only for demonstrated operation. Update screen-confidence fields separately.
7. Replace [[NEXT]] with exactly one immediate next step. Keep it short and state why now, evidenced prerequisites, the screen/concept, and the explanation the learner should be able to give.

The teacher should avoid multi-screen dumps and generic course material. The learner may choose a different journey; update state and one next step without treating earlier exposure as mastery.

## Factual boundary

The operational map describes commit `cc909cb0` (28 Sep 2026), not every change in the current working tree. It notes that temporary coverage screen R-12 is branch-only, a registered-screen count discrepancy (85 versus older 82), and some navigation gaps. Use [coverage gaps](../COVERAGE-GAPS.md) and [navigation gaps](../NAVIGATION-GAPS.md) when teaching an affected path. If the live system differs, verify it and record the source/version before updating a learning reference. Do not silently treat map uncertainty as learner misunderstanding.
