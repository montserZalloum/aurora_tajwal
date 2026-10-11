-- PD-723: a punch-keyed review item carries its punch's identity, not a copy taken once.
--
-- `unpaired_punch`, `orphan_out`, `punch_state_breach` and `geographic_implausibility` are
-- ABOUT one punch_event (`subject_ref = {punch_event_id}`). Their stored `person_id` and
-- `department_id` are what the payroll close (department × month), T-7's department filter,
-- escalation and the audit explorer read. Until now `person_id` was copied from the punch at
-- raise time and refreshed only when a later pairing pass happened to re-raise the same open
-- item (PD-711), and `department_id` was never written for punch residue at all. A badge
-- mapped after the import therefore left deferred/escalated items, and any item the scoped
-- pass did not re-meet, with nobody on it — and every punch-residue item outside every
-- department-month.
--
-- The rule (PD-723): while an item is unresolved, its person IS its punch's `person_id`, its
-- `evidence.entry_date` is the punch's entry date (1188's shape for over_20h_span), and
-- its department is the one department of that person's contracts effective on the punch's
-- entry date at the item's site (NULL when there is none, or more than one — an ambiguity is
-- left for the reader's own inference, never guessed). Two writers keep it true:
--   · raise time — `raiseQueueItems` (review-queue-writer.ts) reads the punch FOR SHARE and
--     calls `punch_residue_department_id`, so a raise and a concurrent identity change
--     serialise on the punch row;
--   · identity change — the trigger below, on every UPDATE of the punch's person or entry
--     date, whichever service wrote it (resolution, a badge reprocess, a whole-batch re-run,
--     an identity merge).
-- Resolved items are closed history and are never touched. The trigger fires on UPDATE only,
-- so a data-only pg_restore (which INSERTs) never rewrites restored rows.
--
-- No backfill: development data is not repaired (owner instruction, 11 Oct 2026).

CREATE OR REPLACE FUNCTION public.punch_residue_department_id(
  p_legal_entity_id text,
  p_person_id text,
  p_site_id text,
  p_entry_date date
) RETURNS text
  LANGUAGE sql
  STABLE
  SET search_path = public
AS $$
  SELECT CASE WHEN count(DISTINCT ec.department_id) = 1 THEN min(ec.department_id) END
    FROM public.employment_contract ec
   WHERE p_person_id IS NOT NULL
     AND p_entry_date IS NOT NULL
     AND ec.legal_entity_id = p_legal_entity_id
     AND ec.person_id = p_person_id
     AND ec.department_id IS NOT NULL
     AND (p_site_id IS NULL OR ec.site_id = p_site_id)
     AND ec.effective_from <= p_entry_date
     AND (ec.effective_to IS NULL OR p_entry_date < ec.effective_to)
$$;

COMMENT ON FUNCTION public.punch_residue_department_id(text, text, text, date) IS
  'PD-723. The department a punch-keyed review item belongs to: the single department of the '
  'person''s contracts effective on the entry date at the item''s site (effective_to exclusive, '
  'as resolution.service.ts reads it); NULL with no person, no date, no contract or more than '
  'one department.';

CREATE INDEX IF NOT EXISTS review_queue_item_unresolved_punch_event
  ON review_queue_item ((subject_ref ->> 'punch_event_id'))
  WHERE status <> 'resolved' AND subject_ref ? 'punch_event_id';

CREATE OR REPLACE FUNCTION public.punch_event_identity_reaches_review_queue() RETURNS trigger
  LANGUAGE plpgsql
  SET search_path = public
AS $$
BEGIN
  UPDATE public.review_queue_item q
     SET person_id = NEW.person_id,
         department_id = public.punch_residue_department_id(
           q.legal_entity_id, NEW.person_id, q.site_id, NEW.entry_date_provisional),
         evidence = CASE
           WHEN NEW.entry_date_provisional IS NULL THEN q.evidence
           ELSE q.evidence || jsonb_build_object('entry_date', to_char(NEW.entry_date_provisional, 'YYYY-MM-DD'))
         END,
         updated_at = now()
   WHERE q.subject_ref ? 'punch_event_id'
     AND q.status <> 'resolved'
     AND (q.subject_ref ->> 'punch_event_id') = NEW.id
     AND q.legal_entity_id = NEW.legal_entity_id
     AND (
       q.person_id IS DISTINCT FROM NEW.person_id
       OR q.department_id IS DISTINCT FROM public.punch_residue_department_id(
            q.legal_entity_id, NEW.person_id, q.site_id, NEW.entry_date_provisional)
       OR (NEW.entry_date_provisional IS NOT NULL
           AND q.evidence ->> 'entry_date' IS DISTINCT FROM to_char(NEW.entry_date_provisional, 'YYYY-MM-DD'))
     );
  RETURN NULL;
END
$$;

COMMENT ON FUNCTION public.punch_event_identity_reaches_review_queue() IS
  'PD-723. Re-projects every UNRESOLVED review item about this punch (same legal entity) onto '
  'the punch''s current person, entry date and that person''s department, whichever service '
  'changed it.';

DROP TRIGGER IF EXISTS punch_event_identity_reaches_review_queue ON punch_event;
CREATE TRIGGER punch_event_identity_reaches_review_queue
  AFTER UPDATE OF person_id, entry_date_provisional ON punch_event
  FOR EACH ROW
  WHEN (OLD.person_id IS DISTINCT FROM NEW.person_id
        OR OLD.entry_date_provisional IS DISTINCT FROM NEW.entry_date_provisional)
  EXECUTE FUNCTION public.punch_event_identity_reaches_review_queue();
