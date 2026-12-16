<?php
declare(strict_types=1);

// Optional server-to-server contract. A configured issuer must never fall back to a master token.
function request_stt_grant(string $issuer, string $secret, array $claims, ?callable $send = null): array
{
    if (parse_url($issuer, PHP_URL_SCHEME) !== 'https' || !$secret) {
        throw new RuntimeException('Invalid STT issuer configuration');
    }
    $request = json_encode($claims, JSON_THROW_ON_ERROR);
    if ($send) {
        $result = $send($request);
    } else {
        $ch = curl_init($issuer);
        curl_setopt_array($ch, [
            CURLOPT_RETURNTRANSFER => true, CURLOPT_TIMEOUT => 6, CURLOPT_CONNECTTIMEOUT => 3,
            CURLOPT_POST => true, CURLOPT_POSTFIELDS => $request,
            CURLOPT_HTTPHEADER => ['Content-Type: application/json', 'Authorization: Bearer '.$secret],
        ]);
        $raw = curl_exec($ch);
        $status = curl_getinfo($ch, CURLINFO_HTTP_CODE);
        curl_close($ch);
        if ($status !== 200 || !is_string($raw)) throw new RuntimeException('STT issuer unavailable');
        $result = json_decode($raw, true, 8, JSON_THROW_ON_ERROR);
    }
    $token = $result['token'] ?? '';
    $expires = $result['expires_at'] ?? 0;
    if (!is_string($token) || !preg_match('/^[A-Za-z0-9_.~-]{16,4096}$/D', $token)
        || hash_equals($secret, $token) || !is_int($expires) || $expires <= time()+3
        || $expires > $claims['expires_at'] || ($result['user_id'] ?? null) !== $claims['user_id']
        || ($result['session_id'] ?? null) !== $claims['session_id']) {
        throw new RuntimeException('Invalid STT grant');
    }
    return ['token'=>$token, 'expires_at'=>$expires];
}
