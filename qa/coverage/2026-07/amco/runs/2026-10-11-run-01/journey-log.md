# AMCO Housekeeping July 2026 — journey log

| # | Business step | Owning actor | Result | Evidence / note |
|---:|---|---|---|---|
| 1 | Stack/API database guard | U-152 (Admin) | PASS | DB=tajwal_qa_amco_202607; runtime API sessions=3; API :3560; app :4733 |
| 2 | A-1 create AMCO client | U-152 (Admin) | PASS |  |
| 3 | A-1 create July 2026 commercial contract | U-152 (Admin) | PASS | No price list or end date was supplied by the workbook; left unset. |
| 4 | A-2 create AMCO Housekeeping site | U-152 (Admin) | PASS | Location left unset because the source gives none. |
| 5 | A-2 create department Expact Housekeeping | U-152 (Admin) | PASS | Opened-on date uses the coverage-period start; the workbook does not provide department opening dates. |
| 6 | A-2 create department Housekeeping | U-152 (Admin) | PASS | Opened-on date uses the coverage-period start; the workbook does not provide department opening dates. |
| 7 | A-2 create department SV | U-152 (Admin) | PASS | Opened-on date uses the coverage-period start; the workbook does not provide department opening dates. |
| 8 | A-2 create department housekeeping | U-152 (Admin) | PASS | Opened-on date uses the coverage-period start; the workbook does not provide department opening dates. |
| 9 | A-5 create job title Expact Housekeeping | U-152 (Admin) | PASS | No pay rates or billing price were entered. |
| 10 | A-5 create job title Housekeeping | U-152 (Admin) | PASS | No pay rates or billing price were entered. |
| 11 | A-5 create job title SV | U-152 (Admin) | PASS | No pay rates or billing price were entered. |
| 12 | A-5 create job title housekeeping | U-152 (Admin) | PASS | No pay rates or billing price were entered. |
| 13 | A-14 create client daily-sheet approval chain | U-152 (Admin) | PASS | Created before any daily sheet is signed; client representative identity/contact was not supplied. |
| 2026-10-11T13:24:51+03:00 – 2026-10-11T13:24:52+03:00 | U-152 | A-14 | openClientChain | openClientChain completed on A-14 | Action completed. | before: not captured<br>after: screenshots/amco-client-approval-chain.png<br>trace: not captured | PASS |
| 14 | A-14 read approval chain | U-152 (Admin) | PASS | versions=1; detail screenshot saved |
| 15 | A-13 grant site supervisor AMCO legal-entity scope | U-152 (Admin) | PASS |  |
| 16 | A-13 grant site supervisor AMCO site scope | U-152 (Admin) | PASS |  |
| 17 | A-13 grant site supervisor department scope Expact Housekeeping | U-152 (Admin) | PASS |  |
| 18 | A-13 grant site supervisor department scope Housekeeping | U-152 (Admin) | BLOCKED (harness) | HarnessError |
| 19 | Stack/API database guard | U-152 (Admin) | PASS | DB=tajwal_qa_amco_202607; runtime API sessions=3; API :3560; app :4733 |
| 20 | A-1 create AMCO client | U-152 (Admin) | PASS | existing checkpoint verified with read-only SQL |
| 21 | A-1 create July 2026 commercial contract | U-152 (Admin) | PASS | No price list or end date was supplied by the workbook; left unset.; existing checkpoint verified with read-only SQL |
| 22 | A-2 create AMCO Housekeeping site | U-152 (Admin) | PASS | Location left unset because the source gives none.; existing checkpoint verified with read-only SQL |
| 23 | A-2 create department Expact Housekeeping | U-152 (Admin) | PASS | Opened-on date uses the coverage-period start; the workbook does not provide department opening dates.; existing checkpoint verified with read-only SQL |
| 24 | A-2 create department Housekeeping | U-152 (Admin) | PASS | Opened-on date uses the coverage-period start; the workbook does not provide department opening dates.; existing checkpoint verified with read-only SQL |
| 25 | A-2 create department SV | U-152 (Admin) | PASS | Opened-on date uses the coverage-period start; the workbook does not provide department opening dates.; existing checkpoint verified with read-only SQL |
| 26 | A-2 create department housekeeping | U-152 (Admin) | PASS | Opened-on date uses the coverage-period start; the workbook does not provide department opening dates.; existing checkpoint verified with read-only SQL |
| 27 | A-5 create job title Expact Housekeeping | U-152 (Admin) | PASS | No pay rates or billing price were entered.; existing checkpoint verified with read-only SQL |
| 28 | A-5 create job title Housekeeping | U-152 (Admin) | PASS | No pay rates or billing price were entered.; existing checkpoint verified with read-only SQL |
| 29 | A-5 create job title SV | U-152 (Admin) | PASS | No pay rates or billing price were entered.; existing checkpoint verified with read-only SQL |
| 30 | A-5 create job title housekeeping | U-152 (Admin) | PASS | No pay rates or billing price were entered.; existing checkpoint verified with read-only SQL |
| 31 | A-14 create client daily-sheet approval chain | U-152 (Admin) | PASS | Created before any daily sheet is signed; client representative identity/contact was not supplied.; existing checkpoint verified with read-only SQL |
| 2026-10-11T13:28:11+03:00 – 2026-10-11T13:28:12+03:00 | U-152 | A-14 | openClientChain | openClientChain completed on A-14 | Action completed. | before: not captured<br>after: screenshots/amco-client-approval-chain.png<br>trace: not captured | PASS |
| 32 | A-14 read approval chain | U-152 (Admin) | PASS | versions=1; detail screenshot saved |
| 33 | A-13 grant site supervisor AMCO legal-entity scope | U-152 (Admin) | PASS | existing checkpoint verified with read-only SQL |
| 34 | A-13 grant site supervisor AMCO site scope | U-152 (Admin) | PASS | existing checkpoint verified with read-only SQL |
| 35 | A-13 grant site supervisor department scope Expact Housekeeping | U-152 (Admin) | PASS | existing checkpoint verified with read-only SQL |
| 36 | A-13 grant site supervisor department scope Housekeeping | U-152 (Admin) | BLOCKED (harness) | HarnessError |
| 37 | Stack/API database guard | U-152 (Admin) | PASS | DB=tajwal_qa_amco_202607; runtime API sessions=3; API :3560; app :4733 |
| 38 | A-1 create AMCO client | U-152 (Admin) | PASS | existing checkpoint verified with read-only SQL |
| 39 | A-1 create July 2026 commercial contract | U-152 (Admin) | PASS | No price list or end date was supplied by the workbook; left unset.; existing checkpoint verified with read-only SQL |
| 40 | A-2 create AMCO Housekeeping site | U-152 (Admin) | PASS | Location left unset because the source gives none.; existing checkpoint verified with read-only SQL |
| 41 | A-2 create department Expact Housekeeping | U-152 (Admin) | PASS | Opened-on date uses the coverage-period start; the workbook does not provide department opening dates.; existing checkpoint verified with read-only SQL |
| 42 | A-2 create department Housekeeping | U-152 (Admin) | PASS | Opened-on date uses the coverage-period start; the workbook does not provide department opening dates.; existing checkpoint verified with read-only SQL |
| 43 | A-2 create department SV | U-152 (Admin) | PASS | Opened-on date uses the coverage-period start; the workbook does not provide department opening dates.; existing checkpoint verified with read-only SQL |
| 44 | A-2 create department housekeeping | U-152 (Admin) | PASS | Opened-on date uses the coverage-period start; the workbook does not provide department opening dates.; existing checkpoint verified with read-only SQL |
| 45 | A-5 create job title Expact Housekeeping | U-152 (Admin) | PASS | No pay rates or billing price were entered.; existing checkpoint verified with read-only SQL |
| 46 | A-5 create job title Housekeeping | U-152 (Admin) | PASS | No pay rates or billing price were entered.; existing checkpoint verified with read-only SQL |
| 47 | A-5 create job title SV | U-152 (Admin) | PASS | No pay rates or billing price were entered.; existing checkpoint verified with read-only SQL |
| 48 | A-5 create job title housekeeping | U-152 (Admin) | PASS | No pay rates or billing price were entered.; existing checkpoint verified with read-only SQL |
| 49 | A-14 create client daily-sheet approval chain | U-152 (Admin) | PASS | Created before any daily sheet is signed; client representative identity/contact was not supplied.; existing checkpoint verified with read-only SQL |
| 2026-10-11T13:28:41+03:00 – 2026-10-11T13:28:42+03:00 | U-152 | A-14 | openClientChain | openClientChain completed on A-14 | Action completed. | before: not captured<br>after: screenshots/amco-client-approval-chain.png<br>trace: not captured | PASS |
| 50 | A-14 read approval chain | U-152 (Admin) | PASS | versions=1; detail screenshot saved |
| 51 | A-13 grant site supervisor AMCO legal-entity scope | U-152 (Admin) | PASS | existing checkpoint verified with read-only SQL |
| 52 | A-13 grant site supervisor AMCO site scope | U-152 (Admin) | PASS | existing checkpoint verified with read-only SQL |
| 53 | A-13 grant site supervisor department scope Expact Housekeeping | U-152 (Admin) | PASS | existing checkpoint verified with read-only SQL |
| 54 | A-13 grant site supervisor department scope Housekeeping | U-152 (Admin) | PASS |  |
| 55 | A-13 grant site supervisor department scope SV | U-152 (Admin) | PASS |  |
| 56 | A-13 grant site supervisor department scope housekeeping | U-152 (Admin) | PASS |  |
| 57 | A-13 grant HR AMCO legal-entity scope | U-152 (Admin) | PASS |  |
| 58 | A-13 grant HR AMCO site scope | U-152 (Admin) | PASS |  |
| 59 | A-13 grant HR department scope Expact Housekeeping | U-152 (Admin) | PASS |  |
| 60 | A-13 grant HR department scope Housekeeping | U-152 (Admin) | PASS |  |
| 61 | A-13 grant HR department scope SV | U-152 (Admin) | PASS |  |
| 62 | A-13 grant HR department scope housekeeping | U-152 (Admin) | PASS |  |
| 63 | Organization + chain SQL checkpoint | read-only SQL | PASS | 1 client, 1 commercial contract, 1 site, 4 departments, 4 job titles, 1 four-station chain, 2 scoped owning roles. |
| 64 | E-7 field registration + HR approval A01 | U-121 (field) → U-133 (HR) | PASS | hire-date WORKAROUND 2026-07-01 |
| 65 | E-7 field registration + HR approval A02 | U-121 (field) → U-133 (HR) | PASS | hire-date WORKAROUND 2026-07-01 |
| 66 | E-7 field registration + HR approval A03 | U-121 (field) → U-133 (HR) | PASS | hire-date WORKAROUND 2026-07-01 |
| 67 | E-7 field registration + HR approval A04 | U-121 (field) → U-133 (HR) | PASS | hire-date WORKAROUND 2026-07-01 |
| 68 | E-7 field registration + HR approval A05 | U-121 (field) → U-133 (HR) | PASS | hire-date WORKAROUND 2026-07-01 |
| 69 | E-7 field registration + HR approval A06 | U-121 (field) → U-133 (HR) | PASS | hire-date WORKAROUND 2026-07-01 |
| 70 | E-7 field registration + HR approval A07 | U-121 (field) → U-133 (HR) | PASS | hire-date WORKAROUND 2026-07-01 |
| 71 | E-7 field registration + HR approval A08 | U-121 (field) → U-133 (HR) | PASS | hire-date WORKAROUND 2026-07-01 |
| 72 | E-7 field registration + HR approval A09 | U-121 (field) → U-133 (HR) | PASS | hire-date WORKAROUND 2026-07-01 |
| 73 | E-7 field registration + HR approval A10 | U-121 (field) → U-133 (HR) | PASS | hire-date WORKAROUND 2026-07-01 |
| 74 | E-7 field registration + HR approval A11 | U-121 (field) → U-133 (HR) | PASS | hire-date WORKAROUND 2026-07-01 |
| 75 | E-7 field registration + HR approval A12 | U-121 (field) → U-133 (HR) | PASS | hire-date WORKAROUND 2026-07-01 |
| 76 | E-7 field registration + HR approval A13 | U-121 (field) → U-133 (HR) | PASS | hire-date WORKAROUND 2026-07-01 |
| 77 | E-7 field registration + HR approval A14 | U-121 (field) → U-133 (HR) | PASS | hire-date WORKAROUND 2026-07-01 |
| 78 | E-7 field registration + HR approval A15 | U-121 (field) → U-133 (HR) | PASS | hire-date WORKAROUND 2026-07-01 |
| 79 | E-7 field registration + HR approval A16 | U-121 (field) → U-133 (HR) | PASS | hire-date WORKAROUND 2026-07-01 |
| 80 | E-7 field registration + HR approval A17 | U-121 (field) → U-133 (HR) | PASS | hire-date WORKAROUND 2026-07-01 |
| 81 | E-7 field registration + HR approval A18 | U-121 (field) → U-133 (HR) | PASS | hire-date WORKAROUND 2026-07-01 |
| 82 | E-7 field registration + HR approval A19 | U-121 (field) → U-133 (HR) | PASS | hire-date WORKAROUND 2026-07-01 |
| 83 | E-7 field registration + HR approval A20 | U-121 (field) → U-133 (HR) | PASS | hire-date WORKAROUND 2026-07-01 |
| 84 | E-7 field registration + HR approval A21 | U-121 (field) → U-133 (HR) | PASS | hire-date WORKAROUND 2026-07-01 |
| 85 | E-7 field registration + HR approval A22 | U-121 (field) → U-133 (HR) | PASS | hire-date WORKAROUND 2026-07-01 |
| 86 | E-7 field registration + HR approval A23 | U-121 (field) → U-133 (HR) | PASS | hire-date WORKAROUND 2026-07-01 |
| 87 | E-7 field registration + HR approval A24 | U-121 (field) → U-133 (HR) | PASS | hire-date WORKAROUND 2026-07-01 |
| 88 | E-7 field registration + HR approval A25 | U-121 (field) → U-133 (HR) | PASS | hire-date WORKAROUND 2026-07-01 |
| 89 | E-7 field registration + HR approval A26 | U-121 (field) → U-133 (HR) | PASS | hire-date WORKAROUND 2026-07-01 |
| 90 | E-7 field registration + HR approval A27 | U-121 (field) → U-133 (HR) | PASS | hire-date WORKAROUND 2026-07-01 |
| 91 | E-7 field registration + HR approval A28 | U-121 (field) → U-133 (HR) | PASS | hire-date WORKAROUND 2026-07-01 |
| 92 | E-7 field registration + HR approval A29 | U-121 (field) → U-133 (HR) | PASS | hire-date WORKAROUND 2026-07-01 |
| 93 | E-7 field registration + HR approval A30 | U-121 (field) → U-133 (HR) | PASS | hire-date WORKAROUND 2026-07-01 |
| 94 | E-7 field registration + HR approval A31 | U-121 (field) → U-133 (HR) | PASS | hire-date WORKAROUND 2026-07-01 |
| 95 | E-7 field registration + HR approval A32 | U-121 (field) → U-133 (HR) | PASS | hire-date WORKAROUND 2026-07-01 |
| 96 | E-7 field registration + HR approval A33 | U-121 (field) → U-133 (HR) | PASS | hire-date WORKAROUND 2026-07-01 |
| 97 | E-7 field registration + HR approval A34 | U-121 (field) → U-133 (HR) | PASS | hire-date WORKAROUND 2026-07-01 |
| 98 | E-7 field registration + HR approval A35 | U-121 (field) → U-133 (HR) | PASS | hire-date WORKAROUND 2026-07-01 |
| 99 | E-7 field registration + HR approval A36 | U-121 (field) → U-133 (HR) | PASS | hire-date WORKAROUND 2026-07-01 |
| 100 | E-7 field registration + HR approval A37 | U-121 (field) → U-133 (HR) | PASS | hire-date WORKAROUND 2026-07-01 |
| 101 | E-7 field registration + HR approval A38 | U-121 (field) → U-133 (HR) | PASS | hire-date WORKAROUND 2026-07-01 |
| 102 | E-7 field registration + HR approval A39 | U-121 (field) → U-133 (HR) | PASS | hire-date WORKAROUND 2026-07-01 |
| 103 | E-7 field registration + HR approval A40 | U-121 (field) → U-133 (HR) | PASS | hire-date WORKAROUND 2026-07-01 |
| 104 | E-7 field registration + HR approval A41 | U-121 (field) → U-133 (HR) | PASS | hire-date WORKAROUND 2026-07-01 |
| 105 | E-7 field registration + HR approval A42 | U-121 (field) → U-133 (HR) | PASS | hire-date WORKAROUND 2026-07-01 |
| 106 | E-7 field registration + HR approval A43 | U-121 (field) → U-133 (HR) | PASS | hire-date WORKAROUND 2026-07-01 |
| 107 | E-7 field registration + HR approval A44 | U-121 (field) → U-133 (HR) | PASS | hire-date WORKAROUND 2026-07-01 |
| 108 | E-7 field registration + HR approval A45 | U-121 (field) → U-133 (HR) | PASS | hire-date WORKAROUND 2026-07-01 |
| 109 | E-7 field registration + HR approval A46 | U-121 (field) → U-133 (HR) | PASS | hire-date WORKAROUND 2026-07-01 |
| 110 | E-7 field registration + HR approval A47 | U-121 (field) → U-133 (HR) | PASS | hire-date WORKAROUND 2026-07-01 |
| 111 | E-7 field registration + HR approval A48 | U-121 (field) → U-133 (HR) | PASS | hire-date WORKAROUND 2026-07-01 |
| 112 | E-7 field registration + HR approval A49 | U-121 (field) → U-133 (HR) | PASS | hire-date WORKAROUND 2026-07-01 |
| 113 | E-7 field registration + HR approval A50 | U-121 (field) → U-133 (HR) | PASS | hire-date WORKAROUND 2026-07-01 |
| 2026-10-11T13:32:48+03:00 – 2026-10-11T13:32:50+03:00 | U-133 | E-7 | approveOnboarding | approveOnboarding completed on E-7 | Action completed. | before: not captured<br>after: screenshots/amco-people-field-registration-hr-approval-complete.png<br>trace: not captured | PASS |
| 114 | E-7 field registration + HR approval A51 | U-121 (field) → U-133 (HR) | PASS | hire-date WORKAROUND 2026-07-01 |
| 115 | People SQL checkpoint | read-only SQL | PASS | 51 source aliases approved; 0 employment contracts/pay rates created. |
| 2026-10-11T13:32:50+03:00 – 2026-10-11T13:33:05+03:00 | U-133 | E-3 | inspectCreateContractForm | inspectCreateContractForm completed | Harness failure (TIMEOUT). | before: not captured<br>after: screenshots/amco-e3-contract-form-requirements.png<br>trace: not captured | HARNESS-RETRY |
| 116 | Stack/API database guard | U-152 (Admin) | PASS | DB=tajwal_qa_amco_202607; runtime API sessions=3; API :3560; app :4733 |
| 117 | A-1 create AMCO client | U-152 (Admin) | PASS | existing checkpoint verified with read-only SQL |
| 118 | A-1 create July 2026 commercial contract | U-152 (Admin) | PASS | No price list or end date was supplied by the workbook; left unset.; existing checkpoint verified with read-only SQL |
| 119 | A-2 create AMCO Housekeeping site | U-152 (Admin) | PASS | Location left unset because the source gives none.; existing checkpoint verified with read-only SQL |
| 120 | A-2 create department Expact Housekeeping | U-152 (Admin) | PASS | Opened-on date uses the coverage-period start; the workbook does not provide department opening dates.; existing checkpoint verified with read-only SQL |
| 121 | A-2 create department Housekeeping | U-152 (Admin) | PASS | Opened-on date uses the coverage-period start; the workbook does not provide department opening dates.; existing checkpoint verified with read-only SQL |
| 122 | A-2 create department SV | U-152 (Admin) | PASS | Opened-on date uses the coverage-period start; the workbook does not provide department opening dates.; existing checkpoint verified with read-only SQL |
| 123 | A-2 create department housekeeping | U-152 (Admin) | PASS | Opened-on date uses the coverage-period start; the workbook does not provide department opening dates.; existing checkpoint verified with read-only SQL |
| 124 | A-5 create job title Expact Housekeeping | U-152 (Admin) | PASS | No pay rates or billing price were entered.; existing checkpoint verified with read-only SQL |
| 125 | A-5 create job title Housekeeping | U-152 (Admin) | PASS | No pay rates or billing price were entered.; existing checkpoint verified with read-only SQL |
| 126 | A-5 create job title SV | U-152 (Admin) | PASS | No pay rates or billing price were entered.; existing checkpoint verified with read-only SQL |
| 127 | A-5 create job title housekeeping | U-152 (Admin) | PASS | No pay rates or billing price were entered.; existing checkpoint verified with read-only SQL |
| 128 | A-14 create client daily-sheet approval chain | U-152 (Admin) | PASS | Created before any daily sheet is signed; client representative identity/contact was not supplied.; existing checkpoint verified with read-only SQL |
| 2026-10-11T13:37:21+03:00 – 2026-10-11T13:37:22+03:00 | U-152 | A-14 | openClientChain | openClientChain completed on A-14 | Action completed. | before: not captured<br>after: screenshots/amco-client-approval-chain.png<br>trace: not captured | PASS |
| 129 | A-14 read approval chain | U-152 (Admin) | PASS | versions=1; detail screenshot saved |
| 130 | A-13 grant site supervisor AMCO legal-entity scope | U-152 (Admin) | PASS | existing checkpoint verified with read-only SQL |
| 131 | A-13 grant site supervisor AMCO site scope | U-152 (Admin) | PASS | existing checkpoint verified with read-only SQL |
| 132 | A-13 grant site supervisor department scope Expact Housekeeping | U-152 (Admin) | PASS | existing checkpoint verified with read-only SQL |
| 133 | A-13 grant site supervisor department scope Housekeeping | U-152 (Admin) | PASS | existing checkpoint verified with read-only SQL |
| 134 | A-13 grant site supervisor department scope SV | U-152 (Admin) | PASS | existing checkpoint verified with read-only SQL |
| 135 | A-13 grant site supervisor department scope housekeeping | U-152 (Admin) | PASS | existing checkpoint verified with read-only SQL |
| 136 | A-13 grant HR AMCO legal-entity scope | U-152 (Admin) | PASS | existing checkpoint verified with read-only SQL |
| 137 | A-13 grant HR AMCO site scope | U-152 (Admin) | PASS | existing checkpoint verified with read-only SQL |
| 138 | A-13 grant HR department scope Expact Housekeeping | U-152 (Admin) | PASS | existing checkpoint verified with read-only SQL |
| 139 | A-13 grant HR department scope Housekeeping | U-152 (Admin) | PASS | existing checkpoint verified with read-only SQL |
| 140 | A-13 grant HR department scope SV | U-152 (Admin) | PASS | existing checkpoint verified with read-only SQL |
| 141 | A-13 grant HR department scope housekeeping | U-152 (Admin) | PASS | existing checkpoint verified with read-only SQL |
| 142 | Organization + chain SQL checkpoint | read-only SQL | PASS | 1 client, 1 commercial contract, 1 site, 4 departments, 4 job titles, 1 four-station chain, 2 scoped owning roles. |
| 143 | E-7 field registration + HR approval A01 | U-121 (field) → U-133 (HR) | PASS | existing approved AMCO UI checkpoint verified with read-only SQL |
| 144 | E-7 field registration + HR approval A02 | U-121 (field) → U-133 (HR) | PASS | existing approved AMCO UI checkpoint verified with read-only SQL |
| 145 | E-7 field registration + HR approval A03 | U-121 (field) → U-133 (HR) | PASS | existing approved AMCO UI checkpoint verified with read-only SQL |
| 146 | E-7 field registration + HR approval A04 | U-121 (field) → U-133 (HR) | PASS | existing approved AMCO UI checkpoint verified with read-only SQL |
| 147 | E-7 field registration + HR approval A05 | U-121 (field) → U-133 (HR) | PASS | existing approved AMCO UI checkpoint verified with read-only SQL |
| 148 | E-7 field registration + HR approval A06 | U-121 (field) → U-133 (HR) | PASS | existing approved AMCO UI checkpoint verified with read-only SQL |
| 149 | E-7 field registration + HR approval A07 | U-121 (field) → U-133 (HR) | PASS | existing approved AMCO UI checkpoint verified with read-only SQL |
| 150 | E-7 field registration + HR approval A08 | U-121 (field) → U-133 (HR) | PASS | existing approved AMCO UI checkpoint verified with read-only SQL |
| 151 | E-7 field registration + HR approval A09 | U-121 (field) → U-133 (HR) | PASS | existing approved AMCO UI checkpoint verified with read-only SQL |
| 152 | E-7 field registration + HR approval A10 | U-121 (field) → U-133 (HR) | PASS | existing approved AMCO UI checkpoint verified with read-only SQL |
| 153 | E-7 field registration + HR approval A11 | U-121 (field) → U-133 (HR) | PASS | existing approved AMCO UI checkpoint verified with read-only SQL |
| 154 | E-7 field registration + HR approval A12 | U-121 (field) → U-133 (HR) | PASS | existing approved AMCO UI checkpoint verified with read-only SQL |
| 155 | E-7 field registration + HR approval A13 | U-121 (field) → U-133 (HR) | PASS | existing approved AMCO UI checkpoint verified with read-only SQL |
| 156 | E-7 field registration + HR approval A14 | U-121 (field) → U-133 (HR) | PASS | existing approved AMCO UI checkpoint verified with read-only SQL |
| 157 | E-7 field registration + HR approval A15 | U-121 (field) → U-133 (HR) | PASS | existing approved AMCO UI checkpoint verified with read-only SQL |
| 158 | E-7 field registration + HR approval A16 | U-121 (field) → U-133 (HR) | PASS | existing approved AMCO UI checkpoint verified with read-only SQL |
| 159 | E-7 field registration + HR approval A17 | U-121 (field) → U-133 (HR) | PASS | existing approved AMCO UI checkpoint verified with read-only SQL |
| 160 | E-7 field registration + HR approval A18 | U-121 (field) → U-133 (HR) | PASS | existing approved AMCO UI checkpoint verified with read-only SQL |
| 161 | E-7 field registration + HR approval A19 | U-121 (field) → U-133 (HR) | PASS | existing approved AMCO UI checkpoint verified with read-only SQL |
| 162 | E-7 field registration + HR approval A20 | U-121 (field) → U-133 (HR) | PASS | existing approved AMCO UI checkpoint verified with read-only SQL |
| 163 | E-7 field registration + HR approval A21 | U-121 (field) → U-133 (HR) | PASS | existing approved AMCO UI checkpoint verified with read-only SQL |
| 164 | E-7 field registration + HR approval A22 | U-121 (field) → U-133 (HR) | PASS | existing approved AMCO UI checkpoint verified with read-only SQL |
| 165 | E-7 field registration + HR approval A23 | U-121 (field) → U-133 (HR) | PASS | existing approved AMCO UI checkpoint verified with read-only SQL |
| 166 | E-7 field registration + HR approval A24 | U-121 (field) → U-133 (HR) | PASS | existing approved AMCO UI checkpoint verified with read-only SQL |
| 167 | E-7 field registration + HR approval A25 | U-121 (field) → U-133 (HR) | PASS | existing approved AMCO UI checkpoint verified with read-only SQL |
| 168 | E-7 field registration + HR approval A26 | U-121 (field) → U-133 (HR) | PASS | existing approved AMCO UI checkpoint verified with read-only SQL |
| 169 | E-7 field registration + HR approval A27 | U-121 (field) → U-133 (HR) | PASS | existing approved AMCO UI checkpoint verified with read-only SQL |
| 170 | E-7 field registration + HR approval A28 | U-121 (field) → U-133 (HR) | PASS | existing approved AMCO UI checkpoint verified with read-only SQL |
| 171 | E-7 field registration + HR approval A29 | U-121 (field) → U-133 (HR) | PASS | existing approved AMCO UI checkpoint verified with read-only SQL |
| 172 | E-7 field registration + HR approval A30 | U-121 (field) → U-133 (HR) | PASS | existing approved AMCO UI checkpoint verified with read-only SQL |
| 173 | E-7 field registration + HR approval A31 | U-121 (field) → U-133 (HR) | PASS | existing approved AMCO UI checkpoint verified with read-only SQL |
| 174 | E-7 field registration + HR approval A32 | U-121 (field) → U-133 (HR) | PASS | existing approved AMCO UI checkpoint verified with read-only SQL |
| 175 | E-7 field registration + HR approval A33 | U-121 (field) → U-133 (HR) | PASS | existing approved AMCO UI checkpoint verified with read-only SQL |
| 176 | E-7 field registration + HR approval A34 | U-121 (field) → U-133 (HR) | PASS | existing approved AMCO UI checkpoint verified with read-only SQL |
| 177 | E-7 field registration + HR approval A35 | U-121 (field) → U-133 (HR) | PASS | existing approved AMCO UI checkpoint verified with read-only SQL |
| 178 | E-7 field registration + HR approval A36 | U-121 (field) → U-133 (HR) | PASS | existing approved AMCO UI checkpoint verified with read-only SQL |
| 179 | E-7 field registration + HR approval A37 | U-121 (field) → U-133 (HR) | PASS | existing approved AMCO UI checkpoint verified with read-only SQL |
| 180 | E-7 field registration + HR approval A38 | U-121 (field) → U-133 (HR) | PASS | existing approved AMCO UI checkpoint verified with read-only SQL |
| 181 | E-7 field registration + HR approval A39 | U-121 (field) → U-133 (HR) | PASS | existing approved AMCO UI checkpoint verified with read-only SQL |
| 182 | E-7 field registration + HR approval A40 | U-121 (field) → U-133 (HR) | PASS | existing approved AMCO UI checkpoint verified with read-only SQL |
| 183 | E-7 field registration + HR approval A41 | U-121 (field) → U-133 (HR) | PASS | existing approved AMCO UI checkpoint verified with read-only SQL |
| 184 | E-7 field registration + HR approval A42 | U-121 (field) → U-133 (HR) | PASS | existing approved AMCO UI checkpoint verified with read-only SQL |
| 185 | E-7 field registration + HR approval A43 | U-121 (field) → U-133 (HR) | PASS | existing approved AMCO UI checkpoint verified with read-only SQL |
| 186 | E-7 field registration + HR approval A44 | U-121 (field) → U-133 (HR) | PASS | existing approved AMCO UI checkpoint verified with read-only SQL |
| 187 | E-7 field registration + HR approval A45 | U-121 (field) → U-133 (HR) | PASS | existing approved AMCO UI checkpoint verified with read-only SQL |
| 188 | E-7 field registration + HR approval A46 | U-121 (field) → U-133 (HR) | PASS | existing approved AMCO UI checkpoint verified with read-only SQL |
| 189 | E-7 field registration + HR approval A47 | U-121 (field) → U-133 (HR) | PASS | existing approved AMCO UI checkpoint verified with read-only SQL |
| 190 | E-7 field registration + HR approval A48 | U-121 (field) → U-133 (HR) | PASS | existing approved AMCO UI checkpoint verified with read-only SQL |
| 191 | E-7 field registration + HR approval A49 | U-121 (field) → U-133 (HR) | PASS | existing approved AMCO UI checkpoint verified with read-only SQL |
| 192 | E-7 field registration + HR approval A50 | U-121 (field) → U-133 (HR) | PASS | existing approved AMCO UI checkpoint verified with read-only SQL |
| 193 | E-7 field registration + HR approval A51 | U-121 (field) → U-133 (HR) | PASS | existing approved AMCO UI checkpoint verified with read-only SQL |
| 194 | People SQL checkpoint | read-only SQL | PASS | 51 source aliases approved; 0 employment contracts/pay rates created. |
| 2026-10-11T13:37:25+03:00 – 2026-10-11T13:37:26+03:00 | U-133 | E-3 | inspectCreateContractForm | inspectCreateContractForm completed | Action completed. | before: not captured<br>after: screenshots/amco-e3-contract-form-requirements.png<br>trace: not captured | PASS |
| 195 | E-3 pay fields inspected without save | U-133 (HR) | PASS | Form requirements/options saved to data/e3-contract-requirements.json; SQL confirms no contract. |
| 2026-10-11T13:37:52+03:00 – 2026-10-11T13:37:53+03:00 | U-133 | E-3 | inspectCreateContractForm | inspectCreateContractForm completed | Action completed. | before: not captured<br>after: screenshots/e3-contract-form-requirements.png<br>trace: not captured | PASS |
| 2026-10-11T13:49:37+03:00 – 2026-10-11T13:49:38+03:00 | U-152 | A-1 | readClients | readClients completed on A-1 | Action completed. | before: not captured<br>after: screenshots/stage2-stack-ready-admin-clients.png<br>trace: not captured | PASS |
| 2026-10-11T13:49:52+03:00 – 2026-10-11T13:49:53+03:00 | U-152 | A-1 | readClients | readClients completed on A-1 | Action completed. | before: not captured<br>after: screenshots/stage2-stack-ready-admin-clients.png<br>trace: not captured | PASS |
| 2026-10-11T13:50:01+03:00 – 2026-10-11T13:50:02+03:00 | U-152 | A-1 | readClients | readClients completed on A-1 | Action completed. | before: not captured<br>after: screenshots/stage2-stack-ready-admin-clients.png<br>trace: not captured | PASS |
| 2026-10-11T13:58:44+03:00 – 2026-10-11T13:59:00+03:00 | U-152 | A-13 | grantScope | grantScope completed on A-13 | Harness failure (TIMEOUT). | before: not captured<br>after: screenshots/stage2-a17-admin-legal-entity-scope.png<br>trace: not captured | HARNESS-RETRY |
| 2026-10-11T14:00:03+03:00 – 2026-10-11T14:00:04+03:00 | U-152 | A-13 | grantScope | grantScope completed on A-13 | Action completed. | before: not captured<br>after: screenshots/stage2-a17-admin-legal-entity-scope.png<br>trace: not captured | PASS |
| 2026-10-11T14:01:50+03:00 – 2026-10-11T14:01:51+03:00 | U-133 | E-3 | createContract | createContract completed | Action completed. | before: not captured<br>after: screenshots/stage2-e3-contract-a01.png<br>trace: not captured | PASS |
| 2026-10-11T14:02:52+03:00 – 2026-10-11T14:02:53+03:00 | U-133 | E-3 | createContract | createContract completed | Action completed. | before: not captured<br>after: screenshots/stage2-e3-contract-a01.png<br>trace: not captured | PASS |
| 2026-10-11T14:06:16+03:00 – 2026-10-11T14:06:17+03:00 | U-152 | A-13 | grantScope | grantScope completed on A-13 | Action completed. | before: not captured<br>after: screenshots/stage2-roster-owner-scopes.png<br>trace: not captured | PASS |
| 2026-10-11T14:07:14+03:00 – 2026-10-11T14:07:15+03:00 | U-140 | R-5 | readAssignments | readAssignments completed on R-5 | Action completed. | before: not captured<br>after: screenshots/stage2-r5-roster-assignments.png<br>trace: not captured | PASS |
| 2026-10-11T14:07:55+03:00 – 2026-10-11T14:07:56+03:00 | U-140 | R-5 | readAssignments | readAssignments completed on R-5 | Action completed. | before: not captured<br>after: screenshots/stage2-r5-roster-assignments.png<br>trace: not captured | PASS |
| 2026-10-11T14:08:07+03:00 – 2026-10-11T14:08:07+03:00 | U-140 | R-5 | readAssignments | readAssignments completed on R-5 | Action completed. | before: not captured<br>after: screenshots/stage2-r5-roster-assignments.png<br>trace: not captured | PASS |
| 2026-10-11T14:10:23+03:00 – 2026-10-11T14:10:24+03:00 | U-140 | A-15 | createDevice | createDevice completed on A-15 | Action completed. | before: not captured<br>after: screenshots/stage2-a15-synthetic-device.png<br>trace: not captured | PASS |
| 2026-10-11T14:18:29+03:00 – 2026-10-11T14:18:30+03:00 | U-152 | A-13 | grantScope | grantScope completed on A-13 | Action completed. | before: not captured<br>after: screenshots/stage2-a17-admin-legal-entity-scope.png<br>trace: not captured | PASS |
| 2026-10-11T14:18:37+03:00 – 2026-10-11T14:18:38+03:00 | U-152 | A-13 | grantScope | grantScope completed on A-13 | Action completed. | before: not captured<br>after: screenshots/stage2-roster-owner-scopes.png<br>trace: not captured | PASS |
| 2026-10-11T14:18:43+03:00 – 2026-10-11T14:18:44+03:00 | U-133 | E-3 | createContract | createContract completed | Action completed. | before: not captured<br>after: screenshots/stage2-e3-contract-a01.png<br>trace: not captured | PASS |
| 2026-10-11T14:22:32+03:00 – 2026-10-11T14:22:32+03:00 | U-140 | R-5 | readAssignments | readAssignments completed on R-5 | Action completed. | before: not captured<br>after: screenshots/stage2-r5-roster-assignments.png<br>trace: not captured | PASS |
| 2026-10-11T14:22:52+03:00 – 2026-10-11T14:22:52+03:00 | U-140 | R-5 | readAssignments | readAssignments completed on R-5 | Action completed. | before: not captured<br>after: screenshots/stage2-r5-roster-assignments.png<br>trace: not captured | PASS |
| 2026-10-11T14:22:59+03:00 – 2026-10-11T14:23:00+03:00 | U-140 | A-15 | createDevice | createDevice completed on A-15 | Action completed. | before: not captured<br>after: screenshots/stage2-a15-synthetic-device.png<br>trace: not captured | PASS |
| 2026-10-11T14:28:14+03:00 – 2026-10-11T14:28:15+03:00 | U-152 | A-13 | grantScope | grantScope completed on A-13 | Action completed. | before: not captured<br>after: screenshots/stage2-a17-admin-legal-entity-scope.png<br>trace: not captured | PASS |
| 2026-10-11T14:28:22+03:00 – 2026-10-11T14:28:23+03:00 | U-152 | A-13 | grantScope | grantScope completed on A-13 | Action completed. | before: not captured<br>after: screenshots/stage2-roster-owner-scopes.png<br>trace: not captured | PASS |
| 2026-10-11T14:28:25+03:00 – 2026-10-11T14:28:27+03:00 | U-133 | E-3 | createContract | createContract completed | Action completed. | before: not captured<br>after: screenshots/stage2-e3-contract-a01.png<br>trace: not captured | PASS |
| 2026-10-11T14:30:19+03:00 – 2026-10-11T14:30:20+03:00 | U-140 | R-5 | readAssignments | readAssignments completed on R-5 | Action completed. | before: not captured<br>after: screenshots/stage2-r5-roster-assignments.png<br>trace: not captured | PASS |
| 2026-10-11T14:30:27+03:00 – 2026-10-11T14:30:28+03:00 | U-140 | A-15 | createDevice | createDevice completed on A-15 | Action completed. | before: not captured<br>after: screenshots/stage2-a15-synthetic-device.png<br>trace: not captured | PASS |
| 2026-10-11T14:42:20+03:00 – 2026-10-11T14:42:21+03:00 | U-152 | A-1 | readClients | readClients completed on A-1 | Action completed. | before: not captured<br>after: screenshots/stage2-stack-ready-admin-clients.png<br>trace: not captured | PASS |
| 2026-10-11T14:49:40+03:00 – 2026-10-11T14:49:41+03:00 | U-152 | A-18 | inviteClientRepresentative | inviteClientRepresentative completed on A-18 | Action completed. | before: not captured<br>after: screenshots/stage2-client-rep-invited.png<br>trace: not captured | PASS |
| 2026-10-11T14:49:41+03:00 – 2026-10-11T14:49:56+03:00 | unknown | A-13 invitation acceptance | acceptInvitation | invitation accepted through the public password form | Harness failure (TIMEOUT). | before: not captured<br>after: screenshots/stage2-client-rep-activated.png<br>trace: not captured | HARNESS-RETRY |
| 2026-10-11T14:50:26+03:00 – 2026-10-11T14:50:41+03:00 | U-152 | A-13 invitation acceptance | acceptInvitation | invitation accepted through the public password form | Harness failure (TIMEOUT). | before: not captured<br>after: screenshots/stage2-client-rep-activated.png<br>trace: not captured | HARNESS-RETRY |
| 2026-10-11T14:51:42+03:00 – 2026-10-11T14:51:43+03:00 | U-152 | A-13 invitation acceptance | acceptInvitation | invitation accepted through the public password form | Action completed. | before: not captured<br>after: screenshots/stage2-client-rep-activated.png<br>trace: not captured | PASS |
| 2026-10-11T14:58:11+03:00 – 2026-10-11T14:58:12+03:00 | U-152 | A-1 | readClients | readClients completed on A-1 | Action completed. | before: not captured<br>after: screenshots/stage2-stack-ready-admin-clients.png<br>trace: not captured | PASS |
| 2026-10-11T15:00:24+03:00 – 2026-10-11T15:00:25+03:00 | U-152 | A-21 | addReasonCode | addReasonCode completed on A-21 | Action completed. | before: not captured<br>after: screenshots/stage2-amco-a21-overtime-reason.png<br>trace: not captured | PASS |
| 2026-10-11T15:10:03+03:00 – 2026-10-11T15:10:04+03:00 | U-121 | T-2 | readDailySheet | readDailySheet completed on T-2 | Action completed. | before: not captured<br>after: screenshots/stage2-t2-department-code-smoke.png<br>trace: not captured | PASS |
| 2026-10-11T15:17:49+03:00 – 2026-10-11T15:17:50+03:00 | U-121 | T-2 | materialiseDailySheetFromT2 | materialiseDailySheetFromT2 completed on T-2 | Action completed. | before: not captured<br>after: screenshots/stage2-july-sheet-materialised.png<br>trace: not captured | PASS |
| 2026-10-11T15:17:50+03:00 – 2026-10-11T15:17:50+03:00 | U-121 | T-2 | readDailySheetReadiness | readDailySheetReadiness completed on T-2 | Action completed. | before: not captured<br>after: screenshots/stage2-july-sheet-readiness.png<br>trace: not captured | PASS |
| 2026-10-11T15:17:50+03:00 – 2026-10-11T15:17:52+03:00 | U-121 | T-2 | signAndSend | signAndSend completed on T-2 | Action completed. | before: not captured<br>after: screenshots/stage2-july-sheet-signed.png<br>trace: not captured | PASS |
| 2026-10-11T15:17:56+03:00 – 2026-10-11T15:17:57+03:00 | qa-amco-july-client-rep | C-1 | approveSheet | approveSheet completed on C-1 | Action completed. | before: not captured<br>after: screenshots/stage2-july-sheet-client-approved.png<br>trace: not captured | PASS |
| 2026-10-11T15:18:52+03:00 – 2026-10-11T15:18:53+03:00 | U-121 | T-2 | readDailySheetReadiness | readDailySheetReadiness completed on T-2 | Action completed. | before: not captured<br>after: screenshots/stage2-disabled-sv-sheet-readiness.png<br>trace: not captured | PASS |
| 2026-10-11T15:19:44+03:00 – 2026-10-11T15:19:45+03:00 | U-121 | T-2 | readDailySheet | readDailySheet completed on T-2 | Action completed. | before: not captured<br>after: screenshots/stage2-t2-department-code-smoke.png<br>trace: not captured | PASS |
| 2026-10-11T15:19:45+03:00 – 2026-10-11T15:19:46+03:00 | U-121 | T-2 | materialiseDailySheetFromT2 | materialiseDailySheetFromT2 completed on T-2 | Action completed. | before: not captured<br>after: screenshots/stage2-t2-materialise-readiness-smoke.png<br>trace: not captured | PASS |
| 2026-10-11T15:20:43+03:00 – 2026-10-11T15:20:44+03:00 | U-121 | T-2 | materialiseDailySheetFromT2 | materialiseDailySheetFromT2 completed on T-2 | Action completed. | before: not captured<br>after: screenshots/stage2-july-sheet-first-pending-materialised.png<br>trace: not captured | PASS |
| 2026-10-11T15:20:44+03:00 – 2026-10-11T15:20:45+03:00 | U-121 | T-2 | readDailySheetReadiness | readDailySheetReadiness completed on T-2 | Action completed. | before: not captured<br>after: screenshots/stage2-july-sheet-first-pending-readiness.png<br>trace: not captured | PASS |
| 2026-10-11T15:20:45+03:00 – 2026-10-11T15:20:47+03:00 | U-121 | T-2 | signAndSend | signAndSend completed on T-2 | Action completed. | before: not captured<br>after: screenshots/stage2-july-sheet-first-pending-signed.png<br>trace: not captured | PASS |
| 2026-10-11T15:20:51+03:00 – 2026-10-11T15:20:52+03:00 | qa-amco-july-client-rep | C-1 | approveSheet | approveSheet completed on C-1 | Action completed. | before: not captured<br>after: screenshots/stage2-july-sheet-first-pending-client-approved.png<br>trace: not captured | PASS |
| 2026-10-11T15:33:39+03:00 – 2026-10-11T15:33:40+03:00 | qa-amco-july-client-rep | C-1 | readClientSheets | readClientSheets completed on C-1 | Action completed. | before: not captured<br>after: screenshots/stage2-c1-pending-housekeeping-read.png<br>trace: not captured | PASS |
| 2026-10-11T15:34:15+03:00 – 2026-10-11T15:34:16+03:00 | qa-amco-july-client-rep | C-1 | readClientSheets | readClientSheets completed on C-1 | Action completed. | before: not captured<br>after: screenshots/stage2-c1-pending-housekeeping-read.png<br>trace: not captured | PASS |
| 2026-10-11T15:35:35+03:00 – 2026-10-11T15:35:37+03:00 | qa-amco-july-client-rep | C-1 | readClientSheets | readClientSheets completed on C-1 | Action completed. | before: not captured<br>after: screenshots/stage2-c1-pending-housekeeping-read.png<br>trace: not captured | PASS |
| 2026-10-11T15:36:05+03:00 – 2026-10-11T15:36:07+03:00 | qa-amco-july-client-rep | C-1 | approveSheet | approveSheet completed on C-1 | Action completed. | before: not captured<br>after: screenshots/stage2-july-sheet-first-pending-client-approved.png<br>trace: not captured | PASS |
| 2026-10-11T15:40:15+03:00 – 2026-10-11T15:40:16+03:00 | U-152 | A-1 | readClients | readClients completed on A-1 | Action completed. | before: not captured<br>after: screenshots/stage2-stack-ready-admin-clients.png<br>trace: not captured | PASS |
| 2026-10-11T15:56:23+03:00 – 2026-10-11T15:56:24+03:00 | U-104 | A-9 | forkRuleSet | forkRuleSet completed on A-9 | Harness failure (SELECTOR_NOT_FOUND). | before: not captured<br>after: screenshots/amco-a9-rule-set-fork.png<br>trace: not captured | HARNESS-RETRY |
| 2026-10-11T15:57:35+03:00 – 2026-10-11T15:57:36+03:00 | U-104 | A-9 | forkRuleSet | forkRuleSet completed on A-9 | Action completed. | before: not captured<br>after: screenshots/amco-a9-rule-set-fork.png<br>trace: not captured | PASS |
| 2026-10-11T15:57:52+03:00 – 2026-10-11T15:57:54+03:00 | U-104 | A-10 | createRule | createRule completed on A-10 | Action completed. | before: not captured<br>after: screenshots/amco-a10-object-array-smoke.png<br>trace: not captured | PASS |
| 2026-10-11T16:00:22+03:00 – 2026-10-11T16:00:24+03:00 | U-104 | A-10 | createRule | createRule completed on A-10 | Product response or visible error (API_NON_2XX). | before: not captured<br>after: screenshots/amco-a10-weekday-array-refusal.png<br>trace: not captured | FAIL |
| 2026-10-11T16:02:48+03:00 – 2026-10-11T16:02:50+03:00 | U-104 | A-10 | createRule | createRule completed on A-10 | Action completed. | before: not captured<br>after: screenshots/amco-a10-billing-ot-configured.png<br>trace: not captured | PASS |
| 2026-10-11T16:04:33+03:00 – 2026-10-11T16:04:34+03:00 | U-152 | A-4 | createPriceList | createPriceList completed on A-4 | Action completed. | before: not captured<br>after: screenshots/amco-a4-price-list-created.png<br>trace: not captured | PASS |
| 2026-10-11T16:04:34+03:00 – 2026-10-11T16:04:35+03:00 | U-152 | A-4 | setPriceListRates | setPriceListRates completed on A-4 | Action completed. | before: not captured<br>after: screenshots/amco-a4-six-class-rates.png<br>trace: not captured | PASS |
| 2026-10-11T16:04:35+03:00 – 2026-10-11T16:04:36+03:00 | U-152 | A-4 | activatePriceList | activatePriceList completed on A-4 | Action completed. | before: not captured<br>after: screenshots/amco-a4-price-list-active.png<br>trace: not captured | PASS |
| 2026-10-11T16:07:28+03:00 – 2026-10-11T16:07:29+03:00 | U-104 | A-9 | runCompleteness | runCompleteness completed on A-9 | Action completed. | before: not captured<br>after: screenshots/amco-a12-rule-completeness.png<br>trace: not captured | PASS |
| 2026-10-11T16:07:29+03:00 – 2026-10-11T16:07:30+03:00 | U-104 | A-9 | dryRun | dryRun completed on A-9 | Action completed. | before: not captured<br>after: screenshots/amco-a9-july-dry-run.png<br>trace: not captured | PASS |
| 2026-10-11T16:07:30+03:00 – 2026-10-11T16:07:45+03:00 | U-104 | A-9 | previewActivation | previewActivation completed on A-9 | Harness failure (TIMEOUT). | before: not captured<br>after: screenshots/amco-a9-activation-preview.png<br>trace: not captured | HARNESS-RETRY |
| 2026-10-11T16:09:13+03:00 – 2026-10-11T16:09:15+03:00 | U-104 | A-9 | runCompleteness | runCompleteness completed on A-9 | Action completed. | before: not captured<br>after: screenshots/amco-a12-rule-completeness.png<br>trace: not captured | PASS |
| 2026-10-11T16:09:15+03:00 – 2026-10-11T16:09:15+03:00 | U-104 | A-9 | dryRun | dryRun completed on A-9 | Action completed. | before: not captured<br>after: screenshots/amco-a9-july-dry-run.png<br>trace: not captured | PASS |
| 2026-10-11T16:09:16+03:00 – 2026-10-11T16:09:17+03:00 | U-140 | A-9 | previewActivation | previewActivation completed on A-9 | Action completed. | before: not captured<br>after: screenshots/amco-a9-activation-preview.png<br>trace: not captured | PASS |
| 2026-10-11T16:10:57+03:00 – 2026-10-11T16:10:58+03:00 | U-140 | A-9 | previewActivation | previewActivation completed on A-9 | Action completed. | before: not captured<br>after: screenshots/amco-a9-activation-preview-smoke.png<br>trace: not captured | PASS |
| 2026-10-11T16:11:06+03:00 – 2026-10-11T16:11:07+03:00 | U-104 | A-9 | runCompleteness | runCompleteness completed on A-9 | Action completed. | before: not captured<br>after: screenshots/amco-a12-rule-completeness.png<br>trace: not captured | PASS |
| 2026-10-11T16:11:07+03:00 – 2026-10-11T16:11:08+03:00 | U-104 | A-9 | dryRun | dryRun completed on A-9 | Action completed. | before: not captured<br>after: screenshots/amco-a9-july-dry-run.png<br>trace: not captured | PASS |
| 2026-10-11T16:11:09+03:00 – 2026-10-11T16:11:10+03:00 | U-140 | A-9 | previewActivation | previewActivation completed on A-9 | Action completed. | before: not captured<br>after: screenshots/amco-a9-activation-preview.png<br>trace: not captured | PASS |
| 2026-10-11T16:11:10+03:00 – 2026-10-11T16:11:10+03:00 | U-140 | A-9 | activateRuleSet | activateRuleSet completed on A-9 | Action completed. | before: not captured<br>after: screenshots/amco-a9-rule-set-activated.png<br>trace: not captured | PASS |
| 2026-10-11T16:20:11+03:00 – 2026-10-11T16:20:12+03:00 | U-152 | A-1 | readClients | readClients completed on A-1 | Action completed. | before: not captured<br>after: screenshots/stage2-stack-ready-admin-clients.png<br>trace: not captured | PASS |
| 2026-10-11T16:23:40+03:00 – 2026-10-11T16:23:56+03:00 | U-104 | P-2 | selectPeriod | selectPeriod completed on P-2 | Harness failure (TIMEOUT). | before: not captured<br>after: screenshots/amco-p2-july-department-scope.png<br>trace: not captured | HARNESS-RETRY |
| 2026-10-11T16:26:45+03:00 – 2026-10-11T16:26:46+03:00 | U-152 | A-13 | grantScope | grantScope completed on A-13 | Action completed. | before: not captured<br>after: screenshots/amco-a13-u104-payroll-site-scope.png<br>trace: not captured | PASS |
| 2026-10-11T16:26:58+03:00 – 2026-10-11T16:26:59+03:00 | U-104 | P-2 | selectPeriod | selectPeriod completed on P-2 | Action completed. | before: not captured<br>after: screenshots/amco-p2-july-department-scope.png<br>trace: not captured | PASS |
| 2026-10-11T16:27:50+03:00 – 2026-10-11T16:27:51+03:00 | U-104 | B-1 | runBilling | runBilling completed on B-1 | Action completed. | before: not captured<br>after: screenshots/amco-b1-july-billing-run.png<br>trace: not captured | PASS |
| 2026-10-11T16:39:44+03:00 – 2026-10-11T16:39:44+03:00 | U-104 | P-2 | runPayroll | runPayroll completed on P-2 | Product response or visible error (API_NON_2XX). | before: not captured<br>after: screenshots/amco-p2-july-amco-d-exp.png<br>trace: not captured | FAIL |
| 2026-10-11T16:48:30+03:00 – 2026-10-11T16:48:31+03:00 | U-152 | A-1 | readClients | readClients completed on A-1 | Action completed. | before: not captured<br>after: screenshots/stage2-stack-ready-admin-clients.png<br>trace: not captured | PASS |
| 2026-10-11T16:48:49+03:00 – 2026-10-11T16:48:49+03:00 | unknown | T-1 | Retry manual classification | department classification request queued for 2026-07 | Action completed. | before: not captured<br>after: screenshots/amco-t1-classification-manual-retry-smoke.png<br>trace: not captured | PASS |
| 2026-10-11T16:52:00+03:00 – 2026-10-11T16:52:01+03:00 | U-152 | A-1 | readClients | readClients completed on A-1 | Action completed. | before: not captured<br>after: screenshots/stage2-stack-ready-admin-clients.png<br>trace: not captured | PASS |

