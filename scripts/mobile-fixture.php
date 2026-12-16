<?php
// CLI-only view fixture. Browser traffic is intercepted in mobile-smoke.py.
if (PHP_SAPI !== 'cli') exit;
require __DIR__.'/../website/asistente-app/ui.php';
require __DIR__.'/../website/asistente-app/ai.php';

function h($s){return htmlspecialchars($s);}
function csrf_token(){return 'fixture';}
$session=['id'=>1,'kind'=>'interview','company'=>'Ejemplo','role'=>'SRE','notes'=>'','language'=>'es','resume'=>null,'status'=>'ready','started_at'=>null,'is_free'=>false];
$prefs=default_prefs();
$boot=['voice_lab'=>true,'session'=>$session,'prefs'=>$prefs,'files'=>[],'kinds'=>['interview','meeting'],'user'=>['name'=>'Caso','picture'=>''],'history'=>[],'open_items'=>[],'free_limit'=>600];
if (($argv[1]??'')==='create'){
    $view='interview';
    $ctx=['user'=>$boot['user'],'uid'=>1,'left'=>null,'kinds'=>$boot['kinds'],'db'=>new class {
        function prepare($sql){return $this;}
        function execute($args){}
        function fetchAll(){return [["id"=>1,"original_name"=>"Prueba.pdf"]];}
        function fetchColumn(){return null;}
    }];
    echo '<meta charset="utf-8"><meta name="csrf" content="fixture"><meta name="viewport" content="width=device-width, initial-scale=1"><link rel="stylesheet" href="/assets/app.css">';
    require __DIR__.'/../website/asistente-app/views/create_modal.php';
    echo '<input type="file" data-upload="resume"><script>document.querySelector("#create-modal").hidden=false</script><script src="/assets/app.js"></script>';
} else require __DIR__.'/../website/asistente-app/views/call.php';
