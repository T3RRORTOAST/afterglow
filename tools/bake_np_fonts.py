#!/usr/bin/env python3
"""Bake the app's own font atlases (np_*) into kit/runtime/fonts/.

The kit's atlases hold ASCII and a few symbols only (no umlauts or accents), so song titles would show '?'.
These atlases add Latin-1 and Latin Extended-A. Font: the Ubuntu font family (Ubuntu Font Licence 1.0).

  FONTDIR=/path/with/Ubuntu-R.ttf python3 tools/bake_np_fonts.py
"""
import importlib.util, json, os, sys

HERE = os.path.dirname(os.path.abspath(__file__))
ROOT = os.path.dirname(HERE)
spec = importlib.util.spec_from_file_location('bake_fonts', os.path.join(ROOT, 'kit', 'tools', 'bake_fonts.py'))
bf = importlib.util.module_from_spec(spec)
spec.loader.exec_module(bf)
FONTDIR = os.environ.get('FONTDIR')
if not FONTDIR:
    sys.exit('FONTDIR is required (folder with Ubuntu-R.ttf, Ubuntu-M.ttf, Ubuntu-B.ttf, Ubuntu-L.ttf)')
bf.FONTDIR = FONTDIR

CHARS = bf.TEXT + ''.join(chr(c) for c in range(0xA0, 0x180)) + '‘’“”„•'
FAMILIES = {
    'np_label': ('Ubuntu-R.ttf', [18, 24, 32, 44, 64]),
    'np_med':   ('Ubuntu-M.ttf', [24, 32, 44]),
    'np_bold':  ('Ubuntu-B.ttf', [24, 32, 44, 64]),
    'np_light': ('Ubuntu-L.ttf', [32, 64]),
}

for fam, (fname, sizes) in FAMILIES.items():
    data = {'family': fam, 'source': fname, 'sizes': [bf.bake(fname, None, s, CHARS) for s in sizes]}
    p = os.path.join(ROOT, 'kit', 'runtime', 'fonts', fam + '.json')
    json.dump(data, open(p, 'w', encoding='utf-8', newline='\n'), separators=(',', ':'))
    print(f'{fam}: {sizes} -> {os.path.getsize(p) // 1024} KiB')