## Stage 2 attempt 1 business-step summary (preserved)

| Step | Business action | Owning actor | Result / class | Evidence |
|---:|---|---|---|---|
| 1 | Restart isolated stack; verify DB guard, live API DB, API/app ports | U-152 / read-only | PASS | `data/api-pool-database.json`, guard output, `data/*stack*` screenshot |
| 2 | Create 51 E-3 contracts under the approved convention | U-133 HR | PASS | `data/contracts.json`, `screenshots/stage2-e3-contract-a01.png` |
| 3 | Configure day/night shifts and assign 51 weekly roster patterns from July 1 | U-140 roster owner | PASS | `data/roster.json`, `screenshots/stage2-r5-roster-assignments.png` |
| 4 | Check July 2026 holiday calendar | read-only SQL | PASS — 0 holiday rows | `data/holiday-check-july-2026.json` |
| 5 | T-5 import 2-person format-check workbook | U-140 import owner | PASS — 114/114 accepted, 57 pairs | `data/import-2p-format-check.json` |
| 6 | T-5 import full synthetic workbook | U-140 import owner | PASS — 2,530 valid rows; 2,416 inserted plus 114 already present | `data/import-full.json`, `_snap_imported` |
| 7 | Map all synthetic device badges | U-133 HR | PASS — 51/51 mapped | `data/badge-mappings.json` |
| 8 | Review T-7 queue and resolve expected source-gap roster mismatches | U-140 project manager | PASS — 91 + 47 acknowledged; 138 UI operations; 0 open review items | `data/roster-mismatch-resolutions*.json`, `data/review-queues.json` |
| 9 | Authorise workbook OT through department-period path | U-121 requester → U-112 authoriser | PASS — 3 authorised scopes, 3,830 h ceiling total | `data/overtime-authorizations-current.json` |
| 10 | Accept every worked Friday through T-2 rest-day path | U-121 site supervisor | PASS — 177 rows / 177 UI operations; 0 unaccepted | `data/friday-rest-acceptances.json` |
| 11 | Submit/sign/approve July department sheets through client chain | U-121 → U-112 → U-133 → QA client representative | PASS — 87/87 completed | `data/daily-sheets-july-readback.json`, `_snap_sheets_approved` |
| 12 | Configure billing rules and convention price list | U-104 admin; U-152 price-list owner | PARTIAL — checkout/time rules and rates saved; `weekday_as_holiday` scalar rejected (product, HTTP 422) | A-10 refusal JSON; A-4 price-list JSON/screenshots |
| 13 | Run July B-1 once | U-104 billing operator | PASS with 0 candidates/0 lines (environment: work-package linkage missing) | `data/billing-run-sql-readback.json`, B-1 screenshot |
| 14 | Run July P-2 once | U-104 payroll operator | BLOCKED after one HTTP 409 (input sequencing: activation followed client-final approvals); no run created | P-2 screenshot and freshness SQL readback |
| 15 | Smoke T-1 manual retry and inspect remaining stale state | U-140 / read-only SQL | Action smoke PASS 1/1; product feedback finding because 0 records processed; stale state unchanged | `data/action-smoke-t1-classification-retry.json`, T-1 screenshots |
| 16 | Read back system attendance, payslips, billing; compare to both oracles | read-only SQL / compare tool | PASS — 1,581 alias-days; payslips explicitly `not_computed`; 11,067 comparison cells | `system/*.json`, `compare/comparison.*` |
| 17 | Snapshot reached compute checkpoint and stop owned stack | stack scripts | PASS — snapshot is the actual post-B-1 / P-2-refusal state; ports clear | `_snap_computed` manifest/readback |
| 2026-10-11T17:10:31+03:00 – 2026-10-11T17:10:32+03:00 | U-152 | A-1 | readClients | readClients completed on A-1 | Action completed. | before: not captured<br>after: screenshots/r2-stack-ready-admin-clients.png<br>trace: not captured | PASS |
| 2026-10-11T17:12:10+03:00 – 2026-10-11T17:12:11+03:00 | U-140 | A-3 | createWorkPackage | createWorkPackage completed on A-3 | Action completed. | before: not captured<br>after: screenshots/r2-a3-amco-work-package.png<br>trace: not captured | PASS |
| 2026-10-11T17:14:38+03:00 – 2026-10-11T17:14:39+03:00 | U-133 | E-3 | amendContract | amendContract completed | Product response or visible error (API_NON_2XX). | before: screenshots/r2-e3-work-package-first-day-refusal-before.png<br>after: screenshots/r2-e3-work-package-first-day-refusal-after.png<br>trace: traces/r2-e3-work-package-first-day-refusal.zip | FAIL |
| 2026-10-11T17:15:19+03:00 – 2026-10-11T17:15:19+03:00 | U-104 | A-11 | readProfiles | readProfiles completed on A-11 | Action completed. | before: not captured<br>after: screenshots/r2-a11-site-profile-catalogue.png<br>trace: not captured | PASS |
| 2026-10-11T17:18:33+03:00 – 2026-10-11T17:18:35+03:00 | U-133 | E-3 | amendContract | amendContract completed | Action completed. | before: not captured<br>after: screenshots/r2-e3-package-link-a02.png<br>trace: not captured | PASS |


