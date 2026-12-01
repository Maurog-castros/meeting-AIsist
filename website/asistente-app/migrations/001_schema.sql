-- Asistente Web — esquema de usuarios y licencias (MySQL 5.7+/MariaDB 10.3+)
-- Login vía Google OAuth: el usuario se identifica por google_sub (claim "sub" del ID token).

SET NAMES utf8mb4;

CREATE TABLE IF NOT EXISTS plans (
  id              SMALLINT UNSIGNED NOT NULL AUTO_INCREMENT,
  code            VARCHAR(32)  NOT NULL,            -- free, pro, team, lifetime
  name            VARCHAR(80)  NOT NULL,
  monthly_minutes INT UNSIGNED NULL,                -- NULL = ilimitado
  max_devices     TINYINT UNSIGNED NOT NULL DEFAULT 1,
  features        JSON NULL,                        -- flags: {"vision":true,"meetings":true}
  price_clp       INT UNSIGNED NOT NULL DEFAULT 0,
  active          TINYINT(1) NOT NULL DEFAULT 1,
  PRIMARY KEY (id),
  UNIQUE KEY uq_plans_code (code)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS users (
  id             INT UNSIGNED NOT NULL AUTO_INCREMENT,
  google_sub     VARCHAR(64)  NOT NULL,
  email          VARCHAR(255) NOT NULL,
  email_verified TINYINT(1)   NOT NULL DEFAULT 0,
  name           VARCHAR(160) NULL,
  avatar_url     VARCHAR(512) NULL,
  role           ENUM('user','admin') NOT NULL DEFAULT 'user',
  status         ENUM('active','blocked') NOT NULL DEFAULT 'active',
  created_at     DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
  updated_at     DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
  last_login_at  DATETIME NULL,
  PRIMARY KEY (id),
  UNIQUE KEY uq_users_google_sub (google_sub),
  UNIQUE KEY uq_users_email (email)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

-- Una fila por licencia otorgada. La licencia vigente de un usuario es la
-- de status='active' con starts_at <= NOW() y (expires_at IS NULL OR expires_at > NOW()).
CREATE TABLE IF NOT EXISTS licenses (
  id           INT UNSIGNED NOT NULL AUTO_INCREMENT,
  user_id      INT UNSIGNED NOT NULL,
  plan_id      SMALLINT UNSIGNED NOT NULL,
  license_key  CHAR(36) NOT NULL,                   -- UUID, para activar app de escritorio
  status       ENUM('active','trial','expired','revoked') NOT NULL DEFAULT 'active',
  starts_at    DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
  expires_at   DATETIME NULL,                       -- NULL = sin vencimiento
  source       ENUM('manual','payment','promo','trial') NOT NULL DEFAULT 'manual',
  notes        VARCHAR(255) NULL,
  created_at   DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
  updated_at   DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
  PRIMARY KEY (id),
  UNIQUE KEY uq_licenses_key (license_key),
  KEY idx_licenses_user_status (user_id, status, expires_at),
  CONSTRAINT fk_licenses_user FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE,
  CONSTRAINT fk_licenses_plan FOREIGN KEY (plan_id) REFERENCES plans(id)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

-- Dispositivos (app escritorio) activados con una licencia.
CREATE TABLE IF NOT EXISTS devices (
  id           INT UNSIGNED NOT NULL AUTO_INCREMENT,
  license_id   INT UNSIGNED NOT NULL,
  device_hash  CHAR(64) NOT NULL,                   -- sha256 del id de máquina
  platform     ENUM('win','mac','web') NOT NULL,
  label        VARCHAR(120) NULL,
  last_seen_at DATETIME NULL,
  created_at   DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
  PRIMARY KEY (id),
  UNIQUE KEY uq_devices_license_hash (license_id, device_hash),
  CONSTRAINT fk_devices_license FOREIGN KEY (license_id) REFERENCES licenses(id) ON DELETE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

-- Sesiones web (cookie httpOnly guarda token; aquí solo su hash).
CREATE TABLE IF NOT EXISTS sessions (
  id          INT UNSIGNED NOT NULL AUTO_INCREMENT,
  user_id     INT UNSIGNED NOT NULL,
  token_hash  CHAR(64) NOT NULL,
  ip          VARCHAR(45) NULL,
  user_agent  VARCHAR(255) NULL,
  created_at  DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
  expires_at  DATETIME NOT NULL,
  PRIMARY KEY (id),
  UNIQUE KEY uq_sessions_token (token_hash),
  KEY idx_sessions_user (user_id),
  CONSTRAINT fk_sessions_user FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

-- Consumo mensual para planes con límite de minutos.
CREATE TABLE IF NOT EXISTS usage_monthly (
  user_id    INT UNSIGNED NOT NULL,
  period     CHAR(7) NOT NULL,                      -- 'YYYY-MM'
  minutes    INT UNSIGNED NOT NULL DEFAULT 0,
  requests   INT UNSIGNED NOT NULL DEFAULT 0,
  PRIMARY KEY (user_id, period),
  CONSTRAINT fk_usage_user FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

INSERT IGNORE INTO plans (code, name, monthly_minutes, max_devices, features, price_clp) VALUES
  ('free',     'Gratis',   60,   1, JSON_OBJECT('vision', false, 'meetings', false), 0),
  ('pro',      'Pro',      NULL, 2, JSON_OBJECT('vision', true,  'meetings', true),  0),
  ('lifetime', 'Vitalicia', NULL, 3, JSON_OBJECT('vision', true,  'meetings', true),  0);

-- Vista: licencia vigente por usuario.
CREATE OR REPLACE VIEW v_user_license AS
SELECT u.id AS user_id, u.email, u.name, u.role, u.status AS user_status,
       l.id AS license_id, l.license_key, l.status AS license_status,
       l.starts_at, l.expires_at, p.code AS plan_code, p.name AS plan_name,
       p.monthly_minutes, p.max_devices, p.features
FROM users u
LEFT JOIN licenses l ON l.id = (
  SELECT l2.id FROM licenses l2
  WHERE l2.user_id = u.id AND l2.status IN ('active','trial')
    AND l2.starts_at <= NOW() AND (l2.expires_at IS NULL OR l2.expires_at > NOW())
  ORDER BY l2.expires_at IS NULL DESC, l2.expires_at DESC LIMIT 1)
LEFT JOIN plans p ON p.id = l.plan_id;
