"""Local Playwright smoke test. Synthetic PHP view data, no external requests."""
from pathlib import Path
from urllib.parse import urlsplit
from playwright.sync_api import sync_playwright
import subprocess, tempfile, json

root=Path(__file__).resolve().parents[1]
docs={k:subprocess.check_output(['php',str(root/'scripts/mobile-fixture.php'),k]) for k in ('call','create')}
import base64,re
worklet=base64.b64encode((root/'website/public/assets/pcm-worklet.js').read_bytes())
docs['call']=re.sub(b'data-worklet="[^"]+"',b'data-worklet="data:text/javascript;base64,'+worklet+b'"',docs['call'])
events=[]
pdfjs=Path(tempfile.gettempdir())/'meeting-mobile-deps/node_modules/pdfjs-dist/build'
def mock(route):
    req=route.request
    u=urlsplit(req.url)
    if u.hostname=='cdn.jsdelivr.net' and pdfjs.is_dir():
        return route.fulfill(path=pdfjs/Path(u.path).name,content_type='text/javascript',headers={'Access-Control-Allow-Origin':'*'})
    if u.hostname!='test.invalid': return route.abort()
    if u.path.startswith('/assets/'):
        return route.fulfill(path=root/'website/public/assets'/Path(u.path).name)
    if u.path=='/api.php':
        data=req.post_data_json or {}
        events.append((u.query,data))
        return route.fulfill(json=dict(ok=True,text=' '.join('term'+str(i) for i in range(11)),prefs=data.get('prefs',{}),models=['valid'],default='auto',url='wss://test.invalid',token='test',model='test'))
    if u.path=='/stream.php':
        events.append(('answer',req.post_data_json))
        return route.fulfill(content_type='text/event-stream',body='data: {"t":"Respuesta de prueba."}\n\ndata: {"done":true,"model":"modelo-prueba"}\n\n')
    if u.path[1:] in docs:return route.fulfill(content_type='text/html; charset=utf-8',body=docs[u.path[1:]])
    route.abort()

