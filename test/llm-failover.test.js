'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const llm = require('../src/llm');

const ENV_KEYS = ['IAMIKO_TOKEN', 'IAMIKO_BASE_URL', 'CHAT_MODEL', 'OPENAI_API_KEY', 'OPENAI_MODEL', 'OPENAI_BASE_URL'];

function withEnv(env, fn) {
  return async () => {
    const saved = {};
    for (const k of ENV_KEYS) { saved[k] = process.env[k]; delete process.env[k]; }
    Object.assign(process.env, env);
    const realFetch = global.fetch;
    try { await fn(); } finally {
      global.fetch = realFetch;
      for (const k of ENV_KEYS) { if (saved[k] === undefined) delete process.env[k]; else process.env[k] = saved[k]; }
    }
  };
}

const okJson = (content) => new Response(JSON.stringify({ choices: [{ message: { content } }] }), {
  status: 200, headers: { 'content-type': 'application/json' },
});

test('sin token de iamiko pero con OpenAI, usa OpenAI', withEnv({ OPENAI_API_KEY: 'sk-test' }, async () => {
  assert.equal(llm.cfg().hasKey, true);
  const names = llm.chatProviders().map((p) => p.name);
  assert.deepEqual(names, ['openai']);
}));

test('adapta el cuerpo para OpenAI', () => {
  const p = { name: 'openai', model: 'gpt-4o-mini', visionModel: 'gpt-4o' };
  const out = llm.chatBodyFor(p, { messages: [], max_tokens: 300, temperature: 0.3 }, false);
  assert.equal(out.model, 'gpt-4o-mini');
  assert.equal(out.max_completion_tokens, 300);
  assert.equal(out.max_tokens, undefined);
  assert.equal(out.temperature, 0.3);
  assert.equal(llm.chatBodyFor(p, { messages: [] }, true).model, 'gpt-4o');
  const reasoning = llm.chatBodyFor({ name: 'openai', model: 'gpt-5-mini' }, { temperature: 0.3 }, false);
  assert.equal(reasoning.temperature, undefined);
  const iamiko = llm.chatBodyFor({ name: 'iamiko', model: 'auto-vscode' }, { max_tokens: 10 }, false);
  assert.equal(iamiko.max_tokens, 10);
});

test('si iamiko falla, responde OpenAI y queda primero un rato', withEnv({ IAMIKO_TOKEN: 'tok', OPENAI_API_KEY: 'sk-test' }, async () => {
  const calls = [];
  global.fetch = async (url, init) => {
    calls.push({ url, headers: init.headers, body: JSON.parse(init.body) });
    if (url.includes('iamiko')) return new Response('bad gateway', { status: 502 });
    return okJson('respuesta de respaldo');
  };
  const text = await llm.chat([{ role: 'user', content: 'hola' }]);
  assert.equal(text, 'respuesta de respaldo');
  assert.equal(calls.length, 2);
  assert.equal(calls[0].headers['X-Iamiko-Token'], 'tok');
  assert.equal(calls[1].headers.Authorization, 'Bearer sk-test');
  assert.equal(calls[1].body.model, 'gpt-4o-mini');
  assert.equal(llm.chatProviderStatus().provider, 'openai');
  // iamiko is cooling down: the next call goes to OpenAI first.
  assert.deepEqual(llm.chatProviders().map((p) => p.name), ['openai', 'iamiko']);
}));

test('error de red en iamiko también cae a OpenAI', withEnv({ IAMIKO_TOKEN: 'tok', IAMIKO_BASE_URL: 'https://otro-gateway.test/v1', OPENAI_API_KEY: 'sk-test' }, async () => {
  global.fetch = async (url) => {
    if (url.includes('otro-gateway')) throw new TypeError('fetch failed');
    return okJson('ok');
  };
  assert.equal(await llm.chat([{ role: 'user', content: 'hola' }]), 'ok');
}));

test('sin respaldo, propaga el error del gateway', withEnv({ IAMIKO_TOKEN: 'tok', IAMIKO_BASE_URL: 'https://solo.test/v1' }, async () => {
  global.fetch = async () => new Response('down', { status: 503 });
  await assert.rejects(llm.chat([{ role: 'user', content: 'hola' }]), /iamiko\) -> 503/);
}));

test('una cancelación del usuario no prueba el respaldo', withEnv({ IAMIKO_TOKEN: 'tok', IAMIKO_BASE_URL: 'https://cancel.test/v1', OPENAI_API_KEY: 'sk-test' }, async () => {
  let calls = 0;
  const ac = new AbortController();
  global.fetch = async () => { calls++; ac.abort(); throw new DOMException('aborted', 'AbortError'); };
  await assert.rejects(llm.suggest('pregunta', {}, null, ac.signal));
  assert.equal(calls, 1);
}));

