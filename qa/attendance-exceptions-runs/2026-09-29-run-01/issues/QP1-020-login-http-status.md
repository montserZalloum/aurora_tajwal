# QP1-020 — withdrawn; UI login returns HTTP 201 Created as expected

- Status: WITHDRAWN (not a defect — orchestrator review)
- Severity: N/A — withdrawn
- Stage: QA01 environment precondition
- Role: U-152 (`super_admin`)
- Route: `/api/auth/login` through `/login` on the isolated QP-1 app
- Expected: API health and proxied app health return 200; successful UI login returns 201 Created.
- Observed: API health and proxied app health returned 200. UI login returned 201 Created, created a session, navigated to `/admin/holidays`, and allowed the A-8 action.
- Reproduction: use the seeded staff account through the login form on port 4873; capture the `/api/auth/login` response status in Playwright. No request body or cookie is retained in evidence.
- Disposition: the orchestrator ruling accepts 201 Created as the correct login status. This issue is withdrawn and must not be treated as a product defect.
- Evidence: `data/QA01-health-and-a8.json`, `screenshots/QA01-A8-june-17-confirmed.png`, `data/QA12-health-login.json`, `screenshots/QA12-after-login.png`. QA12 repeated the check after the after-setup snapshot; API health=200, proxied health=200 (upstream 3700), login=201, and the UI reached `/admin/holidays`.
