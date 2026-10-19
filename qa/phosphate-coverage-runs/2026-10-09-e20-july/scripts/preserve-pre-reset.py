#!/usr/bin/env python3
# Build commit: 5faacc3e6f0d9153f991ae3331cb99560105f2ea
"""Preserve pre-reset E20 leave evidence without identifiers."""
import json
from pathlib import Path

run = Path('/Users/montaser/projects/corex-customers/tajwal/qa/phosphate-coverage-runs/2026-10-09-e20-july')
data = run / 'data'
commit = '5faacc3e6f0d9153f991ae3331cb99560105f2ea'

failed_path = data / 'e20-opening-balance-ui.json'
failed = json.loads(failed_path.read_text())
failed['classification'] = 'harness'
failed['disposition'] = (
    'The E-9 helper was invoked before navigating to E-9; it timed out before any action completed. '
    'Read-only inspection found the existing reconciled source batch; this failed attempt created no batch.'
)
failed_path.write_text(json.dumps(failed, indent=2) + '\n')

post_path = data / 'e20-opening-balance-post.json'
post = json.loads(post_path.read_text())
post['run_state'] = 'pre-reset only'
post['finding_classification'] = 'environment'
post['disposition'] = (
    'The successful post used the preloaded plan with anchor 2026-01-01. A later readback showed this '
    'mismatched the E20 contract start on 2026-07-01, so this clone was restored from the preserved '
    'after-setup snapshot and this result is not final system truth.'
)
(data / 'e20-opening-balance-pre-reset-post.json').write_text(json.dumps(post, indent=2) + '\n')
post_path.unlink()

requests_path = data / 'e20-leave-request-status.json'
requests = json.loads(requests_path.read_text())
requests['run_state'] = 'pre-reset only'
requests['finding_classification'] = 'environment'
requests['disposition'] = (
    'July 5 was approved; July 6 remained requested after the wrongly anchored opening plan. '
    'The clone was restored from the preserved after-setup snapshot; these statuses are not final truth.'
)
(data / 'e20-leave-pre-reset-status.json').write_text(json.dumps(requests, indent=2) + '\n')
requests_path.unlink()

diagnostic = {
    'build_commit': commit,
    'database': 'tajwal_qa_e20jul',
    'state': 'pre-reset only',
    'classification': 'environment',
    'reason': 'The posted source opening plan had anchor 2026-01-01 while the current E20 contract begins 2026-07-01; the opening balance expired for the July 2026 contract year.',
    'balanceRows': [
        {'as_of': '2026-07-01', 'opening_days': '2.75', 'taken_days': '0.00', 'available_days': '2.75', 'contract_year_anchor': '2026-01-01', 'source': 'opening'},
        {'as_of': '2026-10-09', 'opening_days': '0.00', 'taken_days': '1.00', 'available_days': '-1.00', 'contract_year_anchor': '2026-07-01', 'source': 'request'},
    ],
    'requests': [
        {'alias': 'E20', 'date': '2026-07-05', 'requested_days': '1.00', 'status': 'approved'},
        {'alias': 'E20', 'date': '2026-07-06', 'requested_days': '1.00', 'status': 'requested'},
    ],
    'disposition': 'The full clone was restored from snapshots/after_setup; replay leave on the fresh clone with contractYearAnchor 2026-07-01.',
}
(data / 'e20-leave-pre-reset-readback.json').write_text(json.dumps(diagnostic, indent=2) + '\n')
print('preserved pre-reset balance and request readback; recorded environment input finding and harness timeout')
