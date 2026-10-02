# A-9 active rule dry-run surface

The lifecycle required checking the effective July rule after activation. The A-9 active-rule detail is read-only and renders no dry-run control; the shared `a9.dryRun` action could not perform the requested post-activation dry-run through the UI. The active-from read-back and July attendance/payroll results confirm the rule took effect, but they are not a substitute for that requested dry-run artifact.

Expose the existing read-only dry-run for an active rule set (or make the expected post-activation verification path explicit) and add a reusable action/smoke case. No API or SQL path was used to bypass the missing screen control.