### R2 package linkage

| Step | Action | Role | Result | Evidence |
|---|---|---|---|---|
| R2-01 | E-3 package link A01 from 2026-07-02 | U-133 HR | PASS | HTTP 201; rows attached via successor=29 |
| R2-02 | E-3 package link A02 from 2026-07-02 | U-133 HR | PASS | HTTP 201; rows attached via successor=26 |
| R2-03 | E-3 package link A03 from 2026-07-02 | U-133 HR | PASS | HTTP 201; rows attached via successor=30 |
| R2-04 | E-3 package link A04 from 2026-07-02 | U-133 HR | PASS | HTTP 201; rows attached via successor=26 |
| R2-05 | E-3 package link A05 from 2026-07-02 | U-133 HR | PASS | HTTP 201; rows attached via successor=30 |
| R2-06 | E-3 package link A06 from 2026-07-02 | U-133 HR | PASS | HTTP 201; rows attached via successor=30 |
| R2-07 | E-3 package link A07 from 2026-07-02 | U-133 HR | PASS | HTTP 201; rows attached via successor=27 |
| R2-08 | E-3 package link A08 from 2026-07-02 | U-133 HR | PASS | HTTP 201; rows attached via successor=5 |
| R2-09 | E-3 package link A09 from 2026-07-02 | U-133 HR | PASS | HTTP 201; rows attached via successor=27 |
| R2-10 | E-3 package link A10 from 2026-07-02 | U-133 HR | PASS | HTTP 201; rows attached via successor=25 |
| R2-11 | E-3 package link A11 from 2026-07-02 | U-133 HR | PASS | HTTP 201; rows attached via successor=22 |
| R2-12 | E-3 package link A12 from 2026-07-02 | U-133 HR | PASS | HTTP 201; rows attached via successor=18 |
| R2-13 | E-3 package link A13 from 2026-07-02 | U-133 HR | PASS | HTTP 201; rows attached via successor=16 |
| R2-14 | E-3 package link A14 from 2026-07-02 | U-133 HR | PASS | HTTP 201; rows attached via successor=30 |
| R2-15 | E-3 package link A15 from 2026-07-02 | U-133 HR | PASS | HTTP 201; rows attached via successor=6 |
| R2-16 | E-3 package link A16 from 2026-07-02 | U-133 HR | PASS | HTTP 201; rows attached via successor=14 |
| R2-17 | E-3 package link A17 from 2026-07-02 | U-133 HR | PASS | HTTP 201; rows attached via successor=30 |
| R2-18 | E-3 package link A18 from 2026-07-02 | U-133 HR | PASS | HTTP 201; rows attached via successor=17 |
| R2-19 | E-3 package link A19 from 2026-07-02 | U-133 HR | PASS | HTTP 201; rows attached via successor=29 |
| R2-20 | E-3 package link A20 from 2026-07-02 | U-133 HR | PASS | HTTP 201; rows attached via successor=25 |
| R2-21 | E-3 package link A21 from 2026-07-02 | U-133 HR | PASS | HTTP 201; rows attached via successor=19 |
| R2-22 | E-3 package link A22 from 2026-07-02 | U-133 HR | PASS | HTTP 201; rows attached via successor=30 |
| R2-23 | E-3 package link A23 from 2026-07-02 | U-133 HR | PASS | HTTP 201; rows attached via successor=23 |
| R2-24 | E-3 package link A24 from 2026-07-02 | U-133 HR | PASS | HTTP 201; rows attached via successor=30 |
| R2-25 | E-3 package link A25 from 2026-07-02 | U-133 HR | PASS | HTTP 201; rows attached via successor=19 |
| R2-26 | E-3 package link A26 from 2026-07-02 | U-133 HR | PASS | HTTP 201; rows attached via successor=5 |
| R2-27 | E-3 package link A27 from 2026-07-02 | U-133 HR | PASS | HTTP 201; rows attached via successor=30 |
| R2-28 | E-3 package link A28 from 2026-07-02 | U-133 HR | PASS | HTTP 201; rows attached via successor=14 |
| R2-29 | E-3 package link A29 from 2026-07-02 | U-133 HR | PASS | HTTP 201; rows attached via successor=8 |
| R2-30 | E-3 package link A30 from 2026-07-02 | U-133 HR | PASS | HTTP 201; rows attached via successor=30 |
| R2-31 | E-3 package link A31 from 2026-07-02 | U-133 HR | PASS | HTTP 201; rows attached via successor=30 |
| R2-32 | E-3 package link A32 from 2026-07-02 | U-133 HR | PASS | HTTP 201; rows attached via successor=29 |
| R2-33 | E-3 package link A33 from 2026-07-02 | U-133 HR | PASS | HTTP 201; rows attached via successor=29 |
| R2-34 | E-3 package link A34 from 2026-07-02 | U-133 HR | PASS | HTTP 201; rows attached via successor=23 |
| R2-35 | E-3 package link A35 from 2026-07-02 | U-133 HR | PASS | HTTP 201; rows attached via successor=30 |
| R2-36 | E-3 package link A36 from 2026-07-02 | U-133 HR | PASS | HTTP 201; rows attached via successor=24 |
| R2-37 | E-3 package link A37 from 2026-07-02 | U-133 HR | PASS | HTTP 201; rows attached via successor=30 |
| R2-38 | E-3 package link A38 from 2026-07-02 | U-133 HR | PASS | HTTP 201; rows attached via successor=29 |
| R2-39 | E-3 package link A39 from 2026-07-02 | U-133 HR | PASS | HTTP 201; rows attached via successor=30 |
| R2-40 | E-3 package link A40 from 2026-07-02 | U-133 HR | PASS | HTTP 201; rows attached via successor=23 |
| R2-41 | E-3 package link A41 from 2026-07-02 | U-133 HR | PASS | HTTP 201; rows attached via successor=29 |
| R2-42 | E-3 package link A42 from 2026-07-02 | U-133 HR | PASS | HTTP 201; rows attached via successor=30 |
| R2-43 | E-3 package link A43 from 2026-07-02 | U-133 HR | PASS | HTTP 201; rows attached via successor=29 |
| R2-44 | E-3 package link A44 from 2026-07-02 | U-133 HR | PASS | HTTP 201; rows attached via successor=28 |
| R2-45 | E-3 package link A45 from 2026-07-02 | U-133 HR | PASS | HTTP 201; rows attached via successor=30 |
| R2-46 | E-3 package link A46 from 2026-07-02 | U-133 HR | PASS | HTTP 201; rows attached via successor=29 |
| R2-47 | E-3 package link A47 from 2026-07-02 | U-133 HR | PASS | HTTP 201; rows attached via successor=30 |
| R2-48 | E-3 package link A48 from 2026-07-02 | U-133 HR | PASS | HTTP 201; rows attached via successor=29 |
| R2-49 | E-3 package link A49 from 2026-07-02 | U-133 HR | PASS | HTTP 201; rows attached via successor=14 |
| R2-50 | E-3 package link A50 from 2026-07-02 | U-133 HR | PASS | HTTP 201; rows attached via successor=2 |
| R2-51 | E-3 package link A51 from 2026-07-02 | U-133 HR | PASS | HTTP 201; rows attached via successor=26 |
| 2026-10-11T17:20:31+03:00 – 2026-10-11T17:20:46+03:00 | U-104 | A-11 | cloneProfile | cloneProfile completed on A-11 | Harness failure (TIMEOUT). | before: not captured<br>after: screenshots/r2-a11-clone-amco-profile.png<br>trace: not captured | HARNESS-RETRY |
| 2026-10-11T17:20:59+03:00 – 2026-10-11T17:21:15+03:00 | U-104 | A-11 | cloneProfile | cloneProfile completed on A-11 | Harness failure (TIMEOUT). | before: not captured<br>after: screenshots/r2-a11-clone-amco-profile.png<br>trace: not captured | HARNESS-RETRY |
| 2026-10-11T17:23:39+03:00 – 2026-10-11T17:23:39+03:00 | U-104 | A-11 | cloneProfile | cloneProfile completed on A-11 | Action completed. | before: not captured<br>after: screenshots/a11-clone-profile-smoke.png<br>trace: not captured | PASS |
| 2026-10-11T17:25:28+03:00 – 2026-10-11T17:25:29+03:00 | U-104 | A-10 | editRule | editRule completed on A-10 | Action completed. | before: not captured<br>after: screenshots/r2-a10-amco-profile-billing-ot.png<br>trace: not captured | PASS |
| 2026-10-11T17:25:29+03:00 – 2026-10-11T17:25:31+03:00 | U-104 | A-10 | editRule | editRule completed on A-10 | Product response or visible error (API_NON_2XX). | before: not captured<br>after: screenshots/r2-a10-weekday-as-holiday-ui-refusal.png<br>trace: not captured | FAIL |
| 2026-10-11T17:26:17+03:00 – 2026-10-11T17:26:18+03:00 | U-104 | A-11 | applyProfileToSite | applyProfileToSite completed on A-11 | Action completed. | before: not captured<br>after: screenshots/r2-a11-apply-amco-profile.png<br>trace: not captured | PASS |
| 2026-10-11T17:28:24+03:00 – 2026-10-11T17:28:25+03:00 | U-104 | A-9 | runCompleteness | runCompleteness completed on A-9 | Action completed. | before: not captured<br>after: screenshots/r2-a9-profile-completeness.png<br>trace: not captured | PASS |
| 2026-10-11T17:28:25+03:00 – 2026-10-11T17:28:26+03:00 | U-104 | A-9 | dryRun | dryRun completed on A-9 | Action completed. | before: not captured<br>after: screenshots/r2-a9-profile-dry-run.png<br>trace: not captured | PASS |
| 2026-10-11T17:28:27+03:00 – 2026-10-11T17:28:28+03:00 | U-140 | A-9 | previewActivation | previewActivation completed on A-9 | Action completed. | before: not captured<br>after: screenshots/r2-a9-activation-preview.png<br>trace: not captured | PASS |
| 2026-10-11T17:28:28+03:00 – 2026-10-11T17:28:28+03:00 | U-140 | A-9 | activateRuleSet | activateRuleSet completed on A-9 | Product response or visible error (API_NON_2XX). | before: not captured<br>after: screenshots/r2-a9-amco-profile-activated.png<br>trace: not captured | FAIL |
| 2026-10-11T17:29:50+03:00 – 2026-10-11T17:29:51+03:00 | U-104 | A-12 | acknowledgeWarning | acknowledgeWarning completed on A-12 | Harness failure (SELECTOR_NOT_FOUND). | before: not captured<br>after: screenshots/r2-a12-price-list-warning-acknowledged.png<br>trace: not captured | HARNESS-RETRY |
| 2026-10-11T17:31:50+03:00 – 2026-10-11T17:31:52+03:00 | U-152 | A-12 | acknowledgeWarning | acknowledgeWarning completed on A-12 | Action completed. | before: not captured<br>after: screenshots/r2-a12-price-list-warning-acknowledged.png<br>trace: not captured | PASS |
| 2026-10-11T17:31:53+03:00 – 2026-10-11T17:31:53+03:00 | U-140 | A-9 | previewActivation | previewActivation completed on A-9 | Action completed. | before: not captured<br>after: screenshots/r2-a9-activation-preview-after-ack.png<br>trace: not captured | PASS |
| 2026-10-11T17:31:53+03:00 – 2026-10-11T17:31:54+03:00 | U-140 | A-9 | activateRuleSet | activateRuleSet completed on A-9 | Action completed. | before: not captured<br>after: screenshots/r2-a9-amco-profile-activated.png<br>trace: not captured | PASS |
| 2026-10-11T17:33:36+03:00 – 2026-10-11T17:33:37+03:00 | U-152 | A-4 | createPriceList | createPriceList completed on A-4 | Action completed. | before: not captured<br>after: screenshots/r2-a4-price-list-created.png<br>trace: not captured | PASS |
| 2026-10-11T17:33:37+03:00 – 2026-10-11T17:33:38+03:00 | U-152 | A-4 | setPriceListRates | setPriceListRates completed on A-4 | Action completed. | before: not captured<br>after: screenshots/r2-a4-convention-rates.png<br>trace: not captured | PASS |
| 2026-10-11T17:33:38+03:00 – 2026-10-11T17:33:39+03:00 | U-152 | A-4 | activatePriceList | activatePriceList completed on A-4 | Action completed. | before: not captured<br>after: screenshots/r2-a4-price-list-active.png<br>trace: not captured | PASS |
| 2026-10-11T17:39:22+03:00 – 2026-10-11T17:39:23+03:00 | U-152 | A-21 | addReasonCode | addReasonCode completed on A-21 | Action completed. | before: not captured<br>after: screenshots/stage2-amco-a21-overtime-reason.png<br>trace: not captured | PASS |
| 2026-10-11T17:49:33+03:00 – 2026-10-11T17:49:34+03:00 | U-152 | A-18 | inviteClientRepresentative | inviteClientRepresentative completed on A-18 | Action completed. | before: not captured<br>after: screenshots/r2-client-rep-invited.png<br>trace: not captured | PASS |
| 2026-10-11T17:49:34+03:00 – 2026-10-11T17:49:34+03:00 | U-152 | A-13 invitation acceptance | acceptInvitation | invitation accepted through the public password form | Action completed. | before: not captured<br>after: screenshots/r2-client-rep-activated.png<br>trace: not captured | PASS |
| 2026-10-11T17:49:43+03:00 – 2026-10-11T17:49:45+03:00 | U-121 | T-2 | materialiseDailySheetFromT2 | materialiseDailySheetFromT2 completed on T-2 | Action completed. | before: not captured<br>after: screenshots/stage2-july-sheet-first-pending-materialised.png<br>trace: not captured | PASS |
| 2026-10-11T17:49:45+03:00 – 2026-10-11T17:49:46+03:00 | U-121 | T-2 | readDailySheetReadiness | readDailySheetReadiness completed on T-2 | Action completed. | before: not captured<br>after: screenshots/stage2-july-sheet-first-pending-readiness.png<br>trace: not captured | PASS |
| 2026-10-11T17:49:46+03:00 – 2026-10-11T17:49:47+03:00 | U-121 | T-2 | signAndSend | signAndSend completed on T-2 | Action completed. | before: not captured<br>after: screenshots/stage2-july-sheet-first-pending-signed.png<br>trace: not captured | PASS |
| 2026-10-11T17:49:51+03:00 – 2026-10-11T17:49:53+03:00 | qa-amco-july-client-rep | C-1 | approveSheet | approveSheet completed on C-1 | Action completed. | before: not captured<br>after: screenshots/stage2-july-sheet-first-pending-client-approved.png<br>trace: not captured | PASS |
| 2026-10-11T17:51:19+03:00 – 2026-10-11T17:51:19+03:00 | U-121 | T-2 | readDailySheetReadiness | readDailySheetReadiness completed on T-2 | Action completed. | before: not captured<br>after: screenshots/r2-t2-july02-expact-blocked.png<br>trace: not captured | PASS |
| 2026-10-11T17:53:43+03:00 – 2026-10-11T17:53:45+03:00 | U-121 | T-2 | materialiseDailySheetFromT2 | materialiseDailySheetFromT2 completed on T-2 | Action completed. | before: not captured<br>after: screenshots/stage2-july-sheet-first-pending-materialised.png<br>trace: not captured | PASS |
| 2026-10-11T17:53:45+03:00 – 2026-10-11T17:53:46+03:00 | U-121 | T-2 | readDailySheetReadiness | readDailySheetReadiness completed on T-2 | Action completed. | before: not captured<br>after: screenshots/stage2-july-sheet-first-pending-readiness.png<br>trace: not captured | PASS |
| 2026-10-11T17:53:46+03:00 – 2026-10-11T17:53:47+03:00 | U-121 | T-2 | signAndSend | signAndSend completed on T-2 | Action completed. | before: not captured<br>after: screenshots/stage2-july-sheet-first-pending-signed.png<br>trace: not captured | PASS |
| 2026-10-11T17:53:51+03:00 – 2026-10-11T17:53:53+03:00 | qa-amco-july-client-rep | C-1 | approveSheet | approveSheet completed on C-1 | Action completed. | before: not captured<br>after: screenshots/stage2-july-sheet-first-pending-client-approved.png<br>trace: not captured | PASS |
| 2026-10-11T18:07:18+03:00 – 2026-10-11T18:07:34+03:00 | U-104 | P-2 | runPayroll | runPayroll completed on P-2 | Harness failure (TIMEOUT). | before: not captured<br>after: screenshots/amco-p2-july-amco-d-exp.png<br>trace: not captured | HARNESS-RETRY |
| 2026-10-11T18:09:51+03:00 – 2026-10-11T18:09:52+03:00 | U-152 | A-1 | readClients | readClients completed on A-1 | Action completed. | before: not captured<br>after: screenshots/r2-stack-ready-admin-clients.png<br>trace: not captured | PASS |
| 2026-10-11T18:11:05+03:00 – 2026-10-11T18:11:21+03:00 | U-104 | P-2 | selectPeriod | selectPeriod completed on P-2 | Harness failure (TIMEOUT). | before: not captured<br>after: screenshots/amco-p2-july-period-inspection-r2.png<br>trace: not captured | HARNESS-RETRY |
| 2026-10-11T18:11:57+03:00 – 2026-10-11T18:11:58+03:00 | U-152 | A-13 | grantScope | grantScope completed on A-13 | Action completed. | before: not captured<br>after: screenshots/amco-r2-a13-u104-site-scope.png<br>trace: not captured | PASS |
| 2026-10-11T18:12:03+03:00 – 2026-10-11T18:12:04+03:00 | U-104 | P-2 | selectPeriod | selectPeriod completed on P-2 | Action completed. | before: not captured<br>after: screenshots/amco-p2-july-period-inspection-r2.png<br>trace: not captured | PASS |
| 2026-10-11T18:12:24+03:00 – 2026-10-11T18:12:26+03:00 | U-104 | P-2 | runPayroll | runPayroll completed on P-2 | Action completed. | before: not captured<br>after: screenshots/amco-p2-july-amco-d-exp.png<br>trace: not captured | PASS |
| 2026-10-11T18:12:26+03:00 – 2026-10-11T18:12:28+03:00 | U-104 | P-2 | runPayroll | runPayroll completed on P-2 | Action completed. | before: not captured<br>after: screenshots/amco-p2-july-amco-d-hk.png<br>trace: not captured | PASS |
| 2026-10-11T18:12:28+03:00 – 2026-10-11T18:12:29+03:00 | U-104 | P-2 | runPayroll | runPayroll completed on P-2 | Action completed. | before: not captured<br>after: screenshots/amco-p2-july-amco-d-sv.png<br>trace: not captured | PASS |
| 2026-10-11T18:14:14+03:00 – 2026-10-11T18:14:15+03:00 | U-104 | P-2 | readRuns | readRuns completed on P-2 | Action completed. | before: not captured<br>after: screenshots/amco-p2-july-runs-readback-r2.png<br>trace: not captured | PASS |
| 2026-10-11T18:14:56+03:00 – 2026-10-11T18:15:03+03:00 | U-104 | B-1 | runBilling | runBilling completed on B-1 | Action completed. | before: not captured<br>after: screenshots/amco-b1-july-billing-run.png<br>trace: not captured | PASS |


