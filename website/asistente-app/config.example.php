<?php
// Copiar a config.php en el servidor: /home/maurocastro/asistente-app/config.php
// (fuera de la carpeta pública). No commitear config.php.
return [
    'google_client_id' => '1048911378054-t4jmuj7l4uj258sqkgk2teghgnaanuo1.apps.googleusercontent.com',

    'db_host' => 'localhost',
    'db_name' => 'maurocastro_asistente',
    'db_user' => '',   // usuario MySQL creado en cPanel
    'db_pass' => '',   // su contraseña

    // Gateway IA (mismo que la app de escritorio: IAMIKO_TOKEN / STT_TOKEN de claves.env).
    'iamiko_token' => '',   // chat: https://ia.iamiko.cl/vscode/v1 (solo servidor)
    'stt_token'    => '',   // STT en vivo: wss://stt.iamiko.cl/v1/listen (se entrega al navegador del usuario logueado)
    // Opcionales:
    // 'iamiko_base_url' => 'https://ia.iamiko.cl/vscode/v1',
    // 'chat_model'      => 'auto-vscode',
    // 'vision_model'    => '',          // modelo con visión para capturas (vacío = chat_model)
    // 'stt_url'         => 'wss://stt.iamiko.cl/v1/listen',
    // 'voice_lab' => false, // Prueba local sin identificación ni almacenamiento persistente.
    // 'stt_grant_url' => '', // Emisor HTTPS de credenciales de sesión, si el gateway lo admite.
    // 'stt_grant_secret' => '', // Solo servidor.
    // 'stt_require_grant' => true, // Bloquea el modo directo sin emisor.
    // 'stt_model'       => 'nova-2',
    // 'free_session_minutes' => 10,     // límite por sesión en plan gratis (0 = sin límite)
    // 'free_session_kinds'   => ['meeting'], // tipos de sesión del plan gratis (registro con Google)

    // Emails que entran como admin con licencia vitalicia.
    'admin_emails' => ['maurog.castros@gmail.com'],
    // Emails con licencia vitalicia sin ser admin (se otorga en su próximo login).
    'lifetime_emails' => [],
    // Planes que reciben iamiko_token / stt_token al iniciar sesión en la app de escritorio.
    // 'desktop_key_plans' => ['pro', 'lifetime'],
    // Variables extra para claves.env de la app, ej. ['DEEPGRAM_API_KEY' => '...'].
    // 'desktop_extra_env' => [],
];
