<?php
require dirname(__DIR__) . '/asistente-app/bootstrap.php';

if (empty($_SESSION['user'])) {
    http_response_code(401);
    exit;
}
$ctx = load_app_context();
if (!$ctx['db']) {
    http_response_code(503);
    exit;
}
$st = $ctx['db']->prepare('SELECT * FROM user_files WHERE id = ? AND user_id = ?');
$st->execute([(int) ($_GET['id'] ?? 0), $ctx['uid']]);
$f = $st->fetch();
$path = $f ? uploads_dir() . '/' . basename(trim($f['stored_name'])) : null;
if (!$f || !is_file($path)) {
    http_response_code(404);
    exit('Archivo no encontrado');
}
$ascii = preg_replace('/[^A-Za-z0-9._-]/', '_', $f['original_name']);
header('Content-Type: ' . $f['mime']);
header('Content-Length: ' . filesize($path));
header('X-Content-Type-Options: nosniff');
header("Content-Disposition: attachment; filename=\"$ascii\"; filename*=UTF-8''" . rawurlencode($f['original_name']));
readfile($path);
