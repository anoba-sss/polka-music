const $ = id => document.getElementById(id);
const audio = $('audio');
const AU = 'https://api.audius.co/v1';
const IT = 'https://itunes.apple.com';
const GENRES = ['Electronic', 'Hip-Hop/Rap', 'Pop', 'Rock', 'Alternative', 'Jazz', 'Classical', 'Ambient'];
const RU = { 'рок': 'rock', 'поп': 'pop', 'джаз': 'jazz', 'электроника': 'electronic', 'рэп': 'hip-hop', 'классика': 'classical', 'эмбиент': 'ambient' };

const read = (k, d) => { try { return JSON.parse(localStorage.getItem(k)) ?? d; } catch { return d; } };
const write = (k, v) => { try { localStorage.setItem(k, JSON.stringify(v)); } catch { toast('Браузер не дал сохранить данные'); } };
let fav = read('fav', []), lists = read('pl', []), recent = read('recent', []), loaded = read('downloads', []);
let mine = [], db, tab = 'home', filter = 'tracks', sort = 'rel', onlyDl = false;
let found = { tracks: [], playlists: [] }, trending = [], genre = '', opened = null;
let queue = [], index = -1, shuffle = false, repeat = 0, seq = 0, timer, toastTimer;

function el(tag, props = {}, ...kids) {
  const n = Object.assign(document.createElement(tag), props);
  n.append(...kids.filter(Boolean));
  return n;
}
const btn = (text, fn, title = text, on = false) => el('button', { type: 'button', textContent: text, title, ariaLabel: title, className: on ? 'on' : '', onclick: e => { e.stopPropagation(); fn(); } });
function toast(text) {
  $('toast').textContent = text;
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => $('toast').textContent = '', 3500);
}
const time = s => s > 0 && isFinite(s) ? `${Math.floor(s / 60)}:${String(Math.floor(s % 60)).padStart(2, '0')}` : '';
const cover = t => t?.cover ? el('img', { className: 'cover', src: t.cover, alt: '', loading: 'lazy' }) : el('div', { className: 'cover', textContent: '♪' });
const norm = s => String(s || '').toLowerCase().normalize('NFD').replace(/\p{M}/gu, '');

/* Источники */
async function json(url) {
  const res = await fetch(url, { signal: AbortSignal.timeout(10000) });
  if (!res.ok) throw new Error(res.status);
  return res.json();
}
const fromApple = d => ({
  id: 'it:' + d.trackId, title: d.trackName, artist: d.artistName, album: d.collectionName, albumId: d.collectionId,
  genre: d.primaryGenreName, dur: d.trackTimeMillis / 1000, url: d.previewUrl, link: d.trackViewUrl,
  cover: d.artworkUrl100?.replace('100x100', '300x300'), source: 'Apple Music', preview: true
});
const fromAudius = d => ({
  id: 'au:' + d.id, title: d.title, artist: d.user?.name || 'Неизвестный автор', genre: d.genre, dur: d.duration,
  cover: d.artwork?.['480x480'] || d.artwork?.['150x150'], url: `${AU}/tracks/${d.id}/stream?app_name=polka`,
  link: d.permalink ? 'https://audius.co' + d.permalink : '', source: 'Audius',
  dl: Boolean((d.is_downloadable || d.downloadable) && !d.is_download_gated)
});
const apple = async params => (await json(`${IT}/search?media=music&entity=song&limit=40&${params}`)).results.filter(d => d.previewUrl).map(fromApple);
const audius = async path => (await json(`${AU}/${path}${path.includes('?') ? '&' : '?'}app_name=polka`)).data.filter(d => !d.is_stream_gated && d.is_streamable !== false);

