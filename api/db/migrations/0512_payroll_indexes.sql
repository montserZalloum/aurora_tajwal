-- 0512 · the phase-5 read indexes, one place, each naming the read it serves
--
-- Phase-5 spec §4 and §7.1. The write side of phase 5 is constraint-heavy and the read
-- side is a handful of known queries; keeping the indexes together (and naming the read
-- each one answers) is what makes «this index is unused» checkable later. Every index
-- is on a table created in 0500–0511.
--
-- `review_queue_item` already carries the indexes 0302/0308 built (its open-by-kind and
-- blocks-close indexes are exactly what the phase-5 close reads), so this migration adds
-- none for it.
--
-- Grants: an index inherits the table's privileges; nothing to grant.

-- Run results: GET /payroll/runs/{id}/payslips.
CREATE INDEX payslip_payroll_run ON payslip (payroll_run_id);

-- The ASSEMBLED السلب (P-4) and GET /persons/{id}/payslip?period=: a person's slips in
-- one period, across contracts and cycle halves.
CREATE INDEX payslip_person_period ON payslip (person_id, period_ref);

-- GET /payslips/{id}: the slip's lines in sequence.
CREATE INDEX payslip_line_payslip ON payslip_line (payslip_id);

-- GET /payroll/runs/{a}/diff/{b}: per person, per line_type (spec §2.17).
CREATE INDEX payslip_line_type_payslip ON payslip_line (line_type, payslip_id);

-- The person-level pass per run (spec §2.1): the deductions a run reserved or posted.
CREATE INDEX person_month_deduction_run ON person_month_deduction (payroll_run_id);

-- GET /payroll/runs?period= · the version list (audit → post_audit → payment).
CREATE INDEX payroll_run_period_version
  ON payroll_run (accounting_period_id, version_kind, sequence);

-- P-1's department × month matrix, scoped by legal entity.
CREATE INDEX accounting_period_entity_month ON accounting_period (legal_entity_id, year_month);

-- GET /advances and the per-person advance list; the recovery detector scans open
-- advances by person/status.
CREATE INDEX advance_person_status ON advance (person_id, status);

-- advance_installment due this period (BR-12's repayment reads the due period).
CREATE INDEX advance_installment_due_period ON advance_installment (due_period);

-- P-8's assessment list and the SS coverage read: month first, then entity.
CREATE INDEX ss_assessment_month_entity ON ss_assessment (year_month, legal_entity_id);

-- GET /settlements and the assembled person view: a person's settlements in a period.
CREATE INDEX settlement_person_period ON settlement (person_id, period_ref);

-- THE PAYMENT-FILE QUERY (spec §1.7/§2.16): reads payment_instruction WHERE
-- status = 'normal' for a scope and channel. This is the index that makes «excludes
-- موقف by construction» cheap.
CREATE INDEX payment_instruction_status_channel
  ON payment_instruction (status, channel, legal_entity_id);

-- P-5: a person's leave requests by status across a date range.
CREATE INDEX leave_request_person_status_from
  ON leave_request (person_id, status, from_date);

-- P-5 / the leave-pay read: a person's balance for a type as of a date.
CREATE INDEX leave_balance_person_type_asof
  ON leave_balance (person_id, leave_type_id, as_of);

-- P-13: a person's transfers by status.
CREATE INDEX internal_transfer_person_status ON internal_transfer (person_id, status);
