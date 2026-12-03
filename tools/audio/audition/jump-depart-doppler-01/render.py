"""Create a single review file; existing game and review WAVs stay untouched."""
import pathlib, shutil, subprocess, sys, tempfile, wave
import numpy as np

HERE=pathlib.Path(__file__).resolve().parent
REPO=HERE.parents[3]
PRIOR=REPO/'tools/audio/audition/reference-improvements-01'
WARP=REPO/'assets/sounds/searched CC0/454683__dylanthefish__warp-speed.wav'
SFX=pathlib.Path.home()/'.codex/skills/sound-effects/scripts/sfx.py'
RATE=48000

def read(source,start,seconds):
    with wave.open(str(source),'rb') as w:
        sr=w.getframerate();ch=w.getnchannels();width=w.getsampwidth()
        w.setpos(int(start*sr));raw=w.readframes(int(seconds*sr))
    if width==3:
        b=np.frombuffer(raw,'u1').reshape(-1,3).astype(np.int32)
        n=b[:,0]|(b[:,1]<<8)|(b[:,2]<<16)
        x=np.where(n&0x800000,n-0x1000000,n).astype(np.float64)/8388608
    elif width==2:x=np.frombuffer(raw,'<i2').astype(np.float64)/32768
    else:raise ValueError('Unsupported source sample width')
    return x.reshape(-1,ch).mean(axis=1),sr

def recede(source,start,dest):
    x,sr=read(source,start,2.0)
    duration=1.5;t=np.arange(int(duration*RATE))/RATE
    # Read continuously at 1x then fall smoothly to 0.52x by 0.7 s.
    u=np.clip(t/.7,0,1);smooth=u*u*(3-2*u)
    speed=1-.48*smooth
    positions=np.cumsum(speed)*(sr/RATE)
    y=np.interp(positions,np.arange(len(x)),x,left=0,right=0)
    y*=min(1.0,.9/max(float(np.max(np.abs(y))),1e-9))
    pcm=np.clip(np.rint(y*32767),-32768,32767).astype('<i2')
    with wave.open(str(dest),'wb') as w:
        w.setnchannels(1);w.setsampwidth(2);w.setframerate(RATE);w.writeframes(pcm.tobytes())

def run(*args):subprocess.run([sys.executable,str(SFX),*map(str,args)],check=True)

if __name__=='__main__':
    with tempfile.TemporaryDirectory(prefix='fleet_jump_recede_') as d:
        tmp=pathlib.Path(d);stage=tmp/'sources';stage.mkdir()
        shutil.copyfile(PRIOR/'jump_depart.wav',stage/'prior_jump.wav')
        recede(WARP,14.22,stage/'warp_recede.wav')
        recede(PRIOR/'engine_boost.wav',.5,stage/'boost_recede.wav')
        lib=tmp/'library'
        run('samples','--library',lib,'--add',stage,'--licence','CC0-1.0','--pack','jump-materials')
        run('render',HERE/'project.json','--output',tmp/'render','--samples',lib,'--no-page')
        shutil.copyfile(tmp/'render/master/jump_depart_01.wav',HERE/'jump_depart.wav')
