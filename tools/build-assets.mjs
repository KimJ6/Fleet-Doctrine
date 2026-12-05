// Offline compiler. Generated files are ignored and never contain FBX source files.
import { readFile, mkdir, writeFile } from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { createHash } from "node:crypto";
import { resolveObjectURL } from "node:buffer";
import sharp from "sharp";
import * as THREE from "three";
import { FBXLoader } from "three/addons/loaders/FBXLoader.js";
import { GLTFExporter } from "three/addons/exporters/GLTFExporter.js";
import { mergeGeometries } from "three/addons/utils/BufferGeometryUtils.js";
import {
  discoverRig,
  initializeWeapons,
  pitchRange,
} from "../rigging-test/rig-control.js";
import {
  captureMuzzleChain,
  muzzlePoseFromData,
  buildWeaponAimSamples,
} from "../web/muzzle-pose.js";
import { parseBalanceCSV, validateBalanceTables } from "../web/balance.js";
import { validateColliderProfile } from "../web/collider-profile.js";

const project = path.resolve(
  path.dirname(fileURLToPath(import.meta.url)),
  "..",
);
const source = path.resolve(project, "../ship assets/rigged");
const output = path.join(project, "generated", "ship-assets");
const sha = (bytes) => createHash("sha256").update(bytes).digest("hex");
const read = (...parts) => readFile(path.join(project, ...parts));
const asArrayBuffer = (bytes) =>
  bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength);

// Preserve the previously approved in-game LC01 appearance.
function correctLc01Palette(pixels, width, height) {
  const result = Buffer.from(pixels);
  if (width !== 64 || height !== 64) return result;
  let dark = 0,
    light = 0;
  for (let i = 0; i < result.length; i += 4) {
    if (result[i] !== result[i + 1] || result[i] !== result[i + 2]) continue;
    if (result[i] === 5) dark++;
    if (result[i] === 84) light++;
  }
  if (!dark || !light) return result;
  for (let i = 0; i < result.length; i += 4) {
    const value = result[i];
    if (value !== result[i + 1] || value !== result[i + 2]) continue;
    const replacement = value === 5 ? 84 : value === 84 ? 5 : value;
    result[i] = result[i + 1] = result[i + 2] = replacement;
  }
  return result;
}
let exportShipType = null;
function prepareRenderParts(root) {
  const materialCache = new Map();
  root.traverse((node) => {
    if (!node.isMesh || !node.material) return;
    const convert = (original) => {
      if (original.isMeshStandardMaterial || original.isMeshBasicMaterial)
        return original;
      if (materialCache.has(original)) return materialCache.get(original);
      const material = new THREE.MeshStandardMaterial({
        name: original.name,
        color: original.color?.clone() ?? new THREE.Color(1, 1, 1),
        map: original.map,
        emissive: original.emissive?.clone() ?? new THREE.Color(0, 0, 0),
        emissiveMap: original.emissiveMap,
        transparent: original.transparent,
        opacity: original.opacity,
        side: original.side,
        alphaTest: original.alphaTest,
        depthWrite: original.depthWrite,
        vertexColors: original.vertexColors,
        roughness: 0.8,
        metalness: 0,
      });
      materialCache.set(original, material);
      return material;
    };
    node.material = Array.isArray(node.material)
      ? node.material.map(convert)
      : convert(node.material);
  });
  let merged = 0;
  root.traverse((parent) => {
    const groups = new Map();
    for (const mesh of [...parent.children]) {
      if (
        !mesh.isMesh ||
        mesh.isSkinnedMesh ||
        mesh.children.length ||
        Array.isArray(mesh.material) ||
        Object.keys(mesh.geometry.morphAttributes).length
      )
        continue;
      mesh.updateMatrix();
      if (mesh.matrix.determinant() <= 0) continue;
      const signature = [
        mesh.geometry.index ? 1 : 0,
        ...Object.entries(mesh.geometry.attributes)
          .map(
            ([k, v]) =>
              `${k}:${v.itemSize}:${v.normalized}:${v.array.constructor.name}`,
          )
          .sort(),
      ].join("|");
      let bySignature = groups.get(mesh.material);
      if (!bySignature) groups.set(mesh.material, (bySignature = new Map()));
      const list = bySignature.get(signature) ?? [];
      list.push(mesh);
      bySignature.set(signature, list);
    }
    for (const [material, signatures] of groups)
      for (const list of signatures.values()) {
        if (list.length < 2) continue;
        const pieces = list.map((mesh) =>
          mesh.geometry.clone().applyMatrix4(mesh.matrix),
        );
        const geometry = mergeGeometries(pieces, false);
        for (const piece of pieces) piece.dispose();
        if (!geometry) continue;
        const joined = new THREE.Mesh(geometry, material);
        joined.name = "merged_static_parts";
        joined.userData.sourcePartIds = list.map(
          (mesh) => mesh.userData.partId,
        );
        for (const mesh of list) {
          const marker = new THREE.Group();
          marker.name = mesh.name;
          marker.userData = { ...mesh.userData };
          marker.position.copy(mesh.position);
          marker.quaternion.copy(mesh.quaternion);
          marker.scale.copy(mesh.scale);
          parent.remove(mesh);
          parent.add(marker);
        }
        parent.add(joined);
        merged += list.length - 1;
      }
  });
  return merged;
}

