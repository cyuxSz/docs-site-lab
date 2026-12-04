-- Papelera de proyectos con aprobaciones (lib/borrado-core.mjs). Solo añade tablas e índices: no toca nada de lo que ya existe.
-- wrangler d1 migrations ya envuelve cada migración en una transacción: no lleva control de transacción propio.

-- Solicitud para mandar un proyecto a la papelera. Solo puede haber una abierta por proyecto.
CREATE TABLE IF NOT EXISTS borrado_solicitudes (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  proyecto TEXT NOT NULL,
  solicitado_por TEXT NOT NULL,
  creado INTEGER NOT NULL,
  caduca INTEGER NOT NULL,
  estado TEXT NOT NULL DEFAULT 'abierta' CHECK (estado IN ('abierta', 'cancelada', 'caducada', 'ejecutada')),
  cerrado_por TEXT NOT NULL DEFAULT '',
  cerrado INTEGER
);
CREATE UNIQUE INDEX IF NOT EXISTS borrado_solicitudes_abierta ON borrado_solicitudes (proyecto) WHERE estado = 'abierta';
CREATE INDEX IF NOT EXISTS borrado_solicitudes_proyecto ON borrado_solicitudes (proyecto, id);

-- Aprobaciones de una solicitud: una por persona, sin distinguir mayúsculas.
CREATE TABLE IF NOT EXISTS borrado_aprobaciones (
  solicitud INTEGER NOT NULL,
  login TEXT NOT NULL,
  creado INTEGER NOT NULL
);
CREATE UNIQUE INDEX IF NOT EXISTS borrado_aprobaciones_unica ON borrado_aprobaciones (solicitud, lower(login));

-- Papelera: un proyecto está en ella mientras tenga una fila con restaurado IS NULL. Restaurar marca la fila y la conserva.
CREATE TABLE IF NOT EXISTS proyectos_papelera (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  proyecto TEXT NOT NULL,
  estado_previo TEXT NOT NULL CHECK (estado_previo IN ('borrador', 'activo')),
  enviado_por TEXT NOT NULL,
  enviado INTEGER NOT NULL,
  via TEXT NOT NULL CHECK (via IN ('propietario', 'aprobaciones')),
  solicitud INTEGER,
  restaurado_por TEXT NOT NULL DEFAULT '',
  restaurado INTEGER
);
CREATE UNIQUE INDEX IF NOT EXISTS proyectos_papelera_activa ON proyectos_papelera (proyecto) WHERE restaurado IS NULL;
CREATE INDEX IF NOT EXISTS proyectos_papelera_proyecto ON proyectos_papelera (proyecto, id);
