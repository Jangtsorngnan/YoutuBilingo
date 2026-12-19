// Preview the shipped settings UI with synthetic records, never a browser profile.
import http from 'node:http';
import { readFile } from 'node:fs/promises';
import { resolve, extname, sep } from 'node:path';
import { fileURLToPath } from 'node:url';
const root = resolve(fileURLToPath(new URL('../extension/', import.meta.url)));
const version = JSON.parse(await readFile(resolve(root, 'manifest.json'), 'utf8')).version;
const seed = {
  settings: { apiProfiles: [{ id: 'preview', name: 'Gemini', apiBaseUrl: 'https://example.com/v1', model: 'preview-model', apiKey: '' }], targetLanguage: '简体中文' },
  sharedTranslationTerms: 'ChatGPT => ChatGPT\naestheticization => 审美化',
  'subtitle:youtube:demo': { activeId: 'demo', entries: [{ id: 'demo', layouts: { raw: 'source:subtitle:demo:raw' } }] },
  'source:subtitle:demo:raw': { videoId: 'demo', title: 'How slow reading can change your brain', url: 'https://www.youtube.com/watch?v=demo', createdAt: Date.now(), rawCues: [{ id: 1, start: 0, end: 3, text: 'Read slowly.' }], cues: [{ id: 1, start: 0, end: 3, text: 'Read slowly.' }] },
  'translation:demo': { sourceKey: 'source:subtitle:demo:raw', title: 'How slow reading can change your brain', targetLanguage: '简体中文', translations: { 1: '慢慢读' }, notes: { 1: '[slow reading] 慢读强调理解和反思' }, translationReferences: 'slow reading => 慢读' }
};
const mock = `const previewData=${JSON.stringify(seed)};window.chrome={runtime:{id:'aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa',getManifest:()=>({version:${JSON.stringify(version)}})},storage:{local:{get:async keys=>keys==null?structuredClone(previewData):Object.fromEntries((Array.isArray(keys)?keys:[keys]).filter(key=>Object.hasOwn(previewData,key)).map(key=>[key,structuredClone(previewData[key])])),set:async data=>Object.assign(previewData,structuredClone(data)),remove:async keys=>{for(const key of Array.isArray(keys)?keys:[keys])delete previewData[key];}}},permissions:{contains:async()=>true}};`;
const server = http.createServer(async (req, res) => {
  try {
    const pathname = decodeURIComponent(new URL(req.url, 'http://localhost').pathname);
    if (pathname === '/preview-chrome.js') {
      res.writeHead(200, { 'Content-Type': 'text/javascript; charset=utf-8' });
      // Keep this preview entirely in memory; persistent storage is tested separately.
      res.end(mock + `Object.defineProperty(window,'indexedDB',{value:undefined});previewData.optionsView={page:new URLSearchParams(location.search).get('page') || 'services',task:'translation'};if(new URLSearchParams(location.search).has('expanded'))setTimeout(()=>document.querySelectorAll('details.project').forEach(node=>node.open=true),300);`); return;
    }
    const file = resolve(root, `.${pathname === '/' ? '/options.html' : pathname}`);
    if (!file.startsWith(root + sep) || !['.js', '.html', '.css', '.svg', '.png'].includes(extname(file))) { res.writeHead(403); res.end(); return; }
    let body = await readFile(file);
    if (file.endsWith('options.html')) body = body.toString().replace('<script type="module" src="options.js">', '<script src="/preview-chrome.js"></script><script type="module" src="options.js">');
    res.writeHead(200, { 'Content-Type': ({ '.js': 'text/javascript', '.html': 'text/html', '.css': 'text/css', '.svg': 'image/svg+xml', '.png': 'image/png' })[extname(file)] }); res.end(body);
  } catch { res.writeHead(404); res.end(); }
});
server.listen(8734, '127.0.0.1', () => console.log('Settings preview: http://127.0.0.1:8734/options.html'));
