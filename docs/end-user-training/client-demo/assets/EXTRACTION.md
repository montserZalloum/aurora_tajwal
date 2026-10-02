# Import asset provenance

## Upload file

Transaction_July_2026_E35_demo.xlsx is the exact one-employee BioTime XLSX used for the final T-5 preview. The rehearsal import was completed earlier with the same rows and identifier, before the employee header was pseudonymised.

## Source selection

- Source workbook: docs/files-sent-from-them/Transaction_July_2026.xlsx
- Worksheet: 20260804
- Export title/window: source rows 1–2; the export covers July 2026.
- Employee block header: source row 740; its column header is row 741.
- Punch rows: 742–771, 30 events in original order.
- BioTime identifier: 35
- Device serial and device name: BRMC225360022, Restaurant

The employee's actual source name is intentionally omitted here. The app and uploaded header use the clearly fictional alias سامي العمري (ديمو); the mapping back to source row 740 is kept outside the repository.

## Transformation

The extract contains one worksheet named 20260804, with the original title/window rows, the employee section header, original ten-column header, and all 30 punch rows. Only the employee-name text in source cell A740 (asset cell A3) was replaced with the fictional alias. A read-only comparison found this as the sole cell difference across the selected 34 × 10 block. The remaining header text, badge 35, position/department text, cell values, dates, times, punch states, device serial, device name, and row order were preserved. No event was removed, sorted, paired, or time-shifted; no badge or serial was remapped.

The workbook is 34 rows × 10 columns. This preserves the importer's one-sheet BioTime XLSX shape while excluding other employees' rows and personal data.

The XLSX reader extracts the badge from the section-header name field and carries the parsed name only as source evidence; person matching is by the raw_badge/biotime_id value. The parser also has a non-blocking diagnostic for a Work Code cell equal to the current header name. The final T-5 preview of this asset showed 30 valid rows and no parse errors; the employee name did not affect row matching or the preview counts.

## Integrity checks

- Source workbook SHA-256: 946d625e09729dcfe3cbf01dfeaae0f1a87934f4388a2ec731363f9f01b74e75
- Final upload asset SHA-256: 5e6c76f7738841d61771787a30e411c311ff60ecb9a641acd22da9ddb1fe0415
- Extract shape: 34 rows × 10 columns
- Punch rows: 30 total; 15 Check In; 15 Check Out
- Badge and serial: only 35 and BRMC225360022
- Final rehearsal preview (screenshot 35-t5-pseudonym-preview.png): 30 valid rows, 0 invalid rows, 0 parse errors; the preview was not confirmed as a second import

The source file includes punch events on 15 dates between 5 and 25 July. Other days in the employee block contain no punches. Those dates could be rest days, another device, or absences; this file alone cannot decide which.
