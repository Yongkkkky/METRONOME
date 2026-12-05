/* 스테이지 메트로놈 — 오디오 스레드 클릭 엔진 (AudioWorklet, v44 · v57 · v63 · GitHub v70)
   - GitHub v70: 재생 시작('start') 시각이 오디오 스레드에 닿기 전에 이미 지나갔으면 (폰이 바쁘거나 막 새 소리 출구에 붙었을 때)
     박 격자 전체를 지금 울릴 덩어리 첫 자리로 옮긴다 → 첫 박은 바로, 2박은 정확히 한 박 뒤 (첫 간격이 짧아져 '밀리는' 일 없음).
   박 시각을 오디오 샘플 단위로 직접 세고, 그 자리에 클릭 소리를 섞는다.
   페이지(화면 쪽)가 바쁘거나 잠깐 멈춰도 박이 빠지거나 흔들리지 않는다.
   - 템포는 다음 박부터, 박자 수는 마디 시작에서 바뀐다. v63: 세분(음표)은 바로 다음 박부터 (마디 가운데여도).
   - 50ms 넘게 지난 박은 소리 없이 건너뛰고 박 간격은 그대로 이어 간다.
   - 박마다 화면 쪽에 'tick' 알림을 보낸다 (LCD 박 표시용).
   - v57: 다음 박 시각이 정해지는 순간(그 앞 세분 박을 울릴 때 · 시작/다시 맞춤 때) 'next' 알림을 미리 보낸다
     → 화면 쪽이 박 표시(깜빡임·박 동그라미)를 미리 예약해 두어, 그 순간 화면 쪽이 바빠도 제 시각에 켜짐. 소리는 그대로.
   - v43 카운트인(GUIDE): start/resync 에 ci={n:박 수, w:[박마다 목소리 또는 null], pre:[박보다 먼저 시작할 초]} 이 오면
     처음 n박(마디 단위)에 클릭과 함께 목소리를 섞는다.
   - v44: 단어는 '모음이 박에 오도록' 박보다 pre 초 먼저 시작 → 한 박 앞에서 다음 단어의 시작 시각을 예약해 둔다.
     앞 단어와 겹쳐도 그대로 둔다. 앞 단어가 다음 단어의 박까지 남아 있을 때만(템포가 갑자기 빨라짐) 30ms 페이드. */
