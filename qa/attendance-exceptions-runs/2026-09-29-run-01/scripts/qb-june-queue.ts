import { openActor, readSql, writeJson } from './qb-lib.ts'
const s=await openActor('U-140')
try {
  const q=`SELECT COALESCE(json_agg(row_to_json(x) ORDER BY x.alias,x.kind),'[]'::json) FROM (
    SELECT substring(p.name_ar from 'QP1-E0[1-6]') alias, r.id, r.kind,r.status,r.blocks_close,
      r.subject_ref,r.evidence,r.detected_at
    FROM review_queue_item r JOIN person p ON p.id=r.person_id
    WHERE p.name_ar LIKE '%QP1-E0%' AND (
      r.subject_ref::text LIKE '%2026-06%' OR r.evidence::text LIKE '%2026-06%')
  ) x`
  const result=readSql('QB06-June-queue',q,s.config)
  writeJson('QB06-June-queue.json',result)
  console.log(JSON.stringify(result,null,2))
} finally { await s.close() }
