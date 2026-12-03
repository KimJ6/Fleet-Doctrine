import * as THREE from "three";

// Diameters are world-space; the shield radius comes from the collider profile.
const profiles = {
  BOLT01: {
    angle: 18,
    duration: 0.22,
    shieldAlpha: 0.28,
    diameter: 0.16,
    impactDuration: 0.14,
    impactAlpha: 0.85,
    ring: 0,
  },
  BOLT02: {
    angle: 24,
    duration: 0.25,
    shieldAlpha: 0.32,
    diameter: 0.22,
    impactDuration: 0.17,
    impactAlpha: 0.88,
    ring: 0,
  },
  BOLT03: {
    angle: 31.5,
    duration: 0.28,
    shieldAlpha: 0.36,
    diameter: 0.3,
    impactDuration: 0.2,
    impactAlpha: 0.92,
    ring: 1.3,
  },
  BOLT04: {
    angle: 40.5,
    duration: 0.32,
    shieldAlpha: 0.4,
    diameter: 0.4,
    impactDuration: 0.24,
    impactAlpha: 0.95,
    ring: 1.45,
  },
  RAY: {
    angle: 21,
    duration: 0.25,
    shieldAlpha: 0.3,
    diameter: 0.18,
    impactDuration: 0.17,
    impactAlpha: 0.75,
    ring: 0,
  },
};
const color = (value) => new THREE.Color(value);
const common = { transparent: true, depthTest: true, depthWrite: false };

function capGeometry() {
  const g = new THREE.InstancedBufferGeometry(),
    vertices = [0, 1, 0],
    indices = [];
  for (let ring = 1; ring <= 4; ring++)
    for (let i = 0; i < 16; i++) {
      const a = (i * Math.PI * 2) / 16;
      vertices.push(ring / 4, Math.cos(a), Math.sin(a));
    }
  for (let i = 0; i < 16; i++) indices.push(0, 1 + i, 1 + ((i + 1) % 16));
  for (let ring = 1; ring < 4; ring++)
    for (let i = 0; i < 16; i++) {
      const a = 1 + (ring - 1) * 16 + i,
        b = 1 + (ring - 1) * 16 + ((i + 1) % 16),
        c = a + 16,
        d = b + 16;
      indices.push(a, c, b, b, c, d);
    }
  g.setAttribute("position", new THREE.Float32BufferAttribute(vertices, 3));
  g.setIndex(indices);
  return g;
}
function quadGeometry() {
  const g = new THREE.InstancedBufferGeometry(),
    q = new THREE.PlaneGeometry(2, 2);
  g.copy(q);
  q.dispose();
  return g;
}
function batch(scene, geometry, material, capacity) {
  const maxCapacity = 8192;
  const attributes = {
    center: new THREE.InstancedBufferAttribute(
      new Float32Array(capacity * 3),
      3,
    ),
    rotation: new THREE.InstancedBufferAttribute(
      new Float32Array(capacity * 4),
      4,
    ),
    params: new THREE.InstancedBufferAttribute(
      new Float32Array(capacity * 4),
      4,
    ),
    shape: new THREE.InstancedBufferAttribute(
      new Float32Array(capacity * 2),
      2,
    ),
  };
  for (const [name, attribute] of Object.entries(attributes)) {
    attribute.setUsage(THREE.DynamicDrawUsage);
    geometry.setAttribute("i_" + name, attribute);
  }
  const mesh = new THREE.Mesh(geometry, material);
  mesh.frustumCulled = false;
  geometry.instanceCount = 0;
  scene.add(mesh);
  const slots = Array.from({ length: capacity }, () => ({
    center: new THREE.Vector3(),
    rotation: new THREE.Quaternion(),
    local: new THREE.Vector3(),
    ship: null,
    start: 0,
    duration: 0,
    a: 0,
    b: 0,
    c: 0,
    d: 0,
  }));
  let count = 0, expansions = 0, peakActive = 0,
    dirty = true;
  return {
    mesh,
    geometry,
    material,
    slots,
    get count() {
      return count;
    },
    get capacity() { return capacity; },
    get expansions() { return expansions; },
    get peakActive() { return peakActive; },
    markDirty() {
      dirty = true;
    },
    allocate() {
      if (count >= capacity) {
        if (capacity >= maxCapacity) return null;
        const next = Math.min(maxCapacity, capacity * 2);
        geometry.dispose();
        for (const [name, attribute] of Object.entries(attributes)) {
          const replacement = new THREE.InstancedBufferAttribute(new Float32Array(next * attribute.itemSize), attribute.itemSize);
          replacement.array.set(attribute.array);
          replacement.setUsage(THREE.DynamicDrawUsage);
          attributes[name] = replacement;
          geometry.setAttribute("i_" + name, replacement);
        }
        while (slots.length < next) slots.push({ center: new THREE.Vector3(), rotation: new THREE.Quaternion(), local: new THREE.Vector3(), ship: null, start: 0, duration: 0, a: 0, b: 0, c: 0, d: 0 });
        capacity = next;
        expansions++;
      }
      dirty = true;
      const slot = slots[count++];
      peakActive = Math.max(peakActive, count);
      return slot;
    },
    remove(i) {
      dirty = true;
      const last = --count,
        old = slots[i];
      slots[i] = slots[last];
      slots[last] = old;
      old.ship = null;
    },
    upload() {
      if (!dirty) return;
      dirty = false;
      for (let i = 0; i < count; i++) {
        const x = slots[i];
        attributes.center.setXYZ(i, x.center.x, x.center.y, x.center.z);
        attributes.rotation.setXYZW(
          i,
          x.rotation.x,
          x.rotation.y,
          x.rotation.z,
          x.rotation.w,
        );
        attributes.params.setXYZW(i, x.start, x.duration, x.a, x.b);
        attributes.shape.setXY(i, x.c, x.d);
      }
      for (const a of Object.values(attributes)) a.needsUpdate = true;
      geometry.instanceCount = count;
      mesh.visible = count > 0;
    },
    dispose() {
      scene.remove(mesh);
      geometry.dispose();
      material.dispose();
    },
  };
}

