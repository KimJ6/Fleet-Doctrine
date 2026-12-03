"""Produce two isolated review WAVs using existing approved material."""
import importlib.util,pathlib,shutil,subprocess,sys,tempfile,wave
import numpy as np
HERE=pathlib.Path(__file__).resolve().parent
REPO=HERE.parents[3]
BASE=REPO/'tools/audio/audition/reference-improvements-01'
SFX=pathlib.Path.home()/'.codex/skills/sound-effects/scripts/sfx.py'
spec=importlib.util.spec_from_file_location('prior_jump',REPO/'tools/audio/audition/jump-depart-doppler-01/render.py')
prior=importlib.util.module_from_spec(spec);spec.loader.exec_module(prior)
def approach(source,start,dest):
    x,sr=prior.read(source,start,1.6);rate=48000;t=np.arange(int(.55*rate))/rate
    u=np.clip(t/.45,0,1);speed=.78+.52*(u*u*(3-2*u))
    pos=np.cumsum(speed)*sr/rate;y=np.interp(pos,np.arange(len(x)),x,left=0,right=0)
    y*=min(1,.9/max(float(np.max(np.abs(y))),1e-9))
    with wave.open(str(dest),'wb') as w:
        w.setnchannels(1);w.setsampwidth(2);w.setframerate(rate)
        w.writeframes(np.clip(np.rint(y*32767),-32768,32767).astype('<i2').tobytes())
def run(*args):subprocess.run([sys.executable,str(SFX),*map(str,args)],check=True)
if __name__=='__main__':
    with tempfile.TemporaryDirectory(prefix='fleet_arrival_shield_') as d:
        root=pathlib.Path(d);stage=root/'sources';stage.mkdir()
        shutil.copyfile(REPO/'tools/audio/audition/jump-depart-impact-01/jump_depart.wav',stage/'departure.wav')
        shutil.copyfile(BASE/'shield_hit_candidate.wav',stage/'light_shield.wav')
        shutil.copyfile(BASE/'bolt_04.wav',stage/'bolt04.wav')
        approach(prior.WARP,13.5,stage/'warp_approach.wav')
        approach(BASE/'engine_boost.wav',.5,stage/'boost_approach.wav')
        prior.recede(BASE/'engine_boost.wav',.8,stage/'boost_settle.wav')
        library=root/'library'
        run('samples','--library',library,'--add',stage,'--licence','CC0-1.0','--pack','arrival-shield')
        run('render',HERE/'project.json','--output',root/'render','--samples',library,'--no-page')
        for name in ('jump_arrive','shield_hit_04'):
            shutil.copyfile(root/'render/master'/(name+'_01.wav'),HERE/(name+'.wav'))
