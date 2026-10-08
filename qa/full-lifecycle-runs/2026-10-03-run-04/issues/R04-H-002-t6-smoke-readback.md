# R04-H-002 — T-6 smoke read-back fields were null

- Class: harness
- Action outcome: PASS
- Read-back limitation: recovered with an independent post-read
- Product defect: no.

The T-6 smoke action returned HTTP 200 for adopt_device; its returned record contained the record ID and 40,440 device seconds. The smoke helper's extra SQL read-back fields (recordId, recordSource, deviceSeconds, payableSeconds) were null in data/action-smoke-t6-conflict-resolution.json.

The full T-6 post-read independently confirmed the conflict resolved, resolution adopt_device, device pair origin, attendance record ID 01M41J2XZGVXV7M8JK3VPH1ZZ6, source آلي, device seconds 40,440 and payable seconds 40,500 (data/t6-conflict-postread.json, sql/1791056081936-r04-t6-conflict-corrected-postread.txt). The business action passed; the smoke read-back query was incomplete.
