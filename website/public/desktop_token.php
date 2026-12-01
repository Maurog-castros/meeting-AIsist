<?php
// Desktop app: exchanges the one-time code from desktop_login.php for the
// user's license and access keys. POST: code, verifier (PKCE: sha256(verifier)
// must equal the challenge given when the code was issued).
require dirname(__DIR__) . '/asistente-app/bootstrap.php';

header('Content-Type: application/json; charset=utf-8');
header('Cache-Control: no-store');

function reply(array $data, int $code = 200): never
{
    http_response_code($code);
    echo json_encode($data, JSON_UNESCAPED_UNICODE | JSON_UNESCAPED_SLASHES);
    exit;
}

if ($_SERVER['REQUEST_METHOD'] !== 'POST') {
    reply(['ok' => false, 'error' => 'Método no permitido'], 405);
}
$pdo = db();
if (!$pdo) {
    reply(['ok' => false, 'error' => 'Base de datos no disponible'], 503);
}
$code = (string) ($_POST['code'] ?? '');
$verifier = (string) ($_POST['verifier'] ?? '');
if (!preg_match('/^[0-9a-f]{64}$/', $code) || !preg_match('/^[A-Za-z0-9_-]{43,128}$/', $verifier)) {
    reply(['ok' => false, 'error' => 'Solicitud inválida'], 400);
}

$pdo->beginTransaction();
$st = $pdo->prepare('SELECT * FROM desktop_codes WHERE code_hash = ? FOR UPDATE');
$st->execute([hash('sha256', $code)]);
$row = $st->fetch();
if (!$row || $row['used_at'] !== null || strtotime($row['expires_at']) < time()
    || !hash_equals($row['challenge'], hash('sha256', $verifier))) {
    $pdo->rollBack();
    reply(['ok' => false, 'error' => 'Código inválido o vencido: vuelve a iniciar sesión'], 403);
}
$pdo->prepare('UPDATE desktop_codes SET used_at = NOW() WHERE id = ?')->execute([$row['id']]);
$pdo->commit();

$st = $pdo->prepare('SELECT email, name, status FROM users WHERE id = ?');
$st->execute([(int) $row['user_id']]);
$user = $st->fetch();
if (!$user || $user['status'] === 'blocked') {
    reply(['ok' => false, 'error' => 'Cuenta bloqueada'], 403);
}
$lic = current_license((int) $row['user_id']);
if (!$lic || empty($lic['license_key'])) {
    reply(['ok' => false, 'error' => 'Tu cuenta no tiene una licencia vigente'], 403);
}

// Access keys go only to the plans listed in config (default: paid ones).
$plans = cfg('desktop_key_plans', ['pro', 'lifetime']);
$env = [];
if (in_array($lic['plan_code'], $plans, true)) {
    $env = array_filter([
        'IAMIKO_TOKEN' => (string) cfg('iamiko_token', ''),
        'STT_TOKEN'    => (string) cfg('stt_token', ''),
    ] + (array) cfg('desktop_extra_env', []), fn ($v) => $v !== '');
}

reply([
    'ok'          => true,
    'email'       => $user['email'],
    'name'        => $user['name'],
    'plan'        => $lic['plan_name'],
    'plan_code'   => $lic['plan_code'],
    'license_key' => $lic['license_key'],
    'env'         => (object) $env,
    'keys_denied' => !$env,
]);
