// What is under a point of a 3D view: a person, a thing, a piece of the location, or the ground there
import * as THREE from 'three';
const ray = new THREE.Raycaster();
export function pickScene(world, cam, nx, ny) {
  if (Math.abs(nx) > 1 || Math.abs(ny) > 1) return null;
  ray.setFromCamera(new THREE.Vector2(nx, ny), cam); ray.far = 1000; ray.layers.enableAll();
  for (const h of ray.intersectObjects([world.dynGroup, world.setGroup], true)) {
    if (h.object.type === 'Sprite' || h.object.isLine || !h.object.visible || h.object.material?.opacity === 0) continue;
    let o = h.object, id = null, kind = 'ground';
    while (o) { if (o.userData?.setPieceId) { id = o.userData.setPieceId; kind = 'piece'; break; } if (o.userData?.kind === 'character' || o.userData?.kind === 'prop') { id = o.userData.id; kind = o.userData.kind; break; } o = o.parent; }
    return { kind, id, point: h.point.toArray().map((v) => +v.toFixed(2)), above: +(h.point.y - world.groundAt(h.point.x, h.point.z)).toFixed(2) };
  }
  return { kind: 'sky', id: null, point: null };
}
