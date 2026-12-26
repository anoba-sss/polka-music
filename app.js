const $ = id => document.getElementById(id);
const audio = $('audio');
let tab = 'search', results = [], mine = [], page = 1, query = '';
let queue = [], index = -1, shuffle = false, repeat = false, db;
let fav = [];
try { fav = JSON.parse(localStorage.getItem('fav')) || []; } catch {}

const say = text => $('status').textContent = text;
const time = s => isFinite(s) ? `${Math.floor(s / 60)}:${String(Math.floor(s % 60)).padStart(2, '0')}` : '0:00';
function el(tag, text, props = {}) {
  const node = Object.assign(document.createElement(tag), props);
  if (text) node.textContent = text;
  return node;
}

/* Поиск: только записи Internet Archive с лицензией Creative Commons */
async function search(append) {
  if (!append) { page = 1; results = []; render(); }
  say('Ищу…');
  const words = query.replace(/[^\p{L}\p{N}\s]/gu, ' ').trim();
  if (!words) return say('Введите название, исполнителя или жанр.');
  const q = `(${words}) AND mediatype:audio AND licenseurl:*creativecommons*`;
  const params = new URLSearchParams({ q, rows: 15, page, output: 'json' });
  ['identifier', 'title', 'creator', 'licenseurl'].forEach(f => params.append('fl[]', f));
  const asked = query;
  try {
    const res = await fetch('https://archive.org/advancedsearch.php?' + params);
    if (!res.ok) throw new Error();
    const data = (await res.json()).response;
    if (asked !== query) return;
    results.push(...data.docs.map(d => ({
      id: d.identifier, title: String(d.title || d.identifier),
      artist: [].concat(d.creator || 'Неизвестный автор').join(', '),
      license: String(d.licenseurl || ''), source: 'Internet Archive', album: true
    })));
    render();
    $('more').hidden = tab !== 'search' || page * 15 >= data.numFound;
  } catch {
    say('Не удалось получить результаты. Проверьте интернет и нажмите «Найти» ещё раз.');
  }
}

/* Открыть релиз: список его mp3 */
async function openAlbum(item) {
  say('Загружаю треки…');
  try {
    const data = await (await fetch('https://archive.org/metadata/' + encodeURIComponent(item.id))).json();
    const tracks = data.files.filter(f => /\.mp3$/i.test(f.name)).map(f => ({
      id: item.id + '/' + f.name, title: f.title || f.name.replace(/\.mp3$/i, ''),
      artist: f.artist || item.artist, license: item.license, source: item.source,
      url: `https://archive.org/download/${encodeURIComponent(item.id)}/${f.name.split('/').map(encodeURIComponent).join('/')}`
    }));
    if (!tracks.length) return say('В этом релизе нет mp3. Выберите другой.');
    results = tracks; $('more').hidden = true; render();
  } catch { say('Релиз не открылся. Попробуйте ещё раз.'); }
}

