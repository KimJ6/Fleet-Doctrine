"""Cut the prior departure at its impact and render a single arrival candidate."""
import importlib.util,pathlib,shutil,subprocess,sys,tempfile
HERE=pathlib.Path(__file__).resolve().parent
REPO=HERE.parents[3]
SFX=pathlib.Path.home()/'.codex/skills/sound-effects/scripts/sfx.py'
spec=importlib.util.spec_from_file_location('cc0_builder',REPO/'tools/audio/audition/cc0-reference-05/render.py')
previous=importlib.util.module_from_spec(spec);spec.loader.exec_module(previous)
def run(*args):subprocess.run([sys.executable,str(SFX),*map(str,args)],check=True)
if __name__=='__main__':
    with tempfile.TemporaryDirectory(prefix='fleet_arrival_cut_') as d:
        root=pathlib.Path(d);stage=root/'sources';stage.mkdir()
        previous.excerpt(REPO/'tools/audio/audition/jump-depart-impact-01/jump_depart.wav',stage/'impact_cut.wav',.489,1.60)
        converted=root/'explosion_pcm.wav'
        previous.float_to_pcm24(REPO/'assets/sounds/searched CC0/490266__anomaex__sci-fi_explosion_2.wav',converted)
        previous.excerpt(converted,stage/'pressure.wav',.41,1.85)
        library=root/'library'
        run('samples','--library',library,'--add',stage,'--licence','CC0-1.0','--pack','arrival-cut')
        run('render',HERE/'project.json','--output',root/'render','--samples',library,'--no-page')
        shutil.copyfile(root/'render/master/jump_arrive_01.wav',HERE/'jump_arrive.wav')
