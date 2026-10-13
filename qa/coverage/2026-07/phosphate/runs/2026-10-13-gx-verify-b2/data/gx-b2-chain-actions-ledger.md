# GX-B2 chain action ledger

This ledger records action coverage for G57, G30, and G25, plus adjacent A-9/A-10 action changes that were verified during the same QA work. It consolidates prior results; this documentation update did not rerun UI or database actions.

| Module | Actions and role in these cases | Verification already recorded | Limits |
|---|---|---|---|
| A-9 | `forkRuleSet` now accepts an optional exact row key when labels repeat. It is not called by the G57/G30/G25 case runner. | `a9-fork-id` passed as a local DOM smoke: a repeated-label row was selected by its explicit row key. | This was synthetic UI coverage, not a live rule-set mutation or a G57/G30/G25 step. |
| A-10 | Rule editor targeting accepts a flat AND group through `targeting.conditions`; generic named fields support the rule parameters. A-10 convention setup is separate from the G57/G30/G25 case runner. | `a10-targeting` passed live on the guarded qb2 clone: persisted site + attendance-type targeting, boolean and multiplier values, stable edit identity, and archive cleanup were read back. | The disposable draft rule was archived. The chain timing result does not depend on an A-10 action being called inside its runner. |
| A-14 | `forkWithChange` supports station order changes and intermediate-station removal with a required reason. `probeForkWithoutReason` checks disabled Save and the direct validation refusal. G57 exercised dated forks, optionality/order changes, audit actor/reason and before/after state. | The G57 journey passed live on qb2. The registered `gx-b2-chain-readback` smoke also passed live at 14:09 UTC, covering the reasonless refusal and read-only follow-up. | The focused token `a14-missing-reason` passed live after the final read-only recaptures: disabled Save, API422/reason field, unchanged chain digest. The old post-close screenshot is superseded; final cropped dialog image and JSON result are at `screenshots/a14-missing-reason-dialog.png` and `data/a14-missing-reason-smoke.json`. The station-removal variant was not exercised in this chain journey. |
| C-1/C-2 | G30 used `readClientSheets`, `approveSheet`, `assertCompletedInPlace`, and `readHistory`. The completion assertion verifies the already-selected department and same-document state, then returns the rendered row key for caller-side hashing. | G30 passed live on qb2: client approval returned HTTP 200, the completion rendered in the existing document without decision controls, and fresh daily/monthly reads matched the same hashed sheet key. `c1-completed-in-place` passed its local DOM smoke. Separately, the G29 live client-boundary probe observed HTTP 403; `c1-cross-client-scope` passed its local synthetic smoke. | The C1 smoke results are not substitutes for the live G30 or G29 witnesses. No G30 approval was rerun for this ledger update. |
| T-2 | G25 used `readDailySheetReadiness` and `signAndSend` with `allowEmpty: true`. The shared sheet selector supports the verified empty state while preserving its normal row wait by default. | Five July 2–6 readiness/sign timings passed live on the zero-contract, zero-attendance fixture: readiness had zero blockers and every sign/send returned HTTP 200. `t2-read-empty` passed its local DOM smoke. The live `gx-b2-chain-readback` follow-up also verified locked July 6 readiness. | The G25 zero-state description applies at its timing checkpoint before later D01/D02 setup. July 1 is omitted because its original timing was not retained. |

## Registered smoke tokens

| Token | Recorded mode and result |
|---|---|
| `a9-fork-id` | Local DOM smoke — PASS. |
| `a10-targeting` | Guarded live qb2 smoke — PASS; persisted readback and disposable-rule cleanup verified. |
| `gx-b2-chain-readback` | Guarded live qb2 smoke — PASS at 14:09 UTC. Read-only follow-up; its historical screenshot was post-close, so use the focused A-14 token for dialog-state evidence. |
| `a14-missing-reason` | PASS actual guarded main run: disabled Save, reason-validation422, unchanged current-chain digest, dialog-only screenshot and smoke JSON linked in the report. |
| `c1-completed-in-place` | Local DOM smoke — PASS; live G30 witness also PASS. |
| `c1-cross-client-scope` | Local synthetic smoke — PASS; separate live G29 witness returned HTTP 403. |
| `t2-read-empty` | Local DOM smoke — PASS; live G25 timing journey and locked-sheet readback also PASS. |

The relevant registered commands are `pnpm -C tools/e2e actions:smoke -- --only <token>`. `gx-b2-chain-readback` has an obsolete empty-contract fixture assumption after the later D01/D02 setup; do not rerun it on the current main fixture. The focused `a14-missing-reason` token is designed for the current Phosphate chain without that assumption.
