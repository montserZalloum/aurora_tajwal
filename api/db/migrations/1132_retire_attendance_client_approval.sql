-- 1132 · retire the parallel per-record client approval track (PD-657)
--
-- Attendance now uses one approval_instance per daily sheet. Billing gates the complete
-- chain through attendance_day_approval; an invoice field could not identify all source
-- sheet approvals and therefore had no remaining meaning.

ALTER TABLE invoice DROP COLUMN IF EXISTS client_approval_ref;
DROP TABLE IF EXISTS client_approval;
