import * as THREE from "three";
import { createImpactEffects } from "./impact-effects.js";
import { muzzlePoseFromData } from "./simulation.js";

export function createEffects({
  state,
  scene,
  rigs,
  CONFIG,
  getActiveCamera,
  getViewportHeight = () => 1,
  audio = null,
}) {
  const impactEffects = createImpactEffects({ scene, rigs, getActiveCamera });
  let visualOffset = 0;
  const reservations = new Map(),
    seenBoltIds = new Set();
  const onRayVisualStop = (id) =>
    impactEffects.stopRay(id, state.time + visualOffset);
  state.onRayVisualStop = onRayVisualStop;
  const onCombatVisual = (event) => {
    try {
      audio?.combat(event);
    } catch (error) {
      console.warn("음향 이벤트 오류", error);
    }
    const now = state.time + visualOffset;
    let requestsById = null;
    const requestFor = (attack) =>
      attack.fxRequest ??
      (requestsById ??= new Map(
        (state.fxRequests ?? []).map((r) => [r.id, r]),
      )).get(attack.id);
    if (event.destroyedThisTick) {
      state.rayEffects = state.rayEffects.filter(
        (ray) => !ray.id.startsWith(event.ship.id + ":"),
      );
      for (const r of reservations.values())
        if (r.prepared.ship === event.ship && !r.prepared.frozenEndpoint)
          r.prepared.frozenEndpoint = impactEffects.boltEndpoint(r.prepared, new THREE.Vector3());
      for (const b of activeBolts)
        if (b.prepared?.ship === event.ship) {
          b.prepared.frozenEndpoint ??= impactEffects.boltEndpoint(b.prepared, new THREE.Vector3());
          b.impact.copy(b.prepared.frozenEndpoint);
        }
      impactEffects.consume(event, now);
    }
    for (const item of event.attacks) {
      const attack = item.attack;
      if (attack.rayActivationId) {
        if (!event.destroyedThisTick) impactEffects.consume({ ship: event.ship, attacks: [item] }, now);
        continue;
      }
      const spec = boltSpecs[attack.weaponType],
        request = requestFor(attack);
      if (!spec || !request) {
        if (!event.destroyedThisTick) impactEffects.consume({ ship: event.ship, attacks: [item] }, now);
        continue;
      }
      if (seenBoltIds.has(attack.id)) continue;
      if (seenBoltIds.size >= FX_MAX)
        seenBoltIds.delete(seenBoltIds.values().next().value);
      seenBoltIds.add(attack.id);
      const prepared = impactEffects.prepareBolt(event.ship, item),
        endpoint = impactEffects.boltEndpoint(prepared, request.impact.clone());
      if (event.destroyedThisTick) prepared.frozenEndpoint = endpoint.clone();
      request.impact.copy(endpoint);
      request.visualTime = now;
      request.flightDuration = request.origin.distanceTo(endpoint) / spec.speed;
      request.arrivalTime = now + request.flightDuration;
      request.prepared = prepared;
      if (reservations.size >= FX_MAX) { fxStats.reservationDropped++; continue; }
      reservations.set(attack.id, { prepared, arrival: request.arrivalTime });
    }
  };
  state.onCombatVisual = onCombatVisual;
  function lineBatch(material, alpha = false) {
    const geometry = new THREE.BufferGeometry();
    const line = new THREE.LineSegments(geometry, material);
    line.frustumCulled = false;
    scene.add(line);
    let capacity = 0,
      count = 0,
      positions,
      alphas;
    function grow(required) {
      if (required <= capacity) return;
      let next = Math.max(64, capacity * 2);
      while (next < required) next *= 2;
      const p = new Float32Array(next * 6);
      if (positions) p.set(positions);
      positions = p;
      geometry.setAttribute(
        "position",
        new THREE.BufferAttribute(positions, 3).setUsage(
          THREE.DynamicDrawUsage,
        ),
      );
      if (alpha) {
        const a = new Float32Array(next * 2);
        if (alphas) a.set(alphas);
        alphas = a;
        geometry.setAttribute(
          "trailAlpha",
          new THREE.BufferAttribute(alphas, 1).setUsage(THREE.DynamicDrawUsage),
        );
      }
      capacity = next;
    }
    return {
      begin() {
        count = 0;
      },
      add(a, ai, b, bi, aa = 1, ab = 1) {
        grow(count + 1);
        const offset = count * 6;
        positions[offset] = a[ai];
        positions[offset + 1] = a[ai + 1];
        positions[offset + 2] = a[ai + 2];
        positions[offset + 3] = b[bi];
        positions[offset + 4] = b[bi + 1];
        positions[offset + 5] = b[bi + 2];
        if (alpha) {
          alphas[count * 2] = aa;
          alphas[count * 2 + 1] = ab;
        }
        count++;
      },
      addVectors(a, b) {
        grow(count + 1);
        const offset = count * 6;
        positions[offset] = a.x;
        positions[offset + 1] = a.y;
        positions[offset + 2] = a.z;
        positions[offset + 3] = b.x;
        positions[offset + 4] = b.y;
        positions[offset + 5] = b.z;
        count++;
      },
      end() {
        geometry.setDrawRange(0, count * 2);
        if (count) {
          geometry.attributes.position.needsUpdate = true;
          if (alpha) geometry.attributes.trailAlpha.needsUpdate = true;
        }
      },
      dispose() {
        scene.remove(line);
        geometry.dispose();
      },
    };
  }
  // Visual-only effects. Combat remains authoritative in simulation.js.
  const boltSpecs = {
    BOLT01: { width: 0.045, length: 0.80, minPixels: 1.5, speed: 80 },
    BOLT02: { width: 0.060, length: 1.10, minPixels: 1.8, speed: 80 },
    BOLT03: { width: 0.080, length: 1.40, minPixels: 2.2, speed: 80 },
    BOLT04: { width: 0.110, length: 1.80, minPixels: 2.8, speed: 80 },
  };
  const fxStats = {
    requested: 0,
    accepted: 0,
    rendered: 0,
    expiredBeforeRender: 0,
    restoredBeforeRender: 0,
    reservationDropped: 0,
    poolExpansions: 0,
    chargeDroppedCapacity: 0,
    chargePeakActive: 0,
    droppedCapacity: 0,
    invalid: 0,
    peakActive: 0,
  };
  const activeBolts = [],
    engineEffects = new Map(),
    engineTemplates = new Map(),
    FX_MAX = 4096;
  const boltPlane = new THREE.PlaneGeometry(1, 1);
  function boltShader(color) {
    return new THREE.ShaderMaterial({
      transparent: true,
      depthWrite: false,
      blending: THREE.AdditiveBlending,
      uniforms: { rim: { value: new THREE.Color(color) } },
      vertexShader:
        "varying vec2 vUv; void main(){vUv=uv; gl_Position=projectionMatrix*modelViewMatrix*instanceMatrix*vec4(position,1.0);}",
      fragmentShader: `varying vec2 vUv; uniform vec3 rim;
        void main(){
          float forward=clamp(vUv.y,0.0,1.0);
          float taper=mix(0.16,1.0,smoothstep(0.0,0.75,forward));
          float x=abs(vUv.x*2.0-1.0)/taper;
          float edge=1.0-smoothstep(0.72,1.0,x);
          float ends=smoothstep(0.0,0.12,forward)*(1.0-smoothstep(0.90,1.0,forward));
          float alpha=edge*ends*mix(0.30,1.0,smoothstep(0.0,0.8,forward));
          vec3 c=mix(vec3(1.0),rim,smoothstep(0.10,0.85,x));
          c*=mix(0.65,1.0,smoothstep(0.0,0.75,forward));
          gl_FragColor=vec4(c,alpha);
          #include <tonemapping_fragment>
          #include <colorspace_fragment>
        }`,
    });
  }
  const fxMatrix = new THREE.Matrix4(),
    fxBasis = new THREE.Matrix4(),
    fxQuat = new THREE.Quaternion(),
    fxScale = new THREE.Vector3(),
    fxPos = new THREE.Vector3(),
    fxInstancePos = new THREE.Vector3(),
    fxDir = new THREE.Vector3(),
    fxRight = new THREE.Vector3(),
    fxNormal = new THREE.Vector3(),
    fxCamera = new THREE.Vector3(),
    fxCameraForward = new THREE.Vector3(),
    fxY = new THREE.Vector3(0, 1, 0),
    fxZ = new THREE.Vector3(0, 0, 1),
    fxNodeQ = new THREE.Quaternion();
  function makeBatch(geometry, material, initial = 32) {
    const batch = { geometry, material, capacity: 0, mesh: null, count: 0 };
    batch.ensure = (n) => {
      if (n <= batch.capacity) return true;
      let cap = Math.max(initial, batch.capacity || 0);
      while (cap < n && cap < FX_MAX) cap = Math.min(FX_MAX, cap * 2);
      if (cap < n) return false;
      const next = new THREE.InstancedMesh(geometry, material, cap);
      next.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
      next.frustumCulled = false;
      next.count = 0;
      if (batch.mesh) {
        const savedMatrix = new THREE.Matrix4();
        for (let i = 0; i < batch.count; i++) {
          batch.mesh.getMatrixAt(i, savedMatrix);
          next.setMatrixAt(i, savedMatrix);
        }
        scene.remove(batch.mesh);
        batch.mesh.dispose();
      }
      scene.add(next);
      batch.mesh = next;
      if (batch.capacity) fxStats.poolExpansions++;
      batch.capacity = cap;
      return true;
    };
    batch.begin = () => {
      batch.count = 0;
    };
    batch.add = (matrix) => {
      if (!batch.ensure(batch.count + 1)) return false;
      batch.mesh.setMatrixAt(batch.count++, matrix);
      return true;
    };
    batch.end = () => {
      if (batch.mesh) {
        batch.mesh.count = batch.count;
        batch.mesh.instanceMatrix.needsUpdate = true;
      }
    };
    return batch;
  }
  const boltBatches = {
    ALLY: makeBatch(boltPlane, boltShader(0x55b9ff)),
    ENEMY: makeBatch(boltPlane, boltShader(0xff6262)),
  };
  const rayMaterial = new THREE.ShaderMaterial({
    transparent: true, depthWrite: false, blending: THREE.AdditiveBlending,
    uniforms: { rim: { value: new THREE.Color(0xffd87a) } },
    vertexShader: `varying vec2 vUv;void main(){vUv=uv;gl_Position=projectionMatrix*modelViewMatrix*instanceMatrix*vec4(position,1.0);}`,
    fragmentShader: `varying vec2 vUv;uniform vec3 rim;void main(){float x=abs(vUv.x*2.0-1.0);float a=1.0-smoothstep(.72,1.0,x);vec3 c=mix(vec3(1.0),rim,smoothstep(.3,.85,x));gl_FragColor=vec4(c,a);
      #include <tonemapping_fragment>
      #include <colorspace_fragment>
    }`,
  });
  const rays = makeBatch(boltPlane, rayMaterial);
  let chargeCapacity = 128;
  let chargeTiming = new THREE.InstancedBufferAttribute(new Float32Array(chargeCapacity * 3), 3);
  chargeTiming.setUsage(THREE.DynamicDrawUsage);
  boltPlane.setAttribute("iChargeTiming", chargeTiming);
  const chargeMaterial = new THREE.ShaderMaterial({
    transparent: true, depthWrite: false, blending: THREE.AdditiveBlending,
    uniforms: { uTime: { value: 0 }, rim: { value: new THREE.Color(0xffd87a) } },
    vertexShader: `attribute vec3 iChargeTiming;uniform float uTime;varying vec2 vUv;varying float vAlpha;
      void main(){vUv=uv;float u=clamp((uTime-iChargeTiming.x)/iChargeTiming.y,0.0,1.0);float a=u*1.5707963;float c=cos(a),s=sin(a);vec2 p=mat2(c,-s,s,c)*position.xy*mix(.08,.45,u);vAlpha=.95*u*(iChargeTiming.z<0.0?1.0:clamp(1.0-(uTime-iChargeTiming.z)/.08,0.0,1.0));gl_Position=projectionMatrix*modelViewMatrix*instanceMatrix*vec4(p,0.0,1.0);}`,
    fragmentShader: `varying vec2 vUv;varying float vAlpha;uniform vec3 rim;void main(){vec2 p=abs(vUv*2.0-1.0);float h=(1.0-smoothstep(.06,.20,p.y))*(1.0-smoothstep(.60,1.0,p.x));float v=(1.0-smoothstep(.06,.20,p.x))*(1.0-smoothstep(.60,1.0,p.y));float center=1.0-smoothstep(.03,.38,length(p));float a=clamp(max(max(h,v),center),0.0,1.0)*vAlpha;vec3 c=mix(rim,vec3(1.0),center);gl_FragColor=vec4(c,a);
      #include <tonemapping_fragment>
      #include <colorspace_fragment>
    }`,
  });
  let chargeMesh = new THREE.InstancedMesh(boltPlane, chargeMaterial, chargeCapacity);
  chargeMesh.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
  chargeMesh.frustumCulled = false;
  chargeMesh.count = 0;
  scene.add(chargeMesh);
  const chargeSlots = [], chargeIndices = new Map();
  const chargePose = { position: new THREE.Vector3(), direction: new THREE.Vector3() };
  const getVfxStats = () => ({ ...fxStats, chargeActive: chargeSlots.length, chargeCapacity, impact: impactEffects.stats() });
  state.vfxStats = getVfxStats;
  let chargeFrame = 0;
  let boltProjectionY = NaN, boltViewportHeight = NaN, boltWidthFactor = 0;
  const ringGeometry = new THREE.RingGeometry(0.037, 0.052, 16),
    ringMaterial = new THREE.MeshBasicMaterial({
      color: 0x68cfff,
      transparent: true,
      opacity: 0.65,
      side: THREE.DoubleSide,
      depthWrite: false,
      blending: THREE.AdditiveBlending,
    });
  const flameGeometry = new THREE.ConeGeometry(0.04, 1, 12, 1, false),
    flameMaterial = new THREE.ShaderMaterial({
      transparent: true,
      depthWrite: false,
      blending: THREE.AdditiveBlending,
      side: THREE.DoubleSide,
      uniforms: { flameColor: { value: new THREE.Color(0x78cfff) } },
      vertexShader:
        "varying float vHeight; void main(){vHeight=position.y+0.5;gl_Position=projectionMatrix*modelViewMatrix*instanceMatrix*vec4(position,1.0);}",
      fragmentShader:
        "uniform vec3 flameColor;varying float vHeight;void main(){gl_FragColor=vec4(flameColor,0.55*(1.0-smoothstep(0.35,1.0,vHeight)));}",
    });
  const ringBatch = makeBatch(ringGeometry, ringMaterial),
    flameBatch = makeBatch(flameGeometry, flameMaterial),
    trailMaterial = new THREE.ShaderMaterial({
      transparent: true,
      depthWrite: false,
      uniforms: { trailColor: { value: new THREE.Color(0x4caad1) } },
      vertexShader:
        "attribute float trailAlpha; varying float vTrailAlpha; void main(){vTrailAlpha=trailAlpha;gl_Position=projectionMatrix*modelViewMatrix*vec4(position,1.0);}",
      fragmentShader:
        "uniform vec3 trailColor; varying float vTrailAlpha; void main(){gl_FragColor=vec4(trailColor,vTrailAlpha*0.42);}",
    });
  const trails = lineBatch(trailMaterial, true);
  function engineStage(previous, r) {
    if (!Number.isFinite(r) || r <= 0.02) return 0;
    if (previous === 3 && r >= 0.62) return 3;
    if (previous >= 2 && r >= 0.29) return r > 0.7 ? 3 : 2;
    return r > 0.7 ? 3 : r > 0.37 ? 2 : 1;
  }
  function createEngineEffect(node, ship, rig) {
    const view = rig.view;
    const positions = new Float32Array(64 * 3),
      alphas = new Float32Array(64);
    const templateKey = rig.shipType + ":" + rig.assetHash + ":" + node.name;
    let template = engineTemplates.get(templateKey);
    if (!template) {
      view.updateWorldMatrix(true, true);
      const localPos = view.worldToLocal(
          node.getWorldPosition(new THREE.Vector3()),
        ),
        rootQ = view.getWorldQuaternion(new THREE.Quaternion()).invert(),
        localQ = rootQ.multiply(
          node.getWorldQuaternion(new THREE.Quaternion()),
        );
      template = { localPos, localQ };
      engineTemplates.set(templateKey, template);
    }
    return {
      node,
      ship,
      localPos: template.localPos,
      localQ: template.localQ,
      stage: 0,
      level: 0,
      ringWeights: [0, 0, 0],
      points: [],
      pointPool: [],
      tip: new THREE.Vector3(),
      positions,
      alphas,
      lastSample: -Infinity,
      alive: true,
    };
  }
  let lastEngineSample = null;
  function sampleEngineEffects() {
    const now = state.time,
      delta =
        lastEngineSample === null
          ? CONFIG.dt
          : Math.max(0, now - lastEngineSample);
    lastEngineSample = now;
    const seen = new Set();
    for (const fleet of state.fleets)
      for (const ship of fleet.ships) {
        const rig = rigs.get(ship.id);
        if (!rig || !ship.alive || ship.fieldActive === false) continue;
        for (const node of rig.engines) {
          const key = ship.id + ":" + node.name;
          seen.add(key);
          let e = engineEffects.get(key);
          if (!e) {
            e = createEngineEffect(node, ship, rig);
            engineEffects.set(key, e);
          }
          e.node = node;
          e.alive = ship.alive;
          const speed = ship.forwardSpeed;
          const r =
            ship.alive && Number.isFinite(speed) && speed > 0
              ? Math.min(1, Math.max(0, ship.propulsionForward ?? 0) / speed)
              : 0;
          e.stage = engineStage(e.stage, r);
          e.level += (r - e.level) * Math.min(1, delta * 8);
          if (node === rig.engines[0])
            try {
              audio?.engine(ship, rig.engines.length, e.stage, e.level, now);
            } catch (error) {
              console.warn("엔진 음향 오류", error);
            }
          for (let j = 0; j < 3; j++)
            e.ringWeights[j] +=
              ((j < e.stage ? 1 : 0) - e.ringWeights[j]) *
              Math.min(1, delta * 12);
          fxPos
            .copy(e.localPos)
            .applyQuaternion(ship.rotation)
            .add(ship.position);
          fxNodeQ.copy(ship.rotation).multiply(e.localQ);
          fxDir.copy(fxZ).applyQuaternion(fxNodeQ).normalize();
          fxPos.addScaledVector(
            fxDir,
            (0.12 + e.level * 0.21) * (ship.visualScale ?? 1),
          );
          e.tip.copy(fxPos);
          let last = e.points[e.points.length - 1];
          if (last && last.p.distanceToSquared(fxPos) > 16) {
            e.pointPool.push(...e.points);
            e.points.length = 0;
            last = null;
          }
          if (
            e.stage >= 2 &&
            (!last ||
              last.p.distanceToSquared(fxPos) > 0.0025 ||
              now - e.lastSample >= 0.12)
          ) {
            const point = e.pointPool.pop() ?? {
              p: new THREE.Vector3(),
              time: 0,
            };
            point.p.copy(fxPos);
            point.time = now;
            e.points.push(point);
            e.lastSample = now;
          }
          const life = e.stage === 3 ? 1.3 : 0.65;
          while (
            e.points.length &&
            (now - e.points[0].time > life || e.points.length > 63)
          )
            e.pointPool.push(e.points.shift());
          if (e.stage >= 2) {
            let length = 0,
              cut = 0;
            const maxLength = e.stage === 3 ? 3.3 : 1.65;
            for (let j = e.points.length - 1; j > 0; j--) {
              length += e.points[j].p.distanceTo(e.points[j - 1].p);
              if (length > maxLength) {
                cut = j;
                break;
              }
            }
            if (cut) e.pointPool.push(...e.points.splice(0, cut));
          }
        }
      }
    for (const [key, e] of engineEffects) {
      if (e.ship.fieldActive === false) {
        e.pointPool.push(...e.points);
        e.points.length = 0;
        e.stage = 0;
        e.level = 0;
        e.ringWeights.fill(0);
      }
      if (!seen.has(key)) {
        e.alive = false;
        e.stage = 0;
        while (e.points.length && now - e.points[0].time > 0.65)
          e.pointPool.push(e.points.shift());
      }
      if (!e.alive && !e.points.length) {
        engineEffects.delete(key);
        continue;
      }
      const arr = e.positions,
        life = e.stage === 3 ? 1.3 : 0.65,
        hasTip = e.alive && e.stage >= 2 && e.points.length > 0,
        count = e.points.length + (hasTip ? 1 : 0);
      for (let i = 0; i < e.points.length; i++) {
        const point = e.points[i];
        point.p.toArray(arr, i * 3);
        const along = i / Math.max(1, count - 1),
          age = Math.max(0, now - point.time);
        e.alphas[i] = along * Math.max(0, 1 - age / life);
      }
      if (hasTip) {
        e.tip.toArray(arr, e.points.length * 3);
        e.alphas[e.points.length] = 1;
      }
      e.count = count;
    }
  }
  function updateVisualEffects(elapsed = 0) {
    const active = impactEffects.stats();
    if (
      state.phase !== "RUNNING" &&
      (active.shields ||
        active.impacts ||
        active.deaths ||
        active.rays ||
        activeBolts.length ||
        reservations.size ||
        state.fxRequests?.length)
    )
      visualOffset += Math.max(0, elapsed);
    const visualNow = state.time + visualOffset;
    if (state.phase !== "RUNNING") state.rayEffects = [];
    const restoreBolt = (bolt) => {
      if (visualNow < bolt.arrivalTime || bolt.renderedOnce || bolt.restored) return;
      fxStats.expiredBeforeRender++;
      if (visualNow - bolt.arrivalTime >= 0.32) return;
      bolt.visualTime = visualNow;
      bolt.flightDuration = 0.03;
      bolt.arrivalTime = visualNow + 0.03;
      bolt.restored = true;
      const reservation = reservations.get(bolt.id);
      if (reservation) reservation.arrival = bolt.arrivalTime;
      fxStats.restoredBeforeRender++;
    };
    for (const bolt of activeBolts) restoreBolt(bolt);
    for (const req of state.fxRequests ?? []) {
      if (!Number.isFinite(req.arrivalTime) && boltSpecs[req.type] && req.origin && req.impact) {
        req.visualTime ??= req.tickTime + visualOffset;
        req.flightDuration ??= req.origin.distanceTo(req.impact) / boltSpecs[req.type].speed;
        req.arrivalTime = req.visualTime + req.flightDuration;
      }
      if (Number.isFinite(req.arrivalTime)) restoreBolt(req);
    }
    for (const [id, r] of reservations)
      if (visualNow >= r.arrival) {
        reservations.delete(id);
        if (visualNow - r.arrival < 0.32) {
          if (impactEffects.showBolt(r.prepared, visualNow)) {
            try {
              audio?.impact(r.prepared.item, impactEffects.boltEndpoint(r.prepared, fxPos));
            } catch (error) {
              console.warn("피격 음향 오류", error);
            }
          } else fxStats.reservationDropped++;
        } else fxStats.reservationDropped++;
      }
    impactEffects.syncRays(
      state.phase === "RUNNING" ? state.rayEffects : [],
      visualNow,
      state.phase !== "RUNNING",
    );
    impactEffects.update(visualNow);
    const queue = state.fxRequests || [];
    for (const req of queue) {
      if (req.cancelVisual) continue;
      fxStats.requested++;
      const spec = boltSpecs[req.type],
        valid =
          spec &&
          (req.team === "ALLY" || req.team === "ENEMY") &&
          req.origin.toArray().every(Number.isFinite) &&
          req.impact.toArray().every(Number.isFinite) &&
          Number.isFinite(spec.speed) &&
          spec.speed > 0;
      if (!valid) {
        fxStats.invalid++;
        continue;
      }
      const visualTime = req.visualTime ?? req.tickTime + visualOffset,
        flightDuration =
          req.flightDuration ?? req.origin.distanceTo(req.impact) / spec.speed,
        arrivalTime = req.arrivalTime ?? visualTime + flightDuration;
      if (visualNow >= arrivalTime) {
        continue;
      }
      if (activeBolts.length >= FX_MAX) {
        fxStats.droppedCapacity++;
        if (reservations.delete(req.id)) fxStats.reservationDropped++;
        continue;
      }
      activeBolts.push({
        ...req,
        spec,
        visualTime,
        flightDuration,
        arrivalTime,
        prepared: req.prepared ?? reservations.get(req.id)?.prepared,
      });
      fxStats.accepted++;
    }
    queue.length = 0;
    fxStats.peakActive = Math.max(fxStats.peakActive, activeBolts.length);
    for (const b of Object.values(boltBatches)) b.begin();
    const boltCamera = getActiveCamera(), viewportHeight = Math.max(1, getViewportHeight());
    const projectionY = boltCamera.projectionMatrix.elements[5];
    if (projectionY !== boltProjectionY || viewportHeight !== boltViewportHeight) {
      boltProjectionY = projectionY;
      boltViewportHeight = viewportHeight;
      boltWidthFactor = 2 / (Math.abs(projectionY) * viewportHeight);
    }
    boltCamera.getWorldPosition(fxCamera);
    boltCamera.getWorldDirection(fxCameraForward);
    for (let i = activeBolts.length - 1; i >= 0; i--) {
      const a = activeBolts[i],
        u = Math.max(0, (visualNow - a.visualTime) / a.flightDuration);
      if (a.prepared?.ship.alive)
        impactEffects.boltEndpoint(a.prepared, a.impact);
      if (u >= 1) {
        activeBolts[i] = activeBolts[activeBolts.length - 1];
        activeBolts.pop();
        continue;
      }
      fxDir.subVectors(a.impact, a.origin);
      const distance = fxDir.length();
      if (distance < 1e-9) continue;
      fxDir.multiplyScalar(1 / distance);
      const front = a.restored ? Math.max(Math.min(distance, a.spec.length) * 0.25, distance - a.spec.length * (1 - u)) : u * distance,
        back = Math.max(0, front - a.spec.length),
        len = front - back;
      if (len <= 1e-7) continue;
      fxPos.copy(a.origin).addScaledVector(fxDir, (front + back) * 0.5);
      fxNormal.subVectors(fxCamera, fxPos).normalize();
      fxRight.crossVectors(fxDir, fxNormal);
      if (fxRight.lengthSq() < 1e-8)
        fxRight.set(1, 0, 0).applyQuaternion(boltCamera.quaternion);
      fxRight.normalize();
      fxNormal.crossVectors(fxRight, fxDir).normalize();
      fxBasis.makeBasis(fxRight, fxDir, fxNormal);
      fxQuat.setFromRotationMatrix(fxBasis);
      const depth = boltCamera.isOrthographicCamera ? 1 : Math.max(0, fxNormal.subVectors(fxPos, fxCamera).dot(fxCameraForward));
      const width = THREE.MathUtils.clamp(boltWidthFactor * depth * a.spec.minPixels, a.spec.width, a.spec.width * 4);
      fxScale.set(width, len, 1);
      fxMatrix.compose(fxPos, fxQuat, fxScale);
      if (boltBatches[a.team].add(fxMatrix)) { fxStats.rendered++; a.renderedOnce = true; }
      else fxStats.droppedCapacity++;
    }
    for (const b of Object.values(boltBatches)) b.end();
    chargeMaterial.uniforms.uTime.value = visualNow;
    chargeFrame++;
    if (state.phase === "RUNNING") for (const prep of state.rayPreparations ?? []) {
      if (prep.cancelled || !prep.ship.alive || prep.ship.fieldActive === false || prep.ship.jumpState === "CHARGING") continue;
      prep.chargeFrame = chargeFrame;
      if (!chargeIndices.has(prep) && chargeSlots.length >= chargeCapacity && chargeCapacity < FX_MAX) {
        const nextCapacity = Math.min(FX_MAX, chargeCapacity * 2);
        const nextTiming = new THREE.InstancedBufferAttribute(new Float32Array(nextCapacity * 3), 3);
        nextTiming.array.set(chargeTiming.array);
        nextTiming.setUsage(THREE.DynamicDrawUsage);
        boltPlane.dispose();
        chargeTiming = nextTiming;
        boltPlane.setAttribute("iChargeTiming", chargeTiming);
        const nextMesh = new THREE.InstancedMesh(boltPlane, chargeMaterial, nextCapacity);
        nextMesh.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
        nextMesh.frustumCulled = false;
        nextMesh.count = chargeMesh.count;
        for (let i = 0; i < chargeMesh.count; i++) { chargeMesh.getMatrixAt(i, fxMatrix); nextMesh.setMatrixAt(i, fxMatrix); }
        scene.remove(chargeMesh);
        chargeMesh.dispose();
        chargeMesh = nextMesh;
        scene.add(chargeMesh);
        chargeCapacity = nextCapacity;
        fxStats.poolExpansions++;
      }
      if (!chargeIndices.has(prep) && chargeSlots.length < chargeCapacity) {
        chargeIndices.set(prep, chargeSlots.length);
        chargeSlots.push(prep);
        fxStats.chargePeakActive = Math.max(fxStats.chargePeakActive, chargeSlots.length);
      } else if (!chargeIndices.has(prep) && !prep.chargeCapacityDropped) {
        prep.chargeCapacityDropped = true;
        fxStats.chargeDroppedCapacity++;
      }
    }
    for (let i = chargeSlots.length - 1; i >= 0; i--) {
      const prep = chargeSlots[i];
      if (prep.chargeFrame === chargeFrame) continue;
      chargeIndices.delete(prep);
      const last = chargeSlots.pop();
      if (i < chargeSlots.length) { chargeSlots[i] = last; chargeIndices.set(last, i); }
    }
    for (let chargeCount = 0; chargeCount < chargeSlots.length; chargeCount++) {
      const prep = chargeSlots[chargeCount];
      const pose = muzzlePoseFromData(prep.weapon.muzzleChains[prep.muzzleIndex], prep.weapon, prep.ship.position, prep.ship.rotation, prep.weapon.combatState.yaw, prep.weapon.combatState.pitch, chargePose);
      boltCamera.getWorldQuaternion(fxQuat);
      fxScale.set(1, 1, 1);
      fxMatrix.compose(pose.position, fxQuat, fxScale);
      chargeMesh.setMatrixAt(chargeCount, fxMatrix);
      chargeTiming.setXYZ(chargeCount, prep.startTime + visualOffset, prep.duration, prep.firedAt == null ? -1 : prep.firedAt + visualOffset);
    }
    chargeMesh.count = chargeSlots.length;
    if (chargeSlots.length) { chargeMesh.instanceMatrix.needsUpdate = true; chargeTiming.needsUpdate = true; }
    ringBatch.begin();
    flameBatch.begin();
    trails.begin();
    for (const e of engineEffects.values()) {
      if (e.ship.fieldActive === false) continue;
      if (!e.alive) {
        for (let i = 1; i < (e.count ?? 0); i++)
          trails.add(
            e.positions,
            (i - 1) * 3,
            e.positions,
            i * 3,
            e.alphas[i - 1],
            e.alphas[i],
          );
        continue;
      }
      fxPos
        .copy(e.localPos)
        .applyQuaternion(e.ship.rotation)
        .add(e.ship.position);
      fxNodeQ.copy(e.ship.rotation).multiply(e.localQ);
      fxDir.copy(fxZ).applyQuaternion(fxNodeQ).normalize();
      const scale = e.ship.visualScale ?? 1,
        length = (0.12 + e.level * 0.21) * scale;
      if (e.stage >= 2 && e.points.length) {
        e.tip.copy(fxPos).addScaledVector(fxDir, length);
        e.tip.toArray(e.positions, e.points.length * 3);
      }
      for (let i = 1; i < (e.count ?? 0); i++)
        trails.add(
          e.positions,
          (i - 1) * 3,
          e.positions,
          i * 3,
          e.alphas[i - 1],
          e.alphas[i],
        );
      fxQuat.setFromUnitVectors(fxY, fxDir);
      fxScale.set(scale, length, scale);
      fxMatrix.compose(
        fxInstancePos.copy(fxPos).addScaledVector(fxDir, length * 0.5),
        fxQuat,
        fxScale,
      );
      flameBatch.add(fxMatrix);
      for (let i = 0; i < 3; i++) {
        const w = e.ringWeights[i];
        if (w < 0.01) continue;
        fxMatrix.compose(
          fxInstancePos
            .copy(fxPos)
            .addScaledVector(fxDir, (0.06 + i * 0.065) * scale),
          fxNodeQ,
          fxScale.setScalar(Math.max(0.01, w) * scale),
        );
        ringBatch.add(fxMatrix);
      }
    }
    trails.end();
    ringBatch.end();
    flameBatch.end();
  }
  window.addEventListener(
    "pagehide",
    (event) => {
      if (event.persisted) return;
      if (state.onCombatVisual === onCombatVisual) state.onCombatVisual = null;
      if (state.onRayVisualStop === onRayVisualStop)
        state.onRayVisualStop = null;
      if (state.vfxStats === getVfxStats) state.vfxStats = null;
      reservations.clear();
      seenBoltIds.clear();
      impactEffects.dispose();
      const materials = new Set();
      for (const batch of [
        ...Object.values(boltBatches),
        rays,
        ringBatch,
        flameBatch,
      ]) {
        if (batch.mesh) {
          scene.remove(batch.mesh);
          batch.mesh.dispose();
        }
        materials.add(batch.material);
      }
      for (const material of materials) material.dispose();
      scene.remove(chargeMesh);
      chargeSlots.length = 0;
      chargeIndices.clear();
      chargeMesh.dispose();
      chargeMaterial.dispose();
      boltPlane.dispose();
      ringGeometry.dispose();
      flameGeometry.dispose();
      trailMaterial.dispose();
      trails.dispose();
      engineEffects.clear();
      engineTemplates.clear();
    },
    { once: false },
  );

  function updateRays() {
    rays.begin();
    const camera = getActiveCamera();
    camera.getWorldPosition(fxCamera);
    camera.getWorldDirection(fxCameraForward);
    for (const ray of state.rayEffects) {
      fxDir.subVectors(ray.position, ray.origin);
      const length = fxDir.length();
      if (length < 1e-7) continue;
      fxDir.multiplyScalar(1 / length);
      fxPos.copy(ray.origin).addScaledVector(fxDir, length * 0.5);
      fxNormal.subVectors(fxCamera, fxPos).normalize();
      fxRight.crossVectors(fxDir, fxNormal);
      if (fxRight.lengthSq() < 1e-8) {
        fxRight.set(1, 0, 0).applyQuaternion(camera.quaternion);
        fxRight.addScaledVector(fxDir, -fxRight.dot(fxDir));
        if (fxRight.lengthSq() < 1e-8) fxRight.set(0, 1, 0).cross(fxDir);
      }
      fxRight.normalize();
      fxNormal.crossVectors(fxRight, fxDir).normalize();
      fxBasis.makeBasis(fxRight, fxDir, fxNormal);
      fxQuat.setFromRotationMatrix(fxBasis);
      const depth = camera.isOrthographicCamera ? 1 : Math.max(0, fxNormal.subVectors(fxPos, fxCamera).dot(fxCameraForward));
      const width = THREE.MathUtils.clamp(boltWidthFactor * depth * 2.5, 0.12, 0.48);
      fxScale.set(width, length, 1);
      fxMatrix.compose(fxPos, fxQuat, fxScale);
      rays.add(fxMatrix);
    }
    rays.end();
  }
  return {
    sampleEngineEffects,
    updateVisualEffects,
    updateRays,
    impactEffects,
    stats: getVfxStats,
  };
}
