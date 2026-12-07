import * as THREE from 'three';
import { EffectComposer } from 'three/addons/postprocessing/EffectComposer.js';
import { RenderPass } from 'three/addons/postprocessing/RenderPass.js';
import { UnrealBloomPass } from 'three/addons/postprocessing/UnrealBloomPass.js';
import { OutputPass } from 'three/addons/postprocessing/OutputPass.js';
import { RectAreaLightUniformsLib } from 'three/addons/lights/RectAreaLightUniformsLib.js';
import { RoomEnvironment } from 'three/addons/environments/RoomEnvironment.js';
import { buildStore } from './store.js';
import { cameraAt } from './camera.js';

const smooth = (a, b, v) => {
  const t = Math.min(1, Math.max(0, (v - a) / (b - a)));
  return t * t * (3 - 2 * t);
};

export function createExperience(canvas, { mobile = false } = {}) {
  const renderer = new THREE.WebGLRenderer({ canvas, antialias: false, powerPreference: 'high-performance' });
  const maxDpr = mobile ? 1.5 : 1.75;
  renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, maxDpr));
  renderer.toneMapping = THREE.ACESFilmicToneMapping;
  renderer.toneMappingExposure = 1;
  renderer.shadowMap.enabled = !mobile;
  renderer.shadowMap.type = THREE.PCFShadowMap;
  RectAreaLightUniformsLib.init();

  const scene = new THREE.Scene();
  const bgDark = new THREE.Color('#04060a');
  const bgLit = new THREE.Color('#0a1120');
  scene.background = bgDark.clone();
  scene.fog = new THREE.Fog(scene.background.clone(), 26, 52);

  const pmrem = new THREE.PMREMGenerator(renderer);
  scene.environment = pmrem.fromScene(new RoomEnvironment(), 0.04).texture;
  scene.environmentIntensity = 0.05;

  // Noche: cielo azul tenue + luna que recorta la maqueta.
  const hemi = new THREE.HemisphereLight('#3b5a8f', '#0a0b0f', 0.32);
  scene.add(hemi);
  const moon = new THREE.DirectionalLight('#8fa9dc', 0.45);
  // desde atrás: recorta bordes y deja el frente y el interior en penumbra
  moon.position.set(-8, 10, -7);
  if (!mobile) {
    moon.castShadow = true;
    moon.shadow.mapSize.set(2048, 2048);
    const c = moon.shadow.camera;
    c.left = -8;
    c.right = 8;
    c.top = 8;
    c.bottom = -8;
    c.near = 1;
    c.far = 30;
    moon.shadow.bias = -0.0005;
    moon.shadow.normalBias = 0.03;
  }
  scene.add(moon, moon.target);

  const store = buildStore(scene, { shadows: !mobile });

  const camera = new THREE.PerspectiveCamera(34, 1, 0.05, 90);

  const composer = new EffectComposer(
    renderer,
    new THREE.WebGLRenderTarget(1, 1, { type: THREE.HalfFloatType, samples: mobile ? 0 : 4 }),
  );
  composer.addPass(new RenderPass(scene, camera));
  const bloom = new UnrealBloomPass(new THREE.Vector2(1, 1), 0.75, 0.6, 0.9);
  composer.addPass(bloom);
  composer.addPass(new OutputPass());

  let width = 1;
  let height = 1;

  function resize() {
    width = window.innerWidth;
    height = window.innerHeight;
    const aspect = width / height;
    renderer.setSize(width, height, false);
    composer.setPixelRatio(renderer.getPixelRatio());
    composer.setSize(width, height);
    bloom.resolution.set(width / 2, height / 2);
    camera.aspect = aspect;
    // en pantallas verticales abrimos el campo para que entre la maqueta
    camera.fov = aspect < 1 ? Math.min(62, THREE.MathUtils.radToDeg(2 * Math.atan(Math.tan(THREE.MathUtils.degToRad(19)) / aspect))) : 34;
    applyViewOffset();
  }

  // corremos la escena hacia la derecha (escritorio) o hacia arriba (celular) para dejar lugar al texto
  let shift = 0;
  function applyViewOffset() {
    if (width > 900) camera.setViewOffset(width, height, -width * (0.09 + 0.08 * shift), 0, width, height);
    else camera.setViewOffset(width, height, 0, height * (0.25 + 0.05 * shift), width, height);
    camera.updateProjectionMatrix();
  }
  function setShift(v) {
    if (Math.abs(v - shift) < 0.001) return;
    shift = v;
    applyViewOffset();
  }

  const pos = new THREE.Vector3();
  const tgt = new THREE.Vector3();
  const look = new THREE.Vector3();
  const right = new THREE.Vector3();
  const up = new THREE.Vector3();

  function render(time, dt, s, pointer, reducedMotion) {
    store.update(time, dt, s, reducedMotion);

    cameraAt(s, pos, tgt);
    // un poco de vida: paralaje con el mouse y respiración suave
    if (!reducedMotion) {
      look.copy(tgt).sub(pos).normalize();
      right.crossVectors(look, THREE.Object3D.DEFAULT_UP).normalize();
      up.crossVectors(right, look).normalize();
      const dist = pos.distanceTo(tgt);
      const amp = Math.min(0.5, dist * 0.03);
      pos.addScaledVector(right, pointer.x * amp + Math.sin(time * 0.21) * amp * 0.25);
      pos.addScaledVector(up, -pointer.y * amp * 0.6 + Math.sin(time * 0.17) * amp * 0.15);
    }
    camera.position.copy(pos);
    camera.lookAt(tgt);

    // el mundo se "calienta" a medida que se enciende
    const lit = smooth(2.2, 6, s);
    scene.background.copy(bgDark).lerp(bgLit, lit);
    scene.fog.color.copy(scene.background);
    scene.environmentIntensity = 0.05 + 0.22 * lit;
    hemi.intensity = 0.32 + 0.3 * lit;
    renderer.toneMappingExposure = 0.95 + 0.1 * lit;
    bloom.strength = 0.7 + 0.25 * smooth(4, 5, s);

    composer.render(dt);
  }

  // depuración: qué hay en un punto de la pantalla (coordenadas 0…1)
  const raycaster = new THREE.Raycaster();
  function pick(u, v) {
    raycaster.setFromCamera(new THREE.Vector2(u * 2 - 1, -(v * 2 - 1)), camera);
    return raycaster
      .intersectObjects(scene.children, true)
      .filter((h) => h.object.isMesh)
      .slice(0, 3)
      .map((h) => ({
        type: h.object.geometry?.type,
        d: +h.distance.toFixed(2),
        at: h.point.toArray().map((n) => +n.toFixed(2)),
        pos: h.object.getWorldPosition(new THREE.Vector3()).toArray().map((n) => +n.toFixed(2)),
      }));
  }

  resize();
  return { renderer, scene, camera, resize, render, pick, setShift };
}