with sync_playwright() as pw:
    browser=pw.chromium.launch(args=['--use-fake-device-for-media-stream','--use-fake-ui-for-media-stream'])
    page=browser.new_page(is_mobile=True,has_touch=True,viewport={'width':390,'height':844})
    page.set_default_timeout(2500)
    page.route('**/*',mock)
    errors=[]
    page.on('pageerror',lambda e: (print(e),errors.append(e)))
    page.add_init_script("""window.WebSocket=class {
      constructor(){window.mockWS=this;this.readyState=1;setTimeout(()=>this.onopen?.(),1)}
      send(){} close(){this.readyState=3}
      say(text){this.onmessage({data:JSON.stringify({type:'Results',is_final:true,speech_final:true,channel:{alternatives:[{transcript:text}]}})})}
    }""")
    def snap(name):
        page.screenshot(path=Path(tempfile.gettempdir())/('meeting-'+name+'.png'))
    page.goto('https://test.invalid/call')
    snap('connect')
    page.click('#open-voice')
    page.click('#record-voice')
    page.wait_for_function("document.querySelector('#voice-lab progress').value>0",timeout=5000)
    page.click('#erase-voice')
    assert page.locator('#voice-lab progress').evaluate('el=>el.value')==0
    assert not events
    page.uncheck('#keep-log')
    page.click('#btn-connect')
    page.wait_for_timeout(500)
    page.wait_for_selector('#mobile-settings',state='visible')
    for w,h in [(320,568),(390,844),(430,900),(844,390)]:
        page.set_viewport_size(dict(width=w,height=h))
        snap(str(w))
        assert page.evaluate('document.documentElement.scrollWidth<=innerWidth')
    page.set_viewport_size(dict(width=390,height=844))
    page.click('#mobile-settings')
    page.click('#larger')
    page.select_option('#mobile-theme','light')
    assert page.inner_text('#size-label')=='120%'
    page.click('[data-dismiss]')
    assert page.evaluate("document.activeElement.id==='mobile-settings'")
    page.click('#mobile-settings')
    page.click('#mobile-sheet [data-open=prefs-modal]')
    snap('prefs')
    page.keyboard.press('Escape')
    page.click('#mobile-auto')
    page.click('#btn-mic')
    for i in range(10):
        page.evaluate("mockWS.say('¿Cómo se hace una prueba?')")
    page.click('#btn-mic')
    page.evaluate("mockWS.say('¿Me escuchas?')")
    page.evaluate("mockWS.say('¿Qué buscamos? Una persona para liderar el equipo.')")
    assert not any(a=='answer' for a,_ in events)
    page.evaluate("mockWS.say('¿Cuánto tiempo con Python?')")
    page.get_by_text('Respuesta de prueba.',exact=False).first.wait_for()
    page.click('#mobile-image')
    import io
    from PIL import Image
    for fmt in ['PNG','WEBP','JPEG']:
        data=io.BytesIO()
        Image.new('RGB',(200,100),'white').save(data,format=fmt)
        page.set_input_files('#gallery',dict(name='sample.'+fmt.lower(),mimeType='image/'+fmt.lower(),buffer=data.getvalue()))
        page.wait_for_function("!document.querySelector('#send-photo').disabled")
    page.set_input_files('#gallery',dict(name='test.heic',mimeType='image/heic',buffer=b'bad'))
    page.get_by_text('No se pudo leer la imagen.',exact=False).wait_for()
    page.set_input_files('#gallery',dict(name='sample.jpg',mimeType='image/jpeg',buffer=data.getvalue()))
    page.click('#send-photo')
    page.wait_for_function("document.querySelector('#answers').textContent.includes('Analiza la imagen')")
    page.click('#mobile-image')
    page.fill('#image-question','¿Qué cambió?')
    page.click('#send-photo')
    page.wait_for_function("document.querySelector('#answers').textContent.includes('Qué cambió')")
    imgs=[d['image'] for a,d in events if a=='answer']
    assert imgs[1]==imgs[2] and imgs[1].startswith('data:image/jpeg')
    page.click('#mobile-settings')
    assert 'modelo-prueba' in page.inner_text('#actual-model')
    page.click('#mobile-sheet [data-open=edit-modal]')
    page.fill('#f-company','Prueba móvil')
    page.click('#edit-form [data-step-go="2"]')
    snap('edit')
    assert page.evaluate("document.querySelector('#edit-form').scrollWidth <= document.querySelector('#edit-form').clientWidth+1")
    page.click('#edit-form button[type=submit]')
    page.wait_for_selector('#edit-modal',state='hidden')
    page.click('#mobile-clear')
    assert page.locator('#image-preview').get_attribute('src') is None
    assert not page.locator('#answers').get_by_text('Respuesta de prueba.').count()
    page.click('#mobile-settings')
    page.click('#retry-mic')
    page.click('#text-only')
    page.fill('#chat-input','Quiero practicar')
    page.click('[data-cmd=chat-send]')
    page.wait_for_timeout(5100)
    assert not any('log_messages' in a for a,_ in events)
    assert len([a for a,_ in events if a=='answer'])==4
    page.click('#mobile-settings')
    page.click('#retry-mic')
    page.click('#btn-connect')
    page.wait_for_selector('#mobile-settings',state='visible')
    if page.get_attribute('#mobile-auto','aria-pressed')=='false': page.click('#mobile-auto')
    replay=subprocess.check_output(['node','-e','require("./scripts/interview-replay").replay(async h=>{console.log(h.at(-1).text)})'],cwd=root).decode().splitlines()
    assert len(replay)==15
    old=len(events)
    for idx,phrase in enumerate(replay):
        page.evaluate('(text)=>mockWS.say(text)',phrase)
        page.wait_for_timeout(70)
    sent=[d for a,d in events[old:] if a=='answer']
    print('Replay',len(sent))
    assert len(sent)==8 and 'trabajado En sectores' in sent[0]['transcript']
    # A superseded turn must not replace the latest response, even when fetch ignores abort.
    page.evaluate('''() => {
        const real=window.fetch;
        window.fetch=(url,opts)=>url!='/stream.php'?real(url,opts):new Promise(resolve=>{
            const old=opts.body.includes('primer turno') && !opts.body.includes('segundo turno');
            setTimeout(()=>resolve(new Response('data: '+JSON.stringify({t:old?'Respuesta atrasada':'Sí.'})+'\\n\\ndata: {"done":true}\\n\\n')),old?300:10);
        });
        mockWS.say('¿Cuál es el primer turno?');
        mockWS.say('¿Cuál es el segundo turno?');
    }''')
    page.wait_for_timeout(450)
    assert 'Sí.' in page.inner_text('#answers') and 'atrasada' not in page.inner_text('#answers')
    page.evaluate("window.dispatchEvent(new Event('offline'))")
    assert 'Sin red' in page.inner_text('#status-pill')
    page.evaluate("window.dispatchEvent(new Event('online'))")
    page.evaluate("mockWS.onclose()")
    page.get_by_text('Reconectando transcripción',exact=False).first.wait_for()
    page.wait_for_timeout(1300)
    assert page.is_hidden('#status-pill')
    page.goto('https://test.invalid/call')
    page.evaluate("()=>{navigator.mediaDevices.getUserMedia=async()=>{throw new Error('denied')}}")
    page.click('#btn-connect')
    page.wait_for_selector('#connect-error',state='visible')
    assert page.is_enabled('#text-only')
    page.goto('https://test.invalid/create')
    if pdfjs.is_dir():
        import pymupdf
        for kind in ['normal','columns','scan','password']:
            pdf=pymupdf.open()
            pg=pdf.new_page()
            if kind!='scan':pg.insert_text((40,100),'Python desde 2020')
            if kind=='columns':pg.insert_text((330,100),'AWS')
            data=pdf.tobytes(encryption=pymupdf.PDF_ENCRYPT_AES_256,user_pw='fixture') if kind=='password' else pdf.tobytes()
            page.set_input_files('[data-upload]',dict(name='cv.pdf',mimeType='application/pdf',buffer=data))
            page.wait_for_selector('.pdf-review textarea:enabled',timeout=7000)
            text=page.input_value('.pdf-review textarea')
            if kind in ('scan','password'):
                assert not text
                assert page.is_disabled('.pdf-review .btn-green')
                page.fill('.pdf-review textarea','CV corregido')
            else:
                assert 'Python' in text, page.inner_text('.pdf-review p')
                if kind=='columns':assert 'AWS' in text
            assert page.is_enabled('.pdf-review .btn-green')
            page.click('.pdf-review .btn:not(.btn-green)')
            page.wait_for_selector('.pdf-review',state='detached')
        print('PDF OK 4')
    page.fill('[name=company]','Prueba')
    page.locator('#job-match summary').first.click()
    page.select_option('[name=resume_file_id]','1')
    page.fill('#requirements',','.join('term'+str(i) for i in range(24)))
    page.get_by_text('46 % · 11 de 24',exact=False).first.wait_for()
    snap('match')
    page.click('button[type=submit]')
    page.select_option('#new-model','valid')
    page.click('#step-back')
    assert page.input_value('[name=company]')=='Prueba'
    page.click('button[type=submit]')
    page.wait_for_timeout(550)
    snap('step')
    page.dblclick('button[type=submit]')
    page.wait_for_timeout(200)
    creations=[d for a,d in events if 'create_session' in a]
    assert len(creations)==1 and creations[0]['prefs']['model']=='valid'
    print('PDF fixtures',pdfjs.is_dir())
    assert not errors
    print('OK mobile')
    browser.close()

    # WebKit is not an iPhone. Verify the fallback path independently of the mic.
    browser=pw.webkit.launch()
    page=browser.new_page(is_mobile=True,has_touch=True,viewport={'width':375,'height':812})
    page.set_default_timeout(5000)
    page.route('**/*',mock)
    page.on('pageerror',lambda e: (print(e),errors.append(e)))
    page.goto('https://test.invalid/call')
    page.click('#text-only')
    page.fill('#chat-input','Prueba sin micrófono')
    page.click('[data-cmd=chat-send]')
    page.get_by_text('Respuesta de prueba.',exact=False).first.wait_for()
    page.click('#mobile-settings')
    page.click('#smaller')
    assert page.inner_text('#size-label')=='85%'
    page.click('[data-dismiss]')
    page.goto('https://test.invalid/create')
    page.fill('[name=company]','Caso WebKit')
    page.click('button[type=submit]')
    page.wait_for_selector('#wizard-options')
    assert page.evaluate('document.documentElement.scrollWidth<=innerWidth')
    assert not errors
    print('WebKit OK')
    browser.close()
