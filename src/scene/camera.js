import * as THREE from 'three';

/*
  Recorrido de cámara: un punto por etapa (s = 0…6).
  Entre dos puntos la cámara sigue una curva cuadrática por "via"
  para pasar por encima de la marquesina y no atravesar paredes.
*/
const V = (x, y, z) => new THREE.Vector3(x, y, z);

const KEYS = [
  { pos: V(12.2, 10.4, 15.2), tgt: V(0, 0.6, 0.4) }, // 0 · local apagado
  { pos: V(0.2, 2.7, 2.55), tgt: V(-3.9, 1.45, 0.7), via: V(1.2, 7.0, 2.4) }, // 1 · tablero
  { pos: V(4.2, 6.4, 5.4), tgt: V(-2.0, 1.2, -0.6), via: V(0.6, 4.8, 2.6) }, // 2 · cableado
  { pos: V(2.5, 1.8, 2.7), tgt: V(-0.75, 1.5, 0.35), via: V(2.7, 4.4, 2.6) }, // 3 · iluminación
  { pos: V(2.3, 1.95, 2.3), tgt: V(-1.0, 1.2, -2.5), via: V(2.6, 2.1, 2.6) }, // 4 · exhibición
  { pos: V(1.2, 2.3, 11.8), tgt: V(0.3, 2.0, 3.0), via: V(1.6, 6.5, 2.0) }, // 5 · cartel
  { pos: V(8.8, 5.0, 12.5), tgt: V(0, 1.3, 0.6), via: V(5.5, 2.8, 12.5) }, // 6 · abierto
];

export const STAGES = KEYS.length - 1;

const ease = (t) => {
  // mantiene la cámara quieta cerca de cada parada para leer el texto
  const k = Math.min(1, Math.max(0, (t - 0.08) / 0.84));
  return k * k * k * (k * (k * 6 - 15) + 10);
};

const tmp = new THREE.Vector3();

export function cameraAt(s, outPos, outTgt) {
  const clamped = Math.min(STAGES, Math.max(0, s));
  const i = Math.min(STAGES - 1, Math.floor(clamped));
  const t = ease(clamped - i);
  const a = KEYS[i];
  const b = KEYS[i + 1];
  const via = b.via ?? tmp.copy(a.pos).lerp(b.pos, 0.5);
  const u = 1 - t;
  outPos
    .copy(a.pos)
    .multiplyScalar(u * u)
    .addScaledVector(via, 2 * u * t)
    .addScaledVector(b.pos, t * t);
  outTgt.copy(a.tgt).lerp(b.tgt, t);
}
