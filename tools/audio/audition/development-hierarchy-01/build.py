"""Build isolated development audio and gain-applied audition sequences."""
import hashlib, importlib.util, json, math, pathlib, shutil, subprocess, sys, tempfile, wave
import numpy as np

HERE=pathlib.Path(__file__).resolve().parent
REPO=HERE.parents[3]
AUD=REPO/'tools/audio/audition'
SFX=pathlib.Path.home()/'.codex/skills/sound-effects/scripts/sfx.py'
spec=importlib.util.spec_from_file_location('production_builder',AUD/'production-set-01/render.py')
base=importlib.util.module_from_spec(spec);spec.loader.exec_module(base)

def layer(name,start,length,gain=0,offset=0,cutoff=None,env=None,stretch=None):
 return base.layer(name,start,length,gain,offset,cutoff,env,stretch)
def env(length,hold=.25):return [[0,0],[.003,1],[length*hold,.85],[length*.65,.35],[length,0]]
def shot(name,layers,trim=0,category='scifi',chain=None):return base.shot(name,layers,trim,category,chain)
def run(*a):subprocess.run([sys.executable,str(SFX),*map(str,a)],check=True)
def sha(p):return hashlib.sha256(p.read_bytes()).hexdigest()

def sources():
 return {k:base.location(v[0]) for k,v in base.chosen.items()}

def stages():
 s=[]
 # Preserve recognisable light and heavy attacks; added layers vary material and energy density.
 s.append(shot('bolt_02',[layer('bolt_01',0,.21,-1,0,6500,env(.21)),layer('bolt_04',.012,.28,-14,.08,3000,env(.28))],-4))
 s.append(shot('bolt_03',[layer('bolt_04',0,.52,-2,0,8000,env(.52)),layer('bolt_01',.006,.16,-16,0,4200,env(.16))],-1))
 # 01/02 have clipped but still audible explosion bodies; 03 adds heavy explosion pressure.
 for i,length,heavy in [(1,.58,-22),(2,.78,-17),(3,1.0,-11)]:
  shell=layer('hull_hit_04',0,length,-2,0,6500+i*500,[[0,0],[.004,1],[.07,.9],[.18,.5],[length,0]])
  pressure=layer('explosion_destroyer',.015,min(length,.85),heavy,.22,1800+i*300,env(min(length,.85)))
  s.append(shot(f'hull_hit_0{i}',[shell,pressure],-6+i,'impact',{'room':{'size':.8+i*.1,'decay':.32+i*.07,'mix':.025}}))
 for i,heavy,length in [(1,-22,.24),(2,-16,.33),(3,-10,.42)]:
  s.append(shot(f'shield_hit_0{i}',[layer('shield_light_reference',0,.21,-2,0,6000,env(.21)),
            layer('shield_hit_04',0,length,heavy,0,4500,env(length))],-7+i))
 s.append(shot('ray_start',[layer('ray_loop',0,.65,-2,0,3500,[[0,0],[.03,.65],[.15,1],[.45,.5],[.65,0]]),
                           layer('bolt_04',0,.19,-14,.02,2000,env(.19))],-3))
 # Sustained contact textures derive from revised, not stale, hull identity and the approved shield.
 for name,source,cut in [('ray_shield_contact','shield_hit_04',2600),('ray_hull_contact','hull_hit_04',1700)]:
  s.append({'id':name,'category':'scifi','use':'loop','loop':{'seconds':4},'trim_db':-14,
    'layers':[layer(source,t,3,-4,.06,cut,[[0,0],[.7,1],[2,1],[3,0]],8) for t in (0,2)],
    'chain':{'eq':{'low_cut_hz':60,'high_cut_hz':5500}}})
 return s

def readwave(path):
 with wave.open(str(path),'rb') as w:
  sr=w.getframerate();channels=w.getnchannels();width=w.getsampwidth();data=w.readframes(w.getnframes())
 if width==2:x=np.frombuffer(data,'<i2').astype(float)/32768
 elif width==3:
  a=np.frombuffer(data,'u1').reshape(-1,3).astype(np.int32);n=a[:,0]|a[:,1]<<8|a[:,2]<<16;x=np.where(n&0x800000,n-0x1000000,n)/8388608
 else:raise ValueError(f'Unsupported width {width}: {path}')
 x=x.reshape(-1,channels).mean(axis=1)
 if sr!=44100:x=np.interp(np.arange(round(len(x)*44100/sr))*sr/44100,np.arange(len(x)),x)
 return x

def brief_rms(x):
 n=8820;energy=x*x
 if len(x)<n:return math.sqrt(float(np.sum(energy))/n)
 sums=np.r_[0.,np.cumsum(energy)];return math.sqrt(float(np.max(sums[n:]-sums[:-n]))/n)

def write_wave(p,x):
 with wave.open(str(p),'wb') as w:
  w.setnchannels(1);w.setsampwidth(2);w.setframerate(44100)
  w.writeframes(np.clip(np.rint(x*32767),-32768,32767).astype('<i2').tobytes())

# Relative dB design offsets are listening starting points, not translations of the 0-100 labels.
offset={'explosion_destroyer':0,'jump_arrive':-1,'jump_depart':-2,'explosion_light':-3,'bolt_04':-4,
 'shield_break':-5,'bolt_03':-6,'ray_start':-7,'hull_hit_04':-8,'bolt_02':-9,'shield_hit_04':-9,
 'ray_loop':-10,'hull_hit_03':-10,'shield_hit_03':-11,'bolt_01':-12,'ray_end':-12,
 'hull_hit_02':-13,'shield_hit_02':-14,'hull_hit_01':-15,'shield_hit_01':-16,
 'ray_hull_contact':-16,'ray_shield_contact':-16,'engine_boost':-16,'engine_thrust':-18,'engine_core':-19,'fleet_alert':-8}
