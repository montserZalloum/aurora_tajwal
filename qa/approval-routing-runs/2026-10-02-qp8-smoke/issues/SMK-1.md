# SMK-1 — T-2 continues to label a completed approval as in progress

**Class:** product  
**Steps:** 4 and 8  
**Role:** Sheet Preparer viewing T-2; the internal project manager and client representative completed their owning approval stations.

**Status:** Fixed and verified on build `3a8e3ffc` (Delta 1, 2026-10-02).

## Fixed-build retest

- On 2026-08-05, the latest approval instance was cycle 2 with `state=completed`. T-2 as U-121 showed «اكتمل اعتماد الكشف», the completed ApprovalPath treatment «مكتمل», no in-path callout, and the locked status with all six hours inputs disabled.
- A fresh 2026-08-08 CEM-D03 cycle showed the in-path callout while waiting at the project-manager station, then completed through T-16 and C-1; T-2 showed the completed state afterward.
- Evidence: `screenshots/delta1-step4-step8-cycle2-completed-t2.png`, `screenshots/delta1-fresh-cycle-waiting-in-path-t2.png`, `screenshots/delta1-fresh-cycle-completed-t2.png`.
- Full retest summary: `REPORT.md`, section “Delta 1 — SMK-1 retest on 3a8e3ffc”.

## Reproduction

1. On 2026-08-05 for client C-01 / department CEM-D03, the Sheet Preparer signs and sends the sheet to the internal project-manager station.
2. The owning project manager approves in T-16; the external client representative approves at the final client station.
3. Read the approval instance and open the sheet in T-2 as the Sheet Preparer.

## Expected

The final required station completes the chain (attendance approval-routing plan rev 4, CR-4, `docs/plans/attendance-approval-routing-gap-analysis.md:69`). The completed approval path should be presented in T-2 as completed.

## Actual

The approval instance is `completed`, but the T-2 strip displays **«الكشف في مسار الاعتماد»** and says it was sent to an approval station. The screenshot does not present a completed state. The approval action itself succeeded. This reproduced after both cycle 1 and cycle 2.

## Evidence

- `screenshots/step4-completed-strip.png`
- `screenshots/step8-cycle2-complete-strip.png`
- Guarded QA database readback after the final client approval: `approval_instance.state=completed`, cycle 1; `daily_sheet.status=supervisor_signed`.

## Suspected code

- `app/src/pages/attendance/T02DailySheet.tsx:198` derives `sheetLocked` from `daily_sheet.status` (and does not consider `approval.state === 'completed'`).
- `app/src/pages/attendance/T02DailySheet.tsx:652` uses that lock to render the in-progress «الكشف في مسار الاعتماد» callout.
- `app/src/ui/ApprovalPath.tsx:102-145` renders station colors/current-waiting badges but has no explicit completed-state treatment when `currentStationId` is null.