// Three's exporter expects browser canvas and FileReader. This small adapter uses
// sharp only in the build process and embeds actual source images into the GLB.
globalThis.window = globalThis;
globalThis.FileReader = class {
  readAsArrayBuffer(blob) {
    blob
      .arrayBuffer()
      .then((result) => {
        this.result = result;
        this.onloadend?.();
      })
      .catch((error) => this.onerror?.(error));
  }
  readAsDataURL(blob) {
    blob
      .arrayBuffer()
      .then((data) => {
        this.result = `data:${blob.type};base64,${Buffer.from(data).toString("base64")}`;
        this.onloadend?.();
      })
      .catch((error) => this.onerror?.(error));
  }
};
globalThis.ImageData = class {
  constructor(data, width, height) {
    Object.assign(this, { data, width, height });
  }
};
globalThis.OffscreenCanvas = class {
  constructor(width, height) {
    this.width = width;
    this.height = height;
    this.flip = false;
  }
  getContext() {
    const c = this;
    return {
      translate() {},
      scale(x, y) {
        if (y === -1) c.flip = true;
      },
      putImageData(image) {
        c.pixels = image.data;
      },
      getImageData() {
        return { data: c.pixels };
      },
    };
  }
  async convertToBlob({ type }) {
    if (!this.pixels) throw Error("GLB 텍스처 픽셀이 없습니다.");
    let pixels = Buffer.from(this.pixels);
    if (exportShipType === "LC01") {
      pixels = correctLc01Palette(pixels, this.width, this.height);
    } else if (this.flip) {
      // FBX textures use flipY; GLTF textures do not. Preserve UV-to-color mapping.
      const stride = this.width * 4,
        flipped = Buffer.allocUnsafe(pixels.length);
      for (let y = 0; y < this.height; y++)
        pixels.copy(
          flipped,
          y * stride,
          (this.height - 1 - y) * stride,
          (this.height - y) * stride,
        );
      pixels = flipped;
    }
    const image = sharp(pixels, {
      raw: { width: this.width, height: this.height, channels: 4 },
    });
    const result =
      type === "image/jpeg"
        ? await image.jpeg().toBuffer()
        : await image.png().toBuffer();
    return new Blob([result], {
      type: type === "image/jpeg" ? type : "image/png",
    });
  }
};

