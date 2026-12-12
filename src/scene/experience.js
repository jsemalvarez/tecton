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

// Placas de video integradas viejas (Intel HD/UHD) y render por software: van en modo liviano
const WEAK_GPU = /Intel.*\b(U?HD|GMA)\b|Mali-[GT]?\d{2,3}\b|Adreno\D*[3-5]\d\d\b|PowerVR|SwiftShader|llvmpipe|Basic Render/i;

function gpuName(renderer) {
  const gl = renderer.getContext();
  const info = gl.getExtension('WEBGL_debug_renderer_info');
  return String(gl.getParameter(info ? info.UNMASKED_RENDERER_WEBGL : gl.RENDERER) || '');
}

export function createExperience(canvas, { mobile = false, forceLite = null } = {}) {
  // sin aceleración por hardware (render por software) el 3D iría a pocos cuadros por segundo:
  // en ese caso falla acá y main.js muestra la versión sin 3D
  const renderer = new THREE.WebGLRenderer({
    canvas,
    antialias: false,
    powerPreference: 'high-performance',
    failIfMajorPerformanceCaveat: true,
  });
  const gpu = gpuName(renderer);
  // modo liviano: sin sombras ni antialiasing y con menos resolución interna
  const lite = forceLite ?? (mobile || WEAK_GPU.test(gpu));
  const baseDpr = Math.min(window.devicePixelRatio || 1, lite && !mobile ? 1 : 1.5);
  renderer.setPixelRatio(baseDpr);
  renderer.toneMapping = THREE.ACESFilmicToneMapping;
  renderer.toneMappingExposure = 1;
  renderer.shadowMap.enabled = !lite;
  renderer.shadowMap.type = THREE.PCFShadowMap;
  // la escena es casi toda fija: las sombras se recalculan solo cuando se mueve una puerta
  renderer.shadowMap.autoUpdate = false;

  // Fallas que dejan el local en negro: main.js las consulta con failed() y reintenta
  // en modo liviano o sigue sin 3D.
  let failure = null;
  renderer.debug.onShaderError = (gl, program) => {
    failure = failure || 'shader';
    console.warn('Un shader no compiló en esta placa de video:', gl.getProgramInfoLog(program));
  };
  const onLost = () => {
    failure = failure || 'context-lost';
  };
  canvas.addEventListener('webglcontextlost', onLost);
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
  if (!lite) {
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

  const store = buildStore(scene, { shadows: !lite, lite });

  const camera = new THREE.PerspectiveCamera(34, 1, 0.05, 90);

  const composer = new EffectComposer(
    renderer,
    new THREE.WebGLRenderTarget(1, 1, { type: THREE.HalfFloatType, samples: lite ? 0 : 4 }),
  );
  composer.addPass(new RenderPass(scene, camera));
  const bloom = new UnrealBloomPass(new THREE.Vector2(1, 1), 0.75, 0.6, 0.9);
  composer.addPass(bloom);
  composer.addPass(new OutputPass());

  let width = 1;
  let height = 1;

  /* Calidad adaptable: si la placa de video no llega a ~40 cuadros por segundo,
     primero se apaga el antialiasing y después se baja la resolución interna. */
  const DPR_STEPS = [1, 1, 0.82, 0.68, 0.56];
  let quality = lite ? 1 : 0;
  let warmup = 1.2;
  let windowTime = 0;
  let slowStrikes = 0;
  let lastFrameAt = 0;
  const frameTimes = [];
  const LAST = DPR_STEPS.length - 1;

  function setQuality(level) {
    quality = level;
    if (quality >= 1) {
      for (const rt of [composer.renderTarget1, composer.renderTarget2]) {
        if (rt.samples === 0) continue;
        rt.samples = 0;
        rt.dispose();
      }
    }
    resize();
  }

  // al volver a la pestaña los primeros cuadros vienen lentos: no cuentan
  const onVisibility = () => {
    warmup = 1;
    windowTime = 0;
    frameTimes.length = 0;
  };
  document.addEventListener('visibilitychange', onVisibility);

  // dt real entre cuadros (main.js lo recorta para las animaciones; acá hace falta el verdadero)
  function adapt() {
    const now = performance.now();
    const dt = lastFrameAt ? (now - lastFrameAt) / 1000 : 0;
    lastFrameAt = now;
    if (warmup > 0) {
      warmup -= dt;
      return;
    }
    frameTimes.push(dt);
    windowTime += dt;
    if (windowTime < 1.2 || (frameTimes.length < 8 && windowTime < 3)) return;
    frameTimes.sort((a, b) => a - b);
    const median = frameTimes[frameTimes.length >> 1];
    frameTimes.length = 0;
    windowTime = 0;
    if (median > 1 / 42 && quality < LAST) {
      // cuanto más lento, más escalones de una (debajo de ~8 cuadros por segundo, al mínimo)
      const jump = median > 1 / 8 ? LAST : median > 1 / 22 ? 2 : 1;
      setQuality(Math.min(LAST, quality + jump));
      warmup = 0.4; // que se asiente el cambio antes de volver a medir
      slowStrikes = 0;
    } else if (quality === LAST && median > 1 / 12) {
      // ya al mínimo y todavía a menos de 12 cuadros por segundo: esta PC no puede con el 3D
      slowStrikes += median > 1 / 4 ? 2 : 1;
      if (slowStrikes >= 2) failure = failure || 'slow';
    } else {
      slowStrikes = 0;
    }
  }

  function resize() {
    width = window.innerWidth;
    height = window.innerHeight;
    const aspect = width / height;
    renderer.setPixelRatio(baseDpr * DPR_STEPS[quality]);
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
    if (store.update(time, dt, s, reducedMotion)) renderer.shadowMap.needsUpdate = true;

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

    const sceneTarget = composer.readBuffer; // donde quedan la escena y el bloom antes de la salida
    composer.render(dt);
    checkNaN(sceneTarget, dt);
    adapt();
  }

  // Red de seguridad: un NaN en algún shader (en alguna placa) se esparce con el bloom y deja
  // todo en negro sin que se pierda el contexto. Cada ~2 s se lee el píxel central de la imagen
  // HDR; si es NaN o infinito, main.js reintenta en modo liviano o sigue sin 3D.
  const probe = new Uint16Array(4);
  let probeIn = 0.5;
  function checkNaN(target, dt) {
    probeIn -= dt;
    if (probeIn > 0 || failure) return;
    probeIn = 2;
    probe.fill(0);
    renderer.readRenderTargetPixels(target, target.width >> 1, target.height >> 1, 1, 1, probe);
    // half float: exponente en 1 = NaN o infinito
    if (probe.some((h) => (h & 0x7c00) === 0x7c00)) failure = 'nan';
  }

  function dispose() {
    document.removeEventListener('visibilitychange', onVisibility);
    canvas.removeEventListener('webglcontextlost', onLost);
    pmrem.dispose();
    composer.dispose?.();
    renderer.dispose();
    // libera la memoria de la placa enseguida (si el contexto no se perdió ya)
    if (!renderer.getContext().isContextLost()) renderer.forceContextLoss();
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

  // Compila los shaders antes del primer cuadro y en paralelo, sin congelar la página
  // (en Windows cada shader con tantas luces tarda bastante). Se compilan contra el
  // render target del composer para que sean los mismos programas que se usan después.
  renderer.setRenderTarget(composer.readBuffer);
  const ready = renderer.compileAsync(scene, camera).catch(() => {});
  renderer.setRenderTarget(null);

  return { renderer, scene, camera, resize, render, pick, setShift, ready, gpu, lite, dispose, failed: () => failure, quality: () => quality };
}
