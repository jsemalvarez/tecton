import * as THREE from 'three';

/* ------------------------------------------------------------------ */
/* Cables: material estándar + energía que avanza a lo largo del tubo. */
/* ------------------------------------------------------------------ */

export function makeCable(path, { radius = 0.016, color = '#24272d', glow = '#3fd6ff' } = {}) {
  const length = path.getLength();
  const segments = Math.max(24, Math.round(length * 40));
  const geo = new THREE.TubeGeometry(path, segments, radius, 8, false);

  const uniforms = {
    uFill: { value: 0 },
    uPower: { value: 1 },
    uTime: { value: 0 },
    uLen: { value: length },
    uGlow: { value: new THREE.Color(glow) },
  };

  const mat = new THREE.MeshStandardMaterial({ color, roughness: 0.55, metalness: 0.15 });
  mat.onBeforeCompile = (shader) => {
    Object.assign(shader.uniforms, uniforms);
    shader.vertexShader = shader.vertexShader
      .replace('#include <common>', '#include <common>\nvarying float vAlong;')
      .replace('#include <begin_vertex>', '#include <begin_vertex>\nvAlong = uv.x;');
    shader.fragmentShader = shader.fragmentShader
      .replace(
        '#include <common>',
        `#include <common>
        varying float vAlong;
        uniform float uFill; uniform float uPower; uniform float uTime; uniform float uLen; uniform vec3 uGlow;`,
      )
      .replace(
        '#include <emissivemap_fragment>',
        `#include <emissivemap_fragment>
        float d = vAlong * uLen;
        float head = uFill * uLen;
        float filled = 1.0 - smoothstep(head - 0.35, head, d);
        float powered = step(0.0005, uFill);
        // pow() con base negativa da NaN en algunas placas: fx*fx y max(..., 0.0)
        float fx = (d - head) / 0.16;
        float front = exp(-fx * fx) * powered * (1.0 - step(0.9995, uFill));
        float pulse = pow(max(0.5 + 0.5 * sin(d * 5.0 - uTime * 7.0), 0.0), 10.0);
        float glow = filled * powered * (0.35 + 1.4 * pulse) * uPower + front * 4.0;
        totalEmissiveRadiance += uGlow * glow;`,
      );
  };
  mat.customProgramCacheKey = () => 'tecton-cable';

  const mesh = new THREE.Mesh(geo, mat);
  mesh.castShadow = false;
  mesh.receiveShadow = true;
  mesh.userData.uniforms = uniforms;
  return mesh;
}

/* Polilínea con esquinas redondeadas (para cables y neón). */
export function roundedPath(points, radius = 0.08) {
  const path = new THREE.CurvePath();
  const P = points.map((p) => (p.isVector3 ? p.clone() : new THREE.Vector3(...p)));
  let cursor = P[0].clone();
  for (let i = 1; i < P.length - 1; i++) {
    const prev = P[i - 1];
    const cur = P[i];
    const next = P[i + 1];
    const inDir = cur.clone().sub(prev);
    const outDir = next.clone().sub(cur);
    const r = Math.min(radius, inDir.length() / 2, outDir.length() / 2);
    inDir.normalize();
    outDir.normalize();
    const a = cur.clone().addScaledVector(inDir, -r);
    const b = cur.clone().addScaledVector(outDir, r);
    if (a.distanceTo(cursor) > 1e-4) path.add(new THREE.LineCurve3(cursor.clone(), a));
    path.add(new THREE.QuadraticBezierCurve3(a, cur.clone(), b));
    cursor = b;
  }
  path.add(new THREE.LineCurve3(cursor, P[P.length - 1].clone()));
  return path;
}

/* ------------------------------------------------------------------ */
/* Conos de luz volumétrica (haz en la neblina).                       */
/* ------------------------------------------------------------------ */

export function makeLightCone({ top = 0.12, bottom = 0.8, height = 1.2, color = '#ffc98a' } = {}) {
  const geo = new THREE.CylinderGeometry(top, bottom, height, 40, 1, true);
  geo.translate(0, -height / 2, 0);
  const mat = new THREE.ShaderMaterial({
    uniforms: {
      uColor: { value: new THREE.Color(color) },
      uIntensity: { value: 0 },
      uHeight: { value: height },
    },
    vertexShader: /* glsl */ `
      uniform float uHeight;
      varying float vY;
      varying vec3 vN;
      varying vec3 vView;
      void main() {
        vY = clamp(-position.y / uHeight, 0.0, 1.0);
        vec4 mv = modelViewMatrix * vec4(position, 1.0);
        vView = normalize(-mv.xyz);
        vN = normalize(normalMatrix * normal);
        gl_Position = projectionMatrix * mv;
      }`,
    fragmentShader: /* glsl */ `
      uniform vec3 uColor;
      uniform float uIntensity;
      varying float vY;
      varying vec3 vN;
      varying vec3 vView;
      void main() {
        // Con MSAA los varyings se extrapolan en los bordes del cono: vY puede pasarse de 1 y
        // pow() con base negativa da NaN (en NVIDIA), que el bloom esparce por toda la pantalla.
        float y = clamp(vY, 0.0, 1.0);
        vec3 n = vN * inversesqrt(max(dot(vN, vN), 1e-8));
        vec3 v = vView * inversesqrt(max(dot(vView, vView), 1e-8));
        float edge = pow(abs(dot(n, v)), 2.2);
        float fall = pow(1.0 - y, 1.8) * smoothstep(0.0, 0.08, y);
        float a = edge * fall * uIntensity * 0.42;
        gl_FragColor = vec4(uColor * a, a);
      }`,
    transparent: true,
    depthWrite: false,
    blending: THREE.AdditiveBlending,
    side: THREE.DoubleSide,
  });
  const mesh = new THREE.Mesh(geo, mat);
  mesh.renderOrder = 10;
  mesh.userData.uniforms = mat.uniforms;
  return mesh;
}

