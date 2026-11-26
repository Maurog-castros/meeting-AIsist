<?php
// JSON API for the dashboard. POST only, same-origin, CSRF token in X-CSRF-Token header.
require dirname(__DIR__) . '/asistente-app/bootstrap.php';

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
        $company = trim((string) ($in['company'] ?? ''));
        if ($company === '') {
            out(['error' => 'La empresa es obligatoria'], 422);
        }
        $kind = in_array($in['kind'] ?? '', ['interview', 'regular', 'mock'], true) ? $in['kind'] : 'interview';
        $lang = ($in['language'] ?? 'es') === 'en' ? 'en' : 'es';
        $resume = (int) ($in['resume_file_id'] ?? 0) ?: null;
        if ($resume) {
            $st = $pdo->prepare("SELECT id FROM user_files WHERE id = ? AND user_id = ? AND kind = 'resume'");
            $st->execute([$resume, $uid]);
            $resume = $st->fetchColumn() ? $resume : null;
        }
        $pdo->prepare(
            'INSERT INTO call_sessions (user_id, kind, company, role, language, notes, resume_file_id, is_free)
             VALUES (?, ?, ?, ?, ?, ?, ?, ?)'
        )->execute([
            $uid, $kind, mb_substr($company, 0, 120),
            mb_substr(trim((string) ($in['role'] ?? '')), 0, 160) ?: null,
            $lang,
            mb_substr(trim((string) ($in['notes'] ?? '')), 0, 4000) ?: null,
            $resume,
            $ctx['is_free'] ? 1 : 0,
        ]);
        out(['ok' => true, 'id' => (int) $pdo->lastInsertId(), 'kind' => $kind]);

    case 'start_session':
        $s = $ownSession((int) ($in['id'] ?? 0));
        if ($s['status'] !== 'ready') {
            out(['error' => 'La sesión ya fue iniciada'], 409);
        }
        $pdo->prepare("UPDATE call_sessions SET status = 'live', started_at = NOW() WHERE id = ?")->execute([$s['id']]);
        out(['ok' => true]);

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
        $pdo->prepare('DELETE FROM call_sessions WHERE id = ?')->execute([$s['id']]);
        out(['ok' => true]);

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
        $pdo->prepare('INSERT INTO user_files (user_id, kind, original_name, stored_name, mime, size_bytes) VALUES (?, ?, ?, ?, ?, ?)')
            ->execute([$uid, $kind, $name, $stored, $mime, (int) $f['size']]);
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

    default:
        out(['error' => 'Acción desconocida'], 400);
}
