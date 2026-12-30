"""Whitelist-only Chrome release. Never reads browser profiles or user storage."""
from pathlib import Path
import hashlib, json, re, shutil, zipfile

ROOT = Path(__file__).resolve().parent.parent
EXT = ROOT / 'extension'
VERSION = json.loads((EXT / 'manifest.json').read_text(encoding='utf-8-sig'))['version']
OUT = ROOT / 'release'
STAGE = OUT / f'YoutuBilingo-{VERSION}'
FILES = '''manifest.json background.js bilibili-content.js kick-content.js kick-panel.js content.js launcher.js launcher.html launcher.css learning-mode.js overlay-renderer.js word-hint-client.js panel-layout.js options.js options.html options.css player.html player.css player-bundle.js sidepanel.js sidepanel.html sidepanel.css save-subtitle.html save-subtitle.js'''.split()

icons = EXT / 'icons'
for size in (16,32,48,128):
    path = icons / f'icon{size}.png'
    if not path.is_file():
        raise RuntimeError(f'Missing extension icon: {path}')
FILES += [p.relative_to(EXT).as_posix() for p in sorted((EXT / 'shared').glob('*.js'))]
FILES += [f'icons/icon{size}.png' for size in (16,32,48,128)]

OUT.mkdir(exist_ok=True)
STAGE.mkdir(exist_ok=True)
# Refuse unexpected files rather than silently ship leftovers from previous runs.
existing = {p.relative_to(STAGE).as_posix() for p in STAGE.rglob('*') if p.is_file()}
if existing - set(FILES):
    raise RuntimeError('Unexpected staging files: ' + str(existing - set(FILES)))
for name in FILES:
    target = STAGE / name
    target.parent.mkdir(parents=True, exist_ok=True)
    shutil.copyfile(EXT / name, target)
findings = []
for name in FILES:
    if name.endswith(('.js','.html','.css','.json')):
        source = (STAGE / name).read_text(encoding='utf-8-sig')
        for label, pattern in [('private Windows path', r'[A-Za-z]:[\\/](?:Users|AI-Coding|shiping)[\\/]'), ('private key', r'-----BEGIN (?:RSA |EC )?PRIVATE KEY-----'), ('API credential literal', r'\bsk-[A-Za-z0-9_-]{20,}')]:
            if re.search(pattern, source):
                findings.append({'file':name,'finding':label})
if findings:
    raise RuntimeError('Privacy scan failed: ' + str(findings))
archive = OUT / f'YoutuBilingo-{VERSION}-chrome-store.zip'
with zipfile.ZipFile(archive, 'w', zipfile.ZIP_DEFLATED, compresslevel=9) as z:
    for name in sorted(FILES):
        z.write(STAGE / name, name)
with zipfile.ZipFile(archive) as z:
    assert z.testzip() is None
    assert set(z.namelist()) == set(FILES)
    assert 'manifest.json' in z.namelist()
audit = {'version':VERSION,'browserAdInput':'debugger' in json.loads((EXT / 'manifest.json').read_text(encoding='utf-8-sig'))['permissions'],'files':sorted(FILES),'fileCount':len(FILES),'zipBytes':archive.stat().st_size,'sha256':hashlib.sha256(archive.read_bytes()).hexdigest(),'credentialScan':'passed','excluded':['browser storage and profiles','API keys and translation records','tests and subtitle samples','review screenshots','project documentation and backups','reference project','signing private keys','player-app.js source (bundled runtime is included)']}
(OUT / 'package-audit.json').write_text(json.dumps(audit,ensure_ascii=False,indent=2),encoding='utf-8')
print(json.dumps({'zip':str(archive),'files':len(FILES),'bytes':archive.stat().st_size},ensure_ascii=False))