### R2 compute and final readback summary

| Step | Business action | Owning actor | Result / class | Evidence |
|---:|---|---|---|---|
| 18 | Verify A-9 reprocessing completed before sheets | U-140 / read-only SQL | PASS — 1,265 fresh, 0 stale before sheets | `data/classification-state-r2-before-sheets.json` |
| 19 | Resolve T-7 OT queues and authorize workbook overtime | U-140; U-121 → U-112 | PASS for July — 3 A-17 authorisations / 6 UI actions; 981 queue rows auto-cleared; 942 stale predecessor rows cleared by same-role API WORKAROUND (1 sample + 941 batch) | `data/overtime-authorizations-current.json`, `data/workaround-r2-stale-ot-sample.json`, `data/workaround-r2-stale-ot-queues.json` |
| 20 | Accept every Friday rest-day record | U-121 | PASS — 177 records / 177 UI operations | `data/friday-rest-acceptances.json` |
| 21 | Acknowledge July roster-mismatch queues | U-140 | PASS — 91 + 47 = 138 UI operations | `data/roster-mismatch-resolutions-r2.json`, `data/roster-mismatch-resolutions-after-sheets.json` |
| 22 | Complete all July sheets through client chain | U-121 → U-112 → U-133 → client representative | PASS — 87 sheets / 348 submit-and-approval actions; classifications remain 1,265 fresh / 0 stale | `data/daily-sheets-july-readback.json`, `data/classification-state-r2-post-sheets.json` |
| 23 | Run payroll once for each July department period | U-104 | PASS to run; all 3 halted on tax_brackets_empty (input), no refusal and no rerun | `data/payroll-run-ui-results.json`, `data/p2-outcome-readback-r2.json` |
| 24 | Run billing once | U-104 | PASS — B-1 complete, 1,223 candidates, 2,165 lines; 42 July 1 rows outside package scope (input) | `data/billing-run-ui-result.json`, `system/billing.json` |
| 25 | Read system outputs and compare to workbook / written rule | Read-only SQL / `compare_hours.py` | PASS — 9,486 rows, blank adjudication class; 177 payroll Friday differences verified via SQL | `system/*.json`, `compare/comparison.json`, `compare/comparison.md` |
| 26 | Snapshot computed state and stop stack | Stack scripts | PASS — r2 snapshot created; ports 3560/4733 clear. Snapshot contains 51 newly open September roster-mismatch items (uncertain/out of July scope), left untouched. | `snapshots/tajwal_qa_amco_202607_r2_snap_computed.json`, `.readback.json`, `data/final-open-queue-snapshot-readback.json` |
| 2026-10-11T18:47:21+03:00 – 2026-10-11T18:47:21+03:00 | U-152 | A-1 | readClients | readClients completed on A-1 | Action completed. | before: not captured<br>after: screenshots/r2b-stack-ready-admin-clients.png<br>trace: not captured | PASS |
| 2026-10-11T18:48:17+03:00 – 2026-10-11T18:48:18+03:00 | U-133 | E-3 | inspectFirstDayCorrectionMode | inspectFirstDayCorrectionMode completed | Harness failure (AUTOMATION). | before: not captured<br>after: screenshots/e3-first-day-correction-package-controls.png<br>trace: not captured | BLOCKED |
| 2026-10-11T18:48:37+03:00 – 2026-10-11T18:48:38+03:00 | U-133 | E-3 | inspectFirstDayCorrectionMode | inspectFirstDayCorrectionMode completed | Action completed. | before: not captured<br>after: screenshots/e3-first-day-correction-package-controls.png<br>trace: not captured | PASS |
| 2026-10-11T18:49:32+03:00 – 2026-10-11T18:49:33+03:00 | U-133 | E-3 | inspectFirstDayCorrectionMode | inspectFirstDayCorrectionMode completed | Action completed. | before: not captured<br>after: screenshots/e3-first-day-correction-package-controls.png<br>trace: not captured | PASS |
| 2026-10-11T18:49:33+03:00 – 2026-10-11T18:49:34+03:00 | U-133 | E-3 | amendContract | amendContract completed | Harness failure (CONFIGURATION). | before: not captured<br>after: screenshots/e3-first-day-package-amend-refusal.png<br>trace: not captured | BLOCKED |
| 2026-10-11T18:52:18+03:00 – 2026-10-11T18:52:18+03:00 | U-104 | P-2 | readRuns | readRuns completed on P-2 | Action completed. | before: not captured<br>after: screenshots/r2b-p2-halted-readback.png<br>trace: not captured | PASS |
| 2026-10-11T18:53:52+03:00 – 2026-10-11T18:53:52+03:00 | U-104 | P-2 | readRuns | readRuns completed on P-2 | Action completed. | before: not captured<br>after: screenshots/r2b-p2-recompute-final-readback.png<br>trace: not captured | PASS |
| 2026-10-11T18:56:48+03:00 – 2026-10-11T18:56:49+03:00 | U-104 | P-4 | readPayslip | readPayslip completed on P-4 | Action completed. | before: not captured<br>after: screenshots/r2b-p4-payslip-a01-ui-readback.png<br>trace: not captured | PASS |
| 2026-10-11T18:59:40+03:00 – 2026-10-11T18:59:42+03:00 | U-104 | B-2 | previewInvoice | previewInvoice completed on B-2 | Action completed. | before: not captured<br>after: screenshots/amco-b2-july-invoice-preview-r2b.png<br>trace: not captured | PASS |
| 2026-10-11T19:05:02+03:00 – 2026-10-11T19:05:04+03:00 | U-104 | B-2 | issueInvoice | issueInvoice completed on B-2 | Harness failure (CONFIGURATION). | before: not captured<br>after: screenshots/amco-b2-july-invoice-issued-r2b.png<br>trace: not captured | BLOCKED |
| 2026-10-11T19:05:43+03:00 – 2026-10-11T19:05:44+03:00 | U-140 | B-2 | issueInvoice | issueInvoice completed on B-2 | Action completed. | before: not captured<br>after: screenshots/amco-b2-july-invoice-issued-r2b.png<br>trace: not captured | PASS |

