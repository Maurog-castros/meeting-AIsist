<?php
// JSON API for the dashboard. POST only, same-origin, CSRF token in X-CSRF-Token header.
require dirname(__DIR__) . '/asistente-app/bootstrap.php';
require dirname(__DIR__) . '/asistente-app/ai.php';
require dirname(__DIR__) . '/asistente-app/meeting.php';

header('Content-Type: application/json; charset=utf-8');

function out(array $data, int $code = 200): never
{
    http_response_code($code);
    echo json_encode($data, JSON_UNESCAPED_UNICODE);
    exit;
}

if ($_SERVER['REQUEST_METHOD'] !== 'POST') {
    out(['error' => 'Método no permitido'], 405);
}
if (empty($_SESSION['user'])) {
    out(['error' => 'Sesión expirada'], 401);
}
$token = $_SERVER['HTTP_X_CSRF_TOKEN'] ?? '';
if (!hash_equals(csrf_token(), $token)) {
    out(['error' => 'Token inválido, recarga la página'], 403);
}
$ctx = load_app_context();
$pdo = $ctx['db'];
if (!$pdo) {
    out(['error' => 'Base de datos no disponible'], 503);
}
$uid = $ctx['uid'];
$action = $_GET['action'] ?? '';
$in = str_starts_with($_SERVER['CONTENT_TYPE'] ?? '', 'application/json')
    ? (json_decode((string) file_get_contents('php://input'), true) ?: [])
    : $_POST;

$ownSession = function (int $id) use ($pdo, $uid): array {
    $st = $pdo->prepare('SELECT * FROM call_sessions WHERE id = ? AND user_id = ?');
    $st->execute([$id, $uid]);
    $s = $st->fetch();
    if (!$s) {
        out(['error' => 'Sesión no encontrada'], 404);
    }
    return $s;
};

