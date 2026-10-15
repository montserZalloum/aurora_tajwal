-- 1288 · Cycle P-2 expands a selected participant through dated contract successors.
CREATE INDEX employment_contract_supersedes
  ON employment_contract (supersedes_contract_id)
  WHERE supersedes_contract_id IS NOT NULL;
