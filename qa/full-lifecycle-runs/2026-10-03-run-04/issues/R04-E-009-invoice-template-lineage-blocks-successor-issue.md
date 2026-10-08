# R04-E-009 — Inherited invoice template cannot be selected for successor issue

- Class: product
- Status: resolved by PD-680; reproduced Delta 8 and verified Delta 9
- Severity: P1 — the approved, fully priced July billing run cannot be issued as an invoice in the owning role UI.
- Roles: U-104/billing_owner (preview/manage, lacks issue permission in this seed); U-140/project_manager (has billing.invoice.issue and billing.invoice_template.manage).
- Environment: merged PD-679 build, guarded tajwal_qa_e2e_r04e, worktree HEAD 60d5b6d0.

## Expected

The commercial successor inherits its predecessor’s invoice template; the B-2 UI should surface that inherited template (or otherwise permit a consistent preview/draft/issue flow) to an authorized issuer. With no held lines, U-140 should be able to issue the July invoice. Expected preview reconciliation is labor JOD 742.8750 + 16% tax JOD 118.8600 = JOD 861.735 at 3dp.

## Actual

U-140’s authenticated template options request for successor 01M458P8NF2RDJWFA2HV4RB6ZZ returned HTTP 200 and zero templates. The contract’s inherited invoice_template_id is 8258bc654b06bade5952bd74cb, owned by predecessor 1d54eb43fe7f71a5fb8611a72f. The UI created draft invoice 01M45Q0DSK3F7DDE8R2JVFQ9ZD with null template_id; its confirmation control refused with Arabic message قالب المسوّدة لا يطابق القالب الذي عاينته. ألغِ المسوّدة قبل إنشاء فاتورة جديدة. No issue request was sent, number remains null, and invoice status is draft. Thus no invoice number or issued invoice total exists. The discrepancy is between contract template lineage and successor-scoped template picker options, not a B-1 held-lines blocker.

## Clean reproduction

1. Use U-140 with billing.invoice.issue; open B-2 for the July run after PD-679. Preview is unblocked with 63 billable lines.
2. Request contract-scoped invoice template options for the successor; the UI session read returned 200 with an empty list.
3. Continue to the issue confirmation UI. It creates a draft with no template id and displays the template-mismatch callout. Confirm is blocked before any issue request is posted.

## Evidence

- B-1 successful line-by-line retest and exact line sum: data/r04e-billing-actual-comparison.md:1-19.
- U-140 role and zero-result template list: data/r04e-u140-invoice-template-options-read.json.
- Draft invoice state and inherited template ownership: sql/r04e-b2-template-lineage-readback.txt.
- UI stop result: data/r04e-invoice-issued-u140.json.
- Screenshot with preview totals and blocker: screenshots/r04e-b2-july-issued-u140.png.
- U-104 missing issue grant (actor/setup constraint, not this product defect): data/r04e-u104-b2-permission-read.json.
- 3dp invoice total authority: docs/phases/DECISIONS.md:804.

No SQL/API write bypassed the UI, no product source was changed, and no invoice issue endpoint was called. The draft was left intact as diagnostic evidence.

## Delta 9 resolution — fixed and verified by PD-680

**Owner ruling (5 Oct 2026):** PD-680 fixes successor invoice template resolution. The B-2 contract-scoped picker follows the commercial contract chain, and preview/draft resolution use the inherited predecessor-owned template.

**Retest: PASS.** U-140 canceled the stale null-template draft through the B-2 UI, then previewed, created and issued the July invoice. B-2 showed the selected “قالب المؤسسات” template. Issued invoice 01M45VZPJ7ZJVD8YJ1YMY7R6NM / INV-2026-0001 has template id 8258bc654b06bade5952bd74cb, matching the successor contract’s inherited template id. It has 63 source lines, JOD 742.8750 labor, 16% tax/JOD 118.8600, and JOD 861.735 grand total at 3dp. The final guarded read-back confirms 63 linked billing lines, all status invoiced, and line amount sum JOD 742.8750. Evidence: data/r04e-delta9-invoice-issued-u140.json; screenshots/r04e-d9-july-invoice-issued-u140.png; screenshots/r04e-b2-cancel-stale-draft.png; sql/r04e-delta9-issued-invoice-line-status-readback.txt.

### U-104 permission note — by design

U-104’s authenticated permission read lacks billing.invoice.issue but includes billing.invoice.manage. This is expected: the guarded role_permission read lists project_manager and super_admin only. U-140/project_manager is the owning issuer; U-104’s missing permission is not a product defect. Evidence: data/r04e-u104-b2-permission-read.json; data/r04e-u140-invoice-template-options-read.json; sql/r04e-delta9-invoice-issuer-role-permission-readback.txt.
