// Rational B-spline curves and surfaces (de Boor). Control points are [x, y, z, weight].
export function findSpan(degree, knots, count, t) {
  let k = degree;
  while (k < count - 1 && t >= knots[k + 1]) k++;
  return k;
}

function deBoor(degree, knots, k, t, points) {
  const d = points.map(([x, y, z, w]) => [x * w, y * w, z * w, w]);
  for (let r = 1; r <= degree; r++) {
    for (let j = degree; j >= r; j--) {
      const i = j + k - degree;
      const span = knots[i + degree - r + 1] - knots[i];
      const a = span ? (t - knots[i]) / span : 0;
      for (let c = 0; c < 4; c++) d[j][c] = (1 - a) * d[j - 1][c] + a * d[j][c];
    }
  }
  const [x, y, z, w] = d[degree];
  return [x / w, y / w, z / w, w];
}

export function curvePoint(degree, knots, control, t) {
  const k = findSpan(degree, knots, control.length, t);
  return deBoor(degree, knots, k, t, control.slice(k - degree, k + 1)).slice(0, 3);
}

// control[u][v]
export function surfacePoint(du, dv, ku, kv, control, u, v) {
  const a = findSpan(du, ku, control.length, u);
  const b = findSpan(dv, kv, control[0].length, v);
  const column = [];
  for (let i = a - du; i <= a; i++) column.push(deBoor(dv, kv, b, v, control[i].slice(b - dv, b + 1)));
  return deBoor(du, ku, a, u, column).slice(0, 3);
}
