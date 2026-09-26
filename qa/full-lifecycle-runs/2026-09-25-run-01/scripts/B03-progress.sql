SELECT p.name_ar,
       p.status AS person_status,
       od.status AS draft_status,
       (od.submitted_by = od.reviewed_by) AS same_submitter_reviewer,
       (SELECT count(*) FROM person_document pd WHERE pd.person_id=p.id AND pd.kind='id_passport') AS id_documents,
       (SELECT count(*) FROM person_document pd WHERE pd.person_id=p.id AND pd.kind='photo') AS photo_documents
FROM person p
JOIN onboarding_draft od ON od.person_id=p.id
WHERE p.name_ar IN ('موظف QA-E01 تجريبي','موظف QA-E02 تجريبي','موظف QA-E03 تجريبي','موظف QA-E04 تجريبي')
ORDER BY p.name_ar;
