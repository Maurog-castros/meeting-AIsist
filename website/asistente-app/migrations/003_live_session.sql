-- Sesión en vivo: preferencias por sesión, textos de archivos y mensajes de la llamada.

ALTER TABLE call_sessions ADD COLUMN IF NOT EXISTS prefs JSON NULL AFTER notes;

ALTER TABLE users ADD COLUMN IF NOT EXISTS default_prefs JSON NULL AFTER avatar_url;

ALTER TABLE user_files ADD COLUMN IF NOT EXISTS text_content MEDIUMTEXT NULL AFTER size_bytes;

CREATE TABLE IF NOT EXISTS call_messages (
  id          INT UNSIGNED NOT NULL AUTO_INCREMENT,
  session_id  INT UNSIGNED NOT NULL,
  role        ENUM('interviewer','you','question','answer','chat') NOT NULL,
  content     MEDIUMTEXT NOT NULL,
  meta        VARCHAR(40) NULL,
  created_at  DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
  PRIMARY KEY (id),
  KEY idx_call_messages_session (session_id, id),
  CONSTRAINT fk_call_messages_session FOREIGN KEY (session_id) REFERENCES call_sessions(id) ON DELETE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;