test('servicio elegido va primero; los demás quedan de respaldo', withEnv({ IAMIKO_TOKEN: 't', OPENAI_API_KEY: 'sk' }, async () => {
  try {
    llm.setServices({ chat: 'openai', chatModel: 'gpt-4.1-mini' });
    assert.deepEqual(llm.chatProviders().map((p) => p.name), ['openai', 'iamiko']);
    assert.equal(llm.chatProviders()[0].model, 'gpt-4.1-mini');
    llm.setServices({ chat: 'custom', chatUrl: 'http://localhost:11434/v1/', chatModel: 'llama3' });
    const [first] = llm.chatProviders();
    assert.equal(first.name, 'custom');
    assert.equal(first.baseUrl, 'http://localhost:11434/v1');
    assert.deepEqual(first.auth, {}); // sin CHAT_API_KEY: servidor local sin clave
    llm.setServices({ chat: 'custom', chatUrl: 'ftp://x', chatModel: 'm' });
    assert.deepEqual(llm.chatProviders().map((p) => p.name).sort(), ['iamiko', 'openai']); // URL inválida: se ignora
    assert.equal(llm.normalizeServices({ stt: 'nope', chat: 'nope' }).stt, 'iamiko');
  } finally { llm.setServices({}); }
}));

test('Nemotron/NVIDIA personalizado: desactiva el razonamiento', () => {
  const nim = llm.chatBodyFor({ name: 'custom', baseUrl: 'https://integrate.api.nvidia.com/v1', model: 'nvidia/nemotron-3.5-lightning-30b-a3b' }, { max_tokens: 10 }, false);
  assert.deepEqual(nim.chat_template_kwargs, { enable_thinking: false });
  const other = llm.chatBodyFor({ name: 'custom', baseUrl: 'https://api.groq.com/openai/v1', model: 'llama-3.3-70b' }, { max_tokens: 10 }, false);
  assert.equal(other.chat_template_kwargs, undefined);
  const iamiko = llm.chatBodyFor({ name: 'iamiko', baseUrl: 'https://ia.iamiko.cl', model: 'nemotron' }, {}, false);
  assert.equal(iamiko.chat_template_kwargs, undefined);
});

test('respuesta vacía (HTTP 200): pasa al respaldo', withEnv({ OPENAI_API_KEY: 'sk-test' }, async () => {
  llm.setServices({ chat: 'custom', chatUrl: 'https://nim.example/v1', chatModel: 'nemo' });
  try {
    const calls = [];
    global.fetch = async (url) => {
      calls.push(url);
      return url.includes('nim.example') ? okJson(null) : okJson('respuesta de respaldo');
    };
    const text = await llm.suggest('¿Has trabajado con Kubernetes?', {});
    assert.equal(text, 'respuesta de respaldo');
    assert.equal(calls.length, 2);
    assert.match(calls[0], /nim\.example/);
  } finally { llm.setServices({}); }
}));

test('respuesta vacía sin respaldo: lanza error visible', withEnv({}, async () => {
  llm.setServices({ chat: 'custom', chatUrl: 'https://nim2.example/v1', chatModel: 'nemo' });
  try {
    global.fetch = async () => okJson(null);
    await assert.rejects(llm.suggest('hola', {}), /respuesta vacía/);
  } finally { llm.setServices({}); }
}));

test('OPENAI_BASE_URL al router de iamiko: modelo de respaldo "auto"', withEnv({ OPENAI_API_KEY: 'sk-test', OPENAI_BASE_URL: 'https://ia.iamiko.cl/v1' }, async () => {
  assert.equal(llm.cfg().openaiModel, 'auto');
}));

test('OpenAI real: modelo de respaldo gpt-4o-mini', withEnv({ OPENAI_API_KEY: 'sk-test' }, async () => {
  assert.equal(llm.cfg().openaiModel, 'gpt-4o-mini');
}));

test('respuesta que se corta a mitad del stream: pasa al respaldo', withEnv({ IAMIKO_TOKEN: 'tok', OPENAI_API_KEY: 'sk-test' }, async () => {
  llm.setServices({});
  const calls = [];
  global.fetch = async (url) => {
    calls.push(url);
    if (calls.length === 1) { // whichever provider goes first stalls
      const body = new ReadableStream({
        start(c) {
          c.enqueue(new TextEncoder().encode('data: {"choices":[{"delta":{"content":"Mi pre"}}]}\n'));
          c.error(new Error('connection reset'));
        },
      });
      return new Response(body, { status: 200, headers: { 'content-type': 'text/event-stream' } });
    }
    return okJson('respuesta de respaldo');
  };
  const text = await llm.suggest('¿Cuál es tu pretensión?', {}, () => {});
  assert.equal(text, 'respuesta de respaldo');
  assert.equal(calls.length, 2);
}));
