# Customer and commercial setup

## Client

- Display name: Tajwal Training Co.
- Code: `TRAIN-CLIENT-001`
- Service: staffing and attendance administration at one training operations site.
- Contact email: `training.client@example.invalid`

## Commercial contract

- Code: `TRAIN-CC-001`
- Training term: 2026-06-01 through 2026-12-31.
- Contract model: staffing service, monthly invoicing by approved attendance and agreed role rate.
- Price/rate: `TRAIN-RATE-001`, blacksmith grade «أساسي» (`TRAIN-G1`), JOD 7.5000 per billable hour; teaching value only.
- Approval contact: `client.approver@example.invalid`.

The source case establishes a client, role/site relationship and payroll roster; it does not establish this training client's legal details, commercial term or bill rate. These fields are synthesized teaching values. The commercial contract controls service and billing terms; it is not the employee's employment contract. See [[Commercial Contract]] and [[Billing Line]].

In the Arabic UI, use **الإدارة والإعدادات ← العملاء والمواقع ← العملاء والعقود التجارية** (`A-1 - العملاء والعقود التجارية`) for the client and contract, and **قوائم الأسعار** (`A-4`) for the rate. The screen titles and groups are checked against `app/src/nav/screens.ts`.

## Sites and dependencies

Training Operations Site (`TRAIN-SITE-001`) is effective from 2026-06-01 and belongs to this client. Its department is «قسم العمليات التدريبية» (`TRAIN-DEPT-001`), effective from the same date. The setup order is client → commercial contract and job/grade → site → department → applicable price list/rate. July 2026 is the example operating period. See [[A-1 - Clients & commercial contracts]] and [[Client and Site]].
