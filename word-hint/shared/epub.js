// EPUB 的 ZIP、阅读顺序与正文净化；不执行书内脚本或加载远程资源。
export function bookPath(base, href) {
  const url = new URL(href, new URL(base, 'https://epub.local/'));
  if (url.origin !== 'https://epub.local') return null;
  return { path: decodeURIComponent(url.pathname.slice(1)), hash: decodeURIComponent(url.hash.slice(1)) };
}

export async function openZip(buffer) {
  const view = new DataView(buffer), bytes = new Uint8Array(buffer), entries = new Map();
  let end = bytes.length - 22;
  for (; end >= Math.max(0, bytes.length - 65557); end--) {
    if (view.getUint32(end, true) === 0x06054b50 && end + 22 + view.getUint16(end + 20, true) === bytes.length) break;
  }
  if (end < 0 || end < bytes.length - 65557) throw new Error('不是有效的 EPUB 文件');
  if (view.getUint16(end + 4, true) || view.getUint16(end + 6, true)) throw new Error('不支持分卷 EPUB');
  let offset = view.getUint32(end + 16, true), total = 0;
  const count = view.getUint16(end + 10, true);
  for (let i = 0; i < count; i++) {
    if (view.getUint32(offset, true) !== 0x02014b50) throw new Error('EPUB 压缩目录损坏');
    const flags = view.getUint16(offset + 8, true), method = view.getUint16(offset + 10, true);
    const size = view.getUint32(offset + 20, true), unpacked = view.getUint32(offset + 24, true);
    const nameSize = view.getUint16(offset + 28, true), extra = view.getUint16(offset + 30, true), comment = view.getUint16(offset + 32, true);
    const name = new TextDecoder().decode(bytes.subarray(offset + 46, offset + 46 + nameSize));
    total += unpacked;
    if (unpacked > 64 * 1024 * 1024 || total > 512 * 1024 * 1024) throw new Error('书籍解压后过大，暂不支持');
    entries.set(name, { flags, method, size, unpacked, offset: view.getUint32(offset + 42, true) });
    offset += 46 + nameSize + extra + comment;
  }
  return {
    has: path => entries.has(path),
    async read(path) {
      const item = entries.get(path);
      if (!item) throw new Error(`书内文件缺失：${path}`);
      if (item.flags & 1) throw new Error('不支持加密的 EPUB');
      const start = item.offset;
      if (view.getUint32(start, true) !== 0x04034b50) throw new Error('EPUB 文件数据损坏');
      const dataStart = start + 30 + view.getUint16(start + 26, true) + view.getUint16(start + 28, true);
      if (dataStart + item.size > bytes.length) throw new Error('EPUB 文件不完整');
      let data = bytes.slice(dataStart, dataStart + item.size);
      if (item.method === 8) {
        const reader = new Blob([data]).stream().pipeThrough(new DecompressionStream('deflate-raw')).getReader();
        const chunks = []; let length = 0;
        while (true) {
          const {value, done} = await reader.read();
          if (done) break;
          length += value.length;
          if (length > item.unpacked) { await reader.cancel(); throw new Error('EPUB 解压大小不匹配'); }
          chunks.push(value);
        }
        data = new Uint8Array(length); let at = 0;
        for (const chunk of chunks) { data.set(chunk, at); at += chunk.length; }
      } else if (item.method !== 0) throw new Error('不支持此 EPUB 压缩方式');
      if (data.length !== item.unpacked) throw new Error('EPUB 文件不完整');
      return data;
    },
    async text(path) { return new TextDecoder().decode(await this.read(path)); }
  };
}