for axis in ('yaw','pitch'):
 for i in range(1,5):offset[f'mechanical_{axis}_0{i}']=-22

if __name__=='__main__':
 roots=sources(); sound=stages()
 project={'schema':'sound-effects/1','title':'Fleet Doctrine family hierarchy','seed':20261221,'variants':1,'channels':1,
          'notes':'New candidates only; selected assets are preserved as independent reference files. Gain is specified separately.',
          'level':{'mode':'match','ceiling_dbtp':-3,'limit_db':2,'target_lufs':-18},'sounds':sound}
 (HERE/'project.json').write_text(json.dumps(project,ensure_ascii=False,indent=2),encoding='utf-8')
 resources=HERE/'resources';resources.mkdir(exist_ok=True)
 with tempfile.TemporaryDirectory(prefix='fleet_hierarchy_') as d:
  tmp=pathlib.Path(d);stage=tmp/'sources';stage.mkdir()
  for role,path in roots.items():
   if role in ('jump_arrive','fleet_alert'):continue
   shutil.copyfile(path,stage/(role+'.wav'))
  library=tmp/'library'
  run('samples','--library',library,'--add',stage,'--licence','CC0-1.0','--pack','approved-sources')
  run('render',HERE/'project.json','--output',tmp/'render','--samples',library,'--no-page')
  changed={s['id']:s for s in sound}
  for role,s in changed.items():base.pcm16(tmp/'render/master'/(role+'_01.wav'),resources/(role+'.wav'),s.get('use')=='loop')
  manifest=json.loads((REPO/'assets/sounds/generated/manifest.json').read_text(encoding='utf-8'))
  files={}
  for role in manifest:
   dest=resources/(role+'.wav')
   if role not in changed:
    source=roots.get(role) or (AUD/'production-set-01'/(role+'.wav'))
    shutil.copyfile(source,dest)
   files[role]=dest
  values={}
  for role,p in files.items():
   x=readwave(p);rms=brief_rms(x) if manifest[role]['mode']!='loop' else math.sqrt(float(np.mean(x*x)))
   values[role]={'rms_db':20*math.log10(max(rms,1e-12)),'peak':float(np.max(np.abs(x)))}
  # One shared reference level, with a ceiling so gain never exceeds 1 and individual peaks stay below -1 dBFS.
  ceiling=min(v['rms_db']-offset[k] for k,v in values.items() if k!='fleet_alert')
  ceiling=min(ceiling,-18)
  entries={}
  for role,p in files.items():
   v=values[role];g=min(1,10**((ceiling+offset[role]-v['rms_db'])/20),.891/max(v['peak'],1e-9))
   src=roots.get(role) if role not in changed else None
   entries[role]={'file':f'resources/{role}.wav','sha256':sha(p),'proposed_role_gain':round(g,5),
      'proposed_bus_gain':1.0,'wav_baked_level':'source retained' if src else ('new render' if role in changed else 'prior candidate retained'),
      'measured_reference_dbfs':round(v['rms_db'],2),'measurement':'loop rms' if manifest[role]['mode']=='loop' else 'maximum 200ms rms',
      'reference_source':str(src.relative_to(REPO)).replace('\\','/') if src else ('new project.json' if role in changed else f'tools/audio/audition/production-set-01/{role}.wav')}
  (HERE/'development-resources.json').write_text(json.dumps({'method':'Relative presence offsets are preliminary, not a direct conversion of 0-100. Comparisons apply only proposed role gains; master and buses 1.0. Existing runtime bus gains are not included.',
      'global_reference_dbfs':round(ceiling,2),'roles':entries},ensure_ascii=False,indent=2),encoding='utf-8')
  lines=['# 개발 음향 기본 gain', '',
         '역할 gain은 청취용 초기값이다. 비교 음원에는 이 gain만 한 번 적용했으며 master와 bus는 1.0으로 가정한다.',
         'WAV의 기존 신호 레벨과 아래 gain은 별개다. 런타임의 현재 bus 값은 다르므로 도입 시 중복 감쇠를 피해야 한다.',
         '측정치는 1회음의 최대 200ms RMS 또는 루프 전체 RMS이며, 청감상 존재감을 증명하지 않는다.', '',
         '| 역할 | 파일 기준 레벨 dBFS | 제안 role gain | 원본 / 편집 |', '|---|---:|---:|---|']
  for role,e in entries.items():
   lines.append(f"| {role} | {e['measured_reference_dbfs']:.2f} | {e['proposed_role_gain']:.5f} | {e['wav_baked_level']} |")
  (HERE/'gain-table.md').write_text('\n'.join(lines)+'\n',encoding='utf-8')
  comparisons={'compare_bolt':['bolt_01','bolt_02','bolt_03','bolt_04'],
    'compare_hull':['hull_hit_01','hull_hit_02','hull_hit_03','hull_hit_04'],
    'compare_shield':['shield_hit_01','shield_hit_02','shield_hit_03','shield_hit_04'],
    'compare_hierarchy':sorted(files,key=lambda k:offset[k],reverse=True)}
  for name,roles in comparisons.items():
   segments=[]
   for role in roles:
    x=readwave(files[role]);x=x[:int(3*44100)] if manifest[role]['mode']=='loop' else x
    segments.extend([x*entries[role]['proposed_role_gain'],np.zeros(int(.5*44100))])
   write_wave(HERE/(name+'.wav'),np.concatenate(segments))
  (HERE/'comparison-order.json').write_text(json.dumps(comparisons,ensure_ascii=False,indent=2),encoding='utf-8')
