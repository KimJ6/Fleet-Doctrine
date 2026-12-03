"""Six reference-based review candidates. Does not modify game assets."""
import copy, importlib.util, json, pathlib, shutil, subprocess, sys, tempfile

HERE=pathlib.Path(__file__).resolve().parent
REPO=HERE.parents[3]
SFX=pathlib.Path.home()/'.codex/skills/sound-effects/scripts/sfx.py'
SRC=REPO/'assets/sounds/searched CC0'
PREV=REPO/'tools/audio/audition/cc0-reference-05'
BOLT=REPO/'tools/audio/audition/bolt04-cc0-01'

def load_module(path):
    spec=importlib.util.spec_from_file_location('prior_audio_build',path)
    m=importlib.util.module_from_spec(spec);spec.loader.exec_module(m);return m

def sample(file,start,length,gain,offset=0,cutoff=None,env=None):
    layer={'source':{'type':'sample','library':'fleet-improvements','file':file,'offset':offset},
           'start':start,'length':length,'gain_db':gain}
    if cutoff is not None:layer['filter']={'type':'lowpass','cutoff':cutoff,'q':0.7}
    if env is not None:layer['env']=env
    return layer

def run(*args):subprocess.run([sys.executable,str(SFX),*map(str,args)],check=True)

if __name__=='__main__':
    prev=json.loads((PREV/'project.json').read_text(encoding='utf-8'))
    prior={s['id']:s for s in prev['sounds']}
    main='490266__anomaex__sci-fi_explosion_2'
    laser='36847__ecodtr__laserrocket2'
    engine='engine_reference'
    sound=[]

    # A brief portion of the same evolving blast used for the destroyer, without its strong leading transient.
    hull={'id':'hull_hit_01','category':'impact','trim_db':-10,'notes':'Short local blast taken from destroyer source after the initial shock.',
          'layers':[sample(main,0,.19,-3,.42,5200,[[0,0],[.002,1],[.07,.65],[.14,.2],[.19,0]]),
                    sample(main,0,.17,-11,.42,900,[[0,0],[.004,1],[.08,.5],[.17,0]])],
          'chain':{'eq':{'low_cut_hz':90,'high_cut_hz':8500},'fade':{'out':.025}}}
    sound.append(hull)

    # The first 0.10s is intended as pre-impact; the body begins at 0.10s and
    # is shaped to the visual's 0.12s expansion and subsequent fade.
    blast={'id':'explosion_destroyer','category':'scifi','trim_db':0,
           'notes':'0.10 s leading impact; visualize at +0.10 s, then expansion for 0.12 s and decay.',
           'layers':[sample(main,0,.105,-8,.18,7000,[[0,0],[.003,1],[.055,.55],[.105,0]]),
                     sample(main,.1,2.35,-2,.28,None,[[0,0],[.04,.75],[.12,1],[.35,.82],[.75,.48],[1.6,.18],[2.35,0]]),
                     sample(main,.1,2.3,-10,.28,600,[[0,0],[.08,.7],[.12,1],[.75,.5],[1.6,.2],[2.3,0]])],
           'chain':{'eq':{'low_cut_hz':30,'high_cut_hz':11000},'saturation':{'drive':.12,'mix':.3},'room':{'size':1.1,'decay':.5,'mix':.04}}}
    sound.append(blast)

    # Cross-faded pieces of the approved boost plus user-supplied machinery bed.
    motor={'id':'engine_boost','category':'ambience','use':'loop','loop':{'seconds':4},'trim_db':-17,
           'notes':'Prior boost preserved in the mix, supported by the same engine reference used in departure.',
           'layers':[sample('prior_engine',0,3,-5,0,None,[[0,0],[.6,1],[2,1],[3,0]]),
                     sample('prior_engine',2,3,-5,1,None,[[0,0],[.6,1],[2,1],[3,0]]),
                     sample(engine,0,3,-8,0,1100,[[0,0],[.6,1],[2,1],[3,0]]),
                     sample(engine,2,3,-8,2,1100,[[0,0],[.6,1],[2,1],[3,0]])],
           'chain':{'eq':{'low_cut_hz':40,'high_cut_hz':4500},'saturation':{'drive':.1,'mix':.2}}}
    sound.append(motor)
    jump={'id':'jump_depart','category':'scifi','trim_db':-2,
          'notes':'Prior departure with a rising layer from the boost motor; event at 0, disappearance at 0.6 seconds.',
          'layers':[sample('prior_jump',0,1.45,-2,0,None,[[0,0],[.008,1],[.9,1],[1.45,0]]),
                    sample(engine,0,1.1,-11,.3,1000,[[0,0],[.08,.2],[.32,.55],[.55,1],[.7,.5],[1.1,0]])],
          'chain':{'eq':{'low_cut_hz':35,'high_cut_hz':11000},'saturation':{'drive':.08,'mix':.2}}}
    sound.append(jump)
    bolt1={'id':'bolt_01','category':'scifi','trim_db':-9,'notes':'Prior light shot with subtle energy texture shared with BOLT04.',
           'layers':[sample('prior_bolt_01',0,.20,-2,0,None,[[0,0],[.002,1],[.12,1],[.20,0]]),
                     sample(laser,.006,.14,-23,.49,4800,[[0,0],[.004,1],[.06,.5],[.14,0]])],
           'chain':{'eq':{'low_cut_hz':100,'high_cut_hz':10000}}}
    bolt4={'id':'bolt_04','category':'scifi','trim_db':-1,'notes':'Prior heavy shot with subtle common auxiliary-gun texture.',
           'layers':[sample('prior_bolt_04',0,.8,-2,0,None,[[0,0],[.002,1],[.50,1],[.8,0]]),
                     sample('805193__mrspivey__laser-gun-01',.004,.16,-24,.055,5000,[[0,0],[.003,1],[.06,.4],[.16,0]])],
           'chain':{'eq':{'low_cut_hz':32,'high_cut_hz':11500}}}
    sound.extend([bolt1,bolt4])
    project={'schema':'sound-effects/1','title':'Fleet Doctrine reference improvements','seed':20261208,
             'variants':1,'channels':1,'level':{'mode':'match','ceiling_dbtp':-3,'limit_db':3,'target_lufs':-18},'sounds':sound,
             'notes':'Audition only. Explosion WAV begins 0.10 seconds before intended visual start. Source recordings are user-provided CC0.'}
    (HERE/'project.json').write_text(json.dumps(project,ensure_ascii=False,indent=2),encoding='utf-8')

    builder=load_module(PREV/'render.py')
    with tempfile.TemporaryDirectory(prefix='fleet_audio_revision_') as d:
        root=pathlib.Path(d);stage=root/'sources';stage.mkdir()
        builder.float_to_pcm24(SRC/(main+'.wav'),stage/(main+'.wav'))
        builder.float_to_pcm24(SRC/(laser+'.wav'),stage/(laser+'.wav'))
        builder.excerpt(SRC/'725828__clif_creates__basic-spaceship-engine-bass.wav',stage/(engine+'.wav'),0,6)
        shutil.copyfile(SRC/'805193__mrspivey__laser-gun-01.wav',stage/'805193__mrspivey__laser-gun-01.wav')
        for source,name in [(PREV/'engine_boost.wav','prior_engine'),(PREV/'jump_depart.wav','prior_jump'),
                            (PREV/'bolt_01.wav','prior_bolt_01'),(BOLT/'bolt_04_sample.wav','prior_bolt_04')]:
            shutil.copyfile(source,stage/(name+'.wav'))
        library=root/'library'
        run('samples','--library',library,'--add',stage,'--licence','CC0-1.0','--pack','fleet-improvements')
        run('render',HERE/'project.json','--output',root/'render','--samples',library,'--no-page')
        for s in sound:shutil.copyfile(root/'render/master'/(s['id']+'_01.wav'),HERE/(s['id']+'.wav'))
        shutil.copyfile(PREV/'hull_hit_01.wav',HERE/'shield_hit_candidate.wav')
