-- Retira los tokens de alcance completo y lo que servía para emitirlos. Solo borra filas: las tablas se quedan.
DELETE FROM tokens WHERE tipo = 'dispositivo' OR alcance = 'completo';
DELETE FROM codigos_app;
DELETE FROM claves WHERE k LIKE 'canje:rl:%';
