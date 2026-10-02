SELECT r.code || '|' || fv.entity || '|' || fv.field || '|' || fv.visibility FROM field_visibility fv JOIN role r ON r.id = fv.role_id ORDER BY r.code, fv.entity, fv.field;
