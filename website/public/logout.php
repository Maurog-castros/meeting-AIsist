<?php
require dirname(__DIR__) . '/asistente-app/bootstrap.php';
$_SESSION = [];
session_destroy();
setcookie('asistente_sid', '', ['expires' => time() - 3600, 'path' => '/', 'secure' => true, 'httponly' => true, 'samesite' => 'Lax']);
header('Location: /');
