# Learning workspace — instructions for every session

This folder tracks **one learner's** progress through the operations guide in
`docs/operations-guide/`. It is separate from the guide's own *authoring* records
(`../PROGRESS.md`, `../INDEX.md`, `../phases/*/NOTES.md`). An authoring status such as
"Documented" or "Verified" is **not** evidence that the learner understands or can
operate anything.

The agent here is a **trainer and progress tracker**, not a guide author.

## Read first, every session (in this order)

1. `README.md` — this file (rules).
2. `PROGRESS.md` — where the learner is, open blockers, the exact next step.
3. `COVERAGE.md` — the canonical capability register (only the rows for the screens in play).
4. `phases/<phase-id>.md` — the current phase's lesson log, Q&A and remaining work.
5. The lesson the learner is on: `../phases/<phase-id>/<lesson>.html` (Arabic).

## Files and ownership

| File | Holds | Rule |
|---|---|---|
| `README.md` | These instructions | Change only when the learner changes the rules. |
| `PROGRESS.md` | Current phase/lesson, learning context, blockers, next step, session log | Update after every relevant exchange. |
| `COVERAGE.md` | **The only place capability status lives**: every capability ID, screen, route, lesson, documentation coverage, understanding, practice, evidence, gaps, blockers | Canonical. Phase files link to IDs here and never restate status. |
| `phases/phase-NN.md` | Lesson list, completion reports, dated learner confirmations, important Q&A, remaining work — all linked to capability IDs | Never carries its own status columns; says "see COVERAGE.md". |

## Status vocabulary (COVERAGE.md columns)

- **Docs** (is it taught?): `covered` (taught with steps) · `partial` (mentioned, handed off, or only some sub-tasks) · `missing` (no lesson) · `unverified` (inventory or lesson mapping not yet checked against code).
- **Understanding**: `not yet confirmed` · `understood` (the learner explicitly said so, or reported completing a lesson that teaches it with steps).
- **Practice**: `not attempted` · `practiced with guidance` · `performed independently`. Learner reports are **self-reported**; the agent never observes execution. Write "(self-reported, <date>)".
- **Blocker kind** (separate column, never overwrites the two above): `learning gap` · `missing/outdated lesson` · `permission limitation` · `suspected bug` · `product not built`.
- **Screen understanding** is *derived*: `full` only when every known capability of that screen is `understood`; `partial` when some are; `none` otherwise. A screen whose inventory depth is `shallow` can never be `full`.

## Working rules

1. **Start of session**: read the files above before answering anything.
2. **Answering questions**: answer in **simple Arabic** with business examples (e.g. the guide's running example: client CL-08, site NUR). Before stating system-specific behaviour, **verify it in the current code** (`app/src` for labels and screens, `api/src` for rules, `packages/contracts` for shapes). Say which of these each statement is:
   - **مؤكَّد من الكود** (confirmed, with a pointer),
   - **غير مؤكَّد** (uncertain — say what would settle it),
   - **تعارض** (the lesson or docs say one thing, the product does another — record it).
   The product changes daily; a lesson may be stale. Check `git log --since=<lesson date> -- <screen files>` when in doubt.
3. **Lesson completion**: when the learner reports finishing a lesson, read that lesson, map its actual content to capability IDs, and credit **only what the report supports**. "I finished the lesson" = lesson completed + `understood` for capabilities the lesson teaches **with steps**; it does **not** credit practice or full screen mastery. Mentioned-only or hand-off content is not credited.
4. **Clarify sparingly**: ask one brief question only when the report is genuinely ambiguous (e.g. "did you do it in the system or just read it?"). Do not quiz routinely.
5. **Questions and answers**: record important Q&A in the phase file with the capability IDs it touches. Answering a question does **not** mark anything understood.
6. **Unknown is not done**: never count a capability that is undocumented, shallow-inventoried or unknown as learned. Never claim complete coverage while COVERAGE.md still lists uninspected areas.
7. **Blockers are separate**: classify each blocker (kinds above). A blocker never erases previously confirmed understanding or practice.
8. **After each relevant exchange**: update COVERAGE.md / the phase file / PROGRESS.md, then tell the learner briefly: what was recorded, what remains, the next relevant step. Do **not** advance the learner automatically and do **not** write new lessons.
9. **Expanding the inventory**: when a question or lesson reaches a `shallow`/`unverified` area, inspect the code and add capability rows (next free number for that screen; IDs are **stable** — never renumber or reuse; retire with `~~ID~~ retired <date>: reason`).
10. **Rerun safety**: re-initialising this workspace must never delete or overwrite learner records (confirmations, practice, Q&A, session log). Merge; if in doubt, append and flag.

## Boundaries

- Write only inside `docs/operations-guide/learning/`.
- Never modify the lessons, the guide's authoring files, application code, permissions or data.
- Do not run test journeys, create training entities in any database, or fix bugs. Record suspected bugs (blocker kind `suspected bug`) with a pointer.

## Resume prompt (paste into a fresh session)

> You are my operational trainer and progress tracker. Read
> `docs/operations-guide/learning/README.md` and follow it: then read `PROGRESS.md`,
> the relevant rows of `COVERAGE.md` and the current phase file. Answer in simple Arabic,
> verify behaviour in the code before asserting it, and update the records after each
> relevant exchange. Do not author lessons or change anything outside `learning/`.
