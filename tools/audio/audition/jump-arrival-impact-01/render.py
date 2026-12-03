"""Create one mono arrival audition from existing user-approved materials."""
import importlib.util,pathlib,shutil,subprocess,sys,tempfile,wave
import numpy as np
HERE=pathlib.Path(__file__).resolve().parent
REPO=HERE.parents[3]
BASE=REPO/'tools/audio/audition/reference-improvements-01'
SFX=pathlib.Path.home()/'.codex/skills/sound-effects/scripts/sfx.py'
spec=importlib.util.spec_from_file_location('prior_jump',REPO/'tools/audio/audition/jump-depart-doppler-01/render.py')
prior=importlib.util.module_from_spec(spec);spec.loader.exec_module(prior)
def approach(source,start,dest):
    x,sr=prior.read(source,start,1.5);rate=48000;t=np.arange(int(.43*rate))/rate
    u=np.clip(t/.43,0,1);speed=.64+.26*(u*u*(3-2*u))
    pos=np.cumsum(speed)*sr/rate;y=np.interp(pos,np.arange(len(x)),x,left=0,right=0)
    y*=min(1,.9/max(float(np.max(np.abs(y))),1e-9))
    with wave.open(str(dest),'wb') as w:
        w.setnchannels(1);w.setsampwidth(2);w.setframerate(rate)
        w.writeframes(np.clip(np.rint(y*32767),-32768,32767).astype('<i2').tobytes())
def run(*args):subprocess.run([sys.executable,str(SFX),*map(str,args)],check=True)
if __name__=='__main__':
    with tempfile.TemporaryDirectory(prefix='fleet_arrival_impact_') as d:
        root=pathlib.Path(d);stage=root/'sources';stage.mkdir()
        shutil.copyfile(REPO/'tools/audio/audition/jump-depart-impact-01/jump_depart.wav',stage/'departure.wav')
        shutil.copyfile(REPO/'tools/audio/audition/explosions-spatial-01/explosion_destroyer.wav',stage/'explosion_tail.wav')
        approach(prior.WARP,13.4,stage/'low_approach.wav')
        approach(BASE/'engine_boost.wav',.5,stage/'boost_approach.wav')
        # Keep the motor bed at a steady rate for stabilization rather than a pass-by.
        with wave.open(str(BASE/'engine_boost.wav'),'rb') as r:
            r.setpos(int(.8*r.getframerate())); data=r.readframes(int(1.8*r.getframerate())); params=r.getparams()
        with wave.open(str(stage/'boost_settle.wav'),'wb') as w:
            w.setnchannels(params.nchannels);w.setsampwidth(params.sampwidth);w.setframerate(params.framerate);w.writeframes(data)
        library=root/'library'
        run('samples','--library',library,'--add',stage,'--licence','CC0-1.0','--pack','arrival-impact')
        run('render',HERE/'project.json','--output',root/'render','--samples',library,'--no-page')
        shutil.copyfile(root/'render/master/jump_arrive_01.wav',HERE/'jump_arrive.wav')
