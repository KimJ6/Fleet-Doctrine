// Geometry only: callers retain their candidate order, bounds and tolerances.
export function sphereInsideBounds(point, radius, bounds, axes) {
  return axes.every(
    (axis) =>
      point[axis] - radius >= bounds.min[axis] &&
      point[axis] + radius <= bounds.max[axis],
  );
}

export function sphereOutsideBounds(point, radius, bounds, axes) {
  return axes.some(
    (axis) =>
      point[axis] - radius < bounds.min[axis] ||
      point[axis] + radius > bounds.max[axis],
  );
}

export function spheresOverlap(point, radius, other, otherRadius, epsilon = 0) {
  return point.distanceToSquared(other) < (radius + otherRadius) ** 2 - epsilon;
}

export function spheresSeparated(point, radius, other, otherRadius) {
  return point.distanceToSquared(other) >= Math.pow(radius + otherRadius, 2);
}
