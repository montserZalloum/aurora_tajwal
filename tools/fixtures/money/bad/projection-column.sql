-- projection-column: INV-2 - the required-hours figure is derived, never stored.
CREATE TABLE roster_bad (
  id             TEXT PRIMARY KEY,
  target_hours   NUMERIC(18,4) NOT NULL,
  required_hours NUMERIC(18,4) NOT NULL
);
