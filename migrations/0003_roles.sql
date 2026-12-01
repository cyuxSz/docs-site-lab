-- Roles de administración y edición (lib/roles-core.mjs).
-- wrangler d1 migrations ya envuelve cada migración en una transacción: no lleva control de transacción propio.
CREATE TABLE IF NOT EXISTS roles (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  login TEXT NOT NULL,
  rol TEXT NOT NULL CHECK (rol IN ('admin', 'editor')),
  proyecto TEXT NOT NULL DEFAULT '',
  disciplina TEXT NOT NULL DEFAULT '',
  nombre TEXT NOT NULL DEFAULT '',
  avatar TEXT NOT NULL DEFAULT '',
  otorgado_por TEXT NOT NULL,
  creado INTEGER NOT NULL
);
CREATE UNIQUE INDEX IF NOT EXISTS roles_unico ON roles (lower(login), rol, proyecto, disciplina);
CREATE INDEX IF NOT EXISTS roles_proyecto ON roles (proyecto, lower(login));
