import json, sys, subprocess, numpy as np
SR = 24000
def dec(fn, filt=None):
    cmd = ['ffmpeg', '-v', 'error', '-i', fn] + (['-af', filt] if filt else []) + ['-ac', '1', '-ar', str(SR), '-f', 'f32le', '-']
    return np.frombuffer(subprocess.run(cmd, capture_output=True, check=True).stdout, np.float32)
FX = 'highpass=f=280,equalizer=f=1800:t=q:w=0.8:g=3,lowpass=f=3900,acompressor=threshold=-22dB:ratio=3:attack=5:release=120'
def run_fx(a):
    p = subprocess.run(['ffmpeg', '-v', 'error', '-f', 'f32le', '-ar', str(SR), '-ac', '1', '-i', '-', '-af', FX, '-f', 'f32le', '-'], input=a.tobytes(), capture_output=True, check=True)
    return np.frombuffer(p.stdout, np.float32)
data = json.load(open(sys.argv[1])); clipdir = sys.argv[2]; outdir = sys.argv[3]
rng = np.random.default_rng(1)
for name, lines in data.items():
    out = []; prev = None
    for ln in lines:
        if prev is not None: out.append(np.zeros(int(SR * (0.45 if ln['role'] != prev else 0.25)), np.float32))
        seg = []
        for i, x in enumerate(ln['plan']):
            seg.append(dec(f"{clipdir}/{x['f']}"))
            if i < len(ln['plan']) - 1: seg.append(np.zeros(int(SR * x['gap']), np.float32))
        a = run_fx(np.concatenate(seg))
        n = int(SR * 0.09); sq = (rng.uniform(-1, 1, n) * 0.05 * (1 - np.arange(n) / n)).astype(np.float32)
        out += [a, run_fx(sq)]; prev = ln['role']
    w = np.concatenate(out)
    base = f'{outdir}/{name}'
    subprocess.run(['ffmpeg', '-v', 'error', '-y', '-f', 'f32le', '-ar', str(SR), '-ac', '1', '-i', '-', '-c:a', 'aac', '-b:a', '64k', base + '.m4a'], input=w.tobytes(), check=True)
    subprocess.run(['ffmpeg', '-v', 'error', '-y', '-i', base + '.m4a', '-c:a', 'libmp3lame', '-b:a', '96k', base + '.mp3'], check=True)
    print(name, round(len(w) / SR, 1), 's')
