<?php
// Shared bootstrap. Lives OUTSIDE the public docroot on the server:
//   /home/maurocastro/asistente-app/bootstrap.php
declare(strict_types=1);

$configFile = __DIR__ . '/config.php';
if (!is_file($configFile)) {
    http_response_code(500);
    exit('Falta asistente-app/config.php (copiar desde config.example.php).');
}
$CONFIG = require $configFile;

session_name('asistente_sid');
session_set_cookie_params([
    'lifetime' => 60 * 60 * 24 * 30,
    'path'     => '/',
    'secure'   => true,
    'httponly' => true,
    'samesite' => 'Lax',
]);
session_start();

function cfg(string $key, $default = null)
{
    global $CONFIG;
    return $CONFIG[$key] ?? $default;
}

function h(?string $s): string
{
    return htmlspecialchars((string) $s, ENT_QUOTES, 'UTF-8');
}

/** Returns PDO or null when the DB is not configured / unreachable. */
function db(): ?PDO
{
    static $pdo = false;
    if ($pdo !== false) {
        return $pdo;
    }
    $pdo = null;
    if (!cfg('db_user') || !cfg('db_pass')) {
        return null;
    }
    try {
        $pdo = new PDO(
            sprintf('mysql:host=%s;dbname=%s;charset=utf8mb4', cfg('db_host', 'localhost'), cfg('db_name')),
            cfg('db_user'),
            cfg('db_pass'),
            [PDO::ATTR_ERRMODE => PDO::ERRMODE_EXCEPTION, PDO::ATTR_DEFAULT_FETCH_MODE => PDO::FETCH_ASSOC]
        );
        migrate($pdo);
    } catch (Throwable $e) {
        error_log('asistente db: ' . $e->getMessage());
        $pdo = null;
    }
    return $pdo;
}

