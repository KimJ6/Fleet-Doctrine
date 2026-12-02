export const COLLIDER_COORDINATE_VERSION =
  "center-shared-lc01-destroyer2-rotateY90-v4";
// Called once per asset, never in the combat loop. Returned data is shared.
export function validateColliderProfile(
  profile,
  shipType,
  assetHash,
  referenceHash = profile?.referenceAssetHash,
) {
  if (
    !profile ||
    profile.schemaVersion !== 1 ||
    profile.shipTypeId !== shipType ||
    profile.assetHash !== assetHash ||
    !referenceHash ||
    profile.referenceAssetHash !== referenceHash ||
    profile.coordinateVersion !== COLLIDER_COORDINATE_VERSION
  )
    throw Error(
      shipType + " 피격 프로필의 모델 해시 또는 좌표계가 일치하지 않습니다.",
    );
  if (
    !Array.isArray(profile.boxes) ||
    profile.boxes.length < 1 ||
    profile.boxes.length > 9 ||
    !Number.isFinite(profile.hitBroadRadius) ||
    profile.hitBroadRadius <= 0
  )
    throw Error(shipType + " 피격 프로필 형상이 올바르지 않습니다.");
  const boxes = profile.boxes.map((b) => {
    if (
      !Array.isArray(b) ||
      b.length !== 6 ||
      !b.every(Number.isFinite) ||
      b[0] >= b[3] ||
      b[1] >= b[4] ||
      b[2] >= b[5]
    )
      throw Error(shipType + " 피격 박스가 올바르지 않습니다.");
    const x = Math.max(Math.abs(b[0]), Math.abs(b[3])),
      y = Math.max(Math.abs(b[1]), Math.abs(b[4])),
      z = Math.max(Math.abs(b[2]), Math.abs(b[5]));
    if (Math.hypot(x, y, z) > profile.hitBroadRadius)
      throw Error(shipType + " 피격 외접 구가 박스를 포함하지 않습니다.");
    return Object.freeze([...b]);
  });
  return Object.freeze({ ...profile, boxes: Object.freeze(boxes) });
}
