"""Create six density variants, preserve three cluster references and render comparisons."""
import importlib.util,json,math,pathlib,shutil,subprocess,sys,tempfile,wave
import numpy as np
HERE=pathlib.Path(__file__).resolve().parent
REPO=HERE.parents[3]
DEV=REPO/'tools/audio/audition/development-hierarchy-01'
SFX=pathlib.Path.home()/'.codex/skills/sound-effects/scripts/sfx.py'
spec=importlib.util.spec_from_file_location('family_build',DEV/'build.py')
family=importlib.util.module_from_spec(spec);spec.loader.exec_module(family)
orig=json.loads((DEV/'development-resources.json').read_text(encoding='utf-8'))['roles']
stage_gains={n:orig['engine_'+n]['proposed_role_gain'] for n in ('core','thrust','boost')}
groups={'single':.92,'cluster':.96,'dense':1.0}
classes={'light_cruiser':{'gain':.35,'pitch':1.0},'destroyer':{'gain':1.0,'pitch':.95}}
weights={'core':[.55,.2,0],'thrust':[.75,.65,.15],'boost':[1,1,.75]}
stages=('core','thrust','boost')

def run(*args):subprocess.run([sys.executable,str(SFX),*map(str,args)],check=True)
def layer(name,start,offset,gain,cutoff):
 return {'source':{'type':'sample','library':'engines','file':name,'offset':offset},'start':start,'length':3,'gain_db':gain,
         'filter':{'type':'lowpass','cutoff':cutoff,'q':.7},'env':[[0,0],[.7,1],[2,1],[3,0]]}
def sample(source):return family.readwave(source)
def rms(x):return float(np.sqrt(np.mean(x*x)))
def pitched_loop(x,pitch,seconds=4):
 pos=np.arange(int(seconds*44100))*pitch
 return np.interp(pos%len(x),np.arange(len(x)+1),np.r_[x,x[0]])
def wav(path,x):family.write_wave(path,x)

if __name__=='__main__':
 project=json.loads((HERE/'project.json').read_text(encoding='utf-8'))
 project['sounds']=[]
 for stage in stages:
  for group in ('single','dense'):
   # Cross-faded samples have different spectral roles; no additional engine source per ship at runtime.
   cutoff={'core':650,'thrust':1050,'boost':1450}[stage]
   layers=[layer(stage,t,off,-3,cutoff*(.85 if group=='single' else 1)) for t,off in [(0,0),(2,.30)]]
   if group=='dense':
    partner={'core':'thrust','thrust':'core','boost':'thrust'}[stage]
    layers += [layer(partner,t,off,-11,cutoff*.7) for t,off in [(.55,.65),(2.55,.1)]]
   project['sounds'].append({'id':f'engine_{stage}_{group}','category':'ambience','use':'loop','loop':{'seconds':4},
                            'layers':layers,'trim_db':-3 if stage=='core' else -1 if stage=='thrust' else 0,
                            'chain':{'eq':{'low_cut_hz':40,'high_cut_hz':5000}}})
 (HERE/'project.json').write_text(json.dumps(project,ensure_ascii=False,indent=2),encoding='utf-8')
 with tempfile.TemporaryDirectory(prefix='fleet_engine_density_') as d:
  root=pathlib.Path(d);stage=root/'sources';stage.mkdir()
  for n in stages:shutil.copyfile(DEV/'resources'/f'engine_{n}.wav',stage/(n+'.wav'))
  lib=root/'library'
  run('samples','--library',lib,'--add',stage,'--licence','CC0-1.0','--pack','engines')
  run('render',HERE/'project.json','--output',root/'render','--samples',lib,'--no-page')
  for n in stages:
   shutil.copyfile(DEV/'resources'/f'engine_{n}.wav',HERE/f'engine_{n}_cluster.wav')
   for group in ('single','dense'):
    family.base.pcm16(root/'render/master'/f'engine_{n}_{group}_01.wav',HERE/f'engine_{n}_{group}.wav',True)
 clips={(n,g):sample(HERE/f'engine_{n}_{g}.wav') for n in stages for g in groups}
 # Role gain compensates source RMS relative to the approved cluster, not ship size or group count.
 gains={(n,g):stage_gains[n]*rms(clips[(n,'cluster')])/max(rms(clips[(n,g)]),1e-12) for n in stages for g in groups}
 global_engine=.45
 def mix(stage,group,ship):
  vals=classes[ship]; out=np.zeros(4*44100)
  for idx,n in enumerate(stages):
   out+=pitched_loop(clips[(n,group)],vals['pitch'])*gains[(n,group)]*weights[stage][idx]
  return out*groups[group]*vals['gain']*global_engine
 def seq(name,pieces):
  silence=np.zeros(22050);wav(HERE/(name+'.wav'),np.concatenate(sum(([x,silence] for x in pieces),[])))
 seq('compare_output',[mix(n,'cluster','destroyer') for n in stages])
 seq('compare_density',[mix('boost',g,'destroyer') for g in groups])
 seq('compare_ship_class',[mix('boost','cluster',s) for s in ('light_cruiser','destroyer')])
 seq('compare_extremes',[mix('boost','dense','light_cruiser'),mix('boost','single','destroyer')])
 # External reference uses the same prior role gains; comparison bus/master are unity.
 representative=['explosion_destroyer','bolt_04','shield_break','ray_loop','hull_hit_01']
 battle=[sample(DEV/'resources'/(r+'.wav'))[:3*44100]*orig[r]['proposed_role_gain'] for r in representative]
 seq('compare_battle_hierarchy',battle+[mix('boost','dense','destroyer')])
 entries={}
 for n in stages:
  for g in groups:
   entries[f'engine_{n}_{g}']={'file':f'engine_{n}_{g}.wav','role_gain':round(gains[(n,g)],6),
      'source':'approved unchanged' if g=='cluster' else 'new density render','measured_loop_rms_dbfs':round(20*math.log10(max(rms(clips[(n,g)]),1e-12)),2)}
 config={'group_by_engine_count':{'single':'1','cluster':'2-3','dense':'4+'},
         'group_gain':groups,'ship_class':classes,'global_engine_gain':global_engine,'role_gains':entries,
         'stage_weights':weights,'comparison_master_gain':1.0,'comparison_bus_gain':1.0,
         'application':'final gain = role_gain * stage_weight * group_gain * ship_class.gain * global_engine_gain; pitch = ship_class.pitch; do not apply legacy count**0.35 or legacy visualScale pitch as well',
         'warning':'The prior development gains assumed unity buses. Current runtime engine bus is 0.35 and per-ship pitch/count factors differ; integration requires reconciliation. Relative perceived loudness and phase-dependent overlaps require listening.',
         'comparison_order':{'compare_output':['core','thrust','boost'], 'compare_density':['single','cluster','dense'],
          'compare_ship_class':['light_cruiser cluster boost','destroyer cluster boost'],
          'compare_extremes':['light_cruiser dense boost','destroyer single boost'],
          'compare_battle_hierarchy':representative+['destroyer dense boost']}}
 (HERE/'engine-settings.json').write_text(json.dumps(config,ensure_ascii=False,indent=2),encoding='utf-8')
