# GX-B2-N02 — T-2 locks a permitted typed cell when HR holds the returned sheet

**Classification:** product · **Severity:** Medium · **Case:** G-03 dual-access edit

**Expected:** PD-684 says T-2 grid locking follows the active returned-internal edit rule. A permitted internal returned holder may temporarily unlock their authorized cells; PD-654 still determines who may write. The QA composite HR holder has `attendance.attendance_record.manage` and an exact derived-department scope.

**Reproduction:** The linked client representative returned the current DERIVED July 7 sheet to HR (HTTP 200). The sheet read back as `returned` at `hr`. The composite HR account read the same day/site/department and had HR plus site-supervisor roles, T-2/T-6 manage permissions, and the configured entity-and-department scopes.

**Observed:** The D-02 cell exists, contains one `supervisor_typed` segment, and the grid API reports it as unlocked. The T-2 screen status is `مقفل`, its generic edit control is disabled, and the row has zero returned-segment editor controls. The expected T-2 write control is absent, so the repro did not submit an attendance write. Product source at `app/src/pages/attendance/T02DailySheet.tsx:248-251,939` sets the page lock for a returned sheet only when it is returned to the preparer; this blocks the authorized HR holder.

**Impact:** The dual-access HR holder cannot complete the requested returned-cell correction in T-2 and must switch to T-16. The separate T-16 path remains available: the current typed clocks stayed at 06:03–12:17 during this repro, and D-01’s raw event/pair counts and clock digests stayed unchanged. No product code changed.

**Evidence:** [sanitized result](scopeux-gx-b2-n02-full-trace.json), [masked T-2 screenshot](../screenshots/scopeux-gx-b2-n02-t2-locked-returned.png), [client return trace](../traces/scopeux-gx-b2-n02-client-return.zip), and [HR T-2 lock trace](../traces/scopeux-gx-b2-n02-hr-t2-lock.zip). The trace files contain the complete client-return and HR-holder UI sequences; their network/resource payloads, screenshots, fixture identifiers, long numeric identifiers, and credential patterns were removed or redacted before the traces were saved. The private identifier list was held in process memory and was not written to evidence.

**Oracle:** [PD-684](../../../../../../../docs/phases/DECISIONS.md#L952) and the active writer authorization decision PD-654.
