"""Build five review WAVs from the four user-provided CC0 source files."""
import pathlib, shutil, struct, subprocess, sys, tempfile, wave
import numpy as np

HERE=pathlib.Path(__file__).resolve().parent
REPO=HERE.parents[3]
SOURCE=REPO/'assets/sounds/searched CC0'
SFX=pathlib.Path.home()/'.codex/skills/sound-effects/scripts/sfx.py'

def float_to_pcm24(source,dest):
    raw=source.read_bytes();pos=12;fmt=data=None
    while pos+8<=len(raw):
        tag=raw[pos:pos+4];size=struct.unpack_from('<I',raw,pos+4)[0]
        chunk=raw[pos+8:pos+8+size];pos+=8+size+(size%2)
        if tag==b'fmt ':fmt=struct.unpack_from('<HHIIHH',chunk)
        if tag==b'data':data=chunk
    if fmt is None or data is None or fmt[0]!=3 or fmt[5]!=32:raise ValueError('Expected float32 WAV')
    samples=np.frombuffer(data,dtype='<f4').astype(np.float64)
    if not np.isfinite(samples).all():raise ValueError('Nonfinite source')
    peak=max(1.0,float(np.max(np.abs(samples))))
    n=np.clip(np.rint(samples/peak*8388607),-8388608,8388607).astype(np.int32).astype(np.uint32)
    packed=np.column_stack((n&255,(n>>8)&255,(n>>16)&255)).astype(np.uint8)
    with wave.open(str(dest),'wb') as w:
        w.setnchannels(fmt[1]);w.setsampwidth(3);w.setframerate(fmt[2]);w.writeframes(packed.tobytes())

def excerpt(source,dest,start,end):
    with wave.open(str(source),'rb') as r:
        rate=r.getframerate();r.setpos(int(start*rate));data=r.readframes(int((end-start)*rate))
        params=r.getparams()
    with wave.open(str(dest),'wb') as w:
        w.setnchannels(params.nchannels);w.setsampwidth(params.sampwidth);w.setframerate(rate);w.writeframes(data)

def run(*args):subprocess.run([sys.executable,str(SFX),*map(str,args)],check=True)

if __name__=='__main__':
    with tempfile.TemporaryDirectory(prefix='fleet_cc0_05_') as t:
        root=pathlib.Path(t);stage=root/'sources';stage.mkdir()
        for n in ('805193__mrspivey__laser-gun-01','242859__severaltimes__bit-cannon'):
            shutil.copyfile(SOURCE/(n+'.wav'),stage/(n+'.wav'))
        n='490266__anomaex__sci-fi_explosion_2'
        float_to_pcm24(SOURCE/(n+'.wav'),stage/(n+'.wav'))
        excerpt(SOURCE/'454683__dylanthefish__warp-speed.wav',stage/'warp_depart_excerpt.wav',13.85,16.2)
        library=root/'library'
        run('samples','--library',library,'--add',stage,'--licence','CC0-1.0','--pack','fleet-cc0')
        run('render',HERE/'project.json','--output',root/'render','--samples',library,'--no-page')
        for name in ('bolt_01','explosion_destroyer','hull_hit_01','jump_depart','engine_boost'):
            shutil.copyfile(root/'render/master'/(name+'_01.wav'),HERE/(name+'.wav'))
