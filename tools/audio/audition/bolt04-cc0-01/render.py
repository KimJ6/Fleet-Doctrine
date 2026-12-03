"""Render a BOLT04 audition from the two user-provided CC0 WAVs."""
import pathlib, shutil, struct, subprocess, sys, tempfile, wave
import numpy as np

HERE = pathlib.Path(__file__).resolve().parent
REPO = HERE.parents[3]
SOURCE = REPO / 'assets/sounds/searched CC0'
SFX = pathlib.Path.home() / '.codex/skills/sound-effects/scripts/sfx.py'
NAMES = ('317136__bird_man__sci-fi-gun-shot', '36847__ecodtr__laserrocket2')

def as_pcm24(source, dest):
    raw = source.read_bytes(); pos = 12; fmt = None; data = None
    while pos + 8 <= len(raw):
        tag = raw[pos:pos+4]; size = struct.unpack_from('<I',raw,pos+4)[0]
        chunk = raw[pos+8:pos+8+size]; pos += 8+size+(size%2)
        if tag == b'fmt ': fmt = struct.unpack_from('<HHIIHH',chunk)
        if tag == b'data': data = chunk
    if fmt is None or data is None or fmt[0] != 3 or fmt[5] != 32:
        raise ValueError('Expected IEEE float32 WAV: '+str(source))
    samples = np.frombuffer(data,dtype='<f4').astype(np.float64)
    if not np.isfinite(samples).all(): raise ValueError('Nonfinite source samples')
    n = np.clip(np.rint(samples*8388607),-8388608,8388607).astype(np.int32)
    u = n.astype(np.uint32)
    packed = np.column_stack((u & 255,(u >> 8) & 255,(u >> 16) & 255)).astype(np.uint8)
    with wave.open(str(dest),'wb') as w:
        w.setnchannels(fmt[1]);w.setsampwidth(3);w.setframerate(fmt[2]);w.writeframes(packed.tobytes())

def run(*args):
    subprocess.run([sys.executable,str(SFX),*map(str,args)],check=True)

if __name__ == '__main__':
    with tempfile.TemporaryDirectory(prefix='fleet_bolt04_') as d:
        tmp=pathlib.Path(d); staging=tmp/'sources'; staging.mkdir()
        shutil.copyfile(SOURCE/(NAMES[0]+'.wav'),staging/(NAMES[0]+'.wav'))
        as_pcm24(SOURCE/(NAMES[1]+'.wav'),staging/(NAMES[1]+'.wav'))
        library=tmp/'library'
        run('samples','--library',library,'--add',staging,'--licence','CC0-1.0','--pack','bolt04-cc0')
        run('render',HERE/'project.json','--output',tmp/'render','--samples',library,'--no-page')
        shutil.copyfile(tmp/'render/master/bolt_04_sample_01.wav', HERE/'bolt_04_sample.wav')
