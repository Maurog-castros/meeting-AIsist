<?php
require dirname(__DIR__) . '/asistente-app/bootstrap.php';
require dirname(__DIR__) . '/asistente-app/ui.php';

if (empty($_SESSION['user'])) {
    header('Location: /');
    exit;
}
$ctx = load_app_context();
$session = null;
if ($ctx['db']) {
    $st = $ctx['db']->prepare('SELECT * FROM call_sessions WHERE id = ? AND user_id = ?');
    $st->execute([(int) ($_GET['id'] ?? 0), $ctx['uid']]);
    $session = $st->fetch() ?: null;
}
if (!$session) {
    header('Location: /');
    exit;
}
$st = $ctx['db']->prepare('SELECT role, content, meta, created_at FROM call_messages WHERE session_id = ? ORDER BY id');
$st->execute([$session['id']]);
$messages = $st->fetchAll();
$view = 'transcript';
require dirname(__DIR__) . '/asistente-app/views/app.php';