### Delta 3 readback and closure steps

| Step | Action | Actor/source | Result and class | Evidence |
|---:|---|---|---|---|
| 27 | Clone `_r2b` from computed snapshot and inventory existing state | Stack helper / read-only SQL | PASS — 51 people, 102 contracts, 1,265 pairs/classifications, 42 July 1 package gaps, existing queues/authorisations/sheets/B-1/P-2 state captured | `data/r2b-clone-inventory.json`; `data/roster.json`; `data/badge-mappings.json`; `data/friday-rest-acceptances.json`; `data/overtime-authorizations-current.json` |
| 28 | Inspect E-3 first-day correction and attempt package amendment on one contract | U-133 HR / E-3 | Expected limitation confirmed — correction checkbox and rate field available; package and grade controls absent. No save. Class: harness/input; stop package item, no B-1 rerun. | `data/e3-first-day-correction-package-smoke.json`; `screenshots/e3-first-day-correction-package-controls.png` |
| 29 | Read active tax rule and P-2 halted baseline | Read-only SQL / P-2 UI | PASS — active tax rules say `applies=true`; 0 July brackets; 3 earlier runs halted and 102 slips preserved. | `data/tax-configuration-r2b.json`; `system/payslips-halted.json`; `screenshots/r2b-p2-halted-readback.png` |
| 30 | Apply Jordan-2026 seed workaround on r2b | Repository P5 `loadTaxBrackets()` | WORKAROUND — six unconfirmed seed brackets plus taxable-base definition; exact inserted data retained, no hand-entered values. | `data/workaround-tax-brackets.json` |
| 31 | Recompute July payroll through P-2 | U-104 Payroll Accountant | PASS — three department runs completed once; 102 slips / 489 lines. | `data/payroll-recompute-r2b.json`; `screenshots/r2b-p2-recompute-final-readback.png` |
| 32 | Read all payslips and compare hour line codes | U-104 P-4 UI / read-only SQL | PASS — 51/51 alias UI reads; Fridays pay as 1,759 h holiday_work at ×1.5; rest_day_work is 0. | `data/payslip-ui-readback-r2b.json`; `system/payslips.json`; `system/payslips-halted.json` |
| 33 | Preview July AMCO invoice through B-2 | U-104 Billing | PASS — 0 blockers, 2,165 source lines; per-class totals read back. | `data/invoice-preview-r2b.json`; `screenshots/amco-b2-july-invoice-preview-r2b.png` |
| 34 | Probe invoice issue permission with U-104 | U-104 Billing | Environment/role refusal — issue control disabled; no draft or invoice created. | `data/invoice-issue-r2b.json`; `screenshots/amco-b2-july-invoice-issued-r2b.png` |
| 35 | Create and issue invoice through B-2 as owning role | U-140 Project Manager | PASS — invoice `INV-2026-0001`; the UI creates draft then issues on the same confirmation; no extra client legal/tax fields were required. | `data/invoice-issue-r2b.json`; `screenshots/amco-b2-july-invoice-issued-r2b.png` |
| 36 | Read issued invoice and billing lines through SQL | Read-only SQL | PASS — status issued, 8 aggregate invoice lines / 2,165 source lines; quantities agree with preview. | `system/invoice.json`; `sql/1791734765408-amco-r2b-issued-invoice-readback.txt` |
| 37 | Refresh final attendance/payroll/billing readbacks after invoice issue | Read-only SQL | PASS — 1,265 classifications remain fresh; billing lines show invoiced; no computation rerun. | `system/attendance.json`; `system/payslips.json`; `system/billing.json` |
| 38 | Rerun shared comparison with payslip-line and invoice totals | `compare_hours.py` | PASS — 9,486 per-day cells plus per-alias payslip lines and three invoice class totals; 177 suspected product/owner-ruling cells, 81 harness/input cells, 4 uncertain synthetic-time cells. | `compare/comparison.json`; `compare/comparison.md` |
| 39 | Snapshot computed invoice/payroll state and stop stack | Stack helper | PASS — `tajwal_qa_amco_202607_r2b_snap_final`; owned API/app stopped and 3560/4733 clear. | `snapshots/tajwal_qa_amco_202607_r2b_snap_final.json`; `.readback.json`; `.business.readback.json` |