const shieldVertex = `
attribute vec3 i_center; attribute vec4 i_rotation; attribute vec4 i_params; attribute vec2 i_shape;
uniform float uTime; varying float vRadial; varying float vAlpha; varying float vBreak; varying float vAge;
vec3 rotateQ(vec4 q,vec3 v){return v+2.0*cross(q.xyz,cross(q.xyz,v)+q.w*v);}
void main(){float u=clamp((uTime-i_params.x)/(i_shape.y>0.0?.12:i_params.y),0.0,1.0);float angle=position.x*i_params.z*(0.25+0.75*(1.0-pow(1.0-u,3.0)));
vAge=uTime-i_params.x;vBreak=i_shape.y<-.5?1.0:0.0;if(vBreak>0.5)angle=position.x*mix(0.349066,1.48353,clamp((vAge-.08)/.24,0.0,1.0));
vec3 local=vec3(sin(angle)*position.y,sin(angle)*position.z,cos(angle));
vec3 p=i_center+rotateQ(i_rotation,local)*i_shape.x; vRadial=position.x;vAlpha=i_params.w*(i_shape.y>0.0?1.0:pow(1.0-u,2.0));
if(vBreak>0.5)vAlpha=i_params.w*(1.0-smoothstep(.32,.50,vAge));
gl_Position=projectionMatrix*viewMatrix*vec4(p,1.0);}`;
const shieldFragment = `
uniform vec3 centerColor;uniform vec3 bodyColor;uniform vec3 edgeColor;varying float vRadial;varying float vAlpha;varying float vBreak;varying float vAge;
void main(){vec3 c=mix(centerColor,bodyColor,smoothstep(0.0,0.45,vRadial));c=mix(c,edgeColor,smoothstep(0.55,1.0,vRadial));
float a=vAlpha*(1.0-smoothstep(0.55,1.0,vRadial));
if(vBreak>0.5){float wave=smoothstep(.72,.92,vRadial)*(1.0-smoothstep(.98,1.0,vRadial));float flash=(1.0-smoothstep(0.0,.08,vAge))*(1.0-smoothstep(.0,.55,vRadial));c=mix(bodyColor,centerColor,clamp(wave+flash,0.0,1.0));c=mix(c,vec3(.82,.97,1.0),flash);a=vAlpha*clamp(.35*(1.0-vRadial)+wave+flash,0.0,1.0);}
gl_FragColor=vec4(c,a);
#include <tonemapping_fragment>
#include <colorspace_fragment>
}`;
const impactVertex = `
attribute vec3 i_center;attribute vec4 i_params;attribute vec2 i_shape;uniform float uTime;
varying vec2 vPoint;varying float vU;varying vec4 vParams;varying vec2 vShape;
void main(){vU=i_shape.y>0.0?.2:clamp((uTime-i_params.x)/i_params.y,0.0,1.0);vParams=i_params;vShape=i_shape;
float extent=i_params.z*max(1.05,i_shape.x+0.08);vPoint=position.xy*extent;
vec4 view=modelViewMatrix*vec4(i_center,1.0);view.xy+=position.xy*extent;gl_Position=projectionMatrix*view;}`;
const impactFragment = `
uniform vec3 coreColor;uniform vec3 innerColor;uniform vec3 outerColor;uniform vec3 ringColor;
varying vec2 vPoint;varying float vU;varying vec4 vParams;varying vec2 vShape;
float disk(float r,float radius,float aa){return 1.0-smoothstep(radius-aa,radius+aa,r);}
void main(){float R=vParams.z,u=vU,r=length(vPoint),aa=max(fwidth(r),R*0.015);
float coreR=.45*R*min(1.0,.5+5.0*u),coreA=max(0.0,1.0-u/.4)*(vShape.y>0.0?vShape.y:1.0);
float bodyR=R*(.25+.75*min(1.0,u/.5)),bodyA=vParams.w*pow(1.0-u,.8);
float v=clamp((u-.1)/.9,0.0,1.0),ringR=R*(.35+(vShape.x-.35)*v);
float width=R*mix(.06,.015,v),ringA=vShape.x>0.0&&u>=.1?.35*pow(1.0-v,2.0):0.0;
float ra=(1.0-smoothstep(width-aa,width+aa,abs(r-ringR)))*ringA;
float ba=disk(r,bodyR,aa)*bodyA,ca=disk(r,coreR,aa)*coreA;
vec3 bc=mix(innerColor,outerColor,smoothstep(.55,1.0,r/max(bodyR,.00001)));
float a=ca+ba*(1.0-ca)+ra*(1.0-ca)*(1.0-ba);
vec3 premul=coreColor*ca+bc*ba*(1.0-ca)+ringColor*ra*(1.0-ca)*(1.0-ba);
gl_FragColor=vec4(premul/max(a,.00001),a);
#include <tonemapping_fragment>
#include <colorspace_fragment>
}`;

