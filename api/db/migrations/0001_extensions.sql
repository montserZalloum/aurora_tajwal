-- 0001 · extensions
--
-- btree_gist  — EXCLUDE USING gist (<key> WITH =, daterange(...) WITH &&) is how
--               effective-dated tables refuse overlapping validity periods
--               (CONVENTIONS §3, phase-0 spec §2.10). Without it every dated
--               table falls back to application-side checks, which is exactly
--               the class of gap this system exists to close.
-- pgcrypto    — gen_random_bytes for session tokens and object keys. Primary keys
--               are ULIDs generated in the application (the time prefix is the
--               partition key for resolution_trace, spec §2.3), not uuid defaults.

CREATE EXTENSION IF NOT EXISTS btree_gist;
CREATE EXTENSION IF NOT EXISTS pgcrypto;
