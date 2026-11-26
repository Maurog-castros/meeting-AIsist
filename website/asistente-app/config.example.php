<?php
// Copiar a config.php en el servidor: /home/maurocastro/asistente-app/config.php
// (fuera de la carpeta pública). No commitear config.php.
return [
    'google_client_id' => '1048911378054-t4jmuj7l4uj258sqkgk2teghgnaanuo1.apps.googleusercontent.com',

    'db_host' => 'localhost',
    'db_name' => 'maurocastro_asistente',
    'db_user' => '',   // usuario MySQL creado en cPanel
    'db_pass' => '',   // su contraseña

    // Emails que entran como admin con licencia vitalicia.
    'admin_emails' => ['maurog.castros@gmail.com'],
];