// Keep the shared billboard and layer composition; death uses its own timing
// and moves the billboard toward the camera without disabling depth testing.
const deathVertex = impactVertex
  .replace(
    "uniform float uTime;",
    "uniform float uTime; uniform float uNear; uniform float uOrthographic;",
  )
  .replace(
    "float extent=i_params.z*max(1.05,i_shape.x+0.08);",
    "float extent=i_params.z*1.86;",
  )
  .replace(
    "view.xy+=position.xy*extent;",
    "vec3 towardCamera=uOrthographic>0.5?vec3(0.0,0.0,1.0):normalize(-view.xyz); float safeOffset=max(0.0,(-uNear-0.01-view.z)/max(towardCamera.z,0.0001)); view.xyz+=towardCamera*min(i_params.z+0.01,safeOffset); view.xy+=position.xy*extent;",
  );
const deathFragment = impactFragment
  .replace("*(vShape.y>0.0?vShape.y:1.0)", "")
  .replace(
    "float coreR=.45*R*min(1.0,.5+5.0*u),coreA=max(0.0,1.0-u/.4);\nfloat bodyR=R*(.25+.75*min(1.0,u/.5)),bodyA=vParams.w*pow(1.0-u,.8);\nfloat v=clamp((u-.1)/.9,0.0,1.0),ringR=R*(.35+(vShape.x-.35)*v);\nfloat width=R*mix(.06,.015,v),ringA=vShape.x>0.0&&u>=.1?.35*pow(1.0-v,2.0):0.0;",
    "float age=u*.85, p=clamp(age/.12,0.0,1.0);\nfloat bodyR=1.25*R*(.15+.85*(1.0-pow(1.0-p,3.0))),bodyA=age<=.12?1.0:pow(clamp(1.0-(age-.12)/.63,0.0,1.0),.8);\nfloat coreR=.55*1.25*R*(.3+.7*min(1.0,age/.08)),coreA=age<=.12?1.0:clamp(1.0-(age-.12)/.13,0.0,1.0);\nfloat v=clamp((age-.07)/.78,0.0,1.0),ringR=R*mix(.35,1.8,v);\nfloat width=R*mix(.045,.012,v),ringA=age<.07?0.0:.40*pow(1.0-v,2.0);",
  );

