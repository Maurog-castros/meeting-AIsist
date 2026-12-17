// Realtime STT over a Deepgram-compatible WebSocket (native browser WS, auth via
// subprotocol). Default target is the iamiko voice gateway, which also pushes
// its own "Suggestion" messages (start/delta/end) on the same socket.
// createSTT(tag) returns an independent connection: the live view uses two at
// once (interviewer = system audio, you = microphone); the gateway allows 2.
// If the socket drops while wanted (gateway restart 1012, idle 1011, network),
// it reconnects by itself with backoff and re-sends the last Configure.
// Technical terms the Spanish model otherwise spells by ear ("datadoc",
// "QVECT describe", "Systetics"). Deepgram boosts them with `keywords`
// (nova-2 and older) or `keyterm` (nova-3). Checked on 2026-12-02: Deepgram
// direct applies them; the iamiko gateway accepts and ignores them.
// Only long, distinctive terms: short ones (pod, GKE, SRE, Helm, APM…) were
// inserted where nobody said them (2026-12-15 interviews: "Helm, Felipe, ¿se
// escucha?", "pod general manager"), and the LLM copes with misspellings.
const STT_KEYWORDS = [
  'Datadog', 'kubectl', 'Kubernetes', 'CrashLoopBackOff', 'OOMKilled', 'ImagePullBackOff',
  'ReplicaSet', 'Terraform', 'Jenkins', 'Prometheus', 'Synthetics',
];
function addKeywords(params, model, lang) {
  if (!/^(es|en)\b/.test(lang || '')) return; // Latin-script terms: Spanish and English
  if (/nova-3/.test(model || '')) STT_KEYWORDS.forEach((k) => params.append('keyterm', k));
  else STT_KEYWORDS.forEach((k) => params.append('keywords', k + ':2'));
}

