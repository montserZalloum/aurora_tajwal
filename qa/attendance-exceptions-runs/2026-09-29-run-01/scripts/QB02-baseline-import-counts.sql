SELECT (SELECT count(*) FROM public.import_batch) AS import_batches,
       (SELECT count(*) FROM public.punch_event WHERE import_batch_id IS NOT NULL) AS imported_events,
       (SELECT count(*) FROM public.punch_pair WHERE import_batch_id IS NOT NULL) AS imported_pairs,
       (SELECT count(*) FROM public.review_queue_item WHERE kind IN ('orphan_out','unpaired_punch','unknown_badge','over_20h_span','midnight_ph_choice')) AS matching_queue_items;
