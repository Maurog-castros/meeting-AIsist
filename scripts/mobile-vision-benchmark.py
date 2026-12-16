"""Synthetic pilot for WM-14. Explicit opt-in, no user content. pip install Pillow requests."""
import base64, io, math, os, re, statistics, sys, time
from pathlib import Path
from PIL import Image, ImageFont, ImageDraw
import requests

if '--run' not in sys.argv:
    sys.exit('Use --run to send synthetic fixtures to the configured IAMIKO gateway.')
env = dict(os.environ)
for line in (Path(__file__).resolve().parents[1]/'.env').read_text(encoding='utf8').splitlines():
    key, _, value = line.partition('=')
    if key in ('IAMIKO_TOKEN','IAMIKO_BASE_URL','CHAT_MODEL','VISION_MODEL'):
        env.setdefault(key,value.strip().strip('"').strip("'"))
session=requests.Session()
url=env['IAMIKO_BASE_URL'].rstrip('/')+'/chat/completions'
if not url.startswith('https://'): sys.exit('HTTPS required')
session.headers['X-Iamiko-Token']=env['IAMIKO_TOKEN']
model=env.get('VISION_MODEL') or env['CHAT_MODEL']

def call(prompt,pic=None):
    data=[{'type':'text','text':prompt}]
    if pic: data.append({'type':'image_url','image_url':{'url':pic}})
    start=time.monotonic()
    response=session.post(url,json={'model':model,'messages':[{'role':'user','content':data}],
        'temperature':0,'max_tokens':120,'stream':False},timeout=25,allow_redirects=False)
    if not response.ok:sys.exit('HTTP '+str(response.status_code))
    body=response.json()
    return (body['choices'][0]['message']['content'].strip(),round(1000*(time.monotonic()-start)),
            body.get('usage',{}).get('total_tokens'),body.get('model'))

def evaluate():
    rows={}
    for name,amount in [('code',12),('short',30)]:
        for i in range(amount):
            tag='Q'+str(2531+17*i)
            if name=='code':
                content=f'def add_{i}(a, b):\n    return a - b'
                task='La función debe sumar. Devuelve solo la línea return corregida.'
                pattern=r'\breturn\s+a\s*\+\s*b\b'
            else:
                content=f'Estado: timeout\nTicket: {tag}\nServicio: api-{i}'
                task='Responde solo con el identificador del ticket.'
                pattern=r'\b'+tag+r'\b'
            image=Image.new('RGB',(650,200),'#101322')
            ImageDraw.Draw(image).multiline_text((20,22),content,font=ImageFont.truetype('consola.ttf',32),fill='white')
            data=io.BytesIO()
            image.save(data,'JPEG',quality=85)
            pic='data:image/jpeg;base64,'+base64.b64encode(data.getvalue()).decode()
            text,ms,tokens,actual=call('Transcribe literalmente la imagen en texto plano sin explicar ni corregir.',pic)
            rows.setdefault((name,'initial'),[]).append((None,ms,tokens,actual))
            for mode in ['image','text']:
                answer,ms,tokens,actual=call(task if mode=='image' else task+'\nTexto de la captura:\n'+text,pic if mode=='image' else None)
                rows.setdefault((name,mode),[]).append((bool(re.search(pattern,answer)),ms,tokens,actual))
            if i==0:print(name,'first',actual,flush=True)
    for key,values in rows.items():
        success,ms,tokens,models=zip(*values)
        print(key,len(ms),'matches',sum(bool(s) for s in success) if key[1]!='initial' else '-',
              'p50',statistics.median(ms),'p95',sorted(ms)[math.ceil(len(ms)*.95)-1],
              'tokens',sum(tokens) if all(tokens) else 'unknown','models',set(models))
evaluate()
