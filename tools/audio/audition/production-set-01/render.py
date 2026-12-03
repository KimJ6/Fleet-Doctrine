"""Render the 23 remaining roles as isolated review WAVs, not runtime assets."""
import hashlib, json, pathlib, shutil, subprocess, sys, tempfile, wave
import numpy as np

HERE=pathlib.Path(__file__).resolve().parent
REPO=HERE.parents[3]
AUD=REPO/'tools/audio/audition'
SFX=pathlib.Path.home()/'.codex/skills/sound-effects/scripts/sfx.py'
chosen={
 'bolt_01':('reference-improvements-01/bolt_01.wav','Explicitly selected by user.'),
 'bolt_04':('reference-improvements-01/bolt_04.wav','Explicitly selected by user.'),
 'hull_hit_04':('explosions-spatial-01/hull_hit_01.wav','Explicitly reassigned by user as Hull Hit 04.'),
 'explosion_destroyer':('explosions-spatial-01/explosion_destroyer.wav','Latest spatial-tail candidate; prior candidates preserved.'),
 'shield_hit_04':('arrival-shield04-01/shield_hit_04.wav','Explicitly approved.'),
 'shield_break':('ray-shield-break-01/shield_break.wav','Explicitly approved.'),
 'engine_boost':('reference-improvements-01/engine_boost.wav','Latest candidate later referenced as approved.'),
 'jump_depart':('jump-depart-impact-01/jump_depart.wav','Impact candidate subsequently referenced as approved.'),
 'jump_arrive':('../../assets/sounds/searched CC0/jump_arrive_[cut_1sec].wav','User explicitly named edited file for future game use.'),
 'ray_loop':('ray-heavy-plasma-01/ray_loop.wav','Latest candidate; this request approves role.'),
 'fleet_alert':('../../assets/sounds/searched CC0/832414__qubodup__factory-warning-buzzer.wav','User explicitly selected 832414 original.'),
 'shield_light_reference':('reference-improvements-01/shield_hit_candidate.wav','Preserved former Hull Hit 01 as light shield reference.')}

def location(rel):
    return (AUD/rel).resolve() if not rel.startswith('../../assets/') else (REPO/rel[len('../../'):]).resolve()
def layer(file,start,length,gain,offset=0,cutoff=None,env=None,stretch=None):
    src={'type':'sample','library':'approved-sources','file':file}
    if offset:src['offset']=offset
    if stretch:src['time_stretch']={'factor':stretch,'method':'smear'}
    x={'source':src,'start':start,'length':length,'gain_db':gain}
    if cutoff:x['filter']={'type':'lowpass','cutoff':cutoff,'q':0.7}
    if env:x['env']=env
    return x
def envelope(length):return [[0,0],[.003,1],[length*.3,.8],[length*.7,.3],[length,0]]
def shot(id,layers,trim,category='scifi',chain=None):
    return {'id':id,'category':category,'trim_db':trim,'layers':layers,'chain':chain or {}}
def looping(id,parts,trim=-13):
    layers=[]
    for file,gain,cutoff,offset in parts:
        for start,delta in ((0,0),(2,.35)):
            layers.append(layer(file,start,3,gain,offset+delta,cutoff,[[0,0],[.7,1],[2,1],[3,0]]))
    return {'id':id,'category':'scifi','use':'loop','loop':{'seconds':4},'trim_db':trim,'layers':layers,
            'chain':{'eq':{'low_cut_hz':40,'high_cut_hz':7000}}}
def run(*args):subprocess.run([sys.executable,str(SFX),*map(str,args)],check=True)

def pcm16(src,dst,loop=False):
    with wave.open(str(src),'rb') as w:
        sr=w.getframerate(); channels=w.getnchannels();width=w.getsampwidth();raw=w.readframes(w.getnframes())
    if channels!=1 or width!=3 or sr!=48000:raise ValueError('Unexpected sound-effects master format')
    b=np.frombuffer(raw,'u1').reshape(-1,3).astype(np.int32);n=b[:,0]|(b[:,1]<<8)|(b[:,2]<<16)
    a=np.where(n&0x800000,n-0x1000000,n).astype(float)/8388608
    k=np.arange(-48,49);fc=21000/48000;h=2*fc*np.sinc(2*fc*k)*np.hanning(len(k));h/=h.sum()
    if loop:
        a=np.convolve(np.pad(a,(48,48),mode='wrap'),h,mode='valid')
        a=np.interp(np.arange(round(len(a)*147/160))*160/147,np.arange(len(a)+1),np.r_[a,a[0]])
    else:
        a=np.convolve(a,h,mode='same');a=np.interp(np.arange(round(len(a)*147/160))*160/147,np.arange(len(a)),a)
    with wave.open(str(dst),'wb') as w:
        w.setnchannels(1);w.setsampwidth(2);w.setframerate(44100)
        w.writeframes(np.clip(np.rint(a*32767),-32768,32767).astype('<i2').tobytes())

