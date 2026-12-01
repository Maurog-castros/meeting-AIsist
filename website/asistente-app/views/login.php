<?php
$error = $_GET['error'] ?? null;
$errors = [
    'csrf'    => 'La sesión de Google expiró. Intenta de nuevo.',
    'token'   => 'No se pudo verificar tu cuenta de Google.',
    'blocked' => 'Tu cuenta está bloqueada.',
];
?><!doctype html>
<html lang="es">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>Asistente · Iniciar sesión</title>
<link rel="preconnect" href="https://fonts.googleapis.com">
<link rel="stylesheet" href="https://fonts.googleapis.com/css2?family=Inter:wght@400;500;600;700&display=swap">
<link rel="stylesheet" href="<?= h(asset('/assets/app.css')) ?>">
</head>
<body class="login-body">
<main class="login-card">
  <div class="brand brand-lg"><?= icon('sparkles', 22) ?><span>Asistente</span></div>
  <h1>Bienvenido</h1>
  <p class="muted">Tu copiloto para entrevistas y llamadas. Inicia sesión para continuar.</p>
  <?php if ($error): ?><div class="alert"><?= h($errors[$error] ?? 'Error de autenticación.') ?></div><?php endif; ?>
  <script src="https://accounts.google.com/gsi/client" async></script>
  <div id="g_id_onload"
       data-client_id="<?= h(cfg('google_client_id')) ?>"
       data-ux_mode="redirect"
       data-login_uri="https://asistente.maurocastro.cl/auth/google/callback"
       data-auto_prompt="false"></div>
  <div class="gbtn">
    <div class="g_id_signin" data-type="standard" data-size="large" data-theme="outline"
         data-text="signin_with" data-shape="pill" data-locale="es" data-logo_alignment="left" data-width="300"></div>
  </div>
  <div class="login-sep"><span>¿Aún no tienes cuenta?</span></div>
  <section class="signup" id="registro">
    <p class="muted">Regístrate gratis con tu cuenta de Google. El plan gratuito incluye <b>reuniones</b>:
      notas en vivo, respuestas sugeridas cuando te preguntan a ti y resumen al terminar.</p>
    <div class="gbtn">
      <div class="g_id_signin" data-type="standard" data-size="large" data-theme="filled_blue"
           data-text="signup_with" data-shape="pill" data-locale="es" data-logo_alignment="left" data-width="300"></div>
    </div>
  </section>
  <p class="muted" style="margin:22px 0 0;font-size:13px"><a href="/descargar.php" style="color:inherit">Descargar la app para Windows o Mac</a></p>
</main>
</body>
</html>
