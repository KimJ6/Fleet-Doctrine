export const spaceVertex = `
varying vec3 direction;
void main(){direction=position;gl_Position=projectionMatrix*modelViewMatrix*vec4(position,1.0);}
`;
export const spaceFragment = `
precision highp float;
varying vec3 direction;
uniform float seed, density, brightness, warp, dust;
uniform vec4 regions[4];
uniform vec3 primaryColor, secondaryColor, baseColor;
float hash(vec3 p){return fract(sin(dot(p,vec3(127.1,311.7,74.7))+seed*0.0031)*43758.5453);}
vec3 hash3(vec3 p){return vec3(hash(p),hash(p+19.19),hash(p+47.47));}
float noise3(vec3 p){vec3 i=floor(p),f=fract(p);f=f*f*(3.0-2.0*f);return mix(mix(mix(hash(i),hash(i+vec3(1,0,0)),f.x),mix(hash(i+vec3(0,1,0)),hash(i+vec3(1,1,0)),f.x),f.y),mix(mix(hash(i+vec3(0,0,1)),hash(i+vec3(1,0,1)),f.x),mix(hash(i+vec3(0,1,1)),hash(i+vec3(1,1,1)),f.x),f.y),f.z);}
float fbm(vec3 p){float v=0.0;v+=0.5333*noise3(p);p=p*2.03+13.7;v+=0.2667*noise3(p);p=p*2.01+17.3;v+=0.1333*noise3(p);p=p*2.02+11.9;v+=0.0667*noise3(p);return v;}
float stars(vec3 d,float scale,float threshold){vec3 p=d*scale;vec3 cell=floor(p);vec3 local=fract(p);vec3 point=0.15+0.7*hash3(cell);float h=hash(cell+83.7);float enabled=step(threshold,h);float r=length(local-point);float core=1.0-smoothstep(0.015,0.15,r);float glow=(1.0-smoothstep(0.08,0.52,r))*0.10*step(0.992,h);return enabled*(core+glow)*mix(0.15,1.0,pow(hash(cell+31.8),4.0));}
void main(){
 vec3 d=normalize(direction);float mask=0.0;
 for(int i=0;i<4;i++){float edge=regions[i].w;if(edge<0.9999)mask=max(mask,smoothstep(edge,min(1.0,edge+0.14),dot(d,regions[i].xyz)));}
 vec3 p=d*3.4+vec3(seed*0.00017);vec3 w=vec3(fbm(p+3.1),fbm(p+19.2),fbm(p+37.3))-0.5;
 float n=fbm(p+w*warp*2.0);float filament=1.0-abs(2.0*fbm(p*2.0+w*warp)-1.0);float cloud=mask*smoothstep(0.44,0.72,n)*mix(0.45,1.0,filament);
 float darkness=mix(1.0,1.0-dust,smoothstep(0.48,0.72,fbm(p*1.5+31.0))*mask);
 vec3 col=baseColor+mix(primaryColor,secondaryColor,n)*cloud*brightness*darkness;
 float s=stars(d,180.0,1.0-0.32*density)+stars(d+11.7,420.0,1.0-0.26*density)*0.55;
 vec3 starColor=mix(vec3(0.70,0.82,1.0),vec3(1.0,0.91,0.73),hash(floor(d*180.0)+7.0));
 col+=starColor*s*0.65;gl_FragColor=vec4(col,1.0);
 #include <colorspace_fragment>
}
`;

const palettes = [
  [
    [0.09, 0.15, 0.25],
    [0.12, 0.1, 0.22],
  ],
  [
    [0.15, 0.09, 0.23],
    [0.08, 0.12, 0.22],
  ],
  [
    [0.05, 0.16, 0.17],
    [0.07, 0.1, 0.2],
  ],
  [
    [0.19, 0.09, 0.07],
    [0.12, 0.1, 0.17],
  ],
  [
    [0.09, 0.1, 0.14],
    [0.13, 0.1, 0.12],
  ],
];
export function spaceParameters(mapSeed) {
  let x = Math.imul((mapSeed >>> 0) ^ 0x9e3779b9, 0x85ebca6b) >>> 0 || 1;
  const seed = x,
    random = () =>
      (x = (Math.imul(x, 1664525) + 1013904223) >>> 0) / 4294967296;
  let selected = null,
    best = Infinity;
  for (let attempt = 0; attempt < 32; attempt++) {
    const n = 1 + Math.floor(random() * 4),
      regions = [];
    for (let i = 0; i < n; i++) {
      const y = random() * 2 - 1,
        a = random() * Math.PI * 2,
        r = Math.sqrt(1 - y * y),
        angle = ((15 + random() * 50) * Math.PI) / 180;
      regions.push([r * Math.cos(a), y, r * Math.sin(a), Math.cos(angle)]);
    }
    let count = 0;
    for (let i = 0; i < 256; i++) {
      const y = 1 - (2 * (i + 0.5)) / 256,
        a = i * Math.PI * (3 - Math.sqrt(5)),
        r = Math.sqrt(1 - y * y),
        dx = r * Math.cos(a),
        dz = r * Math.sin(a);
      if (regions.some((q) => dx * q[0] + y * q[1] + dz * q[2] >= q[3]))
        count++;
    }
    const coverage = count / 256,
      error =
        coverage < 0.15
          ? 0.15 - coverage
          : coverage > 0.45
            ? coverage - 0.45
            : 0;
    if (error < best) {
      selected = { regions, coverage };
      best = error;
    }
    if (error === 0) break;
  }
  while (selected.regions.length < 4) selected.regions.push([0, 0, 0, 1]);
  const palette = palettes[Math.floor(random() * palettes.length)];
  return {
    ...selected,
    seed,
    density: 0.7 + random() * 0.6,
    brightness: 0.15 + random() * 0.25,
    warp: 0.2 + random() * 0.6,
    dust: 0.2 + random() * 0.4,
    primaryColor: palette[0],
    secondaryColor: palette[1],
    baseColor: [
      0.0015 + random() * 0.002,
      0.002 + random() * 0.003,
      0.005 + random() * 0.004,
    ],
  };
}
