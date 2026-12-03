"""Render two isolated review candidates from the user's CC0 sources."""
import importlib.util,pathlib,subprocess,sys,tempfile,shutil
HERE=pathlib.Path(__file__).resolve().parent
REPO=HERE.parents[3]
SOURCE=REPO/'assets/sounds/searched CC0'
SFX=pathlib.Path.home()/'.codex/skills/sound-effects/scripts/sfx.py'
spec=importlib.util.spec_from_file_location('reference_build',REPO/'tools/audio/audition/cc0-reference-05/render.py')
previous=importlib.util.module_from_spec(spec);spec.loader.exec_module(previous)
def run(*args):subprocess.run([sys.executable,str(SFX),*map(str,args)],check=True)
if __name__=='__main__':
    with tempfile.TemporaryDirectory(prefix='fleet_explosion_tail_') as d:
        root=pathlib.Path(d);stage=root/'sources';stage.mkdir()
        converted=root/'explosion_pcm.wav'
        previous.float_to_pcm24(SOURCE/'490266__anomaex__sci-fi_explosion_2.wav',converted)
        previous.excerpt(converted,stage/'hull_destroyer_source.wav',.41,1.75)
        previous.excerpt(converted,stage/'destroyer_tail.wav',1.66,4.5)
        previous.excerpt(SOURCE/'487064__craigsmith__r02-19-ray-gun-and-explosion.wav',stage/'hull_impact_source.wav',1.70,2.60)
        shutil.copyfile(REPO/'tools/audio/audition/reference-improvements-01/explosion_destroyer.wav',stage/'prior_destroyer.wav')
        library=root/'library'
        run('samples','--library',library,'--add',stage,'--licence','CC0-1.0','--pack','blast-materials')
        run('render',HERE/'project.json','--output',root/'render','--samples',library,'--no-page')
        for name in ('hull_hit_01','explosion_destroyer'):
            shutil.copyfile(root/'render/master'/(name+'_01.wav'),HERE/(name+'.wav'))
