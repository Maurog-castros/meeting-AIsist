-- Modo reunión y clase (como en la app de escritorio): notas en vivo, respuesta
-- sugerida cuando la pregunta es para el usuario, resumen al terminar y memoria
-- de pendientes/tareas que pasa de una sesión a la siguiente.

ALTER TABLE call_sessions MODIFY kind ENUM('interview','regular','mock','meeting','class') NOT NULL DEFAULT 'interview';

ALTER TABLE call_sessions ADD COLUMN IF NOT EXISTS summary JSON NULL AFTER transcript;

ALTER TABLE call_messages MODIFY role ENUM('interviewer','you','question','answer','chat','note') NOT NULL;

CREATE TABLE IF NOT EXISTS memory_items (
  id              INT UNSIGNED NOT NULL AUTO_INCREMENT,
  user_id         INT UNSIGNED NOT NULL,
  kind            ENUM('meeting','class') NOT NULL DEFAULT 'meeting',
  text            VARCHAR(600) NOT NULL,
  owner           VARCHAR(80) NULL,
  due             VARCHAR(80) NULL,
  session_id      INT UNSIGNED NULL,
  done            TINYINT(1) NOT NULL DEFAULT 0,
  done_at         DATETIME NULL,
  done_session_id INT UNSIGNED NULL,
  created_at      DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
  PRIMARY KEY (id),
  KEY idx_memory_items_user (user_id, kind, done),
  KEY idx_memory_items_session (session_id),
  CONSTRAINT fk_memory_items_user FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE,
  CONSTRAINT fk_memory_items_session FOREIGN KEY (session_id) REFERENCES call_sessions(id) ON DELETE SET NULL
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;