const pendingTextures = [];
THREE.TextureLoader.prototype.load = function (
  url,
  onLoad,
  onProgress,
  onError,
) {
  const texture = new THREE.Texture();
  const isEmbedded = String(url).startsWith("blob:");
  const file = isEmbedded
    ? null
    : path.join(
        source,
        "Texture",
        path.basename(String(url).replaceAll("\\", "/")),
      );
  const promise = (async () => {
    const blob = isEmbedded ? resolveObjectURL(String(url)) : null;
    if (isEmbedded && !blob) throw Error("FBX 내장 텍스처를 읽을 수 없습니다.");
    const bytes = isEmbedded
      ? Buffer.from(await blob.arrayBuffer())
      : await readFile(file);
    const { data, info } = await sharp(bytes)
      .ensureAlpha()
      .raw()
      .toBuffer({ resolveWithObject: true });
    texture.image = {
      data: new Uint8Array(data),
      width: info.width,
      height: info.height,
    };
    texture.needsUpdate = true;
    onLoad?.(texture);
    return {
      file: isEmbedded ? "embedded" : path.basename(file),
      sha256: sha(bytes),
    };
  })();
  promise.catch((error) => onError?.(error));
  pendingTextures.push(promise);
  return texture;
};

const names = ["ships", "ship_weapons", "weapon_types", "game_rules"];
const inputs = Object.fromEntries(
  await Promise.all(
    names.map(async (name) => [
      name,
      await read("data", "balance", `${name}.csv`),
    ]),
  ),
);
const tables = Object.fromEntries(
  names.map((name) => [
    name,
    parseBalanceCSV(inputs[name].toString("utf8"), name),
  ]),
);
const balance = validateBalanceTables(tables, 1 / 60);
const report = JSON.parse(await read("rigging-test", "rig-analysis.json"));
const colliders = JSON.parse(
  await read("data", "colliders", "ship-colliders.json"),
);
for (const [name, expected] of Object.entries(report.moduleHashes)) {
  if (sha(await read("rigging-test", name)) !== expected)
    throw Error(`리깅 분석 도구 해시 불일치: ${name}`);
}
const enabled = [...balance.shipSpecs.values()].filter((s) => s.enabled);
const reference = enabled.find((s) => s.id === "LC01");
const referenceBytes = await readFile(path.join(source, reference.model_path));
const referenceHash = sha(referenceBytes);
const parse = (bytes) => new FBXLoader().parse(asArrayBuffer(bytes), "");
const referenceModel = parse(referenceBytes);
const size = new THREE.Box3()
  .setFromObject(referenceModel)
  .getSize(new THREE.Vector3());
const referenceMax = Math.max(...size.toArray());
if (!Number.isFinite(referenceMax) || referenceMax <= 0)
  throw Error("LC01 기준 크기가 올바르지 않습니다.");
const scale = 2.2 / referenceMax;
const referenceTextures = await Promise.all(pendingTextures.splice(0));

await mkdir(path.join(output, "ships"), { recursive: true });
await mkdir(path.join(output, "textures"), { recursive: true });
const allyTexture = await readFile(
  path.join(source, "Texture", "T_Spase_blue.png"),
);
const allyImage = await sharp(allyTexture)
  .ensureAlpha()
  .raw()
  .toBuffer({ resolveWithObject: true });
const lc01AllyTexture = await sharp(
  correctLc01Palette(
    allyImage.data,
    allyImage.info.width,
    allyImage.info.height,
  ),
  {
    raw: {
      width: allyImage.info.width,
      height: allyImage.info.height,
      channels: 4,
    },
  },
)
  .png()
  .toBuffer();
