-- The travel matrix comment in 0304 predates the seeded road-factor formula.
COMMENT ON TABLE travel_time_matrix IS
  'A-20 / FR-ATT-5. The minimum plausible travel time between two sites. Computed from '
  'site.geo using haversine distance × a road factor of 1.35 ÷ 65 km/h, floored at one '
  'minute (PD-123; phase-3 spec §6); editable. Sites absent here or without geo do not '
  'participate in the check at all (§5.3.5) — «not evaluated» and «plausible» are '
  'different answers and the queue item says which.';
