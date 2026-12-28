import { type PerspectiveCamera, Vector3 } from 'three';

/**
 * Petit rastériseur : pour chaque pixel, distance (m, dans l'axe de la caméra) du triangle le plus
 * proche parmi ceux qui se présentent de face, et parmi ceux qui sont vus de dos.
 */
export function profondeurs(sommets: Vector3[], triangles: ArrayLike<number>, camera: PerspectiveCamera, largeur: number, hauteur: number) {
  const face = new Float32Array(largeur * hauteur).fill(Infinity);
  const dos = new Float32Array(largeur * hauteur).fill(Infinity);
  const ecran = sommets.map((s) => {
    const vue = s.clone().applyMatrix4(camera.matrixWorldInverse);
    const loin = -vue.z;
    vue.applyMatrix4(camera.projectionMatrix);
    return [((vue.x + 1) / 2) * largeur, ((1 - vue.y) / 2) * hauteur, loin] as const;
  });
  for (let t = 0; t < triangles.length; t += 3) {
    const [[ax, ay, az], [bx, by, bz], [cx, cy, cz]] = [ecran[triangles[t]], ecran[triangles[t + 1]], ecran[triangles[t + 2]]];
    const aire = (bx - ax) * (cy - ay) - (cx - ax) * (by - ay);
    if (Math.abs(aire) < 1e-9) continue;
    const carte = aire < 0 ? face : dos; // l'axe vertical de l'image descend : le sens s'inverse
    const [x0, x1] = [Math.max(0, Math.ceil(Math.min(ax, bx, cx) - 0.5)), Math.min(largeur - 1, Math.floor(Math.max(ax, bx, cx) - 0.5))];
    const [y0, y1] = [Math.max(0, Math.ceil(Math.min(ay, by, cy) - 0.5)), Math.min(hauteur - 1, Math.floor(Math.max(ay, by, cy) - 0.5))];
    for (let y = y0; y <= y1; y++)
      for (let x = x0; x <= x1; x++) {
        const v = ((x + 0.5 - ax) * (cy - ay) - (cx - ax) * (y + 0.5 - ay)) / aire;
        const w = ((bx - ax) * (y + 0.5 - ay) - (x + 0.5 - ax) * (by - ay)) / aire;
        if (v < 0 || w < 0 || v + w > 1) continue;
        const z = az + v * (bz - az) + w * (cz - az);
        if (z < carte[y * largeur + x]) carte[y * largeur + x] = z;
      }
  }
  return { face, dos };
}