/* Поиск: музыкальные каталоги и проверка релевантности */
function score(t, q) {
  const title = norm(t.title), artist = norm(t.artist), all = norm(`${t.title} ${t.artist} ${t.album || ''}`);
  return (title === q ? 100 : title.startsWith(q) ? 50 : 0) + (artist === q ? 80 : artist.startsWith(q) ? 40 : 0) +
    q.split(/\s+/).filter(w => all.includes(w)).length * 10;
}
async function search() {
  const raw = $('q').value.trim(), id = ++seq;
  opened = null;
  if (/^https?:\/\//.test(raw)) return openLink(raw);
  if (raw.length < 2) { found = { tracks: [], playlists: [] }; return render(); }
  const field = $('field').value;
  let q = norm(raw), term = raw;
  if (field === 'genre') { term = RU[raw.toLowerCase()] || raw; q = norm(term); }
  const attr = { title: '&attribute=songTerm', artist: '&attribute=artistTerm', album: '&attribute=albumTerm' }[field] || '';
  $('view').replaceChildren(el('p', { className: 'mute', textContent: 'Ищу…' }));
  const enc = encodeURIComponent(term);
  const [a, b, c] = await Promise.allSettled([apple(`term=${enc}${attr}`), audius(`tracks/search?query=${enc}`), audius(`playlists/search?query=${enc}`)]);
  if (id !== seq || tab !== 'search') return;
  const fits = t => {
    const hay = norm(field ? t[field] : `${t.title} ${t.artist} ${t.album || ''} ${t.genre || ''}`);
    return q.split(/\s+/).every(w => hay.includes(w));
  };
  let am = a.value || [];
  if (field === 'genre') am = am.filter(fits);
  const au = (b.value || []).map(fromAudius).filter(fits);
  const tracks = [...am, ...au].map(t => ({ t, s: score(t, q) })).sort((x, y) => y.s - x.s).map(x => x.t);
  found = { tracks, playlists: c.value || [] };
  if (a.status === 'rejected' && b.status === 'rejected') toast('Каталоги не отвечают. Проверьте интернет и повторите.');
  else if (a.status === 'rejected') toast('Apple Music не отвечает, показаны результаты Audius');
  else if (b.status === 'rejected') toast('Audius не отвечает, показаны результаты Apple Music');
  render();
}
async function suggest() {
  const q = $('q').value.trim();
  if (q.length < 2 || q.startsWith('http')) return;
  try {
    const list = await apple('limit=6&term=' + encodeURIComponent(q));
    const names = new Set(list.flatMap(t => [t.title, t.artist]));
    $('hints').replaceChildren(...[...names].slice(0, 8).map(value => el('option', { value })));
  } catch {}
}
function openLink(raw) {
  let u;
  try { u = new URL(raw); } catch { return toast('Это не похоже на ссылку'); }
  const sp = u.pathname.match(/\/(track|album|playlist|episode)\/([A-Za-z0-9]+)/);
  const yt = u.hostname === 'youtu.be' ? u.pathname.slice(1) : u.searchParams.get('v');
  let name, src;
  if (u.hostname === 'open.spotify.com' && sp) { name = 'Spotify'; src = `https://open.spotify.com/embed/${sp[1]}/${sp[2]}`; }
  else if (/(^|\.)(youtube\.com|youtu\.be)$/.test(u.hostname) && /^[\w-]{11}$/.test(yt || '')) {
    name = u.hostname.startsWith('music.') ? 'YouTube Music' : 'YouTube';
    src = 'https://www.youtube.com/embed/' + yt;
  } else return toast('Нужна ссылка на Spotify, YouTube или YouTube Music');
  audio.pause();
  $('view').replaceChildren(el('p', { textContent: 'Источник: ' + name }), el('iframe', { src, height: name === 'Spotify' ? 232 : 360, allow: 'encrypted-media; autoplay', title: name }));
}

/* Избранное, плейлисты, загрузки */
function toggleFav(t) {
  const i = fav.findIndex(x => x.id === t.id);
  i < 0 ? fav.push(saved(t)) : fav.splice(i, 1);
  write('fav', fav); render(); drawNow();
}
const saved = t => { const { file, ...rest } = t; if (file) delete rest.url; return rest; };
const live = t => t.id.startsWith('local:') ? mine.find(m => m.id === t.id) : t;
function addToList(t) {
  const d = $('dlg');
  const put = p => {
    if (!p.tracks.some(x => x.id === t.id)) p.tracks.push(saved(t));
    write('pl', lists); d.close(); toast('Добавлено в «' + p.name + '»'); render();
  };
  const input = el('input', { type: 'text', placeholder: 'Новый плейлист', required: true, maxLength: 60 });
  const form = el('form', { onsubmit: e => { e.preventDefault(); const p = { name: input.value.trim() || 'Плейлист', tracks: [] }; lists.push(p); put(p); } }, input);
  d.replaceChildren(el('h3', { textContent: 'Добавить в плейлист' }), ...lists.map(p => btn(p.name, () => put(p))), form, btn('Отмена', () => d.close()));
  d.showModal();
}
async function download(t) {
  toast('Скачиваю «' + t.title + '»…');
  try {
    const res = await fetch(t.url);
    if (!res.ok) throw new Error();
    const href = URL.createObjectURL(await res.blob());
    const a = el('a', { href, download: t.file?.name || `${t.artist} - ${t.title}.mp3`.replace(/[\\/:*?"<>|]/g, '_') });
    document.body.append(a); a.click(); a.remove();
    setTimeout(() => URL.revokeObjectURL(href), 60000);
    if (!t.file) { loaded = [saved(t), ...loaded.filter(x => x.id !== t.id)]; write('downloads', loaded); }
    toast('Файл передан в загрузки браузера'); render();
  } catch { toast('Не удалось скачать этот трек. Попробуйте позже.'); }
}

/* Списки */
function row(t, items, extra) {
  const real = live(t);
  const play = () => {
    if (!real) return toast('Этот файл удалён из «Моей музыки»');
    queue = items.map(live).filter(Boolean);
    start(queue.findIndex(x => x.id === t.id));
  };
  const liked = fav.some(x => x.id === t.id);
  const meta = el('small', { textContent: [t.artist, t.album, t.source, t.preview && 'отрывок 30 с'].filter(Boolean).join(' · ') + ' ' });
  if (/^https?:/.test(t.link || t.license || '')) meta.append(el('a', { href: t.link || t.license, target: '_blank', rel: 'noopener', textContent: t.link ? 'Открыть' : 'Лицензия' }));
  return el('div', { className: 'row' + (queue[index]?.id === t.id ? ' playing' : ''), ondblclick: play },
    btn('▶', play, 'Слушать'), cover(t), el('div', { className: 'info' }, el('strong', { textContent: t.title }), meta),
    el('small', { textContent: time(t.dur) }),
    el('div', { className: 'acts' },
      btn(liked ? '♥' : '♡', () => toggleFav(t), 'Избранное', liked),
      btn('+', () => addToList(t), 'В плейлист'),
      btn('≡', () => { if (!real) return; queue.push(real); toast('Добавлено в очередь'); drawQueue(); }, 'В очередь'),
      real && (t.dl || t.license || real.file) && btn('⬇', () => download(real), 'Скачать'),
      extra && btn('✕', extra, 'Удалить')));
}
const tracksView = (items, empty, extra) => items.length ? items.map(t => row(t, items, extra && (() => extra(t)))) : [el('p', { className: 'mute', textContent: empty })];
const card = (t, title, sub, fn) => el('div', { className: 'card', tabIndex: 0, onclick: fn, onkeydown: e => e.key === 'Enter' && fn() }, cover(t), el('strong', { textContent: title }), el('small', { textContent: sub }));
const grid = cards => el('div', { className: 'grid' }, ...cards);
const h = text => el('h2', { textContent: text });

async function openSet(name, load) {
  const id = ++seq;
  toast('Загружаю…');
  try {
    const tracks = await load();
    if (id !== seq) return;
    opened = { name, tracks }; render();
  } catch { toast('Не удалось открыть. Повторите попытку.'); }
}
async function loadTrending(g) {
  genre = g;
  try {
    const list = (await audius('tracks/trending?time=week' + (g ? '&genre=' + encodeURIComponent(g) : ''))).slice(0, 30).map(fromAudius);
    if (genre !== g) return;
    trending = list;
    if (tab === 'home') render();
  } catch { toast('Подборка Audius сейчас недоступна'); }
}

function searchView() {
  const tools = el('div', { className: 'tools' }, ...Object.entries({ tracks: 'Треки', artists: 'Исполнители', albums: 'Альбомы', playlists: 'Плейлисты' })
    .map(([k, v]) => btn(v, () => { filter = k; opened = null; render(); }, v, filter === k)));
  if (opened) return [tools, h(opened.name), ...tracksView(opened.tracks, 'Здесь нет доступных треков')];
  if (!found.tracks.length && !found.playlists.length) return [tools, el('p', { className: 'mute', textContent: $('q').value.trim().length > 1 ? 'Ничего не найдено. Измените запрос.' : 'Введите название, исполнителя, альбом или жанр.' })];
  if (filter === 'playlists') return [tools, found.playlists.length ? grid(found.playlists.map(p => card({ cover: p.artwork?.['480x480'] }, p.playlist_name, 'Audius · ' + (p.user?.name || ''), () => openSet(p.playlist_name, async () => (await audius(`playlists/${p.id}/tracks`)).map(fromAudius))))) : el('p', { textContent: 'Плейлистов не найдено' })];
  if (filter !== 'tracks') {
    const key = filter === 'artists' ? 'artist' : 'album';
    const map = new Map();
    found.tracks.forEach(t => { if (t[key] && !map.has(t[key])) map.set(t[key], t); });
    return [tools, grid([...map].map(([name, t]) => card(t, name, filter === 'artists' ? t.source : t.artist, () => openSet(name, async () =>
      key === 'album'
        ? (await json(`${IT}/lookup?entity=song&limit=200&id=${t.albumId}`)).results.filter(d => d.wrapperType === 'track' && d.previewUrl).map(fromApple)
        : found.tracks.filter(x => x.artist === name)))))];
  }
  const select = el('select', { ariaLabel: 'Сортировка', onchange: e => { sort = e.target.value; render(); } },
    ...[['rel', 'По релевантности'], ['title', 'По названию'], ['artist', 'По исполнителю'], ['dur', 'По длительности']].map(([value, textContent]) => el('option', { value, textContent })));
  select.value = sort;
  tools.append(select, btn('Можно скачать', () => { onlyDl = !onlyDl; render(); }, 'Только скачиваемые', onlyDl));
  let items = found.tracks.filter(t => !onlyDl || t.dl);
  if (sort !== 'rel') items = [...items].sort((a, b) => sort === 'dur' ? a.dur - b.dur : String(a[sort]).localeCompare(b[sort]));
  return [tools, ...tracksView(items, 'Нет треков, разрешённых для скачивания')];
}

const views = {
  home: () => [h('Открывайте музыку'),
    el('div', { className: 'tools' }, ...['', ...GENRES].map(g => btn(g || 'Все жанры', () => loadTrending(g), g || 'Все жанры', genre === g))),
    recent.length && h('Недавно слушали'),
    recent.length && grid(recent.slice(0, 6).map(t => card(t, t.title, t.artist, () => { queue = recent.map(live).filter(Boolean); start(queue.findIndex(x => x.id === t.id)); }))),
    h('Популярное на Audius за неделю'), ...tracksView(trending, 'Подборка пока не загружена')],
  search: searchView,
  mine: () => [h('Моя музыка'),
    el('label', { className: 'tools' }, 'Импортировать файлы: ', el('input', { type: 'file', accept: 'audio/*', multiple: true, onchange: importFiles })),
    ...tracksView(mine, 'Добавьте аудиофайлы, они сохранятся в этом браузере', t => store('readwrite').delete(t.id).onsuccess = loadFiles)],
  fav: () => [h('Избранное'), ...tracksView(fav, 'Нажмите ♡ у трека, чтобы сохранить его')],
  lists: () => opened !== null && lists[opened]
    ? [btn('← Все плейлисты', () => { opened = null; render(); }), h(lists[opened].name),
      btn('Удалить плейлист', () => { lists.splice(opened, 1); opened = null; write('pl', lists); render(); }),
      ...tracksView(lists[opened].tracks, 'Добавляйте треки кнопкой +', t => { lists[opened].tracks = lists[opened].tracks.filter(x => x.id !== t.id); write('pl', lists); render(); })]
    : [h('Плейлисты'), lists.length ? grid(lists.map((p, i) => card(p.tracks[0], p.name, 'Треков: ' + p.tracks.length, () => { opened = i; render(); }))) : el('p', { className: 'mute', textContent: 'Нажмите + у любого трека, чтобы создать первый плейлист' })],
  down: () => [h('Загрузки'), el('p', { className: 'mute', textContent: 'История скачанного. Сами файлы лежат в папке загрузок вашего устройства. Скачивать можно треки, где это разрешил автор.' }), ...tracksView(loaded, 'Пока ничего не скачано')]
};
function render() {
  $('form').hidden = tab !== 'search';
  $('view').replaceChildren(...views[tab]().filter(Boolean));
  document.querySelectorAll('#nav button').forEach(b => b.classList.toggle('on', b.dataset.tab === tab));
}

/* Плеер */
function drawNow() {
  const t = queue[index];
  if (!t) return $('now').replaceChildren(el('small', { textContent: 'Выберите трек' }));
  const liked = fav.some(x => x.id === t.id);
  $('now').replaceChildren(cover(t), el('div', { className: 'info' }, el('strong', { textContent: t.title }), el('small', { textContent: t.artist + (t.preview ? ' · отрывок' : '') })), btn(liked ? '♥' : '♡', () => toggleFav(t), 'Избранное', liked));
}
function drawQueue() {
  $('queueBox').replaceChildren(h('Очередь'), ...(queue.length ? queue.map((t, i) => el('div', { className: 'row' + (i === index ? ' playing' : '') },
    el('div', { className: 'info', onclick: () => start(i) }, el('strong', { textContent: t.title }), el('small', { textContent: t.artist })),
    i !== index && btn('✕', () => { queue.splice(i, 1); if (i < index) index--; drawQueue(); }, 'Убрать'))) : [el('p', { textContent: 'Очередь пуста' })]));
}
function start(i) {
  const t = queue[i];
  if (!t) return;
  index = i;
  audio.src = t.url;
  audio.play().catch(e => e.name !== 'AbortError' && toast('Трек не запустился'));
  recent = [saved(t), ...recent.filter(x => x.id !== t.id)].slice(0, 12);
  write('recent', recent);
  if ('mediaSession' in navigator) navigator.mediaSession.metadata = new MediaMetadata({ title: t.title, artist: t.artist });
  if (tab !== 'search' || !/^http/.test($('q').value)) render();
  drawNow(); drawQueue();
}
function step(dir, auto) {
  if (!queue.length) return;
  if (auto && !shuffle && !repeat && index === queue.length - 1) return;
  let i = (index + dir + queue.length) % queue.length;
  if (shuffle && queue.length > 1) do i = Math.floor(Math.random() * queue.length); while (i === index);
  start(i);
}
const playPause = () => audio.src ? (audio.paused ? audio.play() : audio.pause()) : start(0);

/* Свои файлы (та же база, что и раньше) */
const store = mode => db.transaction('files', mode).objectStore('files');
function loadFiles() {
  const req = store('readonly').getAll();
  req.onsuccess = () => {
    const old = new Map(mine.map(t => [t.id, t]));
    mine = req.result.map(r => old.get(r.id) || { id: r.id, file: r.file, url: URL.createObjectURL(r.file), title: r.file.name.replace(/\.[^.]+$/, ''), artist: 'Мой файл', source: 'Ваше устройство' });
    if (tab === 'mine') render();
  };
}
function importFiles(e) {
  if (!db) return toast('Браузер не даёт хранить файлы');
  const tx = db.transaction('files', 'readwrite');
  [...e.target.files].forEach(file => tx.objectStore('files').put({ id: `local:${file.name}:${file.size}`, file }));
  tx.oncomplete = loadFiles;
  tx.onabort = () => toast('Не хватило места для этих файлов');
}
const open = indexedDB.open('polka', 1);
open.onupgradeneeded = () => open.result.createObjectStore('files', { keyPath: 'id' });
open.onsuccess = () => { db = open.result; loadFiles(); };

for (const [key, label] of [['home', '⌂ Главная'], ['search', '⌕ Поиск'], ['mine', '♫ Моя музыка'], ['fav', '♥ Избранное'], ['lists', '☰ Плейлисты'], ['down', '⬇ Загрузки']]) {
  const b = btn(label, () => { tab = key; opened = null; seq++; render(); if (key === 'search') $('q').focus(); });
  b.dataset.tab = key;
  $('nav').append(b);
}
$('form').onsubmit = e => { e.preventDefault(); clearTimeout(timer); search(); };
$('q').oninput = () => { clearTimeout(timer); seq++; timer = setTimeout(() => { suggest(); search(); }, 700); };
$('field').onchange = search;
$('play').onclick = playPause;
$('prev').onclick = () => step(-1);
$('next').onclick = () => step(1);
$('shuffle').onclick = e => { shuffle = !shuffle; e.target.classList.toggle('on', shuffle); };
$('repeat').onclick = e => {
  repeat = (repeat + 1) % 3;
  e.target.textContent = repeat === 2 ? '↻1' : '↻';
  e.target.classList.toggle('on', repeat > 0);
  toast(['Повтор выключен', 'Повтор очереди', 'Повтор трека'][repeat]);
};
$('qBtn').onclick = () => { $('queueBox').hidden = !$('queueBox').hidden; drawQueue(); };
audio.volume = $('vol').value = read('vol', 0.8);
$('vol').oninput = e => { audio.volume = e.target.value; write('vol', audio.volume); };
$('seek').oninput = e => { if (audio.duration) audio.currentTime = e.target.value / 1000 * audio.duration; };
audio.ontimeupdate = () => {
  $('cur').textContent = time(audio.currentTime) || '0:00';
  $('dur').textContent = time(audio.duration) || '0:00';
  $('seek').value = audio.duration ? audio.currentTime / audio.duration * 1000 : 0;
};
audio.onplay = () => $('play').textContent = '⏸';
audio.onpause = () => $('play').textContent = '▶';
audio.onended = () => repeat === 2 ? start(index) : step(1, true);
audio.onerror = () => toast('Этот трек сейчас недоступен');
document.onkeydown = e => {
  if (e.code === 'Space' && !/^(INPUT|BUTTON|SELECT|A)$/.test(e.target.tagName) && !$('dlg').open) { e.preventDefault(); playPause(); }
};
if ('mediaSession' in navigator) {
  navigator.mediaSession.setActionHandler('previoustrack', () => step(-1));
  navigator.mediaSession.setActionHandler('nexttrack', () => step(1));
}
render(); drawNow(); loadTrending('');
