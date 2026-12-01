<?php
// Receives the session zip the desktop app sends on «Terminar».
// POST multipart: license_key, started_at (YYYY-MM-DD_HH-MM-SS, local start
// time), mode, app_version, platform, file (.zip).
// The license key identifies the user (Google-verified email); the zip is
// stored outside the docroot at
//   asistente-app/transcripciones-desktop/<email>/<started_at>/<name>.zip
require dirname(__DIR__) . '/asistente-app/bootstrap.php';

header('Content-Type: application/json; charset=utf-8');

function reply(array $data, int $code = 200): never
{
    http_response_code($code);
    echo json_encode($data, JSON_UNESCAPED_UNICODE | JSON_UNESCAPED_SLASHES);
    exit;
}

const MAX_BYTES = 48 * 1024 * 1024; // PHP's upload_max_filesize is the real limit (2 MB on this host)

if ($_SERVER['REQUEST_METHOD'] !== 'POST') {
    reply(['ok' => false, 'error' => 'Método no permitido'], 405);
}
$pdo = db();
if (!$pdo) {
    reply(['ok' => false, 'error' => 'Base de datos no disponible'], 503);
}

$key = strtolower(trim((string) ($_POST['license_key'] ?? '')));
if (!preg_match('/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/', $key)) {
    reply(['ok' => false, 'error' => 'Clave de licencia inválida'], 400);
}
$st = $pdo->prepare(
    "SELECT l.id AS license_id, u.id AS user_id, u.email, u.status
     FROM licenses l JOIN users u ON u.id = l.user_id
     WHERE l.license_key = ? AND l.status IN ('active','trial')
       AND l.starts_at <= NOW() AND (l.expires_at IS NULL OR l.expires_at > NOW())"
);
$st->execute([$key]);
$lic = $st->fetch();
if (!$lic) {
    reply(['ok' => false, 'error' => 'Clave de licencia no encontrada o vencida'], 403);
}
if ($lic['status'] === 'blocked') {
    reply(['ok' => false, 'error' => 'Cuenta bloqueada'], 403);
}

$started = (string) ($_POST['started_at'] ?? '');
$dt = DateTime::createFromFormat('!Y-m-d_H-i-s', $started);
if (!$dt || $dt->format('Y-m-d_H-i-s') !== $started) {
    reply(['ok' => false, 'error' => 'Fecha de inicio inválida'], 400);
}

$f = $_FILES['file'] ?? null;
if (!$f || ($f['error'] ?? UPLOAD_ERR_NO_FILE) !== UPLOAD_ERR_OK || !is_uploaded_file($f['tmp_name'])) {
    reply(['ok' => false, 'error' => 'No llegó el archivo (código ' . (int) ($f['error'] ?? -1) . ')'], 400);
}
if ($f['size'] <= 0 || $f['size'] > MAX_BYTES) {
    reply(['ok' => false, 'error' => 'Archivo demasiado grande'], 413);
}
$fh = fopen($f['tmp_name'], 'rb');
$magic = fread($fh, 4);
fclose($fh);
if ($magic !== "PK\x03\x04") {
    reply(['ok' => false, 'error' => 'El archivo no es un zip'], 400);
}

// <email>/<started_at>/ — the email as-is (lowercase, safe characters only).
$email = strtolower(preg_replace('/[^A-Za-z0-9@._+-]/', '_', $lic['email']));
$name = preg_replace('/[^A-Za-z0-9._-]+/', '_', pathinfo((string) $f['name'], PATHINFO_FILENAME));
$name = trim(substr($name, 0, 100), '._-') ?: $started;
$rel = "$email/$started";
$root = dirname(__DIR__) . '/asistente-app/transcripciones-desktop';
$dir = "$root/$rel";
if (!is_dir($dir) && !mkdir($dir, 0750, true)) {
    reply(['ok' => false, 'error' => 'No se pudo crear la carpeta'], 500);
}
if (!is_file("$root/.htaccess")) {
    @file_put_contents("$root/.htaccess", "Require all denied\n");
}
$file = "$name.zip";
for ($i = 2; is_file("$dir/$file"); $i++) {
    $file = "{$name}_$i.zip";
}
if (!move_uploaded_file($f['tmp_name'], "$dir/$file")) {
    reply(['ok' => false, 'error' => 'No se pudo guardar el archivo'], 500);
}

$mode = in_array($_POST['mode'] ?? '', ['interview', 'meeting', 'class'], true) ? $_POST['mode'] : null;
$pdo->prepare(
    'INSERT INTO desktop_uploads (user_id, license_id, started_at, mode, rel_path, size_bytes, app_version, platform)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?)'
)->execute([
    (int) $lic['user_id'], (int) $lic['license_id'], $dt->format('Y-m-d H:i:s'), $mode, "$rel/$file",
    (int) $f['size'], substr((string) ($_POST['app_version'] ?? ''), 0, 32) ?: null,
    substr((string) ($_POST['platform'] ?? ''), 0, 16) ?: null,
]);

reply(['ok' => true, 'folder' => $rel]);
