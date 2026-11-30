-- Transcripciones que la app de escritorio sube al pulsar «Terminar»
-- (zip en asistente-app/transcripciones-desktop/<email>/<inicio>/).

CREATE TABLE IF NOT EXISTS desktop_uploads (
  id           INT UNSIGNED NOT NULL AUTO_INCREMENT,
  user_id      INT UNSIGNED NOT NULL,
  license_id   INT UNSIGNED NULL,
  started_at   DATETIME NOT NULL,                 -- hora local de inicio de la sesión
  mode         VARCHAR(16) NULL,                  -- interview | meeting | class
  rel_path     VARCHAR(400) NOT NULL,             -- relativo a transcripciones-desktop/
  size_bytes   INT UNSIGNED NOT NULL,
  app_version  VARCHAR(32) NULL,
  platform     VARCHAR(16) NULL,
  created_at   DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
  PRIMARY KEY (id),
  KEY idx_desktop_uploads_user (user_id, started_at),
  CONSTRAINT fk_desktop_uploads_user FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;
