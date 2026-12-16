<?php
require dirname(__DIR__) . '/asistente-app/bootstrap.php';
require dirname(__DIR__) . '/asistente-app/ui.php';
require dirname(__DIR__) . '/asistente-app/ai.php';

if (empty($_SESSION['user'])) {
    header('Location: /');
    exit;
}
$ctx = load_app_context();
if (!$ctx['db']) {
    header('Location: /');
    exit;
}
$pdo = $ctx['db'];
$st = $pdo->prepare('SELECT * FROM call_sessions WHERE id = ? AND user_id = ?');
$st->execute([(int) ($_GET['id'] ?? 0), $ctx['uid']]);
$session = $st->fetch();
if (!$session) {
    header('Location: /');
    exit;
}
if (!in_array($session['kind'], $ctx['kinds'], true) && $session['status'] !== 'ended') {
    // Free plan: only meetings can be run (ended sessions stay readable below).
    header('Location: /');
    exit;
}
if ($session['status'] === 'ended') {
    header('Location: /session.php?id=' . (int) $session['id']);
    exit;
}
$st = $pdo->prepare('SELECT default_prefs FROM users WHERE id = ?');
$st->execute([$ctx['uid']]);
$prefs = session_prefs($session, $st->fetchColumn() ?: null);

$st = $pdo->prepare('SELECT id, kind, original_name FROM user_files WHERE user_id = ? ORDER BY created_at DESC');
$st->execute([$ctx['uid']]);
$userFiles = $st->fetchAll();

// Messages already saved (resuming a live session after a reload).
$st = $pdo->prepare('SELECT role, content, meta, UNIX_TIMESTAMP(created_at) AS ts FROM call_messages WHERE session_id = ? ORDER BY id DESC LIMIT 300');
$st->execute([$session['id']]);
$history = array_reverse($st->fetchAll());

// Meeting / class: open items from previous sessions (a note that only restates one is dropped).
$openItems = [];
if (in_array($session['kind'], ['meeting', 'class'], true)) {
    $st = $pdo->prepare('SELECT text FROM memory_items WHERE user_id = ? AND kind = ? AND done = 0 ORDER BY id DESC LIMIT 60');
    $st->execute([$ctx['uid'], $session['kind'] === 'class' ? 'class' : 'meeting']);
    $openItems = $st->fetchAll(PDO::FETCH_COLUMN);
}

$boot = [
    'session' => [
        'id'         => (int) $session['id'],
        'kind'       => $session['kind'],
        'company'    => $session['company'],
        'role'       => (string) $session['role'],
        'notes'      => (string) $session['notes'],
        'language'   => $session['language'],
        'resume'     => $session['resume_file_id'] ? (int) $session['resume_file_id'] : null,
        'status'     => $session['status'],
        'started_at' => $session['started_at'] ? strtotime($session['started_at']) : null,
        'is_free'    => (bool) $session['is_free'],
    ],
    'prefs'       => $prefs,
    'voice_lab' => (bool)cfg('voice_lab',false),
    'explicit_auto' => array_key_exists('auto_answer', (array)json_decode((string)($session['prefs'] ?? ''), true)),
    'free_limit'  => (int) cfg('free_session_minutes', 10) * 60,
    'files'       => array_map(fn($f) => ['id' => (int) $f['id'], 'kind' => $f['kind'], 'name' => $f['original_name']], $userFiles),
    'history'     => $history,
    'open_items'  => $openItems,
    'kinds'       => $ctx['kinds'],
    'user'        => ['name' => $ctx['user']['name'] ?? '', 'picture' => $ctx['user']['picture'] ?? ''],
];

require dirname(__DIR__) . '/asistente-app/views/call.php';
