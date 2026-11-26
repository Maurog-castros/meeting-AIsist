-- Sesiones de llamada (entrevista / regular / práctica) y archivos del usuario.

ALTER TABLE plans ADD COLUMN IF NOT EXISTS session_limit INT UNSIGNED NULL AFTER monthly_minutes;

UPDATE plans SET session_limit = 10 WHERE code = 'free';

CREATE TABLE IF NOT EXISTS user_files (
  id            INT UNSIGNED NOT NULL AUTO_INCREMENT,
  user_id       INT UNSIGNED NOT NULL,
  kind          ENUM('resume','document') NOT NULL,
  original_name VARCHAR(255) NOT NULL,
  stored_name   CHAR(40) NOT NULL,
  mime          VARCHAR(100) NOT NULL,
  size_bytes    INT UNSIGNED NOT NULL,
  created_at    DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
  PRIMARY KEY (id),
  UNIQUE KEY uq_user_files_stored (stored_name),
  KEY idx_user_files_user_kind (user_id, kind),
  CONSTRAINT fk_user_files_user FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS call_sessions (
  id             INT UNSIGNED NOT NULL AUTO_INCREMENT,
  user_id        INT UNSIGNED NOT NULL,
  kind           ENUM('interview','regular','mock') NOT NULL DEFAULT 'interview',
  company        VARCHAR(120) NOT NULL,
  role           VARCHAR(160) NULL,
  language       VARCHAR(10) NOT NULL DEFAULT 'es',
  notes          TEXT NULL,
  resume_file_id INT UNSIGNED NULL,
  status         ENUM('ready','live','ended') NOT NULL DEFAULT 'ready',
  is_free        TINYINT(1) NOT NULL DEFAULT 1,
  started_at     DATETIME NULL,
  ended_at       DATETIME NULL,
  duration_sec   INT UNSIGNED NOT NULL DEFAULT 0,
  transcript     MEDIUMTEXT NULL,
  created_at     DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
  updated_at     DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
  PRIMARY KEY (id),
  KEY idx_call_sessions_user (user_id, kind, status),
  CONSTRAINT fk_call_sessions_user FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE,
  CONSTRAINT fk_call_sessions_resume FOREIGN KEY (resume_file_id) REFERENCES user_files(id) ON DELETE SET NULL
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE OR REPLACE VIEW v_user_license AS
SELECT u.id AS user_id, u.email, u.name, u.role, u.status AS user_status,
       l.id AS license_id, l.license_key, l.status AS license_status,
       l.starts_at, l.expires_at, p.code AS plan_code, p.name AS plan_name,
       p.monthly_minutes, p.session_limit, p.max_devices, p.features
FROM users u
LEFT JOIN licenses l ON l.id = (
  SELECT l2.id FROM licenses l2
  WHERE l2.user_id = u.id AND l2.status IN ('active','trial')
    AND l2.starts_at <= NOW() AND (l2.expires_at IS NULL OR l2.expires_at > NOW())
  ORDER BY l2.expires_at IS NULL DESC, l2.expires_at DESC LIMIT 1)
LEFT JOIN plans p ON p.id = l.plan_id;