async function download(track) {
  const save = href => {
    const a = el('a', '', { href, download: `${track.artist} - ${track.title}.mp3`.replace(/[\\/:*?"<>|]/g, '_') });
    if (track.file) a.download = track.file.name;
    document.body.append(a); a.click(); a.remove();
  };
  if (track.file) return save(track.url);
  say('Скачиваю «' + track.title + '»…');
  try {
    const res = await fetch(track.url);
    if (!res.ok) throw new Error();
    const href = URL.createObjectURL(await res.blob());
    save(href); setTimeout(() => URL.revokeObjectURL(href), 60000);
    say('Файл передан в загрузки.');
  } catch {
    window.open(track.url, '_blank', 'noopener');
    say('Открыл файл в новой вкладке: сохраните его оттуда.');
  }
}

function toggleFav(track) {
  const i = fav.findIndex(t => t.id === track.id);
  i < 0 ? fav.push(track) : fav.splice(i, 1);
  try { localStorage.setItem('fav', JSON.stringify(fav)); } catch { say('Браузер не дал сохранить избранное.'); }
  render();
}

function render() {
  const items = tab === 'search' ? results : tab === 'fav' ? fav : tab === 'mine' ? mine : [];
  $('list').replaceChildren(...items.map(t => {
    const li = el('li'), info = el('div', '', { className: 'info' });
    const meta = el('small', `${t.artist}. Источник: ${t.source}. `);
    if (/^https?:\/\//.test(t.license || '')) meta.append(el('a', 'Лицензия', { href: t.license, target: '_blank', rel: 'noopener' }));
    info.append(el('strong', t.title), meta);
    if (queue[index]?.id === t.id) li.className = 'playing';
    const btn = (text, fn) => li.append(el('button', text, { onclick: fn }));
    li.append(info);
    if (t.album) btn('Треки', () => openAlbum(t));
    else {
      btn('Слушать', () => { queue = items.slice(); start(queue.findIndex(x => x.id === t.id)); });
      btn('Скачать', () => download(t));
      if (!t.file) btn(fav.some(x => x.id === t.id) ? 'Убрать' : 'В избранное', () => toggleFav(t));
      else btn('Удалить', () => removeFile(t));
    }
    return li;
  }));
  const empty = { search: 'Найдите музыку, например «ambient» или «jazz».', fav: 'Здесь появятся сохранённые треки.',
    mine: 'Добавьте свои файлы, они останутся в этом браузере.', link: 'Трек откроется в официальном плеере сервиса, без скачивания.' };
  say(items.length ? '' : empty[tab]);
}

function start(i) {
  if (!queue[i]) return;
  index = i;
  const t = queue[i];
  $('embed').replaceChildren();
  audio.src = t.url;
  audio.play().catch(() => say('Трек не запустился. Попробуйте другой.'));
  $('now').textContent = `${t.title}, ${t.artist} (${t.source})`;
  if ('mediaSession' in navigator) navigator.mediaSession.metadata = new MediaMetadata({ title: t.title, artist: t.artist });
  render();
}
function step(dir) {
  if (!queue.length) return;
  let i = (index + dir + queue.length) % queue.length;
  if (shuffle && queue.length > 1) do i = Math.floor(Math.random() * queue.length); while (i === index);
  start(i);
}
const playPause = () => audio.src ? (audio.paused ? audio.play() : audio.pause()) : start(0);

/* Ссылки Spotify и YouTube: официальный плеер */
$('linkForm').onsubmit = e => {
  e.preventDefault();
  let u, src, name;
  try { u = new URL($('url').value); } catch { return say('Это не похоже на ссылку.'); }
  const sp = u.pathname.match(/\/(track|album|playlist|episode)\/([A-Za-z0-9]+)/);
  const yt = u.hostname === 'youtu.be' ? u.pathname.slice(1) : u.searchParams.get('v');
  if (u.hostname === 'open.spotify.com' && sp) { name = 'Spotify'; src = `https://open.spotify.com/embed/${sp[1]}/${sp[2]}`; }
  else if (/(^|\.)(youtube\.com|youtu\.be)$/.test(u.hostname) && /^[\w-]{11}$/.test(yt || '')) {
    name = u.hostname.startsWith('music.') ? 'YouTube Music' : 'YouTube';
    src = 'https://www.youtube.com/embed/' + yt;
  } else return say('Нужна ссылка на трек Spotify или видео YouTube / YouTube Music.');
  audio.pause();
  $('embed').replaceChildren(el('iframe', '', { src, height: name === 'Spotify' ? 232 : 360, allow: 'encrypted-media; autoplay', title: name }));
  say('Источник: ' + name);
};

/* Свои файлы в IndexedDB */
const store = mode => db.transaction('files', mode).objectStore('files');
function loadFiles() {
  mine.forEach(t => URL.revokeObjectURL(t.url));
  const req = store('readonly').getAll();
  req.onsuccess = () => {
    mine = req.result.map(r => ({ id: r.id, file: r.file, url: URL.createObjectURL(r.file),
      title: r.file.name.replace(/\.[^.]+$/, ''), artist: 'Мой файл', source: 'ваше устройство' }));
    if (tab === 'mine') render();
  };
}
function removeFile(t) { store('readwrite').delete(t.id).onsuccess = loadFiles; }
const open = indexedDB.open('polka', 1);
open.onupgradeneeded = () => open.result.createObjectStore('files', { keyPath: 'id' });
open.onsuccess = () => { db = open.result; loadFiles(); };
$('files').onchange = e => {
  if (!db) return say('Браузер не даёт хранить файлы.');
  const tx = db.transaction('files', 'readwrite');
  [...e.target.files].forEach(file => tx.objectStore('files').put({ id: `local:${file.name}:${file.size}`, file }));
  tx.oncomplete = loadFiles;
  tx.onabort = () => say('Не хватило места для этих файлов.');
  e.target.value = '';
};

document.querySelectorAll('nav button').forEach(b => b.onclick = () => {
  tab = b.dataset.tab;
  document.querySelectorAll('nav button').forEach(x => x.classList.toggle('on', x === b));
  $('searchForm').hidden = tab !== 'search';
  $('linkForm').hidden = tab !== 'link';
  $('fileBox').hidden = tab !== 'mine';
  $('more').hidden = true;
  $('embed').replaceChildren();
  render();
});
$('searchForm').onsubmit = e => { e.preventDefault(); query = $('q').value; search(false); };
$('more').onclick = () => { page++; search(true); };
$('play').onclick = playPause;
$('prev').onclick = () => step(-1);
$('next').onclick = () => step(1);
$('shuffle').onclick = e => e.target.setAttribute('aria-pressed', shuffle = !shuffle);
$('repeat').onclick = e => e.target.setAttribute('aria-pressed', repeat = !repeat);
$('vol').oninput = e => { audio.volume = e.target.value; try { localStorage.setItem('vol', e.target.value); } catch {} };
try { $('vol').value = localStorage.getItem('vol') ?? 0.8; } catch {}
audio.volume = $('vol').value;
$('seek').oninput = e => { if (audio.duration) audio.currentTime = e.target.value / 1000 * audio.duration; };
audio.ontimeupdate = () => {
  $('cur').textContent = time(audio.currentTime);
  $('dur').textContent = time(audio.duration);
  $('seek').value = audio.duration ? audio.currentTime / audio.duration * 1000 : 0;
};
audio.onplay = () => $('play').textContent = 'Пауза';
audio.onpause = () => $('play').textContent = 'Играть';
audio.onended = () => repeat ? start(index) : step(1);
document.onkeydown = e => {
  if (e.code === 'Space' && !/INPUT|BUTTON|A/.test(e.target.tagName)) { e.preventDefault(); playPause(); }
};
if ('mediaSession' in navigator) {
  navigator.mediaSession.setActionHandler('previoustrack', () => step(-1));
  navigator.mediaSession.setActionHandler('nexttrack', () => step(1));
}
render();
