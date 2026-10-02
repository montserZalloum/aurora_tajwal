SELECT json_build_object('count',count(*)) FROM review_queue_item WHERE status='resolved';
