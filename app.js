/* संगीत — अपना म्यूज़िक प्लेयर */
'use strict';

const $ = (sel, root = document) => root.querySelector(sel);
const $$ = (sel, root = document) => Array.from(root.querySelectorAll(sel));

const DB_NAME = 'sangeet';
const DB_VER = 1;

const state = {
  builtin: [],          // {id, title, artist, file}
  user: [],             // {id, title, artist, blob, duration, size, addedAt}
  playlists: [],
  queue: [],            // array of track ids
  qi: -1,
  shuffle: false,
  repeat: 'all',        // off | all | one
  filter: '',
  view: 'songs',
  openPlaylist: null,
  sheetTrack: null,
  pickTrack: null,
};

const audio = new Audio();
audio.preload = 'metadata';
let objectUrl = null;

/* ---------------- IndexedDB ---------------- */
function openDB() {
  return new Promise((resolve, reject) => {
    const req = indexedDB.open(DB_NAME, DB_VER);
    req.onupgradeneeded = () => {
      const db = req.result;
      if (!db.objectStoreNames.contains('tracks')) db.createObjectStore('tracks', { keyPath: 'id' });
      if (!db.objectStoreNames.contains('playlists')) db.createObjectStore('playlists', { keyPath: 'id' });
      if (!db.objectStoreNames.contains('meta')) db.createObjectStore('meta', { keyPath: 'k' });
    };
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error);
  });
}

let dbp = null;
const db = () => (dbp ||= openDB());

function tx(store, mode = 'readonly') {
  return db().then((d) => d.transaction(store, mode).objectStore(store));
}

function reqToPromise(r) {
  return new Promise((res, rej) => {
    r.onsuccess = () => res(r.result);
    r.onerror = () => rej(r.error);
  });
}

const getAll = async (store) => reqToPromise((await tx(store)).getAll());
const put = async (store, val) => reqToPromise((await tx(store, 'readwrite')).put(val));
const del = async (store, key) => reqToPromise((await tx(store, 'readwrite')).delete(key));

async function getMeta(k, dflt) {
  const row = await reqToPromise((await tx('meta')).get(k));
  return row ? row.v : dflt;
}
const setMeta = (k, v) => put('meta', { k, v });

/* ---------------- helpers ---------------- */
function fmt(sec) {
  if (!isFinite(sec) || sec <= 0) return '0:00';
  const m = Math.floor(sec / 60);
  const s = Math.floor(sec % 60);
  return m + ':' + String(s).padStart(2, '0');
}

function mb(bytes) {
  if (!bytes) return '0 MB';
  const m = bytes / (1024 * 1024);
  return (m >= 100 ? Math.round(m) : m.toFixed(1)) + ' MB';
}

