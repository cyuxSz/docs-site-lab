-- Editores globales (lib/roles-core.mjs): fila de roles con rol='editor', proyecto='' y disciplina=''.
-- Solo añade un índice parcial; wrangler d1 migrations ya envuelve cada migración en una transacción.
CREATE INDEX IF NOT EXISTS roles_editor_global ON roles (lower(login)) WHERE rol = 'editor' AND proyecto = '' AND disciplina = '';