export function createImpactEffects({
  scene,
  rigs = new Map(),
  getActiveCamera = () => null,
}) {
  const time = { value: 0 },
    shieldMaterial = new THREE.ShaderMaterial({
      ...common,
      side: THREE.DoubleSide,
      forceSinglePass: true,
      uniforms: {
        uTime: time,
        centerColor: { value: color(0xd5f1ff) },
        bodyColor: { value: color(0x489ef0) },
        edgeColor: { value: color(0x236cc8) },
      },
      vertexShader: shieldVertex,
      fragmentShader: shieldFragment,
    });
  const impactMaterial = new THREE.ShaderMaterial({
    ...common,
    uniforms: {
      uTime: time,
      coreColor: { value: color(0xfffbe7) },
      innerColor: { value: color(0xffd17b) },
      outerColor: { value: color(0xea923e) },
      ringColor: { value: color(0xefb16c) },
    },
    vertexShader: impactVertex,
    fragmentShader: impactFragment,
  });
  const deathMaterial = new THREE.ShaderMaterial({
    ...common,
    uniforms: {
      ...impactMaterial.uniforms,
      uNear: { value: 0.1 },
      uOrthographic: { value: 0 },
    },
    vertexShader: deathVertex,
    fragmentShader: deathFragment,
  });
  const shields = batch(scene, capGeometry(), shieldMaterial, 256),
    impacts = batch(scene, quadGeometry(), impactMaterial, 512),
    deaths = batch(scene, quadGeometry(), deathMaterial, 128);
  const shieldByShip = new Map(),
    v0 = new THREE.Vector3(),
    v1 = new THREE.Vector3(),
    v2 = new THREE.Vector3(),
    inverse = new THREE.Quaternion(),
    orientation = new THREE.Quaternion(),
    axis = new THREE.Vector3(0, 0, 1);
  const deathByShip = new Map(),
    handledDeaths = new WeakSet(),
    visualBox = new THREE.Box3(),
    raySlots = new Map();
  let dropped = 0,
    merged = 0, replaced = 0;
  function forget(slot) {
    const list = shieldByShip.get(slot.ship);
    if (!list) return;
    const i = list.indexOf(slot);
    if (i >= 0) list.splice(i, 1);
    if (!list.length) shieldByShip.delete(slot.ship);
  }
  function localShieldDirection(ship, attack, radius, out) {
    v0.copy(attack.origin).sub(ship.position);
    v1.copy(attack.impact).sub(attack.origin);
    const length = v1.length();
    if (v0.lengthSq() > radius * radius && length > 1e-9) {
      v1.multiplyScalar(1 / length);
      const b = v0.dot(v1),
        disc = b * b - (v0.lengthSq() - radius * radius),
        t = -b - Math.sqrt(Math.max(0, disc));
      if (disc >= 0 && t >= 0 && t <= length)
        out.copy(v0).addScaledVector(v1, t);
      else out.copy(attack.impact).sub(ship.position);
    } else out.copy(attack.impact).sub(ship.position);
    if (out.lengthSq() < 1e-18) out.copy(attack.direction).negate();
    if (out.lengthSq() < 1e-18) return false;
    out.normalize().applyQuaternion(inverse.copy(ship.rotation).invert());
    return true;
  }
  function addShield(ship, attack, profile, broken, now) {
    const radius = ship.colliderProfile?.hitBroadRadius;
    if (
      !Number.isFinite(radius) ||
      radius <= 0 ||
      !(attack.shieldLocal
        ? (v2.copy(attack.shieldLocal), true)
        : localShieldDirection(ship, attack, radius, v2))
    )
      return null;
    let list = shieldByShip.get(ship),
      slot = null;
    if (list && !broken) {
      let best = Math.cos((12 * Math.PI) / 180);
      for (const s of list) {
        const dot = s.local.dot(v2);
        if (!s.rayId && s.d !== -1 && now - s.start <= 0.04 && dot >= best) {
          best = dot;
          slot = s;
        }
      }
    }
    const wasMerged = !!slot;
    const previousAlpha = slot?.b ?? 0, previousAngle = slot?.a ?? 0;
    if (slot) merged++;
    else if (list?.length >= 6) {
      slot = list
        .filter((s) => !s.rayId && s.d !== -1)
        .reduce((a, b) => (!a || b.start < a.start ? b : a), null);
      if (!slot) {
        dropped++;
        return null;
      }
      replaced++;
    } else {
      slot = shields.allocate();
      if (!slot && broken) {
        const index = shields.slots.findIndex((s, i) => i < shields.count && !s.rayId && s.d !== -1);
        if (index >= 0) {
          forget(shields.slots[index]);
          shields.remove(index);
          slot = shields.allocate();
          list = shieldByShip.get(ship);
        }
      }
      if (!slot) {
        dropped++;
        return null;
      }
      if (!list) {
        list = [];
        shieldByShip.set(ship, list);
      }
      list.push(slot);
    }
    slot.rayId = null;
    slot.ship = ship;
    slot.local.copy(v2);
    slot.start = now;
    slot.duration = broken ? 0.5 : profile.duration;
    slot.a = THREE.MathUtils.degToRad(
      Math.min(50, profile.angle * (broken ? 1.2 : 1)),
    );
    slot.b = Math.min(0.5, profile.shieldAlpha * (broken ? 1.15 : 1));
    slot.c = radius;
    slot.d = broken ? -1 : 0;
    if (wasMerged) { slot.a = Math.min(THREE.MathUtils.degToRad(50), Math.max(slot.a, previousAngle) * 1.08); slot.b = Math.min(0.5, Math.max(slot.b, previousAlpha) * 1.12); }
    if (broken) { slot.a = THREE.MathUtils.degToRad(85); slot.b = 0.65; }
    return slot;
  }
  function addImpact(attack, profile, now) {
    const slot = impacts.allocate();
    if (!slot) {
      dropped++;
      return null;
    }
    slot.rayId = null;
    slot.ship = null;
    slot.center.copy(attack.impact);
    slot.start = now;
    slot.duration = profile.impactDuration;
    slot.a = profile.diameter / 2;
    slot.b = profile.impactAlpha;
    slot.c = profile.ring;
    slot.d = 0;
    return slot;
  }
  function addDeath(ship, now) {
    if (handledDeaths.has(ship)) return;
    handledDeaths.add(ship);
    for (const [id, session] of raySlots)
      if (session.ship === ship || session.ownerShipId === ship.id)
        removeRay(id);
    for (let i = shields.count - 1; i >= 0; i--)
      if (shields.slots[i].ship === ship) {
        forget(shields.slots[i]);
        shields.remove(i);
      }
    const radius = ship.colliderProfile?.hitBroadRadius;
    if (!Number.isFinite(radius) || radius <= 0) return;
    let visualRadius = 0;
    const view = rigs.get(ship.id)?.view;
    if (view) {
      view.position.copy(ship.position);
      view.quaternion.copy(ship.rotation);
      view.updateWorldMatrix(true, true);
      visualBox.setFromObject(view);
      if (!visualBox.isEmpty())
        for (const x of [visualBox.min.x, visualBox.max.x])
          for (const y of [visualBox.min.y, visualBox.max.y])
            for (const z of [visualBox.min.z, visualBox.max.z])
              visualRadius = Math.max(
                visualRadius,
                Math.hypot(
                  x - ship.position.x,
                  y - ship.position.y,
                  z - ship.position.z,
                ),
              );
    }
    const slot = deaths.allocate();
    if (!slot) {
      dropped++;
      return;
    }
    slot.ship = ship;
    slot.center.copy(ship.position);
    slot.rotation.copy(ship.rotation);
    slot.start = now;
    slot.duration = 0.85;
    slot.a = Math.max(radius, visualRadius);
    slot.b = 1;
    slot.c = 1.8;
    slot.d = 0;
    slot.hidden = false;
    deathByShip.set(ship, slot);
  }
  function removeRay(id) {
    const session = raySlots.get(id);
    if (!session) return;
    raySlots.delete(id);
    const pool = session.kind === "shield" ? shields : impacts,
      index = pool.slots.indexOf(session.slot);
    if (index < 0 || index >= pool.count) return;
    if (session.kind === "shield") forget(session.slot);
    pool.remove(index);
  }
  function stopRay(id, now) {
    const session = raySlots.get(id);
    if (session && session.fadeStart === null) session.fadeStart = now;
  }
  function updateRay(ship, item, now) {
    const attack = item.attack,
      id = attack.rayActivationId,
      kind =
        item.hpDamage > 0
          ? "impact"
          : item.shieldAbsorbed > 0
            ? "shield"
            : null;
    if (!id || !kind) return;
    let session = raySlots.get(id);
    if (session && (session.ship !== ship || session.kind !== kind)) {
      removeRay(id);
      session = null;
    }
    if (!session) {
      const slot =
        kind === "shield"
          ? addShield(ship, attack, profiles.RAY, item.shieldBroken, now)
          : addImpact(attack, profiles.RAY, now);
      if (!slot) return;
      slot.rayId = id;
      slot.d = 1;
      session = {
        slot,
        kind,
        ship,
        ownerShipId: attack.ownerShipId,
        seen: false,
        fadeStart: null,
        last: now,
        interval: attack.rayInterval ?? 0.2,
      };
      raySlots.set(id, session);
    }
    session.last = now;
    session.fadeStart = null;
    session.interval = attack.rayInterval ?? session.interval;
    const slot = session.slot;
    if (kind === "shield") {
      const radius = ship.colliderProfile.hitBroadRadius;
      if (localShieldDirection(ship, attack, radius, v2)) slot.local.copy(v2);
      slot.a = THREE.MathUtils.degToRad(
        Math.min(50, profiles.RAY.angle * (item.shieldBroken ? 1.2 : 1)),
      );
      slot.baseAlpha = Math.min(
        0.5,
        profiles.RAY.shieldAlpha * (item.shieldBroken ? 1.15 : 1),
      );
    } else {
      slot.ship = ship;
      slot.local
        .copy(attack.impact)
        .sub(ship.position)
        .applyQuaternion(inverse.copy(ship.rotation).invert());
      slot.baseAlpha = profiles.RAY.impactAlpha;
    }
    slot.b = slot.baseAlpha;
    slot.d = 1;
    (kind === "shield" ? shields : impacts).markDirty();
  }
  function consume(event, now) {
    if (!Number.isFinite(now)) return;
    if (event.destroyedThisTick) {
      addDeath(event.ship, now);
      return;
    }
    for (const item of event.attacks) {
      const attack = item.attack,
        key = attack.weaponType?.startsWith("RAY") ? "RAY" : attack.weaponType,
        profile = profiles[key] || profiles.BOLT01;
      if (attack.rayActivationId) {
        if (item.shieldBroken) {
          removeRay(attack.rayActivationId);
          addShield(event.ship, attack, profile, true, now);
          if (item.hpDamage > 0) updateRay(event.ship, item, now);
        } else updateRay(event.ship, item, now);
        continue;
      }
      if (item.shieldAbsorbed > 0)
        addShield(event.ship, attack, profile, item.shieldBroken, now);
      if (item.hpDamage > 0) addImpact(attack, profile, now);
    }
  }
  function prepareBolt(ship, item) {
    const attack = item.attack,
      localImpact = attack.impact
        .clone()
        .sub(ship.position)
        .applyQuaternion(inverse.copy(ship.rotation).invert()),
      radius = ship.colliderProfile?.hitBroadRadius;
    let shieldLocal = null;
    if (
      item.shieldAbsorbed > 0 &&
      Number.isFinite(radius) &&
      localShieldDirection(ship, attack, radius, v2)
    )
      shieldLocal = v2.clone();
    return { ship, item, localImpact, shieldLocal };
  }
  function boltEndpoint(prepared, out) {
    if (prepared.frozenEndpoint) return out.copy(prepared.frozenEndpoint);
    const local = prepared.shieldLocal
      ? v0
          .copy(prepared.shieldLocal)
          .multiplyScalar(prepared.ship.colliderProfile.hitBroadRadius)
      : v0.copy(prepared.localImpact);
    return out
      .copy(local)
      .applyQuaternion(prepared.ship.rotation)
      .add(prepared.ship.position);
  }
  function showBolt(prepared, now) {
    if (!prepared.ship.alive) return false;
    const item = prepared.item,
      attack = {
        ...item.attack,
        impact: prepared.localImpact
          .clone()
          .applyQuaternion(prepared.ship.rotation)
          .add(prepared.ship.position),
        shieldLocal: prepared.shieldLocal,
      };
    consume({ ship: prepared.ship, attacks: [{ ...item, attack }] }, now);
    return true;
  }
  function syncRays(rays, now, forceStop = false) {
    const active = new Map(
      rays.filter((ray) => ray.sessionId).map((ray) => [ray.sessionId, ray]),
    );
    for (const [id, session] of raySlots) {
      const ray = active.get(id);
      if (forceStop) stopRay(id, now);
      else if (ray) {
        session.seen = true;
        if (ray.contactStatus === "miss" || ray.contactStatus === "blocked")
          stopRay(id, now);
      } else if (session.seen || now - session.last > session.interval + 0.15)
        stopRay(id, now);
    }
  }
  function update(now) {
    time.value = now;
    for (const [id, session] of raySlots) {
      if (!session.ship.alive) {
        removeRay(id);
        continue;
      }
      if (session.fadeStart !== null) {
        const fade = Math.max(0, 1 - (now - session.fadeStart) / 0.1);
        if (fade <= 0) {
          removeRay(id);
          continue;
        }
        session.slot.b = session.slot.baseAlpha * fade;
        session.slot.d = fade;
      }
      if (session.kind === "impact") {
        session.slot.center
          .copy(session.slot.local)
          .applyQuaternion(session.ship.rotation)
          .add(session.ship.position);
        impacts.markDirty();
      }
    }
    for (let i = shields.count - 1; i >= 0; i--) {
      const s = shields.slots[i];
      if (!s.rayId && now - s.start >= s.duration) {
        forget(s);
        shields.remove(i);
        continue;
      }
      s.center.copy(s.ship.position);
      v0.copy(s.local).applyQuaternion(s.ship.rotation).normalize();
      orientation.setFromUnitVectors(axis, v0);
      s.rotation.copy(orientation);
    }
    for (let i = impacts.count - 1; i >= 0; i--)
      if (
        !impacts.slots[i].rayId &&
        now - impacts.slots[i].start >= impacts.slots[i].duration
      )
        impacts.remove(i);
    for (let i = deaths.count - 1; i >= 0; i--)
      if (now - deaths.slots[i].start >= deaths.slots[i].duration) {
        deathByShip.delete(deaths.slots[i].ship);
        deaths.remove(i);
      }
    const camera = getActiveCamera();
    if (camera) {
      deathMaterial.uniforms.uNear.value = camera.near;
      deathMaterial.uniforms.uOrthographic.value = camera.isOrthographicCamera
        ? 1
        : 0;
    }
    if (shields.count) shields.markDirty();
    shields.upload();
    impacts.upload();
    deaths.upload();
  }
  function syncShipView(ship, view, missedFrameBefore = null) {
    const death = deathByShip.get(ship);
    if (
      death &&
      missedFrameBefore !== null &&
      death.start < missedFrameBefore - 1e-9
    )
      death.hidden = true;
    if (ship.alive) {
      view.position.copy(ship.position);
      view.quaternion.copy(ship.rotation);
      view.visible = true;
    } else if (death && !death.hidden && time.value - death.start < 0.12) {
      view.position.copy(death.center);
      view.quaternion.copy(death.rotation);
      view.visible = true;
    } else view.visible = false;
  }
  shields.upload();
  impacts.upload();
  deaths.upload();
  return {
    consume,
    prepareBolt,
    boltEndpoint,
    showBolt,
    syncRays,
    stopRay,
    update,
    syncShipView,
    deathFinished: (ship) => handledDeaths.has(ship) && !deathByShip.has(ship),
    now: () => time.value,
    stats: () => ({
      shields: shields.count,
      impacts: impacts.count,
      deaths: deaths.count,
      rays: raySlots.size,
      dropped,
      merged,
      replaced,
      expansions: { shields: shields.expansions, impacts: impacts.expansions, deaths: deaths.expansions },
      peakActive: { shields: shields.peakActive, impacts: impacts.peakActive, deaths: deaths.peakActive },
    }),
    dispose() {
      raySlots.clear();
      shieldByShip.clear();
      deathByShip.clear();
      shields.dispose();
      impacts.dispose();
      deaths.dispose();
    },
  };
}
