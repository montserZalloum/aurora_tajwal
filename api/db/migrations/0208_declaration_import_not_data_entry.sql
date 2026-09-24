-- 0208 · `data_entry` no longer imports client roster declarations
--
-- `role_permission` is reference data the seed writes from `api/test/authz/matrix.ts`
-- (`seedRolePermissions`, INSERT … ON CONFLICT DO NOTHING). The matrix now denies
-- `rostering.declaration.import` to `data_entry` — PD-36 scopes the role to identity data,
-- one code covers both the preview and the confirm, and the role could never open R-9 (see
-- the row's comment in the matrix). An insert-only seed cannot take a grant back, so a
-- database seeded before this change keeps it until this runs.
--
-- On a database not yet seeded this deletes nothing, and the seed then never inserts it.

DELETE FROM role_permission
 WHERE role_id = (SELECT id FROM role WHERE code = 'data_entry')
   AND permission_id = (SELECT id FROM permission WHERE code = 'rostering.declaration.import');
