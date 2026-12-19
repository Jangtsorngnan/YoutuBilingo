import {openEpub, renderChapter} from './shared/epub.js';

const $ = id => document.getElementById(id);
let book, record, chapterIndex = 0, urls = [], serial = 0, saveTimer, loading = false;
const dbReady = new Promise((resolve, reject) => {
  const request = indexedDB.open('wh-reader', 1);
  request.onupgradeneeded = () => request.result.createObjectStore('books');
  request.onsuccess = () => resolve(request.result);
  request.onerror = () => reject(request.error);
});
async function store(value) {
  const db = await dbReady;
  return new Promise((resolve, reject) => {
    const tx = db.transaction('books', value ? 'readwrite' : 'readonly');
    const request = value ? tx.objectStore('books').put(value, 'current') : tx.objectStore('books').get('current');
    tx.oncomplete = () => resolve(request.result);
    tx.onerror = () => reject(tx.error);
  });
}
function status(text) { $('status').textContent = text; }
function position() {
  const height = Math.max(1, document.documentElement.scrollHeight - innerHeight);
  return Math.min(1, scrollY / height);
}
function savePosition() {
  if (!book || loading) return;
  chrome.storage.local.set({'wh:reader-position': {book:record.id, chapter:chapterIndex, progress:position()}});
}
async function showChapter(index, progress = 0, hash = '') {
  if (!book || index < 0 || index >= book.chapters.length) return;
  savePosition();
  const token = ++serial; loading = true;
  $('chapter').setAttribute('aria-busy','true');
  status('加载中…');
  try {
    const result = await renderChapter(book, index);
    if (token !== serial) { result.urls.forEach(url => URL.revokeObjectURL(url)); return; }
    urls.forEach(url => URL.revokeObjectURL(url)); urls = result.urls;
    $('chapter').replaceChildren(result.fragment); chapterIndex = index;
    $('previous').disabled = index === 0; $('next').disabled = index === book.chapters.length - 1;
    $('progress').textContent = `${index + 1} / ${book.chapters.length}`;
    $('navigation').hidden = false;
    for (const button of $('toc').children) button.setAttribute('aria-current', String(button.dataset.path === book.chapters[index].path));
    status('');
    await Promise.all(Array.from($('chapter').querySelectorAll('img')).map(img => img.decode().catch(() => {})));
    if (token !== serial) return;
    await new Promise(requestAnimationFrame);
    const anchor = hash && Array.from($('chapter').querySelectorAll('[data-book-id]')).find(node => node.dataset.bookId === hash);
    if (anchor) anchor.scrollIntoView();
    else scrollTo(0, progress * Math.max(0, document.documentElement.scrollHeight - innerHeight));
    loading = false; savePosition(); $('chapter').setAttribute('aria-busy','false');
  } catch (error) { if (token === serial) { loading = false; $('chapter').setAttribute('aria-busy','false'); status(error.message); } }
}
function navigate(path, hash = '') {
  const index = book.chapters.findIndex(chapter => chapter.path === path);
  if (index >= 0) { closeToc(); void showChapter(index, 0, hash); }
  else status('此链接不在正文阅读顺序中');
}
function closeToc() { $('sidebar').hidden = true; $('toggle-toc').setAttribute('aria-expanded','false'); }
async function loadBook(nextRecord, parsedBook, saved) {
  book = parsedBook; record = nextRecord;
  $('book-title').textContent = book.title; document.title = `${book.title} · Word Hint`;
  $('toc').replaceChildren(...book.toc.map(item => {
    const button = document.createElement('button'); button.textContent = item.label;
    button.dataset.path = item.path; button.onclick = () => navigate(item.path, item.hash); return button;
  }));
  const matching = saved?.book === record.id;
  // 新书不继承前一本书的位置。
  loading = true;
  await showChapter(matching ? Math.min(saved.chapter, book.chapters.length - 1) : 0, matching ? saved.progress : 0);
}
$('import').addEventListener('change', async event => {
  const file = event.target.files[0]; if (!file) return;
  event.target.value = ''; status('正在导入…'); $('import').disabled = true;
  try {
    const buffer = await file.arrayBuffer(), parsed = await openEpub(buffer);
    // 先验证首章，导入失败不会覆盖已有书籍。
    const preview = await renderChapter(parsed, 0); preview.urls.forEach(url => URL.revokeObjectURL(url));
    const nextRecord = {id:crypto.randomUUID(), file};
    await store(nextRecord);
    await loadBook(nextRecord, parsed);
  } catch (error) { status(`导入失败：${error.message}`); }
  finally { $('import').disabled = false; }
});
$('toggle-toc').onclick = () => { $('sidebar').hidden = !$('sidebar').hidden; $('toggle-toc').setAttribute('aria-expanded',String(!$('sidebar').hidden)); };
$('previous').onclick = () => showChapter(chapterIndex - 1);
$('next').onclick = () => showChapter(chapterIndex + 1);
$('chapter').addEventListener('click', event => {
  const link = event.target.closest('a[data-book-path]');
  if (link) { event.preventDefault(); navigate(link.dataset.bookPath,link.dataset.bookHash); }
});
let preferences = {size:20, theme:'light'};
function applyPreferences() {
  document.documentElement.style.setProperty('--size',`${preferences.size}px`);
  document.documentElement.dataset.theme = preferences.theme;
  $('theme').textContent = preferences.theme === 'dark' ? '浅色' : '深色';
}
function changePreferences(change) {
  const progress = position(); Object.assign(preferences,change); applyPreferences();
  scrollTo(0,progress * Math.max(0,document.documentElement.scrollHeight-innerHeight));
  chrome.storage.local.set({'wh:reader-style':preferences}); savePosition();
}
$('smaller').onclick = () => changePreferences({size:Math.max(14,preferences.size-2)});
$('larger').onclick = () => changePreferences({size:Math.min(32,preferences.size+2)});
$('theme').onclick = () => changePreferences({theme:preferences.theme === 'dark' ? 'light' : 'dark'});
addEventListener('scroll', () => { clearTimeout(saveTimer); saveTimer = setTimeout(savePosition,250); }, {passive:true});
addEventListener('pagehide',savePosition);
document.addEventListener('visibilitychange',() => { if (document.hidden) savePosition(); });
$('import').disabled = true;
try {
  const saved = await chrome.storage.local.get(['wh:reader-style','wh:reader-position']);
  Object.assign(preferences,saved['wh:reader-style']); applyPreferences();
  const current = await store();
  if (current) await loadBook(current,await openEpub(await current.file.arrayBuffer()),saved['wh:reader-position']);
} catch (error) { status(`无法恢复阅读：${error.message}。可重新导入 EPUB。`); }
finally { $('import').disabled = false; }
