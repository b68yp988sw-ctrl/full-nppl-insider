import sys, soundfile as sf, numpy as np, subprocess
from faster_whisper import WhisperModel
m=WhisperModel("small.en",device="cpu",compute_type="int8")
for f in sys.argv[1:]:
    raw=subprocess.run(['ffmpeg','-v','quiet','-i',f,'-ac','1','-ar','16000','-f','f32le','-'],capture_output=True).stdout
    a=np.frombuffer(raw,np.float32)
    seg,_=m.transcribe(a, beam_size=5, language='en'); print(f.split('/')[-1], '=>', ' '.join(s.text.strip() for s in seg))