window.createSTT = function createSTT(tag) {
  const log = (...a) => console.log('[' + tag + ']', ...a);
  const RETRY_MS = [1000, 2000, 4000, 8000, 15000];
  return {
    ws: null,
    onFinal: null,      // (text) committed chunk
    onInterim: null,    // (text) live partial
    onUtterance: null,  // () end of utterance (speech_final)
    onStatus: null,     // (msg, isError)
    onSuggestion: null, // (msg) gateway Suggestion {status, id, delta|suggestion|message, transcript}
    onReconnect: null,  // ('reconnecting', code, delayMs) | ('open')

    // suggest: 'off' (text only) | 'auto' | 'manual' — gateway-side suggestions.
    open(url, key, model, lang, suggest) {
      this.close();
      this._config = null;
      // Nova multilingual streaming switches languages within the same socket.
      const fixedLang = (!lang || lang === 'auto') ? 'es' : lang;
      if (fixedLang === 'multi' && /^nova-2($|-)/.test(model || 'nova-2')) model = 'nova-3';
      const p = new URLSearchParams({
        model: model || 'nova-2',
        language: fixedLang,
        detect_language: 'false',
        encoding: 'linear16',
        sample_rate: '16000',
        channels: '1',
        interim_results: 'true',
        smart_format: 'true',
        punctuate: 'true',
        endpointing: '300',
        utterance_end_ms: '1000',
        suggest: suggest || 'off',
      });
      addKeywords(p, model || 'nova-2', fixedLang);
      this._url = (url || 'wss://stt.iamiko.cl/v1/listen') + '?' + p.toString();
      this._key = key;
      this._want = true;
      this._attempt = 0;
      this._connect();
    },

    _connect() {
      clearTimeout(this._retry);
      const ws = new WebSocket(this._url, ['token', this._key]);
      this._audioStart = null;
      this._resetProgress();
      ws.binaryType = 'arraybuffer';
      ws.onopen = () => {
        if (this.ws !== ws) return;
        // Gateway closes after 30 s without audio; KeepAlive at least every 10 s.
        this._ka = setInterval(() => { if (ws.readyState === 1) ws.send(JSON.stringify({ type: 'KeepAlive' })); }, 8000);
        if (this._config) ws.send(JSON.stringify(this._config));
        log('open');
        if (this._attempt > 0) { this._attempt = 0; this.onReconnect && this.onReconnect('open'); }
        else this.onStatus && this.onStatus('escuchando');
      };
      ws.onmessage = (ev) => {
        if (this.ws !== ws) return;
        let m; try { m = JSON.parse(ev.data); } catch { return; }
        if (m.type === 'Suggestion') { this.onSuggestion && this.onSuggestion(m); return; }
        if (m.type === 'Configured') { log('configured', JSON.stringify(m)); return; }
        if (m.type === 'Error') { console.error('[' + tag + '] error', JSON.stringify(m)); return; } // close + reconnect follow
        if (m.type === 'UtteranceEnd') { this.onUtterance && this.onUtterance(); return; }
        if (m.type !== 'Results') return;
        const alt = m.channel && m.channel.alternatives && m.channel.alternatives[0];
        const t = alt && alt.transcript;
        // Offsets are relative to the first audio sent on this socket.
        if (t) {
          if (m.is_final) this._resetProgress();
          else if (t !== this._lastPartial) {
            this._lastPartial = t;
            this._partialAt = Date.now();
            this._quietResults = 0;
          }
          const at = (offset) => this._audioStart != null && Number.isFinite(offset) && offset >= 0
            ? new Date(Math.min(Date.now(), this._audioStart + offset * 1000)) : null;
          const start = at(alt.words?.[0]?.start) || at(m.start);
          if (m.is_final) this.onFinal?.(t, start, index => at(alt.words?.[index]?.start));
          else this.onInterim?.(t, start);
        }
        if (m.speech_final) { this.onUtterance && this.onUtterance(); }
      };
      ws.onerror = () => { console.error('[' + tag + '] ws error'); };
      ws.onclose = (e) => {
        if (this.ws !== ws) return;
        clearInterval(this._ka);
        log('close', e.code, e.reason);
        if (this.ws !== ws || !this._want) return; // closed on purpose
        const delay = RETRY_MS[Math.min(this._attempt, RETRY_MS.length - 1)];
        this._attempt++;
        this.onReconnect && this.onReconnect('reconnecting', e.code, delay);
        this._retry = setTimeout(() => { if (this._want && this.ws === ws) this._connect(); }, delay);
      };
      this.ws = ws;
    },

    // Configure message (instructions/context/...): sent now if open, else on (re)open.
    configure(msg) {
      this._config = msg;
      if (msg && this.ws && this.ws.readyState === 1) this.ws.send(JSON.stringify(msg));
    },

    // Control message (Suggest, Finalize, Cancel…); dropped if not connected.
    control(type) {
      if (this.ws && this.ws.readyState === 1) { this.ws.send(JSON.stringify({ type })); return true; }
      return false;
    },

    _resetProgress() {
      this._lastPartial = '';
      this._partialAt = 0;
      this._quietResults = 0;
      this._activeAudio = 0;
      this._finalizeAt = 0;
    },

    // The worklet reports RMS every 100 ms. Silence alone never triggers
    // failover. Count only audible frames since the last recognition.
    observeLevel(level) {
      if (!this.onStall || this.ws?.readyState !== 1 || this._audioStart == null) return;
      if (level > 0.008) {
        this._quietResults++;
        this._activeAudio++;
      }
      const stalled = this._quietResults >= 60 || this._activeAudio >= 180 ||
        (this._lastPartial && Date.now() - this._partialAt >= 6000);
      if (!this._finalizeAt && stalled) {
        this._finalizeAt = Date.now();
        this.control('Finalize');
      }
      if (this._finalizeAt && Date.now() - this._finalizeAt >= 4000) {
        this._resetProgress();
        if (stalled) this.onStall();
      }
    },

    send(int16Buffer) {
      if (this.ws && this.ws.readyState === 1) {
        if (this._audioStart == null) this._audioStart = Date.now();
        this.ws.send(int16Buffer);
      }
    },

    close() {
      this._want = false;
      clearTimeout(this._retry);
      clearInterval(this._ka);
      const ws = this.ws;
      this.ws = null;
      try {
        if (ws && ws.readyState === 1) ws.send(JSON.stringify({ type: 'CloseStream' }));
        ws && ws.close(1000);
      } catch (_) {}
    },
  };
};
window.DG = window.createSTT('dg'); // practice mode (microphone, text only)
console.log('[dg] module loaded');
