<?php
if (PHP_SAPI !== 'cli') exit;
require __DIR__.'/../website/asistente-app/stt_grant.php';
$claims=['user_id'=>7,'session_id'=>21,'expires_at'=>time()+60];
$secret=str_repeat('S',32);
$valid=['token'=>str_repeat('T',32),'expires_at'=>time()+45]+$claims;
function issue($response) {
    global $claims, $secret;
    return request_stt_grant('https://test.invalid/grant',$secret,$claims,fn($body)=>$response);
}
if (issue($valid)['token']!==$valid['token']) exit(1);
foreach ([['user_id'=>9],['session_id'=>22],['expires_at'=>time()-1],['expires_at'=>time()+300],['token'=>$secret],['token'=>'']] as $change) {
    try { issue($change+$valid); exit(1); }
    catch (RuntimeException $expected) {}
}
echo "STT grant OK (7 cases)\n";