/** Applies asistente-app/migrations/*.sql not yet recorded in schema_migrations. */
function migrate(PDO $pdo): void
{
    $files = glob(__DIR__ . '/migrations/*.sql') ?: [];
    sort($files);
    $pdo->exec('CREATE TABLE IF NOT EXISTS schema_migrations (
        name VARCHAR(100) NOT NULL PRIMARY KEY,
        applied_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP
    ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4');
    $done = $pdo->query('SELECT name FROM schema_migrations')->fetchAll(PDO::FETCH_COLUMN);
    foreach ($files as $file) {
        $name = basename($file);
        if (in_array($name, $done, true)) {
            continue;
        }
        $sql = preg_replace('/^\s*--.*$/m', '', (string) file_get_contents($file));
        foreach (preg_split('/;\s*(\r?\n|$)/', $sql) as $stmt) {
            if (trim($stmt) !== '') {
                $pdo->exec($stmt);
            }
        }
        $pdo->prepare('INSERT INTO schema_migrations (name) VALUES (?)')->execute([$name]);
    }
}

function csrf_token(): string
{
    if (empty($_SESSION['csrf'])) {
        $_SESSION['csrf'] = bin2hex(random_bytes(16));
    }
    return $_SESSION['csrf'];
}

function uploads_dir(): string
{
    $dir = __DIR__ . '/uploads';
    if (!is_dir($dir)) {
        mkdir($dir, 0750, true);
    }
    return $dir;
}

/**
 * Verifies a Google ID token (JWT from Google Identity Services) using Google's
 * tokeninfo endpoint, which checks the signature and expiry. Returns claims or null.
 */
function verify_google_id_token(string $idToken): ?array
{
    $url = 'https://oauth2.googleapis.com/tokeninfo?id_token=' . urlencode($idToken);
    $ch = curl_init($url);
    curl_setopt_array($ch, [CURLOPT_RETURNTRANSFER => true, CURLOPT_TIMEOUT => 10]);
    $body = curl_exec($ch);
    $status = curl_getinfo($ch, CURLINFO_HTTP_CODE);
    curl_close($ch);
    if ($status !== 200 || !$body) {
        return null;
    }
    $c = json_decode($body, true);
    if (!is_array($c)) {
        return null;
    }
    $okIss = in_array($c['iss'] ?? '', ['accounts.google.com', 'https://accounts.google.com'], true);
    $okAud = ($c['aud'] ?? '') === cfg('google_client_id');
    $okExp = (int) ($c['exp'] ?? 0) > time();
    $okMail = ($c['email_verified'] ?? '') === 'true' || ($c['email_verified'] ?? null) === true;
    if (!$okIss || !$okAud || !$okExp || !$okMail || empty($c['sub']) || empty($c['email'])) {
        return null;
    }
    return $c;
}

function uuid4(): string
{
    $b = random_bytes(16);
    $b[6] = chr((ord($b[6]) & 0x0f) | 0x40);
    $b[8] = chr((ord($b[8]) & 0x3f) | 0x80);
    return vsprintf('%s%s-%s-%s-%s-%s%s%s', str_split(bin2hex($b), 4));
}

/**
 * Upserts the user and makes sure they have a license.
 * Admin emails get role=admin and a lifetime license, lifetime_emails a lifetime
 * license; everyone else a free one.
 * Returns the DB user id, or null when the DB is not available.
 */
function upsert_user(array $c): ?int
{
    $pdo = db();
    if (!$pdo) {
        return null;
    }
    $isAdmin = in_array(strtolower($c['email']), array_map('strtolower', cfg('admin_emails', [])), true);

    $pdo->prepare(
        'INSERT INTO users (google_sub, email, email_verified, name, avatar_url, role, last_login_at)
         VALUES (?, ?, 1, ?, ?, ?, NOW())
         ON DUPLICATE KEY UPDATE email = VALUES(email), name = VALUES(name),
           avatar_url = VALUES(avatar_url), last_login_at = NOW()'
        . ($isAdmin ? ", role = 'admin'" : '')
    )->execute([$c['sub'], $c['email'], $c['name'] ?? null, $c['picture'] ?? null, $isAdmin ? 'admin' : 'user']);

    $st = $pdo->prepare('SELECT id, status FROM users WHERE google_sub = ?');
    $st->execute([$c['sub']]);
    $u = $st->fetch();
    if (!$u) {
        return null;
    }
    $uid = (int) $u['id'];

    // lifetime_emails: users granted a lifetime license without being admins.
    $isLifetime = $isAdmin
        || in_array(strtolower($c['email']), array_map('strtolower', cfg('lifetime_emails', [])), true);
    $has = $pdo->prepare('SELECT COUNT(*) FROM licenses WHERE user_id = ?');
    $has->execute([$uid]);
    $grant = $isLifetime
        ? ((current_license($uid)['plan_code'] ?? null) !== 'lifetime' ? 'lifetime' : null)
        : ((int) $has->fetchColumn() === 0 ? 'free' : null);
    if ($grant) {
        $pdo->prepare(
            "INSERT INTO licenses (user_id, plan_id, license_key, status, source)
             SELECT ?, id, ?, 'active', ? FROM plans WHERE code = ?"
        )->execute([$uid, uuid4(), $isLifetime ? 'manual' : 'trial', $grant]);
    }
    return $uid;
}

/**
 * Everything the logged-in layout needs: DB handle, user id (re-linked by
 * google_sub if the session predates the DB), license and session usage.
 */
function load_app_context(): array
{
    $user = $_SESSION['user'];
    $pdo = db();
    if ($pdo && empty($user['id'])) {
        $st = $pdo->prepare('SELECT id FROM users WHERE google_sub = ?');
        $st->execute([$user['sub']]);
        $id = $st->fetchColumn();
        if (!$id) {
            $id = upsert_user(['sub' => $user['sub'], 'email' => $user['email'], 'name' => $user['name'], 'picture' => $user['picture']]);
        }
        $_SESSION['user']['id'] = $user['id'] = $id ? (int) $id : null;
    }
    $uid = (int) ($user['id'] ?? 0);
    $license = $uid ? current_license($uid) : null;
    $used = 0;
    if ($pdo && $uid) {
        $st = $pdo->prepare('SELECT COUNT(*) FROM call_sessions WHERE user_id = ?');
        $st->execute([$uid]);
        $used = (int) $st->fetchColumn();
    }
    $limit = $license['session_limit'] ?? null;
    $isFree = !$license || ($license['plan_code'] ?? 'free') === 'free';
    return [
        'user'    => $user,
        'uid'     => $uid,
        'db'      => $uid ? $pdo : null,
        'license' => $license,
        'is_free' => $isFree,
        'kinds'   => allowed_kinds($isFree),
        'used'    => $used,
        'limit'   => $limit === null ? null : (int) $limit,
        'left'    => $limit === null ? null : max(0, (int) $limit - $used),
    ];
}

/**
 * Session kinds the user can create and open. Free plan (self-registered
 * accounts): only meetings for now; config 'free_session_kinds' overrides.
 */
function allowed_kinds(bool $isFree): array
{
    $all = ['interview', 'regular', 'mock', 'meeting', 'class'];
    if (!$isFree) {
        return $all;
    }
    $k = array_values(array_intersect($all, (array) cfg('free_session_kinds', ['meeting'])));
    return $k ?: ['meeting'];
}

/** Dashboard views the user can open: allowed session kinds + documents (+ the rest on paid plans). */
function allowed_views(array $ctx): array
{
    return $ctx['is_free']
        ? array_merge($ctx['kinds'], ['documents'])
        : array_merge($ctx['kinds'], ['resumes', 'documents', 'job']);
}

function current_license(int $uid): ?array
{
    $pdo = db();
    if (!$pdo) {
        return null;
    }
    $st = $pdo->prepare('SELECT * FROM v_user_license WHERE user_id = ?');
    $st->execute([$uid]);
    return $st->fetch() ?: null;
}
