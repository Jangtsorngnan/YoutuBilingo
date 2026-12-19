from pathlib import Path
import hashlib, io, json, struct, zipfile

root = Path(__file__).resolve().parent.parent
out = root / 'release'
version = json.loads((root / 'extension/manifest.json').read_text(encoding='utf-8-sig'))['version']
crx = out / f'YoutuBilingo-{version}.crx'
raw = crx.read_bytes()
magic, format_version, header_size = struct.unpack('<4sII', raw[:12])
assert magic == b'Cr24' and format_version == 3
packed = zipfile.ZipFile(io.BytesIO(raw[12 + header_size:]))
upload = zipfile.ZipFile(out / f'YoutuBilingo-{version}-chrome-store.zip')
assert packed.testzip() is None
assert {f.filename for f in packed.infolist() if not f.is_dir()} == set(upload.namelist())
assert all(packed.read(name) == upload.read(name) for name in upload.namelist())
report = out / 'package-audit.json'
data = json.loads(report.read_text(encoding='utf-8'))
data['crx'] = {'format':3,'filesMatchZip':True,'sha256':hashlib.sha256(raw).hexdigest(),'bytes':len(raw)}
report.write_text(json.dumps(data,ensure_ascii=False,indent=2),encoding='utf-8')
print('CRX3 verified; every runtime file exactly matches the upload ZIP')
