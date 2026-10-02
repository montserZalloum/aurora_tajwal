SELECT r.code || '|' || p.code FROM role_permission rp JOIN role r ON r.id = rp.role_id JOIN permission p ON p.id = rp.permission_id ORDER BY r.code, p.code;