class MetroProc extends AudioWorkletProcessor {
  constructor() {
    super();
    this.bufs = { accent: null, normal: null, sub: null };
    this.voices = [];
    this.shots = [];
    this.run = false;
    this.fresh = false;
    this.nf = 0;
    this.pos = 0;
    this.gen = 0;
    this.ci = null;
    this.gsh = [];
    this.cur = { beats: 4, sub: 1 };
    this.cfg = { bpm: 120, beats: 4, sub: 1, pattern: [2, 1, 1, 1], subOn: true };
    this.port.onmessage = (e) => this.onMsg(e.data);
  }
  onMsg(m) {
    if (!m) return;
    switch (m.t) {
      case 'bufs': this.bufs = { accent: m.accent || null, normal: m.normal || null, sub: m.sub || null }; break;
      case 'cfg': if (m.c) this.cfg = m.c; break;
      case 'start': if (m.c) this.cfg = m.c; this.at(m.at, m.pos); this.setCi(m.ci); this.run = true; this.fresh = true; break;
      case 'resync': if (m.c) this.cfg = m.c; this.at(m.at, m.pos); this.setCi(m.ci); break;
      case 'stop': this.run = false; this.ci = null; this.gsh.length = 0; break;
      case 'cancel': this.voices.length = 0; this.shots.length = 0; this.gsh.length = 0; break;
      case 'click': this.shots.push({ f: m.at * sampleRate, k: m.k }); break;
      case 'ping': this.port.postMessage({ t: 'pong', id: m.id, f: currentFrame }); break;
    }
  }
  setCi(ci) {
    this.ci = ci && ci.n > 0 && ci.w ? { n: ci.n | 0, w: ci.w, pre: ci.pre || [], k: 0 } : null;
    this.gsh.length = 0;
  }
  at(t, pos) {
    this.nf = Math.max(0, +t || 0) * sampleRate;
    this.cur = { beats: (this.cfg.beats | 0) || 4, sub: (this.cfg.sub | 0) || 1 };
    this.pos = pos | 0;
    if (this.pos < 0 || this.pos >= this.cur.beats * this.cur.sub) this.pos = 0;
    this.gen++;
    if (this.pos % this.cur.sub === 0) this.next();
  }
  /* v57: 다음 박(세분이 아닌 박) 미리 알림 — 시각은 이미 정해진 this.nf */
  next() {
    const cfg = this.cfg, pos = this.pos;
    const beats = pos === 0 ? ((cfg.beats | 0) || 4) : this.cur.beats, sub = pos === 0 ? ((cfg.sub | 0) || 1) : this.cur.sub;
    const bi = Math.floor(pos / sub);
    const p = cfg.pattern && cfg.pattern[bi] != null ? cfg.pattern[bi] : 1;
    this.port.postMessage({ t: 'next', time: this.nf / sampleRate, beat: bi, beats: beats, kind: p === 2 ? 'accent' : p === 1 ? 'normal' : null, gen: this.gen });
  }
  add(k, off) {
    const d = this.bufs[k];
    if (d && d.length) this.voices.push({ d: d, p: 0, o: off > 0 ? off : 0, e: d.length, ff: -1, fl: 0, g: false });
  }
  /* 목소리 시작 (b = 이 단어의 박 번호). 앞 단어와 겹쳐도 그대로 */
  addG(d, off, b) {
    if (!d || !d.length) return;
    this.voices.push({ d: d, p: 0, o: off > 0 ? off : 0, e: d.length, ff: -1, fl: 0, g: true, b: b | 0 });
  }
  /* 안전장치: b 박이 됐는데 그 앞 박의 단어가 아직 울리면(템포가 갑자기 빨라짐) 이 박부터 30ms 페이드 */
  fadeOld(b, off) {
    const fl = Math.max(32, Math.round(0.03 * sampleRate));
    const v = this.voices;
    for (let i = 0; i < v.length; i++) {
      const x = v[i];
      if (!x.g || x.b >= b) continue;
      const at = x.p + Math.max(0, off - x.o);
      if (at + fl < x.e) { x.ff = at; x.fl = fl; x.e = at + fl; }
    }
  }
  tick(f0, play) {
    const cfg = this.cfg;
    if (this.pos === 0) this.cur = { beats: (cfg.beats | 0) || 4, sub: (cfg.sub | 0) || 1 };
    else if (this.pos % this.cur.sub === 0) {   /* v63: 마디 가운데 박 경계 — 세분이 바뀌었으면 이 박부터 (박 번호는 그대로) */
      const ns = (cfg.sub | 0) || 1;
      if (ns !== this.cur.sub) { const b = this.pos / this.cur.sub; this.cur = { beats: this.cur.beats, sub: ns }; this.pos = b * ns; }
    }
    const beats = this.cur.beats, sub = this.cur.sub;
    const bi = Math.floor(this.pos / sub), si = this.pos % sub;
    let k = null;
    if (si === 0) {
      const p = cfg.pattern && cfg.pattern[bi] != null ? cfg.pattern[bi] : 1;
      k = p === 2 ? 'accent' : p === 1 ? 'normal' : null;
    } else if (cfg.subOn) k = 'sub';
    const f = this.nf;
    if (play && k) this.add(k, Math.floor(f) - f0);
    let cb = -1;
    const ci = this.ci;
    if (si === 0 && ci) {
      cb = ci.k;
      const off = Math.floor(f) - f0;
      this.fadeOld(ci.k, off);
      if (ci.k === 0 && play && ci.w[0]) this.addG(ci.w[0], off, 0);      /* 첫 단어(원)는 박에 바로 */
      const nk = ci.k + 1;                                                /* 다음 단어: 다음 박 - pre 에 시작하도록 예약 */
      if (nk < ci.n && ci.w[nk]) this.gsh.push({ f: f + (60 / (+cfg.bpm || 120) - (+ci.pre[nk] || 0)) * sampleRate, d: ci.w[nk], b: nk });
      ci.k++;
    }
    if (si === 0) this.port.postMessage({ t: 'tick', time: f / sampleRate, beat: bi, beats: beats, sub: sub, kind: k, late: !play, bpm: cfg.bpm, gen: this.gen, cb: cb });
    this.nf += Math.max(0.02, 60 / (+cfg.bpm || 120) / sub) * sampleRate;
    this.pos = (this.pos + 1) % (beats * sub);
    if (this.run && this.pos % sub === 0) this.next();   /* v57: 다음 박 시각이 정해졌으니 미리 알림 */
    if (this.pos === 0 && ci && ci.k >= ci.n) this.ci = null;   /* 카운트인 마디가 끝나면 곡 1박부터 */
  }
  process(inputs, outputs) {
    const out = outputs[0], ch = out && out[0];
    if (!ch) return true;
    const N = ch.length, f0 = currentFrame, f1 = f0 + N;
    const sh = this.shots;
    for (let i = sh.length - 1; i >= 0; i--) {
      const s = sh[i];
      if (s.f < f1) { if (s.f > f0 - 0.25 * sampleRate) this.add(s.k, Math.floor(s.f) - f0); sh.splice(i, 1); }
    }
    if (this.run) {
      if (this.fresh) { this.fresh = false; if (this.nf < f0) this.nf = f0; }   /* GitHub v70: 시작 시각이 이미 지났으면 격자를 지금으로 (첫 간격 정확) */
      const late = f0 - 0.05 * sampleRate;
      let g = 0;
      while (this.nf < f1 && g++ < 512) this.tick(f0, this.nf >= late);
    }
    const gs = this.gsh;
    for (let i = gs.length - 1; i >= 0; i--) {
      const s = gs[i];
      if (s.f < f1) { if (s.f > f0 - 0.05 * sampleRate) this.addG(s.d, Math.floor(s.f) - f0, s.b); gs.splice(i, 1); }
    }
    const v = this.voices;
    for (let i = v.length - 1; i >= 0; i--) {
      const x = v[i], d = x.d, o = x.o, p = x.p, e = x.e;
      const n = Math.min(N - o, e - p);
      if (x.ff < 0) {
        for (let j = 0; j < n; j++) ch[o + j] += d[p + j];
      } else {
        const ff = x.ff, fl = x.fl;
        for (let j = 0; j < n; j++) { const q = p + j; ch[o + j] += q < ff ? d[q] : d[q] * ((e - q) / fl); }
      }
      x.p = p + n; x.o = 0;
      if (x.p >= e) v.splice(i, 1);
    }
    for (let c = 1; c < out.length; c++) out[c].set(ch);
    return true;
  }
}
registerProcessor('metro-proc', MetroProc);
