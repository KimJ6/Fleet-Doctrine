"""Create a single sustained beam audition from approved and CC0 material."""
import importlib.util,pathlib,shutil,subprocess,sys,tempfile
HERE=pathlib.Path(__file__).resolve().parent
REPO=HERE.parents[3]
BASE=REPO/'tools/audio/audition/reference-improvements-01'
SFX=pathlib.Path.home()/'.codex/skills/sound-effects/scripts/sfx.py'
spec=importlib.util.spec_from_file_location('cc0_builder',REPO/'tools/audio/audition/cc0-reference-05/render.py')
previous=importlib.util.module_from_spec(spec);spec.loader.exec_module(previous)
def run(*args):subprocess.run([sys.executable,str(SFX),*map(str,args)],check=True)
if __name__=='__main__':
    with tempfile.TemporaryDirectory(prefix='fleet_heavy_plasma_') as d:
        root=pathlib.Path(d);stage=root/'sources';stage.mkdir()
        previous.excerpt(REPO/'tools/audio/audition/explosions-spatial-01/explosion_destroyer.wav',stage/'destroyer_body.wav',.35,1.75)
        previous.excerpt(BASE/'bolt_04.wav',stage/'bolt_body.wav',.10,.46)
        previous.excerpt(REPO/'tools/audio/audition/arrival-shield04-01/shield_hit_04.wav',stage/'shield_body.wav',.08,.23)
        previous.excerpt(REPO/'assets/sounds/searched CC0/487064__craigsmith__r02-19-ray-gun-and-explosion.wav',stage/'ray_texture.wav',.45,1.55)
        shutil.copyfile(BASE/'engine_boost.wav',stage/'engine.wav')
        library=root/'library'
        run('samples','--library',library,'--add',stage,'--licence','CC0-1.0','--pack','plasma-ray')
        run('render',HERE/'project.json','--output',root/'render','--samples',library,'--no-page')
        shutil.copyfile(root/'render/master/ray_loop_01.wav',HERE/'ray_loop.wav')
