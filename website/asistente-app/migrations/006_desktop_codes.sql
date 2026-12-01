-- Login de la app de escritorio: el sitio entrega un código de un solo uso
-- (5 min, ligado a un desafío PKCE) que la app canjea por su licencia y claves.

CREATE TABLE IF NOT EXISTS desktop_codes (
  id          INT UNSIGNED NOT NULL AUTO_INCREMENT,
  code_hash   CHAR(64) NOT NULL,
  user_id     INT UNSIGNED NOT NULL,
  challenge   CHAR(64) NOT NULL,                  -- sha256 hex del code_verifier de la app
  expires_at  DATETIME NOT NULL,
  used_at     DATETIME NULL,
  created_at  DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
  PRIMARY KEY (id),
  UNIQUE KEY uq_desktop_codes_hash (code_hash),
  CONSTRAINT fk_desktop_codes_user FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;
