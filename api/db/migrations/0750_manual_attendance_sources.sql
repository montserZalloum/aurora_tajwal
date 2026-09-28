-- 0750 · T-6 manual repair source and typed completion semantics
--
-- A T-6 repair joins existing device evidence to a human-entered missing side. Keeping
-- that act under `manual_pair` made a one-sided repair indistinguishable from a two-device
-- pair, while recording its attendance as `آلي` hid the human intervention. Preserve the
-- raw punch rows, name the one-sided act `manual_completion`, and mark any resulting record
-- as `مصلح` while retaining the existing manual/suggested/posted sources.

ALTER TABLE attendance_record
  DROP CONSTRAINT attendance_record_source_flag_check;

ALTER TABLE attendance_record
  ADD CONSTRAINT attendance_record_source_flag_check
  CHECK (source_flag IN ('آلي', 'يدوي', 'مقترح', 'مرحّل', 'مصلح'));

ALTER TABLE punch_pair
  DROP CONSTRAINT punch_pair_pairing_method_check;

-- Historical T-6 typed OUTs were stored as manual_pair with one real IN event. Re-label
-- them before the new method/event checks are installed.
UPDATE punch_pair
   SET pairing_method = 'manual_completion'
 WHERE pairing_method = 'manual_pair' AND out_event_id IS NULL;

ALTER TABLE punch_pair
  ADD CONSTRAINT punch_pair_pairing_method_check
  CHECK (pairing_method IN ('state_machine', 'roster_window', 'filo_row',
                            'filo_night_repair', 'manual', 'manual_pair',
                            'manual_completion', 'suggested', 'offline')),
  ADD CONSTRAINT punch_pair_manual_pair_has_both_events
  CHECK (pairing_method <> 'manual_pair'
         OR (in_event_id IS NOT NULL AND out_event_id IS NOT NULL)),
  ADD CONSTRAINT punch_pair_manual_completion_has_one_event
  CHECK (pairing_method <> 'manual_completion'
         OR ((in_event_id IS NULL) <> (out_event_id IS NULL)));

ALTER TABLE cleaning_action
  DROP CONSTRAINT cleaning_action_rule_check;

ALTER TABLE cleaning_action
  ADD CONSTRAINT cleaning_action_rule_check
  CHECK (rule IN ('same_state_duplicate', 'noise_pair', 'orphan', 'over_20h_span',
                  'roster_aware_pair', 'punch_state_breach', 'filo_night_repair',
                  'manual_pair', 'manual_completion')),
  ADD COLUMN actor_id TEXT REFERENCES user_account(id);

COMMENT ON COLUMN attendance_record.source_flag IS
  'آلي is device-paired; مصلح is device evidence repaired by a human in T-6. يدوي, مقترح '
  'and مرحّل remain owned by their existing write paths.';
COMMENT ON COLUMN punch_pair.pairing_method IS
  'manual_pair joins two device events; manual_completion supplies exactly one missing '
  'side beside one unchanged device event.';
COMMENT ON COLUMN cleaning_action.actor_id IS
  'The account that performed this cleaning action; null for machine/import actions.';