function esc(s) {
  return String(s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
}

function withTimeout(p, ms, fallback) {
  return Promise.race([p, new Promise((res) => setTimeout(() => res(fallback), ms))]);
}

function speakDuration(sec) {
  const t = Math.round(sec || 0);
  if (!t) return '';
  const m = Math.floor(t / 60);
  const r = t % 60;
  return m + ' मिनट' + (r ? ' ' + r + ' सेकंड' : '');
}

function announce(msg) {
  const el = document.getElementById('live');
  if (!el) return;
  el.textContent = '';
  setTimeout(() => { el.textContent = msg; }, 60);
}

function titleFromFile(name) {
  const base = name.replace(/\.[a-z0-9]+$/i, '').replace(/[_-]+/g, ' ').trim();
  return base || 'बिना नाम का गाना';
}

function allTracks() {
  const b = state.builtin.map((t) => ({ ...t, kind: 'builtin' }));
  const u = state.user.map((t) => ({ ...t, kind: 'user' }));
  return b.concat(u);
}

function trackById(id) {
  return allTracks().find((t) => t.id === id) || null;
}

/* ---------------- load ---------------- */
async function loadBuiltin() {
  try {
    const res = await fetch('./songs.json', { cache: 'no-cache' });
    if (!res.ok) throw new Error('no manifest');
    const list = await res.json();
    state.builtin = (Array.isArray(list) ? list : []).map((t, i) => ({
      id: 'b:' + (t.id || i),
      title: t.title || 'गाना',
      artist: t.artist || 'संगीत',
      file: t.file,
      duration: t.duration || 0,
    }));
  } catch (e) {
    state.builtin = [];
  }
}

async function loadAll() {
  await loadBuiltin();
  try {
    state.user = (await withTimeout(getAll('tracks'), 4000, [])).sort((a, b) => (b.addedAt || 0) - (a.addedAt || 0));
    state.playlists = (await withTimeout(getAll('playlists'), 4000, [])).sort((a, b) => (a.createdAt || 0) - (b.createdAt || 0));
    state.shuffle = await withTimeout(getMeta('shuffle', false), 2000, false);
    state.repeat = await withTimeout(getMeta('repeat', 'all'), 2000, 'all');
  } catch (e) {
    state.user = state.user || [];
    state.playlists = state.playlists || [];
  }
  renderAll();
}

/* ---------------- render ---------------- */
function renderAll() {
  renderSongs();
  renderRecent();
  renderPlaylists();
  renderPlayerButtons();
  renderUsage();
}

function songRow(t, opts = {}) {
  const li = document.createElement('li');
  const playing = state.queue[state.qi] === t.id;
  li.className = 'song' + (playing ? ' playing' : '');
  li.dataset.id = t.id;
  li.tabIndex = 0;
  li.setAttribute('role', 'button');
  const bits = [t.title, t.artist, speakDuration(t.duration), playing ? 'अभी चल रहा है' : ''].filter(Boolean);
  li.setAttribute('aria-label', bits.join(', '));
  if (playing) li.setAttribute('aria-current', 'true');
  const sub = t.kind === 'user'
    ? (t.duration ? fmt(t.duration) + ' · ' + mb(t.size) : mb(t.size))
    : 'ऐप में पहले से';
  li.innerHTML =
    '<div class="art" aria-hidden="true">' + (playing ? '▶' : '♪') + '</div>' +
    '<div class="info" aria-hidden="true"><p class="t">' + esc(t.title) + '</p><p class="s">' + esc(t.artist) + ' · ' + esc(sub) + '</p></div>' +
    '<button class="more" type="button" aria-label="विकल्प: ' + esc(t.title) + '">⋯</button>';
  const go = () => playFrom(t.id, opts.contextIds);
  li.addEventListener('click', (ev) => {
    if (ev.target.closest('.more')) return;
    go();
  });
  li.addEventListener('keydown', (ev) => {
    if (ev.key === 'Enter' || ev.key === ' ' || ev.key === 'Spacebar') {
      ev.preventDefault();
      go();
    }
  });
  li.querySelector('.more').addEventListener('click', (ev) => {
    ev.stopPropagation();
    openSheet(t.id, opts.contextIds || null);
  });
  return li;
}

function renderSongs() {
  const list = $('#songList');
  list.innerHTML = '';
  const q = state.filter.trim().toLowerCase();
  const tracks = allTracks().filter((t) => !q || t.title.toLowerCase().includes(q) || t.artist.toLowerCase().includes(q));
  const ids = tracks.map((t) => t.id);
  tracks.forEach((t) => list.appendChild(songRow(t, { contextIds: ids })));
  $('#songCount').textContent = tracks.length ? '(' + tracks.length + ')' : '';
  const none = tracks.length === 0;
  $('#emptySongs').hidden = !none;
  $('#emptySongs').querySelector('.big').textContent = q ? 'कुछ नहीं मिला' : 'अभी कोई गाना नहीं है';
  $('#songList').hidden = none;
}

function renderRecent() {
  const ul = $('#recentList');
  if (!ul) return;
  ul.innerHTML = '';
  const recent = state.user.slice(0, 5);
  recent.forEach((t) => ul.appendChild(songRow(t, { contextIds: state.user.map((x) => x.id) })));
  ul.hidden = recent.length === 0;
  const empty = $('#recentEmpty');
  if (empty) empty.hidden = recent.length > 0;
}

function renderPlaylists() {
  const list = $('#playlistList');
  list.innerHTML = '';
  state.playlists.forEach((p) => {
    const li = document.createElement('li');
    li.className = 'playlist';
    li.tabIndex = 0;
    li.setAttribute('role', 'button');
    li.setAttribute('aria-label', p.name + ', ' + p.trackIds.length + ' गाने');
    li.innerHTML = '<div class="art" aria-hidden="true">≡</div><div class="pinfo" aria-hidden="true"><p class="pname">' + esc(p.name) +
      '</p><p class="pcount">' + p.trackIds.length + ' गाने</p></div>';
    const open = () => openPlaylist(p.id);
    li.addEventListener('click', open);
    li.addEventListener('keydown', (ev) => {
      if (ev.key === 'Enter' || ev.key === ' ' || ev.key === 'Spacebar') {
        ev.preventDefault();
        open();
      }
    });
    list.appendChild(li);
  });
  $('#emptyPlaylists').hidden = state.playlists.length > 0;
  $('#playlistList').hidden = state.playlists.length === 0;
}

function renderPlaylistView() {
  const p = state.playlists.find((x) => x.id === state.openPlaylist);
  if (!p) return;
  $('#plTitle').textContent = p.name;
  const ul = $('#plSongs');
  ul.innerHTML = '';
  p.trackIds.forEach((id) => {
    const t = trackById(id);
    if (!t) return;
    ul.appendChild(songRow(t, { contextIds: p.trackIds.slice() }));
  });
  $('#emptyPlSongs').hidden = p.trackIds.length > 0;
}

function renderPlayerButtons() {
  const btn = $('#btnPlay');
  btn.textContent = audio.paused ? '▶' : '❚❚';
  btn.setAttribute('aria-label', audio.paused ? 'चलाओ' : 'रोको');

  const sh = $('#btnShuffle');
  sh.setAttribute('aria-pressed', state.shuffle ? 'true' : 'false');
  sh.setAttribute('aria-label', state.shuffle ? 'शफल चालू' : 'शफल बंद');

  const rp = $('#btnRepeat');
  const repeatLabel = state.repeat === 'off' ? 'बंद' : state.repeat === 'all' ? 'सब' : 'एक गाना';
  rp.classList.toggle('on', state.repeat !== 'off');
  rp.textContent = state.repeat === 'one' ? '↻1' : '↻';
  rp.setAttribute('aria-label', 'दोहराओ: ' + repeatLabel);
  rp.setAttribute('aria-pressed', state.repeat !== 'off' ? 'true' : 'false');

  const badge = $('#repeatBadge');
  if (badge) badge.textContent = state.repeat === 'one' ? '↻1' : '↻';
}

async function renderUsage() {
  const count = state.user.length;
  $('#usageCount').textContent = count + (state.builtin.length ? ' + ' + state.builtin.length + ' ऐप के' : '');
  let used = state.user.reduce((a, t) => a + (t.size || 0), 0);
  $('#usageUsed').textContent = mb(used);
  if (navigator.storage && navigator.storage.estimate) {
    try {
      const est = await navigator.storage.estimate();
      const left = (est.quota || 0) - (est.usage || 0);
      $('#usageLeft').textContent = mb(left);
      $('#btnStorage').textContent = mb(est.usage || used);
    } catch (e) {
      $('#usageLeft').textContent = '—';
    }
  } else {
    $('#usageLeft').textContent = '—';
  }
}

/* ---------------- views ---------------- */
function go(view) {
  state.view = view;
  $$('.view').forEach((v) => v.classList.toggle('active', v.id === 'view-' + view));
  const activeTab = view === 'playlist' ? 'playlists' : view;
  $$('.tab').forEach((t) => {
    const on = t.dataset.goto === activeTab;
    t.classList.toggle('active', on);
    if (on) t.setAttribute('aria-current', 'page');
    else t.removeAttribute('aria-current');
  });
  if (view === 'playlist') renderPlaylistView();
  if (view === 'add') renderUsage();
  window.scrollTo({ top: 0, behavior: 'instant' in window ? 'instant' : 'auto' });
}

function openPlaylist(id) {
  state.openPlaylist = id;
  go('playlist');
}

/* ---------------- playback ---------------- */
async function resolveSrc(t) {
  if (objectUrl) {
    URL.revokeObjectURL(objectUrl);
    objectUrl = null;
  }
  if (t.kind === 'user') {
    objectUrl = URL.createObjectURL(t.blob);
    return objectUrl;
  }
  return './' + encodeURIComponent(t.file);
}

async function playFrom(id, contextIds) {
  if (contextIds && contextIds.length) {
    state.queue = contextIds.slice();
  } else if (!state.queue.length) {
    state.queue = allTracks().map((t) => t.id);
  }
  state.qi = state.queue.indexOf(id);
  if (state.qi < 0) {
    state.queue.unshift(id);
    state.qi = 0;
  }
  await playCurrent();
}

async function playCurrent() {
  const t = trackById(state.queue[state.qi]);
  if (!t) return;
  const btn = $('#btnPlay');
  btn.classList.add('loading');
  try {
    audio.src = await resolveSrc(t);
    audio.load();
    await audio.play();
  } catch (e) {
    /* autoplay may be blocked until the first tap */
  }
  btn.classList.remove('loading');

  $('#npTitle').textContent = t.title;
  $('#npArtist').textContent = t.artist;
  $('#curTime').textContent = '0:00';
  $('#durTime').textContent = t.duration ? fmt(t.duration) : '0:00';
  $('#seek').value = 0;
  renderPlayerButtons();
  renderSongs();
  if (state.view === 'playlist') renderPlaylistView();
  setMediaSession(t);
  announce('चल रहा है: ' + t.title);
}

function setMediaSession(t) {
  if (!('mediaSession' in navigator)) return;
  try {
    navigator.mediaSession.metadata = new MediaMetadata({
      title: t.title,
      artist: t.artist,
      album: 'संगीत',
      artwork: [
        { src: './icon-192.png', sizes: '192x192', type: 'image/png' },
        { src: './icon-512.png', sizes: '512x512', type: 'image/png' },
      ],
    });
  } catch (e) { /* ignore */ }
}

function nextIndex(manual) {
  if (!state.queue.length) return -1;
  if (state.shuffle && state.queue.length > 1) {
    let n = state.qi;
    while (n === state.qi) n = Math.floor(Math.random() * state.queue.length);
    return n;
  }
  const n = state.qi + 1;
  if (n >= state.queue.length) {
    if (state.repeat === 'all' || manual) return 0;
    return -1;
  }
  return n;
}

async function nextTrack(manual) {
  const n = nextIndex(manual);
  if (n < 0) {
    audio.pause();
    renderPlayerButtons();
    return;
  }
  state.qi = n;
  await playCurrent();
}

async function prevTrack() {
  if (audio.currentTime > 3) {
    audio.currentTime = 0;
    return;
  }
  if (state.qi > 0) {
    state.qi -= 1;
  } else {
    state.qi = state.queue.length ? state.queue.length - 1 : -1;
  }
  if (state.qi >= 0) await playCurrent();
}

/* ---------------- audio events ---------------- */
audio.addEventListener('timeupdate', () => {
  const d = audio.duration || 0;
  if (d > 0) {
    $('#seek').value = Math.round((audio.currentTime / d) * 1000);
    $('#durTime').textContent = fmt(d);
  }
  $('#curTime').textContent = fmt(audio.currentTime);
  const seek = $('#seek');
  seek.setAttribute('aria-valuetext', fmt(audio.currentTime) + ', कुल ' + fmt(audio.duration || 0));
});

audio.addEventListener('play', renderPlayerButtons);
audio.addEventListener('pause', renderPlayerButtons);

audio.addEventListener('ended', () => {
  if (state.repeat === 'one') {
    audio.currentTime = 0;
    audio.play();
    return;
  }
  nextTrack(false);
});

audio.addEventListener('error', () => {
  const t = trackById(state.queue[state.qi]);
  if (t && t.kind === 'builtin') {
    $('#npArtist').textContent = 'यह गाना ऐप में नहीं मिला';
  }
});

/* ---------------- add songs ---------------- */
async function addFiles(files) {
  const list = Array.from(files).filter((f) => f.type.startsWith('audio') || /\.(mp3|m4a|opus|ogg|wav|aac|flac)$/i.test(f.name));
  if (!list.length) return;
  const prog = $('#addProgress');
  prog.hidden = false;
  let done = 0;
  for (const f of list) {
    prog.textContent = 'जोड़ा जा रहा है… ' + (done + 1) + '/' + list.length;
    const rec = {
      id: 'u:' + Date.now() + ':' + Math.random().toString(36).slice(2, 7),
      title: titleFromFile(f.name),
      artist: 'मेरा गाना',
      blob: f,
      size: f.size,
      addedAt: Date.now(),
      duration: 0,
    };
    rec.duration = await readDuration(f);
    await put('tracks', rec);
    state.user.unshift(rec);
    done++;
  }
  prog.textContent = done + ' गाना जुड़ गया — अब ऑफलाइन सुन सकते हो।';
  announce(done + ' गाना जुड़ गया');
  renderAll();
  setTimeout(() => { prog.hidden = true; }, 4000);
}

function readDuration(file) {
  return new Promise((resolve) => {
    const url = URL.createObjectURL(file);
    const a = new Audio();
    const done = (v) => {
      URL.revokeObjectURL(url);
      resolve(v);
    };
    a.preload = 'metadata';
    a.src = url;
    a.addEventListener('loadedmetadata', () => done(a.duration || 0));
    a.addEventListener('error', () => done(0));
    setTimeout(() => done(a.duration || 0), 8000);
  });
}

/* ---------------- sheets ---------------- */
function openSheet(id, contextIds) {
  state.sheetTrack = { id, contextIds };
  const t = trackById(id);
  if (!t) return;
  $('#sheetTitle').textContent = t.title;
  $('#sheetDelete').hidden = t.kind === 'builtin';
  $('#sheetAddTo').hidden = state.playlists.length === 0;
  $('#sheet').hidden = false;
  const first = $('#sheetPlay');
  if (first) first.focus();
}

function closeSheet() {
  $('#sheet').hidden = true;
  state.sheetTrack = null;
  const back = document.activeElement;
  if (back && back.blur) back.blur();
}

function openPick() {
  const t = state.sheetTrack;
  if (!t) return;
  const box = $('#pickList');
  box.innerHTML = '';
  state.playlists.forEach((p) => {
    const b = document.createElement('button');
    b.type = 'button';
    b.className = 'sheetbtn';
    b.textContent = p.name + ' · ' + p.trackIds.length + ' गाने';
    b.addEventListener('click', async () => {
      if (!p.trackIds.includes(t.id)) {
        p.trackIds.push(t.id);
        await put('playlists', p);
      }
      closePick();
      closeSheet();
      renderPlaylists();
      announce('प्लेलिस्ट में डाल दिया: ' + p.name);
      if (state.view === 'playlist') renderPlaylistView();
    });
    box.appendChild(b);
  });
  $('#pickSheet').hidden = false;
}

function closePick() {
  $('#pickSheet').hidden = true;
}

/* ---------------- playlists ---------------- */
async function newPlaylist() {
  const name = (window.prompt('प्लेलिस्ट का नाम') || '').trim();
  if (!name) return;
  const p = { id: 'p:' + Date.now(), name: name.slice(0, 60), trackIds: [], createdAt: Date.now() };
  await put('playlists', p);
  state.playlists.push(p);
  renderPlaylists();
  announce('प्लेलिस्ट बन गई: ' + p.name);
}

async function renamePlaylist() {
  const p = state.playlists.find((x) => x.id === state.openPlaylist);
  if (!p) return;
  const name = (window.prompt('नया नाम', p.name) || '').trim();
  if (!name) return;
  p.name = name.slice(0, 60);
  await put('playlists', p);
  renderPlaylistView();
  renderPlaylists();
}

/* ---------------- wire up ---------------- */
function wire() {
  $$('[data-goto]').forEach((b) => b.addEventListener('click', () => go(b.dataset.goto)));
  $$('.tab').forEach((b) => b.addEventListener('click', () => go(b.dataset.goto)));

  $('#search').addEventListener('input', (e) => {
    state.filter = e.target.value;
    renderSongs();
  });

  $('#btnPlay').addEventListener('click', () => {
    if (!state.queue.length) {
      const first = allTracks()[0];
      if (first) playFrom(first.id, allTracks().map((t) => t.id));
      return;
    }
    if (audio.paused) audio.play(); else audio.pause();
  });

  $('#btnNext').addEventListener('click', () => nextTrack(true));
  $('#btnPrev').addEventListener('click', prevTrack);

  $('#btnShuffle').addEventListener('click', () => {
    state.shuffle = !state.shuffle;
    setMeta('shuffle', state.shuffle);
    renderPlayerButtons();
    announce(state.shuffle ? 'शफल चालू' : 'शफल बंद');
  });

  $('#btnRepeat').addEventListener('click', () => {
    state.repeat = state.repeat === 'off' ? 'all' : state.repeat === 'all' ? 'one' : 'off';
    setMeta('repeat', state.repeat);
    renderPlayerButtons();
    const label = state.repeat === 'off' ? 'रीपीट बंद' : state.repeat === 'all' ? 'सब दोहराएं' : 'एक गाना दोहराएं';
    $('#npArtist').textContent = label;
    announce(label);
  });

  $('#seek').addEventListener('input', (e) => {
    const d = audio.duration || 0;
    if (d > 0) audio.currentTime = (Number(e.target.value) / 1000) * d;
  });

  $('#btnPlayAll').addEventListener('click', () => {
    const tracks = allTracks();
    if (!tracks.length) return go('add');
    playFrom(tracks[0].id, tracks.map((t) => t.id));
  });

  $('#fileInput').addEventListener('change', (e) => {
    addFiles(e.target.files);
    e.target.value = '';
  });

  $('#btnNewPlaylist').addEventListener('click', newPlaylist);
  $('#btnRenamePl').addEventListener('click', renamePlaylist);
  $('#btnBackPl').addEventListener('click', () => go('playlists'));

  $('#btnStorage').addEventListener('click', () => go('add'));

  $('#sheetClose').addEventListener('click', closeSheet);
  $('#sheetPlay').addEventListener('click', () => {
    const s = state.sheetTrack;
    closeSheet();
    if (s) playFrom(s.id, s.contextIds);
  });
  $('#sheetAddTo').addEventListener('click', openPick);
  $('#sheetDelete').addEventListener('click', async () => {
    const s = state.sheetTrack;
    if (!s) return;
    const t = trackById(s.id);
    if (!t || t.kind !== 'user') return;
    if (!window.confirm('“' + t.title + '” हटाना है?')) return;
    await del('tracks', s.id);
    state.user = state.user.filter((x) => x.id !== s.id);
    for (const p of state.playlists) {
      if (p.trackIds.includes(s.id)) {
        p.trackIds = p.trackIds.filter((x) => x !== s.id);
        await put('playlists', p);
      }
    }
    closeSheet();
    renderAll();
    if (state.view === 'playlist') renderPlaylistView();
    announce('हटा दिया: ' + t.title);
  });
  $('#pickClose').addEventListener('click', closePick);
  $('#sheet').addEventListener('click', (e) => { if (e.target.id === 'sheet') closeSheet(); });
  $('#pickSheet').addEventListener('click', (e) => { if (e.target.id === 'pickSheet') closePick(); });

  if ('mediaSession' in navigator) {
    try {
      navigator.mediaSession.setActionHandler('play', () => audio.play());
      navigator.mediaSession.setActionHandler('pause', () => audio.pause());
      navigator.mediaSession.setActionHandler('previoustrack', prevTrack);
      navigator.mediaSession.setActionHandler('nexttrack', () => nextTrack(true));
      navigator.mediaSession.setActionHandler('seekto', (d) => { if (d.seekTime != null) audio.currentTime = d.seekTime; });
    } catch (e) { /* older browsers */ }
  }

  document.addEventListener('keydown', (ev) => {
    if (ev.key === 'Escape') {
      if (!$('#pickSheet').hidden) closePick();
      else if (!$('#sheet').hidden) closeSheet();
    }
  });

  document.addEventListener('visibilitychange', () => { if (!document.hidden) renderUsage(); });
}

/* ---------------- start ---------------- */
async function start() {
  wire();
  if (navigator.storage && navigator.storage.persist) {
    try { navigator.storage.persist().catch(() => {}); } catch (e) { /* ignore */ }
  }
  await loadAll();
  document.body.dataset.debug = 'builtin=' + state.builtin.length + ' user=' + state.user.length + ' pl=' + state.playlists.length;
  if (!allTracks().length) go('add');
}

if ('serviceWorker' in navigator) {
  window.addEventListener('load', () => {
    navigator.serviceWorker.register('./sw.js').catch(() => {});
  });
}

start();