if __name__=='__main__':
    registry={}
    for role,(rel,note) in chosen.items():
        p=location(rel)
        if not p.is_file():raise FileNotFoundError(str(p))
        try: source=str(p.relative_to(REPO)).replace('\\','/')
        except ValueError: source=str(p)
        registry[role]={'source':source,'sha256':hashlib.sha256(p.read_bytes()).hexdigest(),'selection_note':note}
    (HERE/'approved-resources.json').write_text(json.dumps(registry,ensure_ascii=False,indent=2),encoding='utf-8')
    S=[]
    # Intermediate guns blend different approved attacks and energy bodies, not only pitch or volume.
    S.append(shot('bolt_02',[layer('bolt_01',0,.19,-2,0,None,envelope(.19)),layer('bolt_04',.006,.25,-12,.08,3600,envelope(.25))],-7))
    S.append(shot('bolt_03',[layer('bolt_04',0,.48,-4,0,None,envelope(.48)),layer('bolt_01',.005,.18,-13,0,4500,envelope(.18))],-3))
    for size,length,heavy in [(1,.34,-19),(2,.46,-16),(3,.68,-12)]:
        S.append(shot(f'hull_hit_0{size}',[layer('hull_hit_04',0,min(length,.95),-3,0,None,envelope(min(length,.95))),
                   layer('explosion_destroyer',.015,length,heavy,.13,2300,envelope(length))],-9+size,'impact',{'room':{'size':1,'decay':.35+size*.1,'mix':.035}}))
    for size,length,heavy in [(1,.24,-18),(2,.32,-13),(3,.40,-8)]:
        S.append(shot(f'shield_hit_0{size}',[layer('shield_light_reference',0,min(length,.22),-3,0,None,envelope(min(length,.22))),
                   layer('shield_hit_04',0,length,heavy,0,4500,envelope(length))],-11+size,'scifi'))
    S.append(shot('explosion_light',[layer('explosion_destroyer',0,1.8,-3,.08,7000,envelope(1.8)),
             layer('hull_hit_04',0,.6,-15,0,3500,envelope(.6))],-4,'scifi',{'room':{'size':1.1,'decay':.55,'mix':.035}}))
    S.append(looping('engine_core',[('engine_boost',-3,500,.0)],-18))
    S.append(looping('engine_thrust',[('engine_boost',-3,1050,.15),('engine_boost',-13,350,.5)],-15))
    S.append(shot('ray_start',[layer('ray_loop',0,.65,-3,0,3500,[[0,0],[.03,.65],[.15,1],[.45,.5],[.65,0]]),
             layer('bolt_04',0,.19,-16,.02,2000,envelope(.19))],-5))
    S.append(shot('ray_end',[layer('ray_loop',0,.75,-3,1.0,2200,[[0,1],[.15,.8],[.45,.3],[.75,0]]),
             layer('shield_hit_04',0,.35,-19,.08,1800,envelope(.35))],-8))
    # Sustained contacts are made from smeared collision bodies, not repeated hits.
    def contact(id,source,cutoff):
        S.append({'id':id,'category':'scifi','use':'loop','loop':{'seconds':4},'trim_db':-18,
                  'layers':[layer(source,t,3,-4,.06,cutoff,[[0,0],[.7,1],[2,1],[3,0]],10) for t in (0,2)],
                  'chain':{'eq':{'low_cut_hz':55,'high_cut_hz':6500}}})
    contact('ray_shield_contact','shield_hit_04',2800)
    contact('ray_hull_contact','hull_hit_04',1900)
    # Differing envelopes and filtering represent rotation versus barrel elevation at each mass class.
    for axis in ('yaw','pitch'):
        for size in range(1,5):
            duration=(.19+.07*size) if axis=='yaw' else (.15+.055*size)
            cut=(1800-250*size) if axis=='yaw' else (2600-300*size)
            e=[[0,0],[.025 if axis=='yaw' else .008,1],[duration*.55,.68],[duration,0]]
            grains={'source':{'type':'noise','color':'brown' if axis=='yaw' else 'pink'},'start':0,'length':duration,
                    'gain_db':-22+size,'filter':{'type':'lowpass','cutoff':cut,'q':.7},'env':e}
            S.append(shot(f'mechanical_{axis}_0{size}',[layer('engine_boost',0,duration,-7,(size-1)*.37,cut,e),grains],-17,'foley'))
    project={'schema':'sound-effects/1','title':'Fleet Doctrine remaining roles','seed':20261220,'variants':1,'channels':1,
             'notes':'Approved candidate mapping and ambiguity are recorded in approved-resources.json. Review files only.',
             'level':{'mode':'match','ceiling_dbtp':-3,'limit_db':3,'target_lufs':-18},'sounds':S}
    (HERE/'project.json').write_text(json.dumps(project,ensure_ascii=False,indent=2),encoding='utf-8')
    with tempfile.TemporaryDirectory(prefix='fleet_remaining_') as d:
        root=pathlib.Path(d);stage=root/'sources';stage.mkdir()
        for role,(rel,note) in chosen.items():
            if role in ('jump_arrive','fleet_alert'):continue
            shutil.copyfile(location(rel),stage/(role+'.wav'))
        lib=root/'library'
        run('samples','--library',lib,'--add',stage,'--licence','CC0-1.0','--pack','approved-sources')
        run('render',HERE/'project.json','--output',root/'render','--samples',lib,'--no-page')
        for s in S:pcm16(root/'render/master'/(s['id']+'_01.wav'),HERE/(s['id']+'.wav'),s.get('use')=='loop')
