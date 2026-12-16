<?php
// Streams an AI answer for a live session as Server-Sent Events:
//   data: {"t":"<delta>"}   ...   data: {"done":true}   |   data: {"error":"..."}
require dirname(__DIR__) . '/asistente-app/bootstrap.php';
require dirname(__DIR__) . '/asistente-app/ai.php';
require dirname(__DIR__) . '/asistente-app/meeting.php';

header('Content-Type: text/event-stream; charset=utf-8');
header('Cache-Control: no-cache, no-transform');
header('X-Accel-Buffering: no');

function sse(array $payload): void
{
    echo 'data: ' . json_encode($payload, JSON_UNESCAPED_UNICODE) . "\n\n";
    @ob_flush();
    flush();
}

function fail(string $msg, int $code = 400): never
{
    http_response_code($code);
    sse(['error' => $msg]);
    exit;
}

if ($_SERVER['REQUEST_METHOD'] !== 'POST') fail('Método no permitido', 405);
if (empty($_SESSION['user'])) fail('Sesión expirada', 401);
if (!hash_equals(csrf_token(), $_SERVER['HTTP_X_CSRF_TOKEN'] ?? '')) fail('Token inválido, recarga la página', 403);

$ctx = load_app_context();
$pdo = $ctx['db'];
if (!$pdo) fail('Base de datos no disponible', 503);
session_write_close(); // don't block other requests from this user while streaming

$in = json_decode((string) file_get_contents('php://input'), true) ?: [];
$st = $pdo->prepare('SELECT * FROM call_sessions WHERE id = ? AND user_id = ?');
$st->execute([(int) ($in['id'] ?? 0), $ctx['uid']]);
$s = $st->fetch();
if (!$s) fail('Sesión no encontrada', 404);
if ($s['status'] !== 'live') fail('La sesión no está en curso', 409);
if (!in_array($s['kind'], $ctx['kinds'], true)) fail('Tu plan gratuito incluye solo reuniones.', 403);

$freeMin = (int) cfg('free_session_minutes', 10);
if ($s['is_free'] && $freeMin > 0 && $s['started_at'] && time() - strtotime($s['started_at']) > $freeMin * 60) {
    fail("Se acabaron los $freeMin minutos de la sesión gratis.", 402);
}

$mode = in_array($in['mode'] ?? '', ['auto', 'force', 'chat'], true) ? $in['mode'] : 'force';
$image = null;
if (!empty($in['image']) && is_string($in['image']) && preg_match('#^data:image/(jpeg|png|webp);base64,#', $in['image'])) {
    if (strlen($in['image']) > 4_500_000) fail('La captura es demasiado grande', 413);
    $image = $in['image'];
}

$st = $pdo->prepare('SELECT default_prefs FROM users WHERE id = ?');
$st->execute([$ctx['uid']]);
$prefs = session_prefs($s, $st->fetchColumn() ?: null);
[$cv, $docs] = session_sources($pdo, $ctx['uid'], $s, $prefs);

if (is_meeting_kind($s['kind'])) {
    // Meeting / class: notes, a suggested answer when the question is for you, memory of open items.
    $messages = build_meeting_messages(
        $s, $prefs, $docs,
        (string) ($in['transcript'] ?? ''),
        $mode,
        (string) ($in['chat'] ?? ''),
        $image,
        memory_context($pdo, $ctx['uid'], $s['kind'], (int) $s['id']),
        clean_user_name($prefs['user_name'] ?: ($ctx['user']['name'] ?? ''))
    );
    $maxTokens = $mode === 'auto' && !$image ? 450 : 700;
} else {
    $messages = build_answer_messages(
        $s, $prefs, $cv, $docs,
        (string) ($in['transcript'] ?? ''),
        $mode,
        (string) ($in['chat'] ?? ''),
        $image
    );
    $maxTokens = (int) min(1200, max(200, PREF_LENGTHS[$prefs['length']] / 2 + 120));
}
$g = gateway();
$selection = $prefs['model'] ?: $g['model'];
if ($selection !== $g['model'] && !in_array($selection, $_SESSION['models_cache'] ?? [], true)) {
    $selection = $g['model'];
    sse(['notice' => 'Modelo fuera de catálogo. Usando el predeterminado.']);
}
$model = $image && $g['vision'] !== '' ? $g['vision'] : $selection;

@ini_set('zlib.output_compression', '0');
while (ob_get_level() > 0) ob_end_flush();
set_time_limit(120);

try {
    $reported = null;
    gateway_stream($messages, $model, $maxTokens, fn(string $d) => sse(['t' => $d]),
        function (string $name) use (&$reported) { $reported = mb_substr($name, 0, 100); });
    sse(['done' => true, 'model' => $reported]);
} catch (Throwable $e) {
    error_log('asistente stream: ' . $e->getMessage());
    sse(['error' => $e->getMessage()]);
}
