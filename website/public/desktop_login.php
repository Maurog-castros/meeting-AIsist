<?php
// Desktop app login. The app opens this page in the system browser with
//   ?port=<loopback port>&state=<random>&challenge=<sha256 hex of its verifier>
// The user signs in with Google (as on the website) and confirms; we then
// redirect to http://127.0.0.1:<port>/callback?code=…&state=… and the app
// exchanges the one-time code at desktop_token.php.
require dirname(__DIR__) . '/asistente-app/bootstrap.php';
require dirname(__DIR__) . '/asistente-app/ui.php';

$port = (int) ($_GET['port'] ?? $_POST['port'] ?? 0);
$state = (string) ($_GET['state'] ?? $_POST['state'] ?? '');
$challenge = strtolower((string) ($_GET['challenge'] ?? $_POST['challenge'] ?? ''));
$valid = $port >= 1024 && $port <= 65535
    && preg_match('/^[A-Za-z0-9_-]{16,128}$/', $state)
    && preg_match('/^[0-9a-f]{64}$/', $challenge);

function page(string $title, string $body): never
{
    ?><!doctype html>
<html lang="es">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title><?= h($title) ?> · Asistente</title>
<link rel="preconnect" href="https://fonts.googleapis.com">
<link rel="stylesheet" href="https://fonts.googleapis.com/css2?family=Inter:wght@400;500;600;700&display=swap">
<link rel="stylesheet" href="<?= h(asset('/assets/app.css')) ?>">
</head>
<body class="login-body">
<main class="login-card">
  <div class="brand brand-lg"><?= icon('sparkles', 22) ?><span>Asistente</span></div>
  <?= $body ?>
</main>
</body>
</html>
<?php
    exit;
}

if (!$valid) {
    page('App de escritorio', '<h1>Enlace inválido</h1><p class="muted">Vuelve a la app y pulsa «Iniciar sesión» otra vez.</p>');
}

$self = '/desktop_login.php?' . http_build_query(['port' => $port, 'state' => $state, 'challenge' => $challenge]);
if (empty($_SESSION['user'])) {
    // auth_callback brings the user back here. Google posts the callback
    // cross-site, where the Lax session cookie is not sent: use a short-lived
    // SameSite=None cookie instead.
    setcookie('asistente_after', $self, [
        'expires' => time() + 900, 'path' => '/', 'secure' => true, 'httponly' => true, 'samesite' => 'None',
    ]);
    require dirname(__DIR__) . '/asistente-app/views/login.php';
    exit;
}

$ctx = load_app_context();
if (!$ctx['db'] || !$ctx['uid']) {
    page('App de escritorio', '<h1>No disponible</h1><p class="muted">La base de datos no responde. Intenta de nuevo en un momento.</p>');
}

if ($_SERVER['REQUEST_METHOD'] === 'POST') {
    if (!hash_equals(csrf_token(), (string) ($_POST['csrf'] ?? ''))) {
        page('App de escritorio', '<h1>Sesión expirada</h1><p class="muted">Vuelve a la app y pulsa «Iniciar sesión» otra vez.</p>');
    }
    $code = bin2hex(random_bytes(32));
    $ctx['db']->prepare('DELETE FROM desktop_codes WHERE expires_at < NOW() - INTERVAL 1 DAY')->execute();
    $ctx['db']->prepare(
        'INSERT INTO desktop_codes (code_hash, user_id, challenge, expires_at) VALUES (?, ?, ?, NOW() + INTERVAL 5 MINUTE)'
    )->execute([hash('sha256', $code), $ctx['uid'], $challenge]);
    header('Location: http://127.0.0.1:' . $port . '/callback?' . http_build_query(['code' => $code, 'state' => $state]));
    exit;
}

$u = $ctx['user'];
$plan = $ctx['license']['plan_name'] ?? 'sin licencia';
ob_start(); ?>
  <h1>Conectar la app</h1>
  <p class="muted">La app de escritorio quedará conectada a tu cuenta y recibirá tu licencia (<?= h($plan) ?>) y las claves de acceso.</p>
  <p style="margin:-12px 0 22px"><b><?= h($u['name'] ?? '') ?></b><br><span class="muted"><?= h($u['email']) ?></span></p>
  <form method="post" action="/desktop_login.php">
    <input type="hidden" name="csrf" value="<?= h(csrf_token()) ?>">
    <input type="hidden" name="port" value="<?= (int) $port ?>">
    <input type="hidden" name="state" value="<?= h($state) ?>">
    <input type="hidden" name="challenge" value="<?= h($challenge) ?>">
    <button class="btn btn-green btn-block" type="submit">Conectar app de escritorio</button>
  </form>
  <p class="muted" style="margin:16px 0 0;font-size:13px">¿No es tu cuenta? <a href="/logout.php" style="color:inherit">Cerrar sesión</a></p>
<?php
page('Conectar la app', ob_get_clean());
