# Run 03 — missing UI test IDs

The Lane B actions use accessible Arabic labels/text fallbacks for these controls. No app files were edited in `wt-r03`; the list is for a later app-side improvement.

| Screen | Missing/stale test IDs | Current action fallback |
|---|---|---|
| A-1 clients/contracts | Client list row/search, “new client”, client code/name/name-en/status and save; contract create, code/date/terms and save controls have no A-1 IDs. Shared `Field` labels are not associated with their input controls (`htmlFor`/`id` linkage is absent). | Exact Arabic button and field labels scoped to the visible overlay; the action resolves the control as the sibling of its visible label. |
| A-2 sites/departments | None on the setup path used here; the create-site and create-department controls already expose `a2-*` IDs. | A-2 action uses the existing IDs. |
| A-4 price lists | Client/contract toolbar selectors and the new-list form/button have no A-4 IDs. Matrix title/grade selectors and hour-class rate cells have Arabic `aria-label`s but no test IDs. | Toolbar label-to-select and form label-to-control fallbacks; matrix controls use their current Arabic `aria-label`. |
| A-5 job titles | Title/grade/default-rate buttons and dialog fields have no A-5 IDs. Shared `Field` labels are not associated with their controls, and shared modals do not expose `role=dialog`. | Arabic button and visible-label fallbacks scoped to the selected row or modal heading. The default-rate action enters the matrix tab before opening the form. |
| A-6 lookups | Domain tabs, create button, code/name/name-en fields and save controls have no A-6 IDs. | Arabic tab/button/field names. The tab selector uses its button role to avoid matching the duplicate page heading. |
| A-8 holidays | `a8-save-holiday` is declared in `app/src/testids.ts` but the save button renders the shared `dialog-confirm` ID. | The action uses the rendered `dialog-confirm` control; the holiday confirmation targets the calendar table, separate from the client-recognition matrix. |
| A-12 completeness | `a12-blocking-count` exists in `app/src/testids.ts` but is not rendered by the page in this build. The rerun control, report rows and warning acknowledgements do have IDs. | Wait for `a12-rerun`; do not wait for the absent blocking-count ID. |
| A-13 grants editor and invitation acceptance | User/invite/role catalog controls have IDs. The nested dated-grant editor’s role picker, data-scope mode, scope kind/reference, dates, reason and save button have no IDs. Public AcceptInvitation password, confirmation and submit controls have no IDs. | Arabic accessible names in the grants dialog and public acceptance form. |
| A-15 devices | Device tab/filter, create/retire form fields and save controls have no A-15 IDs. | Arabic accessible labels and button names. |
| T-2 daily sheet | Accepted status badge (`مقبول`) has no dedicated test ID. | Shared action waits for the exact Arabic status text after the decision response. |
| T-5 import rerun | “إعادة تشغيل الدفعة” button, rerun reason field and “تأكيد إعادة التشغيل” button have no T-5 test IDs. | Shared `t5.rerunImportBatch` action uses test IDs when available, then exact Arabic button/label/placeholder fallbacks. |

After app-side IDs land, update the actions to prefer the IDs and keep the current text/label fallback for older builds.