switch ($action) {
    case 'create_session':
        if ($ctx['left'] !== null && $ctx['left'] <= 0) {
            out(['error' => 'No te quedan sesiones gratis. Mejora tu plan.'], 403);
        }
        $kind = in_array($in['kind'] ?? '', SESSION_KINDS, true) ? $in['kind'] : $ctx['kinds'][0];
        if (!in_array($kind, $ctx['kinds'], true)) {
            out(['error' => 'Tu plan gratuito incluye solo reuniones. Mejora tu plan para usar este tipo de sesión.'], 403);
        }
        $company = trim((string) ($in['company'] ?? ''));
        if ($company === '') {
            out(['error' => is_meeting_kind($kind) ? 'El nombre es obligatorio' : 'La empresa es obligatoria'], 422);
        }
        $lang = ($in['language'] ?? 'es') === 'en' ? 'en' : 'es';
        $resume = (int) ($in['resume_file_id'] ?? 0) ?: null;
        if ($resume) {
            $st = $pdo->prepare("SELECT id FROM user_files WHERE id = ? AND user_id = ? AND kind = 'resume'");
            $st->execute([$resume, $uid]);
            $resume = $st->fetchColumn() ? $resume : null;
        }
        $initial = null;
        if (isset($in['prefs']) && is_array($in['prefs'])) {
            $allowed = array_flip(['auto_answer','save_transcript','model','format','length','tone','instructions']);
            $initial = array_intersect_key($in['prefs'], $allowed);
            if (!empty($initial['model']) && !in_array($initial['model'], $_SESSION['models_cache'] ?? [], true)) {
                out(['error'=>'Modelo no disponible. Elige el predeterminado.'],422);
            }
            $initial = json_encode(array_intersect_key(clean_prefs($initial), $initial));
        }
        $pdo->prepare(
            'INSERT INTO call_sessions (user_id, kind, company, role, language, notes, resume_file_id, is_free, prefs)
             VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)'
        )->execute([
            $uid, $kind, mb_substr($company, 0, 120),
            mb_substr(trim((string) ($in['role'] ?? '')), 0, 160) ?: null,
            $lang,
            mb_substr(trim((string) ($in['notes'] ?? '')), 0, 6000) ?: null,
            $resume,
            $ctx['is_free'] ? 1 : 0, $initial,
        ]);
        $newId = (int) $pdo->lastInsertId();
        if (is_meeting_kind($kind) && isset($in['user_name'])) {
            // Your name (to tell a question addressed to you): saved as a default for every meeting.
            $st = $pdo->prepare('SELECT default_prefs FROM users WHERE id = ?');
            $st->execute([$uid]);
            $d = json_decode((string) $st->fetchColumn(), true) ?: [];
            $d['user_name'] = clean_prefs(['user_name' => $in['user_name']])['user_name'];
            $pdo->prepare('UPDATE users SET default_prefs = ? WHERE id = ?')->execute([json_encode($d, JSON_UNESCAPED_UNICODE), $uid]);
        }
        out(['ok' => true, 'id' => $newId, 'kind' => $kind]);

    case 'start_session':
        $s = $ownSession((int) ($in['id'] ?? 0));
        if ($s['status'] === 'live') {
            out(['ok' => true, 'started_at' => strtotime($s['started_at'])]);
        }
        if ($s['status'] !== 'ready') {
            out(['error' => 'La sesión ya finalizó'], 409);
        }
        $pdo->prepare("UPDATE call_sessions SET status = 'live', started_at = NOW() WHERE id = ?")->execute([$s['id']]);
        out(['ok' => true, 'started_at' => time()]);

    case 'end_session':
        $s = $ownSession((int) ($in['id'] ?? 0));
        if ($s['status'] !== 'live') {
            out(['error' => 'La sesión no está en curso'], 409);
        }
        $pdo->prepare(
            "UPDATE call_sessions SET status = 'ended', ended_at = NOW(),
               duration_sec = GREATEST(0, TIMESTAMPDIFF(SECOND, started_at, NOW())) WHERE id = ?"
        )->execute([$s['id']]);
        out(['ok' => true]);

    case 'delete_session':
        $s = $ownSession((int) ($in['id'] ?? 0));
        // Its memory goes too: items it created, and items it had closed reopen.
        $pdo->prepare('DELETE FROM memory_items WHERE user_id = ? AND session_id = ?')->execute([$uid, $s['id']]);
        $pdo->prepare('UPDATE memory_items SET done = 0, done_at = NULL, done_session_id = NULL WHERE user_id = ? AND done_session_id = ?')->execute([$uid, $s['id']]);
        $pdo->prepare('DELETE FROM call_sessions WHERE id = ?')->execute([$s['id']]);
        out(['ok' => true]);

    case 'resume_text':
        header('Cache-Control: private, no-store');
        $st = $pdo->prepare("SELECT text_content FROM user_files WHERE id = ? AND user_id = ? AND kind = 'resume'");
        $st->execute([(int) ($in['id'] ?? 0), $uid]);
        $text = $st->fetchColumn();
        if ($text === false) out(['error'=>'CV no disponible'],404);
        out(['ok'=>true,'text'=>(string) $text]);

    case 'upload_file':
        $kind = ($in['kind'] ?? '') === 'resume' ? 'resume' : 'document';
        $f = $_FILES['file'] ?? null;
        if (!$f || $f['error'] !== UPLOAD_ERR_OK) {
            out(['error' => 'No se recibió el archivo'], 422);
        }
        if ($f['size'] > 10 * 1024 * 1024) {
            out(['error' => 'El archivo supera 10 MB'], 413);
        }
        $ext = strtolower(pathinfo($f['name'], PATHINFO_EXTENSION));
        $allowed = [
            'pdf'  => ['application/pdf'],
            'doc'  => ['application/msword', 'application/octet-stream', 'application/x-ole-storage', 'application/CDFV2'],
            'docx' => ['application/vnd.openxmlformats-officedocument.wordprocessingml.document', 'application/zip', 'application/octet-stream'],
            'txt'  => ['text/plain'],
            'md'   => ['text/plain', 'text/markdown', 'text/x-markdown'],
        ];
        $mime = (new finfo(FILEINFO_MIME_TYPE))->file($f['tmp_name']) ?: 'application/octet-stream';
        if (!isset($allowed[$ext]) || !in_array($mime, $allowed[$ext], true)) {
            out(['error' => 'Formato no permitido (PDF, DOC, DOCX, TXT, MD)'], 415);
        }
        $stored = bin2hex(random_bytes(16)) . '.' . $ext;
        if (!move_uploaded_file($f['tmp_name'], uploads_dir() . '/' . $stored)) {
            out(['error' => 'No se pudo guardar el archivo'], 500);
        }
        $name = mb_substr(basename(str_replace('\\', '/', $f['name'])), 0, 255);
        $text = $ext === 'pdf'
            ? mb_substr(trim((string) ($in['text'] ?? '')), 0, 200000)
            : extract_text(uploads_dir() . '/' . $stored, $ext);
        $pdo->prepare('INSERT INTO user_files (user_id, kind, original_name, stored_name, mime, size_bytes, text_content) VALUES (?, ?, ?, ?, ?, ?, ?)')
            ->execute([$uid, $kind, $name, $stored, $mime, (int) $f['size'], $text !== '' ? $text : null]);
        out(['ok' => true, 'id' => (int) $pdo->lastInsertId()]);

    case 'delete_file':
        $st = $pdo->prepare('SELECT * FROM user_files WHERE id = ? AND user_id = ?');
        $st->execute([(int) ($in['id'] ?? 0), $uid]);
        $f = $st->fetch();
        if (!$f) {
            out(['error' => 'Archivo no encontrado'], 404);
        }
        $pdo->prepare('DELETE FROM user_files WHERE id = ?')->execute([$f['id']]);
        @unlink(uploads_dir() . '/' . basename(trim($f['stored_name'])));
        out(['ok' => true]);

    case 'stt_config':
        header('Cache-Control: private, no-store');
        $s = $ownSession((int) ($in['id'] ?? 0));
        if ($s['status'] !== 'live' || !in_array($s['kind'], $ctx['kinds'], true)) {
            out(['error' => 'Se requiere una sesión activa de tu cuenta.'], 403);
        }
        $minutes = (int) cfg('free_session_minutes', 10);
        if ($s['is_free'] && $minutes > 0 && time() - strtotime($s['started_at']) >= 60 * $minutes) {
            out(['error' => 'Se acabó el tiempo de la sesión gratis.'], 403);
        }
        $issuer = (string)cfg('stt_grant_url','');
        $url = rtrim((string)cfg('stt_url','wss://stt.iamiko.cl/v1/listen'),'/');
        if (parse_url($url, PHP_URL_SCHEME) !== 'wss') out(['error'=>'La transcripción requiere WSS.'],503);
        $master = (string)cfg('stt_token','');
        if ($issuer !== '') {
            require_once dirname(__DIR__).'/asistente-app/stt_grant.php';
            $expiry = time()+60;
            if ($s['is_free'] && $minutes>0) $expiry = min($expiry,strtotime($s['started_at'])+60*$minutes);
            try {
                $grant = request_stt_grant($issuer,(string)cfg('stt_grant_secret',''),[
                    'user_id'=>(int)$uid, 'session_id'=>(int)$s['id'], 'expires_at'=>$expiry,
                    'scope'=>'transcribe', 'nonce'=>bin2hex(random_bytes(16)),
                ]);
                if (hash_equals($master,$grant['token'])) throw new RuntimeException('Invalid token');
            } catch (Throwable $e) {
                out(['error'=>'No se pudo autorizar el audio. Reintenta o continúa por texto.'],503);
            }
        } elseif (cfg('stt_require_grant',false) || $master === '') {
            out(['error'=>'Falta habilitar la autorización temporal de audio. Continúa por texto.'],503);
        } else {
            // Compatibility for existing installations until their gateway supports grants.
            $grant = ['token'=>$master];
        }
        out(['ok'=>true,'url'=>$url,'model'=>(string)cfg('stt_model','nova-2')] + $grant);

    case 'models':
        $g = gateway();
        $models = ($_SESSION['models_until'] ?? 0) > time() ? ($_SESSION['models_cache'] ?? []) : [];
        if (!$models) unset($_SESSION['models_cache']);
        if (!$models && $g['token'] !== '') {
            $ch = curl_init($g['base'] . '/models');
            curl_setopt_array($ch, [CURLOPT_RETURNTRANSFER => true, CURLOPT_TIMEOUT => 8, CURLOPT_HTTPHEADER => ['X-Iamiko-Token: ' . $g['token']]]);
            $j = json_decode((string) curl_exec($ch), true);
            curl_close($ch);
            $models = array_values(array_filter(array_map(fn($m) => is_array($m) ? ($m['id'] ?? $m['name'] ?? null) : $m, $j['data'] ?? $j['models'] ?? [])));
            if ($models) {
                $_SESSION['models_cache'] = $models;
                $_SESSION['models_until'] = time()+600;
            }
        }
        out(['ok' => true, 'default' => $g['model'], 'vision' => $g['vision'] ?? '', 'models' => $models ?: []]);

    case 'log_messages':
        $s = $ownSession((int) ($in['id'] ?? 0));
        $st = $pdo->prepare('SELECT default_prefs FROM users WHERE id = ?');
        $st->execute([$uid]);
        if (!session_prefs($s, $st->fetchColumn() ?: null)['save_transcript']) {
            out(['ok' => true, 'saved' => 0]);
        }
        $ins = $pdo->prepare('INSERT INTO call_messages (session_id, role, content, meta) VALUES (?, ?, ?, ?)');
        $n = 0;
        foreach (array_slice((array) ($in['items'] ?? []), 0, 50) as $it) {
            $role = $it['role'] ?? '';
            $content = trim((string) ($it['content'] ?? ''));
            if (!in_array($role, ['interviewer', 'you', 'question', 'answer', 'chat', 'note'], true) || $content === '') continue;
            $ins->execute([$s['id'], $role, mb_substr($content, 0, 20000), mb_substr((string) ($it['meta'] ?? ''), 0, 40) ?: null]);
            $n++;
        }
        out(['ok' => true, 'saved' => $n]);

    case 'save_prefs':
        $s = $ownSession((int) ($in['id'] ?? 0));
        $st = $pdo->prepare('SELECT default_prefs FROM users WHERE id = ?');
        $st->execute([$uid]);
        $p = clean_prefs((array) ($in['prefs'] ?? []), session_prefs($s, $st->fetchColumn() ?: null));
        $pdo->prepare('UPDATE call_sessions SET prefs = ? WHERE id = ?')->execute([json_encode($p), $s['id']]);
        out(['ok' => true, 'prefs' => $p]);

    case 'set_default_prefs':
        $p = clean_prefs((array) ($in['prefs'] ?? []));
        $keep = array_intersect_key($p, array_flip(['format', 'length', 'tone', 'star', 'filler', 'auto_answer', 'save_transcript', 'model', 'text_size', 'theme', 'opacity', 'user_name']));
        $pdo->prepare('UPDATE users SET default_prefs = ? WHERE id = ?')->execute([json_encode($keep), $uid]);
        out(['ok' => true]);

    case 'update_session':
        $s = $ownSession((int) ($in['id'] ?? 0));
        $kind = in_array($in['kind'] ?? '', SESSION_KINDS, true) ? $in['kind'] : $s['kind'];
        if (!in_array($kind, $ctx['kinds'], true)) {
            out(['error' => 'Tu plan gratuito incluye solo reuniones. Mejora tu plan para usar este tipo de sesión.'], 403);
        }
        $company = trim((string) ($in['company'] ?? $s['company']));
        if ($company === '') {
            out(['error' => is_meeting_kind($kind) ? 'El nombre es obligatorio' : 'La empresa es obligatoria'], 422);
        }
        if ($kind === 'mock' && $s['kind'] !== 'mock' && $s['status'] !== 'ready') {
            out(['error' => 'Una llamada iniciada ya no puede convertirse en práctica'], 409);
        }
        $resume = array_key_exists('resume_file_id', $in) ? ((int) $in['resume_file_id'] ?: null) : $s['resume_file_id'];
        if ($resume) {
            $st = $pdo->prepare("SELECT id FROM user_files WHERE id = ? AND user_id = ? AND kind = 'resume'");
            $st->execute([$resume, $uid]);
            $resume = $st->fetchColumn() ? $resume : null;
        }
        $st = $pdo->prepare('SELECT default_prefs FROM users WHERE id = ?');
        $st->execute([$uid]);
        $userDefaults = $st->fetchColumn() ?: null;
        $base = session_prefs($s, $userDefaults);
        $p = clean_prefs((array) ($in['prefs'] ?? []), $base);
        if ($p['model'] !== '' && $p['model'] !== $base['model'] && !in_array($p['model'], $_SESSION['models_cache'] ?? [], true)) {
            out(['error'=>'El modelo ya no está disponible. Usa el predeterminado.'],422);
        }
        if (isset($in['prefs']['user_name'])) {
            // Your name is the same in every meeting: keep it as a default too.
            $d = json_decode((string) $userDefaults, true) ?: [];
            $d['user_name'] = $p['user_name'];
            $pdo->prepare('UPDATE users SET default_prefs = ? WHERE id = ?')->execute([json_encode($d, JSON_UNESCAPED_UNICODE), $uid]);
        }
        $lang = ($in['language'] ?? $s['language']) === 'en' ? 'en' : 'es';
        $pdo->prepare('UPDATE call_sessions SET kind = ?, company = ?, role = ?, notes = ?, resume_file_id = ?, language = ?, prefs = ? WHERE id = ?')
            ->execute([
                $kind, mb_substr($company, 0, 120),
                mb_substr(trim((string) ($in['role'] ?? $s['role'])), 0, 160) ?: null,
                mb_substr(trim((string) ($in['notes'] ?? $s['notes'])), 0, 6000) ?: null,
                $resume, $lang, json_encode($p), $s['id'],
            ]);
        out(['ok' => true, 'prefs' => $p]);

    case 'summarize_session':
        // Meeting / class: summary + memory of open items (re-running replaces the previous one).
        $s = $ownSession((int) ($in['id'] ?? 0));
        if (!is_meeting_kind($s['kind'])) {
            out(['error' => 'Solo las reuniones y clases tienen resumen'], 422);
        }
        $transcript = mb_substr(trim((string) ($in['transcript'] ?? '')), -60000);
        if ($transcript === '') {
            $transcript = saved_transcript($pdo, $s);
        }
        if (trim($transcript) === '') {
            out(['error' => $s['kind'] === 'class' ? 'No hay clase para resumir' : 'No hay conversación para resumir'], 422);
        }
        session_write_close();
        set_time_limit(150);
        $messages = build_summary_messages($s, memory_context($pdo, $uid, $s['kind'], (int) $s['id'], 4), $transcript);
        try {
            $raw = gateway_stream($messages, gateway()['model'], 1600, fn(string $d) => null);
        } catch (Throwable $e) {
            error_log('asistente summary: ' . $e->getMessage());
            out(['error' => 'No se pudo generar el resumen: ' . $e->getMessage()], 502);
        }
        $json = parse_summary_json($raw);
        if (!$json) {
            out(['error' => 'El modelo no devolvió un resumen válido. Intenta de nuevo.'], 502);
        }
        out(['ok' => true, 'summary' => apply_summary($pdo, $uid, $s, normalize_summary($json))]);

    case 'set_item_done':
        $pdo->prepare('UPDATE memory_items SET done = ?, done_at = IF(? = 1, NOW(), NULL), done_session_id = NULL WHERE id = ? AND user_id = ?')
            ->execute([empty($in['done']) ? 0 : 1, empty($in['done']) ? 0 : 1, (int) ($in['id'] ?? 0), $uid]);
        out(['ok' => true]);

    case 'delete_item':
        $pdo->prepare('DELETE FROM memory_items WHERE id = ? AND user_id = ?')->execute([(int) ($in['id'] ?? 0), $uid]);
        out(['ok' => true]);

    default:
        out(['error' => 'Acción desconocida'], 400);
}