const nodes = (doc, tag) => Array.from(doc.getElementsByTagNameNS('*', tag));
function xml(text) {
  const doc = new DOMParser().parseFromString(text, 'application/xml');
  if (doc.querySelector('parsererror')) throw new Error('EPUB 的书籍目录无法解析');
  return doc;
}
export async function openEpub(buffer) {
  const zip = await openZip(buffer);
  const container = xml(await zip.text('META-INF/container.xml'));
  const packagePath = nodes(container, 'rootfile')[0]?.getAttribute('full-path');
  if (!packagePath) throw new Error('找不到 EPUB 书籍目录');
  const opf = xml(await zip.text(packagePath));
  const manifest = new Map(nodes(opf, 'item').map(item => [item.id || item.getAttribute('id'), {
    ...bookPath(packagePath, item.getAttribute('href')), type: item.getAttribute('media-type'), properties: item.getAttribute('properties') || ''
  }]));
  const chapters = nodes(opf, 'itemref').filter(item => item.getAttribute('linear') !== 'no').map(item => manifest.get(item.getAttribute('idref'))).filter(item => item?.path && /(?:xhtml\+xml|text\/html)/.test(item.type));
  if (!chapters.length) throw new Error('书籍没有可阅读的章节');
  const toc = [];
  const nav = [...manifest.values()].find(item => item.properties.split(/\s+/).includes('nav'));
  if (nav) {
    const doc = xml(await zip.text(nav.path));
    const root = nodes(doc, 'nav').find(node => (node.getAttribute('epub:type') || '').split(/\s+/).includes('toc')) || nodes(doc, 'nav')[0];
    for (const link of root ? nodes(root, 'a') : []) {
      const ref = bookPath(nav.path, link.getAttribute('href'));
      if (ref) toc.push({ ...ref, label: link.textContent.trim() });
    }
  } else {
    const ncx = manifest.get(nodes(opf, 'spine')[0]?.getAttribute('toc'));
    if (ncx) for (const point of nodes(xml(await zip.text(ncx.path)), 'navPoint')) {
      const source = nodes(point, 'content')[0]?.getAttribute('src');
      const ref = source && bookPath(ncx.path, source);
      if (ref) toc.push({ ...ref, label: nodes(point, 'text')[0]?.textContent.trim() || '' });
    }
  }
  const usableToc = toc.filter(item => chapters.some(chapter => chapter.path === item.path));
  return { zip, chapters, title: nodes(opf, 'title')[0]?.textContent.trim() || '未命名书籍', toc: usableToc.length ? usableToc : chapters.map((chapter, i) => ({...chapter, label:`第 ${i+1} 节`})) };
}

const tags = new Set('p div span section article h1 h2 h3 h4 h5 h6 br hr em strong b i u s small sub sup blockquote pre code ul ol li dl dt dd table thead tbody tfoot tr td th caption figure figcaption img a ruby rt rp'.split(' '));
const discard = new Set('script style iframe object embed form input button select textarea link meta base audio video canvas'.split(' '));
export async function renderChapter(book, index) {
  const path = book.chapters[index].path;
  const parsed = xml(await book.zip.text(path));
  const fragment = document.createDocumentFragment(), urls = [], assets = new Map();
  async function copy(node, parent) {
    if (node.nodeType === 3) { parent.append(document.createTextNode(node.textContent)); return; }
    if (node.nodeType !== 1) return;
    let tag = node.localName.toLowerCase();
    if (discard.has(tag)) return;
    // EPUB 封面常用 SVG image 容器；仅提取本地图片，不执行 SVG。
    const image = tag === 'image' ? node.getAttribute('href') || node.getAttribute('xlink:href') : tag === 'img' ? node.getAttribute('src') : null;
    if (tag === 'image') tag = 'img';
    const element = tags.has(tag) ? document.createElement(tag) : document.createElement('span');
    for (const attr of ['lang', 'dir', 'title', 'colspan', 'rowspan']) if (node.hasAttribute(attr)) element.setAttribute(attr, node.getAttribute(attr));
    if (node.id || node.getAttribute('id')) {
      element.dataset.bookId = node.id || node.getAttribute('id');
      element.id = `epub-${element.dataset.bookId}`;
    }
    if (tag === 'img') {
      element.alt = node.getAttribute('alt') || '';
      const ref = image && bookPath(path, image);
      const type = ref && ({png:'image/png',jpg:'image/jpeg',jpeg:'image/jpeg',gif:'image/gif',webp:'image/webp',avif:'image/avif',svg:'image/svg+xml'})[ref.path.split('.').pop().toLowerCase()];
      if (ref && type && book.zip.has(ref.path)) {
        if (!assets.has(ref.path)) {
          const url = URL.createObjectURL(new Blob([await book.zip.read(ref.path)], {type}));
          assets.set(ref.path,url); urls.push(url);
        }
        element.src = assets.get(ref.path);
      }
    }
    if (tag === 'a') {
      const href = node.getAttribute('href');
      const ref = href && bookPath(path, href);
      if (ref) { element.href = '#'; element.dataset.bookPath = ref.path; element.dataset.bookHash = ref.hash; }
    }
    parent.append(element);
    for (const child of node.childNodes) await copy(child, element);
  }
  const body = nodes(parsed, 'body')[0];
  if (!body) throw new Error('章节缺少正文');
  try { for (const node of body.childNodes) await copy(node, fragment); }
  catch (error) { urls.forEach(url => URL.revokeObjectURL(url)); throw error; }
  return { fragment, urls };
}
