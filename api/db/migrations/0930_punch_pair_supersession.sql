-- PD-256: preserve device punches as evidence after a from-to repair, while day-grain
-- attendance and payable readers count only the replacement pair.
ALTER TABLE punch_pair
  ADD COLUMN IF NOT EXISTS superseded_by_pair_id TEXT REFERENCES punch_pair(id);

CREATE INDEX IF NOT EXISTS punch_pair_effective_contract_day
  ON punch_pair (person_id, employment_contract_id, entry_date)
  WHERE superseded_by_pair_id IS NULL;
