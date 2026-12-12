import * as THREE from 'three';
const std = (c, r = .8, o = {}) => new THREE.MeshStandardMaterial({ color: c, roughness: r, ...o });
/** Fedora in head units (1 = face width). */
export function fedora(color, band) {
  const g = new THREE.Group(), felt = std(color, .92, { side: THREE.DoubleSide });
  const crown = new THREE.Mesh(new THREE.LatheGeometry([[0, .36], [.16, .40], [.30, .39], [.38, .32], [.43, .12], [.47, 0]].reverse().map(p => new THREE.Vector2(...p)), 48), felt);
  const p = crown.geometry.attributes.position;
  for (let i = 0; i < p.count; i++) { const x = p.getX(i), y = p.getY(i), z = p.getZ(i); if (y > .25) { p.setY(i, y - .13 * Math.exp(-(x * x) / .012) * (y - .2) * 5); p.setX(i, x * (1 - .22 * Math.max(0, z) * (y - .2) * 8)); } }
  crown.geometry.computeVertexNormals(); crown.scale.z = 1.18;
  const brim = new THREE.Mesh(new THREE.RingGeometry(.44, .82, 64, 6), felt); brim.material = std(color, .92, { side: THREE.DoubleSide });
  const b = brim.geometry.attributes.position;
  for (let i = 0; i < b.count; i++) { const x = b.getX(i), y = b.getY(i), r = Math.hypot(x, y); b.setXYZ(i, x, (r - .44) * (x * x * .42 - Math.max(0, -y) * .12), -y * 1.15); }
  brim.geometry.computeVertexNormals();
  const bd = new THREE.Mesh(new THREE.CylinderGeometry(.452, .474, .10, 48, 1, true), std(band, .45)); bd.position.y = .055; bd.scale.z = 1.18;
  g.add(crown, brim, bd); g.position.set(0, .36, -.42); g.rotation.x = -.10; g.scale.setScalar(1.14);
  return g;
}
export { std };
