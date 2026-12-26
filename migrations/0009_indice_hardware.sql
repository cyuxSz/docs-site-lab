-- Una fila por página viva. Al borrar su clave (también al enviarla a la papelera) desaparece el texto.
CREATE TABLE IF NOT EXISTS indice_hardware (
  k TEXT PRIMARY KEY REFERENCES claves (k) ON DELETE CASCADE,
  proyecto TEXT NOT NULL,
  disciplina TEXT NOT NULL,
  slug TEXT NOT NULL,
  version TEXT NOT NULL,
  formato INTEGER NOT NULL,
  titulo TEXT NOT NULL,
  titulo_plegado TEXT NOT NULL,
  texto TEXT NOT NULL,
  plegado TEXT NOT NULL,
  codigos TEXT NOT NULL,
  candidatos TEXT NOT NULL,
  enlaces TEXT NOT NULL,
  piezas TEXT NOT NULL
);
CREATE UNIQUE INDEX IF NOT EXISTS indice_hardware_pagina ON indice_hardware (proyecto, disciplina, slug);
