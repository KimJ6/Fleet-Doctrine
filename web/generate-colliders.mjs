// Offline only: generate fixed-hull profiles in the exact ship-view coordinate system.
import fs from "node:fs";
import path from "node:path";
import { createHash } from "node:crypto";
import { fileURLToPath } from "node:url";
import { runtime } from "../rigging-test/node-runtime.mjs";

const here = path.dirname(fileURLToPath(import.meta.url));
const project = path.dirname(here),
  assets = path.resolve(project, "../ship assets/rigged");
const output = path.join(project, "data/colliders");
const { THREE: T, FBXLoader } = await runtime();
const referenceBytes = fs.readFileSync(
  path.join(assets, "Light_cruiser_01_rigged.fbx"),
);
const referenceHash = createHash("sha256").update(referenceBytes).digest("hex"),
  referenceModel = new FBXLoader().parse(
    referenceBytes.buffer.slice(
      referenceBytes.byteOffset,
      referenceBytes.byteOffset + referenceBytes.byteLength,
    ),
    "",
  );
const referenceSize = new T.Box3()
    .setFromObject(referenceModel)
    .getSize(new T.Vector3()),
  referenceMax = Math.max(...referenceSize.toArray());
if (!Number.isFinite(referenceMax) || referenceMax <= 0)
  throw Error("invalid LC01 reference size");
const sharedScale = 2.2 / referenceMax;
const hullNames = {
  D01: "D01_Hull",
  D02: "D02_Hull",
  D03: "D03_Hull",
  D04: "D04_Hull",
  D05: "D05_hull_draft",
  LC01: "Hull",
  LC02: "LC02_hull_draft",
  LC03: "LC03_hull_draft",
  LC04: "LC04_hull_draft",
  LC05: "LC05_hull_draft",
};
const ids = Object.keys(hullNames),
  profiles = {},
  lcTriangles = [],
  allTriangles = {};
function clip(poly, z, keepGreater) {
  const result = [];
  for (let i = 0; i < poly.length; i++) {
    const a = poly[i],
      b = poly[(i + 1) % poly.length],
      ina = keepGreater ? a.z >= z : a.z <= z,
      inb = keepGreater ? b.z >= z : b.z <= z;
    if (ina) result.push(a);
    if (ina !== inb) {
      const t = (z - a.z) / (b.z - a.z);
      result.push(a.clone().lerp(b, t));
    }
  }
  return result;
}
for (const id of ids) {
  const file =
    (id.startsWith("LC") ? "Light_cruiser_" : "Destroyer_") +
    id.slice(-2) +
    "_rigged.fbx";
  const bytes = fs.readFileSync(path.join(assets, file)),
    model = new FBXLoader().parse(
      bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength),
      "",
    );
  const initial = new T.Box3().setFromObject(model),
    size = initial.getSize(new T.Vector3()),
    max = Math.max(...size.toArray());
  model.position.sub(initial.getCenter(new T.Vector3()));
  const corrected = new T.Group();
  corrected.add(model);
  corrected.scale.setScalar(sharedScale * (id.startsWith("D") ? 2 : 1));
  corrected.rotation.y = Math.PI / 2;
  corrected.updateWorldMatrix(true, true);
  const hull = model.getObjectByName(hullNames[id]);
  if (!hull?.isMesh) throw Error(id + ": missing hull mesh");
  for (let o = hull.parent; o; o = o.parent)
    if (/^PIVOT_(Turret|Barrel)_/.test(o.name))
      throw Error(id + ": hull is moving");
  const position = hull.geometry.attributes.position,
    index = hull.geometry.index,
    triangles = [];
  let zmin = Infinity,
    zmax = -Infinity;
  for (let i = 0; i < (index?.count ?? position.count); i += 3) {
    const tri = [];
    for (let j = 0; j < 3; j++) {
      const v = new T.Vector3()
        .fromBufferAttribute(position, index ? index.getX(i + j) : i + j)
        .applyMatrix4(hull.matrixWorld);
      tri.push(v);
      zmin = Math.min(zmin, v.z);
      zmax = Math.max(zmax, v.z);
    }
    triangles.push(tri);
  }
  const boxes = [];
  for (let k = 0; k < 3; k++) {
    const lo = zmin + ((zmax - zmin) * k) / 3,
      hi = zmin + ((zmax - zmin) * (k + 1)) / 3,
      bounds = new T.Box3();
    for (const tri of triangles) {
      let poly = clip(tri, lo, true);
      if (poly.length) poly = clip(poly, hi, false);
      for (const v of poly) bounds.expandByPoint(v);
    }
    if (!bounds.isEmpty()) {
      bounds.expandByScalar(1e-7);
      boxes.push([...bounds.min.toArray(), ...bounds.max.toArray()]);
    }
  }
  allTriangles[id] = triangles;
  if (id === "LC01") lcTriangles.push(...triangles);
  const r = Math.sqrt(
    Math.max(
      ...boxes.map(
        (b) =>
          Math.max(Math.abs(b[0]), Math.abs(b[3])) ** 2 +
          Math.max(Math.abs(b[1]), Math.abs(b[4])) ** 2 +
          Math.max(Math.abs(b[2]), Math.abs(b[5])) ** 2,
      ),
    ),
  );
  profiles[id] = {
    schemaVersion: 1,
    shipTypeId: id,
    assetHash: createHash("sha256").update(bytes).digest("hex"),
    referenceAssetHash: referenceHash,
    coordinateVersion: "center-shared-lc01-destroyer2-rotateY90-v4",
    hullMesh: hullNames[id],
    boxes,
    hitBroadRadius: r + 1e-6 * Math.max(1, r),
  };
  console.log(id, JSON.stringify(profiles[id]));
}
fs.mkdirSync(output, { recursive: true });
fs.writeFileSync(
  path.join(output, "ship-colliders.json"),
  JSON.stringify({ schemaVersion: 1, profiles }, null, 2) + "\n",
);
// Saved orthographic review: original fixed-hull triangle edges and generated boxes.
const views = [
    ["top", 0, 2, null],
    ["side", 1, 2, null],
    ["front", 0, 1, null],
    [
      "rotated",
      0,
      1,
      new T.Quaternion().setFromEuler(new T.Euler(0.45, 0.65, 0.2)),
    ],
  ],
  w = 360,
  scale = 145,
  svg = [
    `<svg xmlns="http://www.w3.org/2000/svg" width="1440" height="390" viewBox="0 0 1440 390"><rect width="100%" height="100%" fill="#111827"/>`,
  ];
