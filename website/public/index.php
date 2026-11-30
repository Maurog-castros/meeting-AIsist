<?php
require dirname(__DIR__) . '/asistente-app/bootstrap.php';
require dirname(__DIR__) . '/asistente-app/ui.php';

$user = $_SESSION['user'] ?? null;
if (!$user) {
    require dirname(__DIR__) . '/asistente-app/views/login.php';
    exit;
}

$ctx = load_app_context();
$view = $_GET['view'] ?? 'interview';
if (!in_array($view, ['interview', 'regular', 'mock', 'meeting', 'class', 'resumes', 'documents', 'job'], true)) {
    $view = 'interview';
}

if ($ctx['db'] && in_array($view, ['interview', 'regular', 'mock', 'meeting', 'class'], true)) {
    $st = $ctx['db']->prepare('SELECT * FROM call_sessions WHERE user_id = ? AND kind = ? ORDER BY created_at DESC');
    $st->execute([$ctx['uid'], $view]);
    $sessions = $st->fetchAll();
    $st = $ctx['db']->prepare("SELECT id, original_name FROM user_files WHERE user_id = ? AND kind = 'resume' ORDER BY created_at DESC");
    $st->execute([$ctx['uid']]);
    $resumes = $st->fetchAll();
    $memItems = [];
    if (in_array($view, ['meeting', 'class'], true)) {
        // Open "pendientes" / "tareas" carried over between meetings or classes.
        $st = $ctx['db']->prepare('SELECT m.id, m.text, m.owner, m.due, m.created_at, m.session_id, s.company
            FROM memory_items m LEFT JOIN call_sessions s ON s.id = m.session_id
            WHERE m.user_id = ? AND m.kind = ? AND m.done = 0 ORDER BY m.id DESC LIMIT 100');
        $st->execute([$ctx['uid'], $view]);
        $memItems = $st->fetchAll();
    }
} elseif ($ctx['db'] && in_array($view, ['resumes', 'documents'], true)) {
    $st = $ctx['db']->prepare('SELECT * FROM user_files WHERE user_id = ? AND kind = ? ORDER BY created_at DESC');
    $st->execute([$ctx['uid'], $view === 'resumes' ? 'resume' : 'document']);
    $files = $st->fetchAll();
}

require dirname(__DIR__) . '/asistente-app/views/app.php';