const correctedAllyTexture = await sharp(allyTexture).flip().png().toBuffer();
await writeFile(
  path.join(output, "textures", "LC01-ally.png"),
  lc01AllyTexture,
);
await writeFile(
  path.join(output, "textures", "T_Spase_blue.png"),
  correctedAllyTexture,
);
const manifest = {
  schemaVersion: 1,
  builderVersion: 1,
  referenceHash,
  coordinateVersion: "center-shared-lc01-destroyer2-rotateY90-v4",
  inputs: Object.fromEntries(names.map((n) => [n, sha(inputs[n])])),
  allyTexture: {
    path: "textures/T_Spase_blue.png",
    sha256: sha(correctedAllyTexture),
  },
  allyTexturesByShip: {
    LC01: { path: "textures/LC01-ally.png", sha256: sha(lc01AllyTexture) },
  },
  ships: {},
};
for (const spec of enabled) {
  const bytes =
    spec.id === "LC01"
      ? referenceBytes
      : await readFile(path.join(source, spec.model_path));
  const digest = sha(bytes);
  const analysis = report.models.find(
    (m) => m.file === spec.model_path && m.sha256 === digest,
  );
  if (!analysis)
    throw Error(`${spec.id}: 원본과 리깅 분석 해시가 일치하지 않습니다.`);
  const collider = validateColliderProfile(
    colliders.profiles[spec.id],
    spec.id,
    digest,
    referenceHash,
  );
  const model = spec.id === "LC01" ? referenceModel : parse(bytes);
  const textures =
    spec.id === "LC01"
      ? referenceTextures
      : await Promise.all(pendingTextures.splice(0));
  const box = new THREE.Box3().setFromObject(model),
    center = box.getCenter(new THREE.Vector3());
  model.position.sub(center);
  const root = new THREE.Group();
  root.name = `ship_${spec.id}`;
  const corrected = new THREE.Group();
  corrected.add(model);
  corrected.scale.setScalar(scale * (spec.id.startsWith("D") ? 2 : 1));
  corrected.rotation.y = Math.PI / 2;
  root.add(corrected);
  root.updateWorldMatrix(true, true);
  const nodes = [],
    ids = new Map();
  root.traverse((node) => {
    const id = nodes.length;
    ids.set(node, id);
    node.userData = { ...node.userData, partId: id };
    nodes.push({
      id,
      name: node.name,
      parent: node.parent ? (ids.get(node.parent) ?? null) : null,
      position: node.position.toArray(),
      quaternion: node.quaternion.toArray(),
      scale: node.scale.toArray(),
      type: node.type,
    });
  });
  const rig = discoverRig(root),
    weapons = initializeWeapons(root, rig),
    mounts = balance.mountsByShip.get(spec.id),
    found = new Set();
  const weaponData = weapons.map((weapon) => {
    const id = weapon.key.match(/(?:^|_)(W\d{2})(?:_B\d+)?$/)?.[1];
    const mount = id && mounts.get(id);
    if (
      !mount ||
      found.has(id) ||
      mount.muzzles !== weapon.muzzleNodes.length ||
      mount.kind !== (weapon.pivot ? "turret" : "fixed")
    )
      throw Error(`${spec.id}: 모델과 CSV 무장 불일치 ${weapon.key}`);
    found.add(id);
    weapon.muzzleChains = weapon.muzzleNodes.map((m) =>
      captureMuzzleChain(root, weapon, m),
    );
    const neutral = weapon.muzzleChains.map((c) => {
      const p = muzzlePoseFromData(
        c,
        weapon,
        new THREE.Vector3(),
        new THREE.Quaternion(),
        0,
        0,
      );
      return {
        position: p.position.toArray(),
        direction: p.direction.toArray(),
      };
    });
    const values = (lo, hi, step) => {
      const result = [lo, hi];
      if (lo <= 0 && hi >= 0) result.push(0);
      for (let x = Math.ceil(lo / step) * step; x < hi; x += step)
        result.push(x);
      return [...new Set(result)].sort((a, b) => a - b);
    };
    const groups = [], poseOrigins = [];
    for (const yaw of weapon.pivot ? values(...weapon.settings.yaw, 45) : [0]) {
      const [lo, hi] = pitchRange({ ...weapon, yaw });
      for (const pitch of weapon.pivot ? values(lo, hi, 15) : [0]) {
        const poses = weapon.muzzleChains.map((chain) =>
            muzzlePoseFromData(
              chain,
              weapon,
              new THREE.Vector3(),
              new THREE.Quaternion(),
              yaw,
              pitch,
            ));
        groups.push(poses.map((pose) => pose.direction.toArray()));
        poseOrigins.push(poses.map((pose) => pose.position.toArray()));
      }
    }
    return {
      id,
      key: weapon.key,
      pivot: ids.get(weapon.pivot) ?? null,
      barrels: weapon.barrels.map((b) => ids.get(b)),
      muzzles: weapon.muzzleNodes.map((m) => ids.get(m)),
      settings: weapon.settings,
      inference: weapon.inference,
      neutral,
      aiProfile: {
        groups,
        poseOrigins,
        origins: neutral.map((n) => n.position),
        fixed: !weapon.pivot,
      },
      chains: weapon.muzzleChains,
      aimDirections: Array.from(
        buildWeaponAimSamples(weapon, (yaw) => pitchRange({ ...weapon, yaw })),
      ),
      balance: mount,
    };
  });
  if (found.size !== mounts.size || rig.muzzleCount === 0)
    throw Error(`${spec.id}: 누락된 무장 또는 포구`);
  const proxies = [];
  root.traverse((node) => {
    if (!node.isMesh || !node.geometry?.attributes.position) return;
    node.geometry.computeBoundingBox();
    const b = node.geometry.boundingBox;
    if (b && !b.isEmpty())
      proxies.push({
        partId: ids.get(node),
        min: b.min.toArray(),
        max: b.max.toArray(),
        status: "unverified-candidate",
      });
  });
  const metadata = {
    schemaVersion: 1,
    id: spec.id,
    sourceHash: digest,
    referenceHash,
    coordinateVersion: manifest.coordinateVersion,
    normalization: {
      referenceLength: 2.2,
      destroyerMultiplier: spec.id.startsWith("D") ? 2 : 1,
      center: center.toArray(),
      scale: corrected.scale.x,
      rotationY: Math.PI / 2,
    },
    spawnRadius:
      (box.getSize(new THREE.Vector3()).length() * corrected.scale.x) / 2,
    spec,
    collider,
    nodes,
    weapons: weaponData,
    engines: rig.engines.map((e) => ids.get(e)),
    proxies,
    joints: analysis.joints,
    analysisStatus: {
      hash: "matched",
      scope: report.scope,
      neutralConfirmed: ["LC01", "D01"].includes(spec.id),
    },
    textures,
  };
  const merged = prepareRenderParts(root);
  exportShipType = spec.id;
  const glb = await new GLTFExporter().parseAsync(root, {
    binary: true,
    onlyVisible: false,
  });
  exportShipType = null;
  const glbBytes = Buffer.from(glb);
  const metadataBytes = Buffer.from(JSON.stringify(metadata, null, 2) + "\n");
  await writeFile(path.join(output, "ships", `${spec.id}.glb`), glbBytes);
  await writeFile(path.join(output, "ships", `${spec.id}.json`), metadataBytes);
  manifest.ships[spec.id] = {
    glb: `ships/${spec.id}.glb`,
    metadata: `ships/${spec.id}.json`,
    sourceHash: digest,
    glbHash: sha(glbBytes),
    metadataHash: sha(metadataBytes),
    weaponCount: weapons.length,
    muzzleCount: rig.muzzleCount,
  };
  console.log(
    `${spec.id}: ${weapons.length} weapons, ${rig.muzzleCount} muzzles, ${rig.engines.length} engines, merged ${merged}`,
  );
}
await writeFile(
  path.join(output, "manifest.json"),
  JSON.stringify(manifest, null, 2) + "\n",
);
console.log(`Generated ${enabled.length} ship assets in ${output}`);
