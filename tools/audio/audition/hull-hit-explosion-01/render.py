"""Produce one CC0-based local hull explosion audition."""
import importlib.util,pathlib,subprocess,sys,tempfile,shutil

HERE=pathlib.Path(__file__).resolve().parent
REPO=HERE.parents[3]
SOURCE=REPO/'assets/sounds/searched CC0'
SFX=pathlib.Path.home()/'.codex/skills/sound-effects/scripts/sfx.py'
path=REPO/'tools/audio/audition/cc0-reference-05/render.py'
spec=importlib.util.spec_from_file_location('cc0_reference_build',path)
previous=importlib.util.module_from_spec(spec);spec.loader.exec_module(previous)

def run(*args):subprocess.run([sys.executable,str(SFX),*map(str,args)],check=True)

if __name__=='__main__':
    with tempfile.TemporaryDirectory(prefix='fleet_hull_explosion_') as d:
        tmp=pathlib.Path(d);stage=tmp/'sources';stage.mkdir()
        converted=tmp/'destroyer_pcm.wav'
        previous.float_to_pcm24(SOURCE/'490266__anomaex__sci-fi_explosion_2.wav',converted)
        previous.excerpt(converted,stage/'destroyer_body.wav',.18,1.45)
        previous.excerpt(SOURCE/'487064__craigsmith__r02-19-ray-gun-and-explosion.wav',stage/'local_blast.wav',1.68,2.35)
        library=tmp/'library'
        run('samples','--library',library,'--add',stage,'--licence','CC0-1.0','--pack','hull-explosion')
        run('render',HERE/'project.json','--output',tmp/'render','--samples',library,'--no-page')
        shutil.copyfile(tmp/'render/master/hull_hit_01_01.wav',HERE/'hull_hit_01.wav')