/* ------------------------------------------------------------------ */
/* Interruptores: se prenden cuando el scroll pasa su umbral, con       */
/* parpadeo propio (neón, LED, lámpara) que corre en tiempo real.       */
/* ------------------------------------------------------------------ */

export const PATTERNS = {
  neon: [[0, 0], [0.05, 0.85], [0.09, 0.05], [0.15, 0.7], [0.19, 0], [0.3, 0.95], [0.34, 0.2], [0.46, 1], [1, 1]],
  lamp: [[0, 0], [0.12, 0.55], [0.17, 0.15], [0.3, 0.9], [0.36, 0.7], [0.55, 1], [1, 1]],
  led: [[0, 0], [0.08, 1], [0.13, 0.25], [0.22, 1], [1, 1]],
  sodium: [[0, 0], [0.1, 0.25], [0.2, 0.1], [0.45, 0.55], [0.7, 0.8], [1, 1]],
  linear: [[0, 0], [1, 1]],
};

function samplePattern(pattern, t) {
  for (let i = 1; i < pattern.length; i++) {
    const [t1, v1] = pattern[i];
    if (t <= t1) {
      const [t0, v0] = pattern[i - 1];
      const k = (t - t0) / Math.max(1e-6, t1 - t0);
      return v0 + (v1 - v0) * k;
    }
  }
  return pattern[pattern.length - 1][1];
}

export class Switch {
  constructor({ at, duration = 0.8, pattern = 'lamp', apply }) {
    this.at = at;
    this.duration = duration;
    this.pattern = PATTERNS[pattern] ?? PATTERNS.lamp;
    this.apply = apply;
    this.on = false;
    this.t = 0;
    this.level = 0;
  }

  update(s, dt, reducedMotion) {
    const want = s >= this.at;
    if (want && !this.on) {
      this.on = true;
      this.t = 0;
    } else if (!want && this.on && s < this.at - 0.02) {
      this.on = false;
    }
    if (this.on) {
      this.t = Math.min(1, this.t + dt / this.duration);
      this.level = reducedMotion ? Math.min(1, this.t * 1.5) : samplePattern(this.pattern, this.t);
    } else {
      this.level = Math.max(0, this.level - dt * 3.5);
    }
    this.apply(this.level);
  }
}

/* ------------------------------------------------------------------ */
/* Letras de neón construidas con tubos.                                */
/* ------------------------------------------------------------------ */

function ellipsePoints(cx, cy, rx, ry, a0, a1, n = 40) {
  const pts = [];
  for (let i = 0; i <= n; i++) {
    const a = a0 + ((a1 - a0) * i) / n;
    pts.push(new THREE.Vector3(cx + Math.cos(a) * rx, cy + Math.sin(a) * ry, 0));
  }
  return pts;
}

export function glyphCurves(ch, w, h) {
  const V = (x, y) => new THREE.Vector3(x, y, 0);
  const r = 0.035;
  switch (ch) {
    case 'T':
      return [roundedPath([V(0, h), V(w, h)], r), roundedPath([V(w / 2, h), V(w / 2, 0)], r)];
    case 'E':
      return [
        roundedPath([V(w, h), V(0, h), V(0, 0), V(w, 0)], r),
        roundedPath([V(0, h / 2), V(w * 0.78, h / 2)], r),
      ];
    case 'C': {
      const pts = ellipsePoints(w / 2, h / 2, w / 2, h / 2, Math.PI * 0.24, Math.PI * 1.76);
      return [new THREE.CatmullRomCurve3(pts)];
    }
    case 'O': {
      const pts = ellipsePoints(w / 2, h / 2, w / 2, h / 2, 0, Math.PI * 2, 48);
      pts.pop();
      return [new THREE.CatmullRomCurve3(pts, true)];
    }
    case 'N':
      return [roundedPath([V(0, 0), V(0, h), V(w, 0), V(w, h)], r)];
    case 'BOLT': {
      // rayo
      const s = h;
      return [
        roundedPath(
          [V(0.58 * s, s), V(0.12 * s, 0.44 * s), V(0.44 * s, 0.44 * s), V(0.26 * s, 0), V(0.74 * s, 0.6 * s), V(0.42 * s, 0.6 * s), V(0.58 * s, s)],
          0.02,
        ),
      ];
    }
    default:
      return [];
  }
}

export function neonMaterial(color) {
  return new THREE.MeshStandardMaterial({
    color: '#d9d6cf',
    roughness: 0.35,
    metalness: 0,
    emissive: new THREE.Color(color),
    emissiveIntensity: 0,
  });
}
