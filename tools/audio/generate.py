"""Reproducible procedural Fleet Doctrine preview assets; requires NumPy."""
from pathlib import Path
import json, wave
import numpy as np

ROOT = Path(__file__).resolve().parents[2]
OUT = ROOT / 'assets/sounds/generated'
RATE = 44100
OUT.mkdir(parents=True, exist_ok=True)
roles = {}

def make(name, duration, kind, size=1, loop=False, gain=.3, priority=50, bus='combat', ui=False):
    seed = sum((i + 1) * ord(c) for i, c in enumerate(name))
    rng = np.random.default_rng(seed)
    t = np.arange(round(duration * RATE)) / RATE
    noise = rng.standard_normal(len(t))
    # Integrating the frequency preserves phase during the sweep.
    f0 = 2800 / (size ** .65)
    freq = f0 * np.exp(-t * (8 / max(.1, duration))) + 75 / size
    phase = np.cumsum(freq) * (2 * np.pi / RATE)
    envelope = np.minimum(1, t / .008) * np.exp(-t * (4 / duration))
    body = np.sin(2 * np.pi * (180 / size) * t) * np.exp(-t * (3 / duration))
    if kind == 'bolt': x = .48*np.sin(phase)*envelope + .16*noise*envelope + (.08+.09*size)*body
    elif kind == 'shield': x = .55*np.sin(phase)*envelope + .15*np.sin(phase*1.51)*envelope + .08*noise*envelope
    elif kind in ('hull', 'mechanical'): x = (.35*np.sin(phase*.18)+.22*np.sin(phase*.283)+.22*noise)*envelope
    elif kind == 'explosion':
        low = np.convolve(noise, np.ones(90)/90, mode='same')
        x = .65*low*np.exp(-t*2/duration) + .4*body + .18*noise*np.exp(-t*18)
        for offset in (.24, .51, .78): x += .13*np.roll(low, int(offset*len(t)))*np.where(t>duration*offset,np.exp(-(t-duration*offset)*8),0)
    elif kind == 'alarm':
        pulse = ((t % 1.0) < .48).astype(float) * np.minimum(1, (t % 1.0)*30) * np.minimum(1, np.maximum(0,.48-(t % 1.0))*30)
        x = (.55*np.sin(2*np.pi*620*t)+.22*np.sin(2*np.pi*930*t))*pulse
    elif loop:
        # Integral harmonics produce a phase-continuous loop.
        f = round(90 / size * duration) / duration
        x = .35*np.sin(2*np.pi*f*t) + .18*np.sin(2*np.pi*2*f*t) + .12*np.sin(2*np.pi*3*f*t)
        x *= .8 + .2*np.sin(2*np.pi*round(3*duration)/duration*t)
    else: x = (.45*np.sin(phase) + .2*body + .1*noise)*envelope
    if not loop:
        edge = min(len(x)//2, int(.015*RATE)); x[:edge] *= np.linspace(0,1,edge); x[-edge:] *= np.linspace(1,0,edge)
    x -= np.mean(x)
    peak = np.max(np.abs(x))
    if peak: x *= min(1, .64/peak)
    pcm = np.asarray(np.clip(x, -1, 1)*32767, dtype='<i2')
    with wave.open(str(OUT / (name+'.wav')), 'wb') as w:
        w.setnchannels(1); w.setsampwidth(2); w.setframerate(RATE); w.writeframes(pcm.tobytes())
    roles[name] = dict(files=['generated/'+name+'.wav'], gain=gain, ui=ui, bus=bus, mode='loop' if loop else 'oneshot', priority=priority, seed=seed)

for i, dur in enumerate((.11,.25,.43,.68),1): make(f'bolt_0{i}',dur,'bolt',i,priority=25+i*12)
for kind in ('shield','hull'):
    for i,dur in enumerate((.12,.20,.32,.48),1): make(f'{kind}_hit_0{i}',dur,kind,i,bus='impact')
make('shield_break',.5,'shield',3,bus='impact',priority=75)
for name,dur,size in [('explosion_light',1.5,3),('explosion_destroyer',2.5,5)]: make(name,dur,'explosion',size,bus='impact',priority=90)
for name in ('ray_start','ray_end'): make(name,.35,'bolt',2,priority=70)
for name in ('ray_loop','ray_shield_contact','ray_hull_contact'): make(name,3,'loop',2,True,gain=.15,priority=65)
for name,size in [('engine_core',3),('engine_thrust',2),('engine_boost',1)]: make(name,3,'loop',size,True,gain=.12,priority=20,bus='engine')
for name in ('jump_depart','jump_arrive'): make(name,1.2,'explosion',3,bus='jump',priority=85)
make('fleet_alert',3,'alarm',bus='alert',priority=100,ui=True)
for axis in ('yaw','pitch'):
    for i in range(1,5): make(f'mechanical_{axis}_0{i}',.24+.06*i,'mechanical',i,bus='mechanical',priority=10)
manifest_path = OUT/'manifest.json'
existing = json.loads(manifest_path.read_text(encoding='utf-8')) if manifest_path.exists() else {}
if any(path.startswith('production/') for role in existing.values() for path in role.get('files', [])):
    print('Preserved the installed production manifest and its game mix settings.')
else:
    manifest_path.write_text(json.dumps(roles,indent=2)+'\n',encoding='utf-8')
print(f'Generated {len(roles)} mono PCM16 WAV files in {OUT}')
