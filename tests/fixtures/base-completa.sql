-- Al menos una fila inventada en cada tabla, para ensayar la restauración de un respaldo.
INSERT INTO claves (k, tipo, v, exp) VALUES ('ensayo:texto', 'string', 'it''s; -- ñ 🐠', 4102444800000), ('ensayo:hash', 'hash', NULL, NULL), ('ensayo:set', 'set', NULL, NULL), ('ensayo:lista', 'list', NULL, NULL);
INSERT INTO hash (k, campo, v) VALUES ('ensayo:hash', 'a', '{"titulo":"Fuente; de «poder»"}'), ('ensayo:hash', 'vacio', '');
INSERT INTO claves (k, tipo, v) VALUES ('hw:pag:ensayo:electronica:fuente', 'hash', NULL), ('hw:ensayo:electronica:indice', 'string', '[{"slug":"fuente","titulo":"Fuente"}]');
INSERT INTO hash (k, campo, v) VALUES ('hw:pag:ensayo:electronica:fuente', 'titulo', 'Fuente'), ('hw:pag:ensayo:electronica:fuente', 'version', '1'), ('hw:pag:ensayo:electronica:fuente', 'md', 'Batería');
INSERT INTO indice_hardware (k, proyecto, disciplina, slug, version, formato, titulo, titulo_plegado, texto, plegado, codigos, candidatos, enlaces, piezas)
VALUES ('hw:pag:ensayo:electronica:fuente', 'ensayo', 'electronica', 'fuente', '1', 1, 'Fuente', 'fuente', 'Batería', 'fuente bateria', '[]', '', '[]', '[]');
INSERT INTO conjunto (k, m) VALUES ('ensayo:set', 'uno'), ('ensayo:set', 'dos');
INSERT INTO lista (k, pos, v) VALUES ('ensayo:lista', -1, 'primero'), ('ensayo:lista', 0, 'segundo');
INSERT INTO tokens (hash, id, login, nombre, plataforma, tipo, alcance, creado, ultimo_uso, expira) VALUES ('hash-inventado', 't1', 'persona-tres', 'Mi portátil', 'windows', 'pat', 'lectura', 1, NULL, 2);
INSERT INTO codigos_app (hash, login, challenge, nombre, plataforma, expira) VALUES ('codigo-inventado', 'persona-tres', 'reto', 'Mi teléfono', 'android', 2);
INSERT INTO roles (id, login, rol, proyecto, disciplina, otorgado_por, creado) VALUES (4, 'persona-tres', 'admin', '', '', 'persona-prueba', 1), (9, 'Persona-Cuatro', 'editor', 'uuv', 'electronica', 'persona-prueba', 2);
INSERT INTO proyectos_registro (id, nombre, resumen, disciplinas, editores_docs, estado, creado_por, creado, actualizado) VALUES ('ensayo', 'Proyecto de ensayo', 'Con ñ, "comillas" y 🐠', '{"electronica":{"editores":["persona-cuatro"]}}', '["persona-tres"]', 'activo', 'persona-prueba', 1, 2);
INSERT INTO auditoria_paginas (proyecto, disciplina, slug, estado, cambiado_por, cambiado) VALUES ('uuv', 'electronica', 'potencia', 'auditada', 'persona-prueba', 3);
INSERT INTO borrado_solicitudes (id, proyecto, solicitado_por, creado, caduca, estado) VALUES (5, 'ensayo', 'persona-tres', 1, 2, 'cancelada');
INSERT INTO borrado_aprobaciones (solicitud, login, creado) VALUES (5, 'persona-prueba', 1);
INSERT INTO proyectos_papelera (id, proyecto, estado_previo, enviado_por, enviado, via, solicitud, restaurado_por, restaurado) VALUES (6, 'ensayo', 'activo', 'persona-prueba', 1, 'aprobaciones', 5, 'persona-prueba', 2);
