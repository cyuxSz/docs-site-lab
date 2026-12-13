-- Estado de auditoría de las páginas de hardware (lib/hardware-core.mjs). Una fila por página; sin fila, sin-auditar.
-- wrangler d1 migrations ya envuelve cada migración en una transacción: no lleva control de transacción propio.
CREATE TABLE IF NOT EXISTS auditoria_paginas (
  proyecto TEXT NOT NULL,
  disciplina TEXT NOT NULL,
  slug TEXT NOT NULL,
  estado TEXT NOT NULL CHECK (estado IN ('sin-auditar', 'en-revision', 'auditada')),
  cambiado_por TEXT NOT NULL,
  cambiado INTEGER NOT NULL,
  PRIMARY KEY (proyecto, disciplina, slug)
);