for (let v = 0; v < views.length; v++) {
  const [label, x, y, rotation] = views[v],
    cx = v * w + w / 2,
    cy = 195,
    pt = (p) => {
      const point = rotation ? p.clone().applyQuaternion(rotation) : p;
      return `${(cx + point.getComponent(x) * scale).toFixed(2)},${(cy - point.getComponent(y) * scale).toFixed(2)}`;
    };
  svg.push(
    `<text x="${v * w + 12}" y="24" fill="white">LC01 ${label}: hull triangles / profile</text><g fill="none" stroke="#5f7388" stroke-opacity=".12" stroke-width=".35">`,
  );
  for (const tri of lcTriangles)
    svg.push(`<polygon points="${tri.map(pt).join(" ")}"/>`);
  svg.push('</g><g fill="none" stroke="#ffb454" stroke-width="1.4">');
  for (const b of profiles.LC01.boxes) {
    const corners = [];
    for (let i = 0; i < 8; i++)
      corners.push(
        new T.Vector3(b[i & 1 ? 3 : 0], b[i & 2 ? 4 : 1], b[i & 4 ? 5 : 2]),
      );
    for (let i = 0; i < 8; i++)
      for (const bit of [1, 2, 4])
        if (!(i & bit))
          svg.push(
            `<polyline points="${pt(corners[i])} ${pt(corners[i | bit])}"/>`,
          );
  }
  svg.push("</g>");
}
svg.push("</svg>");
fs.writeFileSync(path.join(output, "LC01-hull-review.svg"), svg.join(""));
// Compact atlas of all fixed hulls; every fourth triangle is drawn for readability.
const atlas = [
  '<svg xmlns="http://www.w3.org/2000/svg" width="1500" height="740"><rect width="100%" height="100%" fill="#111827"/>',
];
for (let n = 0; n < ids.length; n++) {
  const id = ids[n],
    baseX = (n % 5) * 300,
    baseY = Math.floor(n / 5) * 370;
  atlas.push(
    `<text x="${baseX + 10}" y="${baseY + 20}" fill="white">${id}: top / side</text>`,
  );
  for (let view = 0; view < 2; view++) {
    const cx = baseX + 150,
      cy = baseY + 110 + view * 170,
      axis = view === 0 ? 0 : 1,
      pt = (p) =>
        `${(cx + p.getComponent(axis) * 70).toFixed(1)},${(cy - p.z * 70).toFixed(1)}`;
    atlas.push(
      '<g fill="none" stroke="#8299ad" stroke-opacity=".25" stroke-width=".4">',
    );
    for (let i = 0; i < allTriangles[id].length; i += 4)
      atlas.push(
        `<polygon points="${allTriangles[id][i].map(pt).join(" ")}"/>`,
      );
    atlas.push('</g><g fill="none" stroke="#ffb454" stroke-width="1">');
    for (const b of profiles[id].boxes)
      atlas.push(
        `<rect x="${cx + b[axis] * 70}" y="${cy - b[5] * 70}" width="${(b[axis + 3] - b[axis]) * 70}" height="${(b[5] - b[2]) * 70}"/>`,
      );
    atlas.push("</g>");
  }
}
atlas.push("</svg>");
fs.writeFileSync(path.join(output, "all-hulls-review.svg"), atlas.join(""));
