<?php
// Receives the POST from Google Identity Services (ux_mode=redirect):
// fields "credential" (ID token JWT) and "g_csrf_token" (double-submit with cookie).
require dirname(__DIR__) . '/asistente-app/bootstrap.php';

if ($_SERVER['REQUEST_METHOD'] !== 'POST') {
    header('Location: /');
    exit;
}

$cookieCsrf = $_COOKIE['g_csrf_token'] ?? '';
$postCsrf = $_POST['g_csrf_token'] ?? '';
if ($cookieCsrf === '' || !hash_equals($cookieCsrf, $postCsrf)) {
    header('Location: /?error=csrf');
    exit;
}

$claims = verify_google_id_token((string) ($_POST['credential'] ?? ''));
if (!$claims) {
    header('Location: /?error=token');
    exit;
}

$uid = null;
try {
    $uid = upsert_user($claims);
} catch (Throwable $e) {
    error_log('asistente upsert: ' . $e->getMessage());
}

if ($uid && ($pdo = db())) {
    $st = $pdo->prepare('SELECT status FROM users WHERE id = ?');
    $st->execute([$uid]);
    if ($st->fetchColumn() === 'blocked') {
        header('Location: /?error=blocked');
        exit;
    }
}

$after = (string) ($_COOKIE['asistente_after'] ?? '');
if ($after !== '') {
    setcookie('asistente_after', '', ['expires' => time() - 3600, 'path' => '/', 'secure' => true, 'httponly' => true, 'samesite' => 'None']);
}
session_regenerate_id(true);
$_SESSION['user'] = [
    'id'      => $uid,
    'sub'     => $claims['sub'],
    'email'   => $claims['email'],
    'name'    => $claims['name'] ?? null,
    'picture' => $claims['picture'] ?? null,
];
// Only back to our own desktop login page (set by desktop_login.php).
header('Location: ' . (str_starts_with($after, '/desktop_login.php?') ? $after : '/'));
