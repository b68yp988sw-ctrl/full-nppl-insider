import json, os, shutil, sys
from render import fnv
d = json.load(open(sys.argv[1])); src = sys.argv[2]; repo = sys.argv[3]
dest = f'{repo}/audio/radio/v1'
man = {'v': 1, 'dir': 'v1', 'engine': 'Kokoro-82M v1.0 (hexgrad), ONNX build via kokoro-onnx', 'licence': 'Kokoro-82M model and voices: Apache-2.0',
       'voices': {'p': {'id': 'bm_george', 'gender': 'male', 'accent': 'British English', 'role': 'pilot'},
                  'c': {'id': 'bf_emma', 'gender': 'female', 'accent': 'British English', 'role': 'controller'}},
       'format': 'AAC-LC in MP4 (.m4a), mono 24 kHz, 24 kbit/s', 'p': [], 'c': []}
tot = 0
for r in ['p', 'c']:
    os.makedirs(f'{dest}/{r}', exist_ok=True)
    for k in d[r]:
        f = f'{src}/{r}/{fnv(k)}.m4a'
        if not os.path.exists(f): continue
        shutil.copy2(f, f'{dest}/{r}/{fnv(k)}.m4a'); man[r].append(k); tot += os.path.getsize(f)
json.dump(man, open(f'{repo}/audio/radio/manifest.json', 'w'), separators=(',', ':'))
print('p', len(man['p']), 'c', len(man['c']), 'MB', round(tot / 1e6, 1), 'manifest KB', round(os.path.getsize(f'{repo}/audio/radio/manifest.json') / 1e3))
