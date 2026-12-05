import json, os, sys, subprocess, numpy as np, re, time
BR = os.environ.get('BR', '24k')
VOICE = {'p': ('bm_george', 1.0), 'c': ('bf_emma', 1.07)}
LEX = {'odiham': 'ohdium', 'shoreham': 'shorum', 'bicester': 'bister', 'cirencester': 'sissister', 'boscombe': 'boskum', 'carlisle': 'car lyle',
       'thame': 'tame', 'colne': 'cone', 'gigha': 'geeya', 'honington': 'hunnington', 'ince': 'inss', 'leuchars': 'lookers', 'llanbedr': 'lanbedda',
       'coningsby': 'cunningsby', 'conington': 'conning ton', 'scone': 'skoon', 'strathaven': 'strayven', 'tibenham': 'tibbenum', 'upavon': 'uppavon',
       'abergavenny': 'abber gavenny', 'keswick': 'kezzick', 'alresford': 'awlzford', 'lewes': 'looiss', 'beaulieu': 'bue lee', 'culzean': 'cullane',
       'kirkcaldy': 'kirkawdy', 'meon': 'mee on', 'sandbach': 'sandbatch', 'woburn': 'wooburn', 'sarum': 'sairum', 'newcastle': 'newcarsle',
       'anwick': 'annick', 'averham': 'airum', 'beauchamp': 'beechum', 'cae': 'kye', 'coetir': 'coytir', 'crossmaglen': 'cross ma glen', 'cruglas': 'crig lass',
       'debach': 'debitch', 'fridd': 'freeth', 'hykeham': 'hike um', 'ii': 'two', 'kirriemuir': 'kirry mure', 'llangarron': 'lan garron', 'loughbrickland': 'lock brickland',
       'meonstoke': 'mee on stoke', 'monewden': 'monyooden', 'porthtowan': 'porth tau an', 'raf': 'R A F', 'rendcomb': 'renkum', 'reston': 'rest un',
       'rhoshirwaun': 'ross heerwine', 'tyddyn': 'tuthin', 'upham': 'up um', 'weybourne': 'wayburn', 'wraxall': 'raxul', 'wickhambrook': 'wickumbrook',
       'wycombe': 'wickum', 'hawarden': 'harden', 'yeovil': 'yoh vil', 'a tis': 'ay tiss', 'q n h': 'Q N H', 'q f e': 'Q F E',
       'x ray': 'x-ray', 'p o b': 'P O B', 'v f r': 'V F R', 'a t z': 'A T Z', 'r m z': 'R M Z', 't m z': 'T M Z', 'v r p': 'V R P', 't m a': 'T M A'}
def fnv(s):
    h = 0x811c9dc5
    for b in s.encode('utf-8'):
        h ^= b; h = (h * 0x01000193) & 0xffffffff
    return '%08x' % h
def say_text(k, final):
    t = ' ' + k + ' '
    for a, b in LEX.items(): t = re.sub(r'(?<= )' + re.escape(a) + r'(?= )', b, t)
    t = t.strip()
    return t[0].upper() + t[1:] + ('.' if final else ',')
def trim(a, sr):
    thr = 0.012; idx = np.where(np.abs(a) > thr)[0]
    if not len(idx): return a
    s = max(0, idx[0] - int(0.02 * sr)); e = min(len(a), idx[-1] + int(0.05 * sr))
    return a[s:e]
if __name__ == '__main__':
    from kokoro_onnx import Kokoro
    d = json.load(open(sys.argv[1])); out = sys.argv[2]; roles = sys.argv[3].split(',') if len(sys.argv) > 3 else ['p', 'c']
    part, nparts = (int(sys.argv[4]), int(sys.argv[5])) if len(sys.argv) > 5 else (0, 1)
    import onnxruntime as ort
    so = ort.SessionOptions(); so.intra_op_num_threads = int(os.environ.get('TH', '2')); so.inter_op_num_threads = 1
    k = Kokoro.from_session(ort.InferenceSession('kokoro-v1.0.onnx', so, providers=['CPUExecutionProvider']), 'voices-v1.0.bin')
    t0 = time.time(); n = 0
    for r in roles:
        os.makedirs(f'{out}/{r}', exist_ok=True)
        fin = set(d['f' + r])
        keys = [x for i, x in enumerate(d[r]) if i % nparts == part]
        for key in keys:
            fn = f'{out}/{r}/{fnv(key)}.m4a'
            if os.path.exists(fn): continue
            v, sp = VOICE[r]
            a, sr = k.create(say_text(key, key in fin), voice=v, speed=sp, lang='en-gb')
            a = trim(np.asarray(a, np.float32), sr)
            os.makedirs(f'{out}/flac/{r}', exist_ok=True)
            subprocess.run(['ffmpeg', '-v', 'error', '-y', '-f', 'f32le', '-ar', str(sr), '-ac', '1', '-i', '-', '-c:a', 'flac', f'{out}/flac/{r}/{fnv(key)}.flac'], input=a.tobytes(), check=True)
            subprocess.run(['ffmpeg', '-v', 'error', '-y', '-i', f'{out}/flac/{r}/{fnv(key)}.flac', '-c:a', 'aac', '-b:a', BR, '-movflags', '+faststart', fn + '.tmp.m4a'], check=True)
            os.replace(fn + '.tmp.m4a', fn); n += 1
            if n % 50 == 0: print(r, n, round(time.time() - t0), flush=True)
    print('done', n, round(time.time() - t0), flush=True)
