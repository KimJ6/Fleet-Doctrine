"""Copy approved development assets and write the runtime manifest."""
import json,pathlib,shutil
ROOT=pathlib.Path(__file__).resolve().parents[2]
DEV=ROOT/'tools/audio/audition/development-hierarchy-01'
ENG=ROOT/'tools/audio/audition/engine-density-01'
OUT=ROOT/'assets/sounds/production'
old=json.loads((ROOT/'assets/sounds/generated/manifest.json').read_text(encoding='utf-8'))
dev=json.loads((DEV/'development-resources.json').read_text(encoding='utf-8'))['roles']
eng=json.loads((ENG/'engine-settings.json').read_text(encoding='utf-8'))
OUT.mkdir(exist_ok=True)
manifest={}
for role,info in dev.items():
 if role in ('engine_core','engine_thrust','engine_boost'):continue
 data=old.get(role,{'ui':False,'bus':'combat','mode':'oneshot','priority':50})
 overrides={'fleet_alert':'tools/audio/audition/fleet-alert-sequence-02/fleet_alert.wav','jump_depart':'tools/audio/audition/jump-depart-accent-01/jump_depart.wav'}
 source=ROOT/overrides[role] if role in overrides else DEV/dev[role]['file']
 shutil.copyfile(source,OUT/(role+'.wav'))
 manifest[role]={**data,'files':['production/'+role+'.wav'],'gain':data.get('gain',dev[role]['proposed_role_gain'])}
 if role in ('jump_depart','jump_arrive','explosion_destroyer'):
  manifest[role]['syncImpactSeconds']={'jump_depart':0.46,'jump_arrive':0,'explosion_destroyer':0.1}[role]
for role,info in eng['role_gains'].items():
 source=ENG/info['file'];shutil.copyfile(source,OUT/(role+'.wav'))
 manifest[role]={'files':['production/'+role+'.wav'],'gain':old.get(role,{}).get('gain',info['role_gain']),
                 'ui':False,'bus':'engine','mode':'loop','priority':20}
path=ROOT/'assets/sounds/generated/manifest.json'
path.write_text(json.dumps(manifest,ensure_ascii=False,indent=2)+'\n',encoding='utf-8')
print(f'Installed {len(manifest)} roles into {OUT}')
