# Lane B reusable attendance actions

All modules are new files in `wt-e2elib/tools/e2e/actions/`; they import only `../index.js` and `./types.js`, accept business-key inputs, default to no evidence, and return structured outcomes. Scenario scripts in `RUN/scripts/qb-*.ts` call them. `pnpm exec tsc --noEmit` passed. No product build changes were made.

| Module | Functions and result | Exercised cases |
|---|---|---|
| t5.ts | `readImportList` batch rows; `uploadPreview` parse/validation; `confirmImport` batch/cleaning; `probeDuplicateRefusal` response; `readCleaningReport` counts; `downloadCleaningReport` download result; `inspectCleaningDownload` browser/network/blob/anchor diagnostic | T-5 batch 1/2, duplicate, cleaning, QB61 repro |
| t6.ts | `readPunchesForPersonDay` events/pairs/selectable IDs; `repairPair` write response | E04 T-6 read; repair correctly blocked because OUT unavailable |
| t7.ts | `listQueueByKind` rows/kinds; `openItem` detail; `resolveItem`, `deferItem`, `escalateItem`, `decideMidnightPh`, `attachAuthorisation` decision responses | midnight PH, orphan, E06 unpaired, over-20h, A-17 attach check |
| t8.ts | `createAdjustment` response and visible audit; `probeCeilingRefusal` response; `readAdjustments` fresh-session rows and limitation | E01 July 8 adjustment, cap and reload audit |
| t1.ts | `openPersonDay` grid day; `createManualEntry`, `correctManualEntry` write response; `readDayDetail` trace text; `acceptOutOfRosterViaDailySheet` T-2 positive decision | E02 July 29; June holiday acceptance; E03 July rest acceptance. `correctManualEntry` is a reusable unexercised correction path. |
| t4.ts | `readEmployeeMonth` day buckets/totals | June PH read |
| e4.ts | `mapUnknownBadge` mapping and auto-reprocess counts | E05 unknown badge |
| a17.ts | `createPersonDayAuthorization` grant ID, scope and distinct actors | E03 July 25 |

`acceptOutOfRosterViaDailySheet` is exposed from t1.ts because the shipped positive acceptance control is on T-2; the user-owned file list did not include t2.ts. A-17 offers one-step authorization with a selectable distinct requester, not separate request and approval screens.

## Suggested test IDs

The actions used robust selectors where IDs were absent. Add stable IDs for T-5 upload input, preview dialog and cleaning download control; T-6 person/date toolbar and pair choices; T-8 site/department/person/day fields and persisted audit list; E-4 unresolved sighting row/mapping controls; P-11 scope/period option. No new ID was required to execute this build.
