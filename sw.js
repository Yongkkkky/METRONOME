/* 스테이지 메트로놈 — 오프라인 (서비스 워커)
   - 처음 열 때 앱 파일을 모두 기기에 받아 둔다 → 다음부터는 인터넷이 없어도 바로 열림.
   - 열 때는 늘 받아 둔 파일로 연다 (무대에서 느린 인터넷을 기다리지 않음).
   - GitHub 에 새 파일을 올리면 이 파일의 BUILD 가 바뀌어서, 브라우저가 뒤에서 새 버전을 통째로 받아 둔다
     → 다음에 앱을 열 때 새 버전. (받는 중에 끊기면 예전 버전 그대로 · 다음에 다시 받음)
   - 글꼴(Google Fonts)도 한 번 받으면 기기에 둔다. */
const BUILD = '8424f5cdcf39';
const APP = 'stage-metronome-' + BUILD;
const FONTS = 'stage-metronome-fonts';
const FILES = ["index.html", "metro-worklet63.js", "manifest.webmanifest", "apple-touch-icon.png", "icon-192.png", "icon-512.png", "icon-maskable-512.png"];
const FONT_CSS = 'https://fonts.googleapis.com/css2?family=Barlow+Condensed:wght@300;400;500;600;700&family=DM+Mono:wght@400;500&display=swap';

self.addEventListener('install', (e) => {
  e.waitUntil((async () => {
    const got = await Promise.all(FILES.map(async (u) => {
      const r = await fetch(new Request(u, { cache: 'reload' }));
      if (!r.ok) throw new Error(u + ' ' + r.status);
      return [u, r];
    }));
    /* 올린 파일이 아직 다 바뀌지 않은 순간이면(index.html 이 예전 것) 이번엔 받지 않음 → 다음에 다시 */
    const html = await got.find((x) => x[0] === 'index.html')[1].clone().text();
    if (html.indexOf('content="' + BUILD + '"') < 0) throw new Error('index.html build mismatch');
    const c = await caches.open(APP);
    await Promise.all(got.map((x) => c.put(x[0], x[1])));
    try { await keepFonts(); } catch (err) { /* 글꼴은 나중에 열 때 받아 둠 */ }
    await self.skipWaiting();
  })());
});

self.addEventListener('activate', (e) => {
  e.waitUntil((async () => {
    const keys = await caches.keys();
    await Promise.all(keys.filter((k) => k.startsWith('stage-metronome-') && k !== APP && k !== FONTS).map((k) => caches.delete(k)));
    await self.clients.claim();
  })());
});

/* 글꼴 CSS 와 그 안의 글꼴 파일을 미리 받아 둠 */
async function keepFonts() {
  const c = await caches.open(FONTS);
  if (await c.match(FONT_CSS)) return;
  const r = await fetch(FONT_CSS, { mode: 'cors' });
  if (!r.ok) return;
  const css = await r.clone().text();
  const urls = [...new Set((css.match(/url\((https:\/\/fonts\.gstatic\.com\/[^)]+)\)/g) || []).map((m) => m.slice(4, -1)))];
  await Promise.all(urls.map(async (u) => { const f = await fetch(u, { mode: 'cors' }); if (f.ok) await c.put(u, f); }));
  await c.put(FONT_CSS, r);
}

self.addEventListener('fetch', (e) => {
  const req = e.request;
  if (req.method !== 'GET') return;
  const url = new URL(req.url);
  if (url.origin === self.location.origin) {
    if (req.mode === 'navigate') { e.respondWith(page(req)); return; }
    e.respondWith(file(req));
    return;
  }
  if (url.hostname === 'fonts.googleapis.com' || url.hostname === 'fonts.gstatic.com') e.respondWith(font(req));
});

/* 앱 화면: 받아 둔 index.html (없으면 인터넷) */
async function page(req) {
  const c = await caches.open(APP);
  const hit = await c.match('index.html');
  if (hit) return hit;
  try { return await fetch(req); } catch (err) { return (await caches.match('index.html')) || Response.error(); }
}

/* 앱 파일: 받아 둔 것 → 없으면 인터넷 (받으면 넣어 둠) */
async function file(req) {
  const c = await caches.open(APP);
  const hit = await c.match(req, { ignoreSearch: true });
  if (hit) return hit;
  const r = await fetch(req);
  if (r.ok && r.type === 'basic') c.put(req, r.clone());
  return r;
}

/* 글꼴: 받아 둔 것 → 없으면 인터넷 (받으면 넣어 둠) */
async function font(req) {
  const c = await caches.open(FONTS);
  const hit = await c.match(req, { ignoreVary: true });
  if (hit) return hit;
  const r = await fetch(req);
  if (r.ok || r.type === 'opaque') c.put(req, r.clone());
  return r;
}
