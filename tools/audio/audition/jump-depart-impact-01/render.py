"""Build a single impact-first hyperspace departure review WAV."""
import importlib.util, pathlib, shutil, subprocess, sys, tempfile

HERE=pathlib.Path(__file__).resolve().parent
REPO=HERE.parents[3]
PRIOR=REPO/'tools/audio/audition/reference-improvements-01'
SFX=pathlib.Path.home()/'.codex/skills/sound-effects/scripts/sfx.py'
P=REPO/'tools/audio/audition/jump-depart-doppler-01/render.py'
spec=importlib.util.spec_from_file_location('previous_jump_build',P)
previous=importlib.util.module_from_spec(spec);spec.loader.exec_module(previous)

def run(*args):subprocess.run([sys.executable,str(SFX),*map(str,args)],check=True)

if __name__=='__main__':
    with tempfile.TemporaryDirectory(prefix='fleet_jump_impact_') as d:
        tmp=pathlib.Path(d);stage=tmp/'sources';stage.mkdir()
        shutil.copyfile(PRIOR/'jump_depart.wav',stage/'prior_jump.wav')
        previous.recede(previous.WARP,14.22,stage/'warp_recede.wav')
        previous.recede(PRIOR/'engine_boost.wav',.5,stage/'boost_recede.wav')
        lib=tmp/'library'
        run('samples','--library',lib,'--add',stage,'--licence','CC0-1.0','--pack','jump-impact')
        run('render',HERE/'project.json','--output',tmp/'render','--samples',lib,'--no-page')
        shutil.copyfile(tmp/'render/master/jump_depart_01.wav',HERE/'jump_depart.wav')
