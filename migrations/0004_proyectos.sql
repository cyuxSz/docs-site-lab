-- Registro visual de proyectos dados de alta desde el panel (lib/proyectos-core.mjs).
-- wrangler d1 migrations ya envuelve cada migración en una transacción: no lleva control de transacción propio.
CREATE TABLE IF NOT EXISTS proyectos_registro (
  id TEXT PRIMARY KEY,
  nombre TEXT NOT NULL,
  resumen TEXT NOT NULL,
  repo TEXT NOT NULL DEFAULT '',
  rama TEXT NOT NULL DEFAULT '',
  kind TEXT NOT NULL DEFAULT 'generico',
  tagline TEXT NOT NULL DEFAULT '',
  theme_accent TEXT NOT NULL DEFAULT '#49C1D2',
  theme_deep TEXT NOT NULL DEFAULT '#0491AD',
  theme_warm TEXT NOT NULL DEFAULT '#F0900D',
  disciplinas TEXT NOT NULL DEFAULT '{}',
  editores_docs TEXT NOT NULL DEFAULT '[]',
  estado TEXT NOT NULL DEFAULT 'borrador' CHECK (estado IN ('borrador', 'activo')),
  creado_por TEXT NOT NULL,
  creado INTEGER NOT NULL,
  actualizado INTEGER NOT NULL
);
CREATE INDEX IF NOT EXISTS proyectos_registro_estado ON proyectos_registro (estado, creado);
