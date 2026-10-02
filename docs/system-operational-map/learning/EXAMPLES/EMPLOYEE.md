# Employee and employment arrangement

- Employee display name: أحمد النجار - Training
- Employee code: `TRAIN-EMP-001`
- National ID: `TRAIN-NID-0001`
- Phone: `+000-TRAIN-0001`
- Email: `ahmad.training@example.invalid`
- Badge/card: `TRAIN-BADGE-001`
- Devices: `TRAIN-DEV-001` and `TRAIN-DEV-002`
- Job: حداد; grade «أساسي» (`TRAIN-G1`).
- Employer/client context: assigned to Tajwal Training Co. at Training Operations Site, قسم العمليات التدريبية.
- Employment contract: `TRAIN-EC-001`, intended permanent («دائم»), shift-based, primary, eligible for overtime; effective 2026-06-01, open ended. The training lesson reports that the UI has no editable contract-type field, so “permanent” is the intended case type rather than a verified persisted field.
- Assignment: `TRAIN-ASSIGN-001` links the contract to `TRAIN-ROSTER-B1-2026-07` from 2026-07-01 for this lesson period.

The contract start date, shift-based arrangement, job and overtime eligibility follow the operational training case. The source journey describes the assignment starting July 1 without a recorded end; the lesson uses July as its display period. These identifiers and identity fields use the fixed training namespace. See [[E-1 - Employee register]], [[E-3 - Employment contracts]], [[E-4 - Badge mapping]], [[R-5 - Assignment timeline]], [[Employment Contract]], and [[Roster Assignment]].

Arabic UI route: **الموظفون والعقود ← ملفات الموظفين ← سجل الموظفين**; open **إدارة العقود** for **ربط وإدارة العقود المتعددة**, then **الروستر والمطلوب ← التخطيط والإسناد ← خط زمن الإسنادات**. Current screen titles and groups were checked in `app/src/nav/screens.ts`.
