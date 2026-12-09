import * as THREE from 'three';
import { RoundedBoxGeometry } from 'three/addons/geometries/RoundedBoxGeometry.js';
import {
  woodFloorTexture,
  sidewalkTexture,
  plasterTexture,
  openSignTexture,
  screenTexture,
  rng,
} from './textures.js';
import { makeCable, roundedPath, makeLightCone, Switch, glyphCurves, neonMaterial } from './effects.js';

/*
  La maqueta del local. Unidades en metros.
  Interior: x ∈ [-4, 4], z ∈ [-3, 3], altura de paredes 3.3.
  Frente vidriado en z = 3, vereda hasta z = 4.7. Lado derecho abierto (corte de maqueta).

  Etapas del scroll (s va de 0 a 6):
    0→1 tablero · 1→2 cableado · 2→3 iluminación · 3→4 exhibición · 4→5 cartel · 5→6 abierto
*/

const WARM = '#ffc78f';
const AMBER = '#ffad42';
const ENERGY = '#3fd6ff';

const clamp01 = (v) => Math.min(1, Math.max(0, v));
const smooth = (a, b, v) => {
  const t = clamp01((v - a) / (b - a));
  return t * t * (3 - 2 * t);
};

export function buildStore(scene, { shadows = true, lite = false } = {}) {
  const root = new THREE.Group();
  scene.add(root);

  const switches = [];
  const cables = [];
  const tickers = [];
  // luces de detalle: en modo liviano no se agregan (cada luz encarece cada píxel del local)
  const detail = (...objs) => {
    if (!lite) root.add(...objs);
  };
  // las sombras solo se recalculan cuando algo que las proyecta se mueve (las puertas)
  let moved = true;
  const turn = (obj, y) => {
    if (obj.rotation.y === y) return;
    obj.rotation.y = y;
    moved = true;
  };

  /* ---------------------------------------------------------------- */
  /* Materiales                                                        */
  /* ---------------------------------------------------------------- */
  const plaster = plasterTexture(3, 0.06);
  const concreteTex = plasterTexture(11, 0.14);
  const floorTex = woodFloorTexture();
  floorTex.repeat.set(5, 3);
  const walkTex = sidewalkTexture();
  walkTex.repeat.set(5.75, 0.95);

  const M = {
    slabTop: new THREE.MeshStandardMaterial({ color: '#8f8b85', roughness: 0.92, map: concreteTex }),
    slabMid: new THREE.MeshStandardMaterial({ color: '#5f5b56', roughness: 0.95, map: concreteTex }),
    earth: new THREE.MeshStandardMaterial({ color: '#4a3326', roughness: 1, map: concreteTex }),
    floor: new THREE.MeshStandardMaterial({ map: floorTex, roughness: 0.55, metalness: 0 }),
    walk: new THREE.MeshStandardMaterial({ map: walkTex, roughness: 0.85 }),
    asphalt: new THREE.MeshStandardMaterial({ color: '#1d1f23', roughness: 0.75 }),
    wall: new THREE.MeshStandardMaterial({ color: '#e3ddd2', roughness: 0.9, map: plaster }),
    accent: new THREE.MeshStandardMaterial({ color: '#244240', roughness: 0.85, map: plaster }),
    facade: new THREE.MeshStandardMaterial({ color: '#25282e', roughness: 0.7, map: plaster }),
    metalDark: new THREE.MeshStandardMaterial({ color: '#16181c', roughness: 0.45, metalness: 0.6 }),
    beam: new THREE.MeshStandardMaterial({ color: '#2b2c30', roughness: 0.7 }),
    woodLight: new THREE.MeshStandardMaterial({ color: '#c9a27a', roughness: 0.6, map: concreteTex }),
    woodDark: new THREE.MeshStandardMaterial({ color: '#7a5236', roughness: 0.6 }),
    counter: new THREE.MeshStandardMaterial({ color: '#1f3b35', roughness: 0.6 }),
    panel: new THREE.MeshStandardMaterial({ color: '#c3c7cd', roughness: 0.4, metalness: 0.55 }),
    panelInner: new THREE.MeshStandardMaterial({ color: '#7d828a', roughness: 0.6, metalness: 0.3 }),
    breaker: new THREE.MeshStandardMaterial({ color: '#f1efea', roughness: 0.5 }),
    lever: new THREE.MeshStandardMaterial({ color: '#2a2d33', roughness: 0.5 }),
    glass: new THREE.MeshPhysicalMaterial({
      color: '#a9c2d4',
      roughness: 0.04,
      metalness: 0,
      transparent: true,
      opacity: 0.16,
      envMapIntensity: 2.2,
      depthWrite: false,
    }),
    pot: new THREE.MeshStandardMaterial({ color: '#b8674a', roughness: 0.8 }),
    leaf: new THREE.MeshStandardMaterial({ color: '#3f6b4a', roughness: 0.75, flatShading: true }),
    leaf2: new THREE.MeshStandardMaterial({ color: '#5a8a5c', roughness: 0.75, flatShading: true }),
    cord: new THREE.MeshStandardMaterial({ color: '#111', roughness: 0.6 }),
  };

  /* ---------------------------------------------------------------- */
  /* Helpers                                                           */
  /* ---------------------------------------------------------------- */
  function block(parent, mat, [x0, x1], [y0, y1], [z0, z1], { cast = true, receive = true, round = 0 } = {}) {
    const w = x1 - x0;
    const h = y1 - y0;
    const d = z1 - z0;
    const geo = round > 0 ? new RoundedBoxGeometry(w, h, d, 2, round) : new THREE.BoxGeometry(w, h, d);
    const m = new THREE.Mesh(geo, mat);
    m.position.set((x0 + x1) / 2, (y0 + y1) / 2, (z0 + z1) / 2);
    m.castShadow = cast && shadows;
    m.receiveShadow = receive;
    parent.add(m);
    return m;
  }

  function cyl(parent, mat, r0, r1, h, [x, y, z], seg = 24) {
    const m = new THREE.Mesh(new THREE.CylinderGeometry(r0, r1, h, seg), mat);
    m.position.set(x, y, z);
    m.castShadow = shadows;
    m.receiveShadow = true;
    parent.add(m);
    return m;
  }

  function addSwitch(opts) {
    const sw = new Switch(opts);
    switches.push(sw);
    return sw;
  }

  function configureSpotShadow(light, size = 1024, far = 8) {
    if (!shadows) return;
    light.castShadow = true;
    light.shadow.mapSize.set(size, size);
    light.shadow.camera.near = 0.05;
    light.shadow.camera.far = far;
    light.shadow.bias = -0.0004;
    light.shadow.normalBias = 0.02;
  }

  /* ---------------------------------------------------------------- */
  /* Losa / terreno (corte de maqueta)                                 */
  /* ---------------------------------------------------------------- */
  const X = [-4.6, 4.6];
  const Z = [-3.6, 4.9];
  block(root, M.slabTop, X, [-0.14, 0], Z, { cast: false });
  block(root, M.slabMid, [X[0] + 0.01, X[1] - 0.01], [-0.5, -0.14], [Z[0] + 0.01, Z[1] - 0.01], { cast: false });
  block(root, M.earth, [X[0] + 0.02, X[1] - 0.02], [-0.95, -0.5], [Z[0] + 0.02, Z[1] - 0.02], { cast: false });

  // piso de madera
  block(root, M.floor, [-4, 4], [0, 0.03], [-3, 3], { cast: false });
  // vereda + cordón + calle
  block(root, M.walk, [-4.6, 4.6], [0, 0.07], [3.2, 4.68], { cast: false });
  block(root, M.slabTop, [-4.6, 4.6], [0, 0.08], [4.62, 4.72], { cast: false });
  block(root, M.asphalt, [-4.6, 4.6], [-0.03, 0.005], [4.72, 4.9], { cast: false });

  /* ---------------------------------------------------------------- */
  /* Paredes, vigas y frente                                           */
  /* ---------------------------------------------------------------- */
  const H = 3.3;
  block(root, M.wall, [-4.2, 4.2], [0, H], [-3.2, -3.0]); // fondo
  block(root, M.wall, [-4.2, -4.0], [0, H], [-3.0, 3.0]); // izquierda
  block(root, M.facade, [4.0, 4.2], [0, H], [1.6, 3.2]); // retorno derecho
  block(root, M.beam, [4.0, 4.2], [3.05, H], [-3.0, 1.6]); // viga borde derecho
  block(root, M.accent, [-3.75, 0.75], [0, 2.75], [-3.0, -2.985], { cast: false }); // paño de color

  for (const z of [-1.6, 0.6]) block(root, M.beam, [-4.0, 4.0], [3.08, 3.28], [z - 0.07, z + 0.07]);

  // Frente (z 3.0 → 3.2)
  const FZ = [3.0, 3.2];
  block(root, M.facade, [-4.2, -3.5], [0, 2.6], FZ);
  block(root, M.facade, [3.5, 4.2], [0, 2.6], FZ);
  block(root, M.facade, [-3.5, -0.65], [0, 0.35], FZ);
  block(root, M.facade, [0.65, 3.5], [0, 0.35], FZ);
  block(root, M.facade, [-4.32, 4.32], [2.6, 3.36], [3.0, 3.32]); // marquesina del cartel
  block(root, M.metalDark, [-4.32, 4.32], [2.58, 2.62], [3.0, 3.34], { cast: false });

  // vidrios
  const glassPanes = [
    [[-3.5, -0.65], [0.35, 2.6]],
    [[0.65, 3.5], [0.35, 2.6]],
  ];
  for (const [[x0, x1], [y0, y1]] of glassPanes) {
    const g = new THREE.Mesh(new THREE.PlaneGeometry(x1 - x0, y1 - y0), M.glass);
    g.position.set((x0 + x1) / 2, (y0 + y1) / 2, 3.1);
    g.renderOrder = 5;
    root.add(g);
  }
  // carpintería
  const mull = (x0, x1, y0, y1) => block(root, M.metalDark, [x0, x1], [y0, y1], [3.06, 3.14]);
  mull(-3.52, -3.46, 0.35, 2.6);
  mull(-2.1, -2.04, 0.35, 2.6);
  mull(-0.68, -0.6, 0, 2.6);
  mull(0.6, 0.68, 0, 2.6);
  mull(2.04, 2.1, 0.35, 2.6);
  mull(3.46, 3.52, 0.35, 2.6);
  mull(-0.6, 0.6, 2.26, 2.32);
  mull(-3.5, -0.68, 0.33, 0.38);
  mull(0.68, 3.5, 0.33, 0.38);

  // puerta vidriada: se abre hacia adentro en "Abierto"
  const doorFront = new THREE.Group();
  doorFront.position.set(-0.6, 0, 3.1);
  root.add(doorFront);
  const doorGlass = new THREE.Mesh(new THREE.PlaneGeometry(1.2, 2.24), M.glass);
  doorGlass.position.set(0.6, 0.04 + 1.12, 0);
  doorGlass.renderOrder = 5;
  doorFront.add(doorGlass);
  block(doorFront, M.metalDark, [0, 0.05], [0.04, 2.28], [-0.025, 0.025]);
  block(doorFront, M.metalDark, [1.15, 1.2], [0.04, 2.28], [-0.025, 0.025]);
  block(doorFront, M.metalDark, [0, 1.2], [0.04, 0.14], [-0.025, 0.025]);
  block(doorFront, M.metalDark, [0, 1.2], [2.2, 2.28], [-0.025, 0.025]);
  block(doorFront, M.metalDark, [1.02, 1.06], [0.9, 1.5], [0.03, 0.07]); // manija
  tickers.push((t, dt, s) => {
    turn(doorFront, 1.15 * smooth(5.55, 5.95, s));
  });

  // apliques de fachada (bañan los pilares con luz)
  for (const x of [-3.85, 3.85]) {
    block(root, M.metalDark, [x - 0.07, x + 0.07], [2.02, 2.26], [3.2, 3.3], { round: 0.02 });
    const glowMat = new THREE.MeshStandardMaterial({ color: '#333', emissive: WARM, emissiveIntensity: 0 });
    const slitDown = new THREE.Mesh(new THREE.PlaneGeometry(0.1, 0.06), glowMat);
    slitDown.rotation.x = Math.PI / 2;
    slitDown.position.set(x, 2.015, 3.25);
    root.add(slitDown);
    const slitUp = slitDown.clone();
    slitUp.rotation.x = -Math.PI / 2;
    slitUp.position.y = 2.265;
    root.add(slitUp);
    const down = new THREE.SpotLight(WARM, 0, 0, 0.42, 0.8, 2);
    down.position.set(x, 2.0, 3.3);
    down.target.position.set(x, 0, 3.42);
    const upL = new THREE.SpotLight(WARM, 0, 0, 0.35, 0.8, 2);
    upL.position.set(x, 2.28, 3.3);
    upL.target.position.set(x, 3.4, 3.36);
    root.add(down, down.target);
    detail(upL, upL.target);
    addSwitch({
      at: 4.36,
      duration: 0.7,
      pattern: 'lamp',
      apply: (lv) => {
        glowMat.emissiveIntensity = lv * 5;
        down.intensity = lv * 2.8;
        upL.intensity = lv * 1.2;
      },
    });
  }

  /* ---------------------------------------------------------------- */
  /* Tablero eléctrico (pared izquierda)                               */
  /* ---------------------------------------------------------------- */
  const PZ = [0.4, 1.2];
  const PY = [1.0, 2.0];
  block(root, M.panel, [-4.0, -3.9], PY, PZ);
  block(root, M.panel, [-3.9, -3.76], [PY[1] - 0.04, PY[1]], PZ);
  block(root, M.panel, [-3.9, -3.76], [PY[0], PY[0] + 0.04], PZ);
  block(root, M.panel, [-3.9, -3.76], PY, [PZ[0], PZ[0] + 0.04]);
  block(root, M.panel, [-3.9, -3.76], PY, [PZ[1] - 0.04, PZ[1]]);
  block(root, M.panelInner, [-3.9, -3.895], [PY[0] + 0.04, PY[1] - 0.04], [PZ[0] + 0.04, PZ[1] - 0.04], { cast: false });

  // rieles DIN
  for (const ry of [1.68, 1.32]) block(root, M.metalDark, [-3.895, -3.885], [ry - 0.02, ry + 0.02], [0.46, 1.14], { cast: false });

  const ledGeo = new THREE.SphereGeometry(0.009, 10, 8);
  for (let row = 0; row < 2; row++) {
    for (let k = 0; k < 6; k++) {
      const y = row === 0 ? 1.68 : 1.32;
      const z = 0.54 + k * 0.1;
      block(root, M.breaker, [-3.885, -3.83], [y - 0.075, y + 0.075], [z - 0.042, z + 0.042], { cast: false });
      const lever = block(root, M.lever, [-3.83, -3.8], [y - 0.02, y + 0.02], [z - 0.014, z + 0.014], { cast: false });
      const ledMat = new THREE.MeshStandardMaterial({ color: '#203024', emissive: '#4dff7a', emissiveIntensity: 0 });
      const led = new THREE.Mesh(ledGeo, ledMat);
      led.position.set(-3.83, y + 0.055, z);
      root.add(led);
      const i = row * 6 + k;
      addSwitch({
        at: 0.56 + i * 0.022,
        duration: 0.22,
        pattern: 'linear',
        apply: (lv) => {
          lever.position.y = y + (lv - 0.5) * 0.06;
          ledMat.emissiveIntensity = lv * 5;
        },
      });
    }
  }

  // puerta del tablero (bisagra del lado del frente)
  const doorPivot = new THREE.Group();
  doorPivot.position.set(-3.748, 1.5, 1.2);
  root.add(doorPivot);
  const door = block(doorPivot, M.panel, [-0.012, 0.012], [-0.5, 0.5], [-0.8, 0]);
  door.castShadow = shadows;
  const warn = new THREE.Mesh(
    new THREE.CircleGeometry(0.06, 3),
    new THREE.MeshStandardMaterial({ color: '#f2c230', roughness: 0.6 }),
  );
  warn.rotation.set(0, Math.PI / 2, Math.PI / 2);
  warn.position.set(0.014, 0.25, -0.4);
  doorPivot.add(warn);

  const panelLight = new THREE.PointLight('#c8ffd6', 0, 3.5, 2);
  panelLight.position.set(-2.9, 1.7, 0.85);
  detail(panelLight);
  addSwitch({ at: 0.58, duration: 0.5, pattern: 'led', apply: (lv) => (panelLight.intensity = lv * 0.45) });

  tickers.push((t, dt, s) => {
    turn(doorPivot, -1.95 * smooth(0.12, 0.55, s));
  });

  /* ---------------------------------------------------------------- */
  /* Cables (la energía sale del tablero)                              */
  /* ---------------------------------------------------------------- */
  const WX = -3.975;
  const cablePaths = [
    // a las colgantes (viga z=0.6)
    [[WX, 2.0, 0.69], [WX, 3.15, 0.69], [0.6, 3.15, 0.69]],
    // al riel de spots y la barra del mostrador (viga z=-1.6)
    [[WX, 2.0, 0.82], [WX, 3.15, 0.82], [WX, 3.15, -1.51], [3.3, 3.15, -1.51]],
    // a las estanterías (zócalo + subida)
    [[WX, 1.0, 0.95], [WX, 0.2, 0.95], [WX, 0.2, -2.962], [0.76, 0.2, -2.962], [0.76, 2.32, -2.962]],
    // al cartel de la marquesina
    [[WX, 2.0, 1.05], [WX, 2.82, 1.05], [WX, 2.82, 2.975], [0.0, 2.82, 2.975], [0.0, 2.82, 3.3]],
  ];
  cablePaths.forEach((pts, k) => {
    const mesh = makeCable(roundedPath(pts, 0.12), { glow: ENERGY });
    root.add(mesh);
    cables.push({ mesh, start: 1.06 + k * 0.07, span: 0.72 });
  });

  /* ---------------------------------------------------------------- */
  /* Mesa exhibidora + colgantes                                       */
  /* ---------------------------------------------------------------- */
  block(root, M.counter, [-1.5, 0.3], [0.03, 0.86], [0.3, 0.9], { round: 0.02 });
  block(root, M.woodLight, [-1.62, 0.42], [0.86, 0.92], [0.18, 1.02], { round: 0.015 });

  const palette = ['#c8553d', '#e8c07d', '#5b8e7d', '#2f4858', '#f2e8cf', '#8a5a44', '#d9a441', '#6c7a89', '#a3b9a1'];
  const R = rng(42);
  const prodMats = palette.map((c) => new THREE.MeshStandardMaterial({ color: c, roughness: 0.65 }));
  const pick = () => prodMats[Math.floor(R() * prodMats.length)];

  // productos sobre la mesa
  for (let i = 0; i < 7; i++) {
    const x = -1.45 + i * 0.27 + R() * 0.05;
    const z = 0.35 + R() * 0.45;
    const h = 0.08 + R() * 0.22;
    if (R() > 0.5) cyl(root, pick(), 0.05, 0.05, h, [x, 0.92 + h / 2, z], 18);
    else block(root, pick(), [x - 0.07, x + 0.07], [0.92, 0.92 + h], [z - 0.06, z + 0.06], { round: 0.008 });
  }

  const pendantXs = [-1.35, -0.6, 0.15];
  pendantXs.forEach((x, k) => {
    const z = 0.6;
    cyl(root, M.cord, 0.006, 0.006, 0.72, [x, 3.08 - 0.36, z], 6);
    const shadeGeo = new THREE.CylinderGeometry(0.05, 0.2, 0.24, 32, 1, true);
    const outer = new THREE.Mesh(
      shadeGeo,
      new THREE.MeshStandardMaterial({ color: '#1f3b35', roughness: 0.4, metalness: 0.35, side: THREE.FrontSide }),
    );
    outer.position.set(x, 2.24, z);
    outer.castShadow = shadows;
    root.add(outer);
    const innerMat = new THREE.MeshStandardMaterial({
      color: '#e8d9c0',
      roughness: 0.5,
      side: THREE.BackSide,
      emissive: WARM,
      emissiveIntensity: 0,
    });
    const inner = new THREE.Mesh(shadeGeo, innerMat);
    inner.position.copy(outer.position);
    root.add(inner);
    cyl(root, M.metalDark, 0.05, 0.05, 0.04, [x, 2.37, z], 16);

    const bulbMat = new THREE.MeshStandardMaterial({ color: '#f4efe6', emissive: WARM, emissiveIntensity: 0 });
    const bulb = new THREE.Mesh(new THREE.SphereGeometry(0.055, 20, 14), bulbMat);
    bulb.position.set(x, 2.135, z);
    root.add(bulb);

    const spot = new THREE.SpotLight(WARM, 0, 0, 0.78, 0.65, 2);
    spot.position.set(x, 2.15, z);
    spot.target.position.set(x, 0, z);
    configureSpotShadow(spot, 1024, 4);
    root.add(spot, spot.target);

    const cone = makeLightCone({ top: 0.19, bottom: 0.78, height: 1.2, color: WARM });
    cone.position.set(x, 2.12, z);
    root.add(cone);

    addSwitch({
      at: 2.28 + k * 0.14,
      duration: 0.9,
      pattern: 'lamp',
      apply: (lv) => {
        spot.intensity = lv * 6;
        bulbMat.emissiveIntensity = lv * 9;
        innerMat.emissiveIntensity = lv * 0.9;
        cone.userData.uniforms.uIntensity.value = lv;
      },
    });
  });

  // luz general de techo (relleno suave)
  const fill = new THREE.RectAreaLight('#ffe2c2', 0, 7.6, 5.6);
  fill.position.set(0, 3.0, 0);
  fill.lookAt(0, 0, 0);
  detail(fill);
  const fillLite = new THREE.PointLight('#ffe2c2', 0, 0, 2);
  fillLite.position.set(0, 2.9, 0);
  if (lite) root.add(fillLite);
  addSwitch({
    at: 2.72,
    duration: 1.4,
    pattern: 'led',
    apply: (lv) => {
      fill.intensity = lv * 0.55;
      fillLite.intensity = lv * 7;
    },
  });

  /* ---------------------------------------------------------------- */
  /* Estanterías con tiras LED + spots sobre riel                      */
  /* ---------------------------------------------------------------- */
  const SZ = [-2.94, -2.56];
  for (const x of [-3.6, -1.5, 0.6]) block(root, M.woodDark, [x - 0.02, x + 0.02], [0.03, 2.6], SZ);
  const boards = [0.45, 1.05, 1.65, 2.25];
  for (const y of boards) {
    block(root, M.woodLight, [-3.64, 0.64], [y - 0.018, y + 0.018], SZ);
    // productos en cada tramo, sin pisar los parantes
    for (const [a, b] of [[-3.54, -1.56], [-1.44, 0.54]]) {
      let x = a + R() * 0.05;
      while (true) {
        const w = 0.1 + R() * 0.2;
        const h = 0.1 + R() * (y === 2.25 ? 0.3 : 0.36);
        if (x + w > b) break;
        const z = -2.75 + (R() - 0.5) * 0.08;
        if (R() > 0.72) cyl(root, pick(), w * 0.35, w * 0.35, h, [x + w / 2, y + 0.018 + h / 2, z], 16);
        else block(root, pick(), [x, x + w], [y + 0.018, y + 0.018 + h], [z - 0.1, z + 0.1], { round: 0.006 });
        x += w + 0.03 + R() * 0.08;
      }
    }
  }

  // tiras LED bajo los estantes 1.05 / 1.65 / 2.25
  [1.05, 1.65, 2.25].forEach((y, k) => {
    const stripMat = new THREE.MeshStandardMaterial({ color: '#ddd', emissive: '#ffd7a3', emissiveIntensity: 0 });
    block(root, stripMat, [-3.56, 0.56], [y - 0.03, y - 0.018], [-2.62, -2.59], { cast: false });
    const rect = new THREE.RectAreaLight('#ffd7a3', 0, 4.1, 0.06);
    rect.position.set(-1.5, y - 0.035, -2.7);
    rect.lookAt(-1.5, y - 1, -2.72);
    detail(rect);
    addSwitch({
      at: 3.22 + k * 0.1,
      duration: 0.5,
      pattern: 'led',
      apply: (lv) => {
        stripMat.emissiveIntensity = lv * 3.5;
        rect.intensity = lv * 4.5;
      },
    });
  });

  // riel de spots (viga z=-1.6)
  block(root, M.metalDark, [-3.4, 0.4], [3.02, 3.08], [-1.64, -1.56], { cast: false });
  [-2.9, -1.5, -0.1].forEach((x, k) => {
    const head = new THREE.Group();
    head.position.set(x, 2.96, -1.6);
    root.add(head);
    const target = new THREE.Vector3(x, 1.4, -2.95);
    head.lookAt(target);
    const body = new THREE.Mesh(new THREE.CylinderGeometry(0.045, 0.055, 0.18, 18), M.metalDark);
    body.rotation.x = Math.PI / 2;
    body.position.z = 0.06;
    head.add(body);
    const lensMat = new THREE.MeshStandardMaterial({ color: '#333', emissive: WARM, emissiveIntensity: 0 });
    const lens = new THREE.Mesh(new THREE.CircleGeometry(0.044, 18), lensMat);
    lens.position.z = 0.152;
    head.add(lens);

    const spot = new THREE.SpotLight('#ffd9ad', 0, 0, 0.42, 0.6, 2);
    spot.position.set(x, 2.96, -1.6);
    spot.target.position.copy(target);
    root.add(spot, spot.target);
    addSwitch({
      at: 3.56 + k * 0.07,
      duration: 0.45,
      pattern: 'led',
      apply: (lv) => {
        spot.intensity = lv * 4.5;
        lensMat.emissiveIntensity = lv * 6;
      },
    });
  });

  /* ---------------------------------------------------------------- */
  /* Mostrador                                                         */
  /* ---------------------------------------------------------------- */
  block(root, M.counter, [2.35, 3.75], [0.03, 0.95], [-2.55, -0.55], { round: 0.02 });
  block(root, M.woodLight, [2.28, 3.82], [0.95, 1.0], [-2.62, -0.48], { round: 0.012 });

  // caja registradora
  cyl(root, M.metalDark, 0.02, 0.05, 0.16, [2.9, 1.08, -1.3], 12);
  const screenMat = new THREE.MeshStandardMaterial({
    color: '#0b0f14',
    emissive: '#ffffff',
    emissiveMap: screenTexture(),
    emissiveIntensity: 0,
    roughness: 0.25,
  });
  const screen = new THREE.Group();
  screen.position.set(2.9, 1.3, -1.3);
  screen.rotation.order = 'YXZ';
  screen.rotation.y = -0.85; // mira hacia el salón y el frente
  screen.rotation.x = -0.12;
  root.add(screen);
  const screenBack = new THREE.Mesh(new RoundedBoxGeometry(0.42, 0.3, 0.03, 2, 0.01), M.metalDark);
  screenBack.castShadow = shadows;
  screen.add(screenBack);
  const screenFace = new THREE.Mesh(new THREE.PlaneGeometry(0.38, 0.26), screenMat);
  screenFace.position.z = 0.016;
  screen.add(screenFace);

  // barra colgante sobre el mostrador
  cyl(root, M.cord, 0.004, 0.004, 0.66, [2.6, 2.75, -1.6], 4);
  cyl(root, M.cord, 0.004, 0.004, 0.66, [3.5, 2.75, -1.6], 4);
  block(root, M.metalDark, [2.45, 3.65], [2.38, 2.44], [-1.64, -1.56], { round: 0.01 });
  const barMat = new THREE.MeshStandardMaterial({ color: '#ddd', emissive: WARM, emissiveIntensity: 0 });
  block(root, barMat, [2.48, 3.62], [2.372, 2.38], [-1.62, -1.58], { cast: false });
  const barLight = new THREE.RectAreaLight(WARM, 0, 1.15, 0.06);
  barLight.position.set(3.05, 2.36, -1.6);
  barLight.lookAt(3.05, 0, -1.6);
  detail(barLight);
  addSwitch({
    at: 3.78,
    duration: 0.6,
    pattern: 'led',
    apply: (lv) => {
      barMat.emissiveIntensity = lv * 6;
      barLight.intensity = lv * 22;
      screenMat.emissiveIntensity = lv * 1.6;
    },
  });

  /* ---------------------------------------------------------------- */
  /* Plantas                                                           */
  /* ---------------------------------------------------------------- */
  const leafGeo = new THREE.IcosahedronGeometry(1, 1);
  function plant(x, z, scale = 1, potH = 0.42) {
    const g = new THREE.Group();
    g.position.set(x, 0, z);
    root.add(g);
    cyl(g, M.pot, 0.19 * scale, 0.15 * scale, potH * scale, [0, (potH * scale) / 2 + 0.03, 0], 20);
    const n = 6;
    for (let i = 0; i < n; i++) {
      const leaf = new THREE.Mesh(leafGeo, i % 2 ? M.leaf : M.leaf2);
      const a = (i / n) * Math.PI * 2 + R();
      const rad = 0.12 * scale;
      leaf.position.set(Math.cos(a) * rad, (potH + 0.18 + R() * 0.35) * scale, Math.sin(a) * rad);
      leaf.scale.setScalar((0.13 + R() * 0.08) * scale);
      leaf.scale.y *= 1.3;
      leaf.castShadow = shadows;
      g.add(leaf);
    }
    return g;
  }
  plant(-3.55, 2.5, 1.15);
  plant(3.55, 0.05, 1.0);

  // canteros en la vereda
  for (const x of [-1.05, 1.05]) {
    block(root, M.facade, [x - 0.24, x + 0.24], [0.07, 0.5], [3.35, 3.8], { round: 0.02 });
    const g = plant(x, 3.57, 0.9, 0.0);
    g.position.y = 0.42;
    g.children[0].visible = false;
  }

  /* ---------------------------------------------------------------- */
  /* Vereda: banco + farol                                             */
  /* ---------------------------------------------------------------- */
  block(root, M.woodDark, [-3.35, -1.95], [0.42, 0.47], [3.95, 4.35], { round: 0.01 });
  block(root, M.metalDark, [-3.25, -3.19], [0.07, 0.42], [4.0, 4.3]);
  block(root, M.metalDark, [-2.11, -2.05], [0.07, 0.42], [4.0, 4.3]);

  // farol en la esquina izquierda: ilumina el banco
  const LAMP = { x: -4.25, z: 4.42 };
  const HX = LAMP.x + 0.725;
  cyl(root, M.metalDark, 0.045, 0.06, 3.5, [LAMP.x, 0.07 + 1.75, LAMP.z], 14);
  const arm = cyl(root, M.metalDark, 0.025, 0.025, 0.7, [LAMP.x + 0.35, 3.5, LAMP.z], 10);
  arm.rotation.z = Math.PI / 2;
  block(root, M.metalDark, [HX - 0.225, HX + 0.225], [3.42, 3.52], [LAMP.z - 0.13, LAMP.z + 0.13], { round: 0.03 });
  const lampLensMat = new THREE.MeshStandardMaterial({ color: '#555', emissive: '#ffb468', emissiveIntensity: 0 });
  const lampLens = new THREE.Mesh(new THREE.PlaneGeometry(0.4, 0.2), lampLensMat);
  lampLens.rotation.x = Math.PI / 2;
  lampLens.position.set(HX, 3.415, LAMP.z);
  root.add(lampLens);
  const street = new THREE.SpotLight('#ffb468', 0, 0, 0.82, 0.7, 2);
  street.position.set(HX, 3.38, LAMP.z);
  street.target.position.set(HX + 0.3, 0, LAMP.z - 0.3);
  configureSpotShadow(street, 1024, 6);
  root.add(street, street.target);
  const streetCone = makeLightCone({ top: 0.14, bottom: 1.85, height: 3.3, color: '#ffb468' });
  streetCone.position.set(HX, 3.4, LAMP.z);
  root.add(streetCone);
  addSwitch({
    at: 5.28,
    duration: 1.6,
    pattern: 'sodium',
    apply: (lv) => {
      street.intensity = lv * 22;
      lampLensMat.emissiveIntensity = lv * 6;
      streetCone.userData.uniforms.uIntensity.value = lv * 0.8;
    },
  });

  /* ---------------------------------------------------------------- */
  /* Cartel de neón en la marquesina: ⚡ TECTON                        */
  /* ---------------------------------------------------------------- */
  const LH = 0.42;
  const LW = 0.3;
  const GAP = 0.12;
  const word = ['T', 'E', 'C', 'T', 'O', 'N'];
  const boltW = 0.74 * LH;
  const totalW = word.length * LW + (word.length - 1) * GAP + 0.22 + boltW;
  let cursor = -totalW / 2;
  const NZ = 3.37;
  const NY = 2.76;
  const neonLevels = [];

  function neonGlyph(ch, x, color, width) {
    const mat = neonMaterial(color);
    const g = new THREE.Group();
    g.position.set(x, NY, NZ);
    root.add(g);
    for (const curve of glyphCurves(ch, width, LH)) {
      const tube = new THREE.Mesh(new THREE.TubeGeometry(curve, 96, 0.019, 10, curve.closed ?? false), mat);
      g.add(tube);
      // sombra/soporte: tubo oscuro detrás
      const back = new THREE.Mesh(new THREE.TubeGeometry(curve, 48, 0.012, 6, curve.closed ?? false), M.metalDark);
      back.position.z = -0.03;
      g.add(back);
    }
    return mat;
  }

  const boltMat = neonGlyph('BOLT', cursor, ENERGY, boltW);
  cursor += boltW + 0.22;
  addSwitch({
    at: 4.3,
    duration: 1.1,
    pattern: 'neon',
    apply: (lv) => {
      boltMat.emissiveIntensity = lv * 2.4;
      boltMat.color.setScalar(0.85 - lv * 0.75);
      neonLevels[0] = lv;
    },
  });
  word.forEach((ch, k) => {
    const mat = neonGlyph(ch, cursor, AMBER, LW);
    cursor += LW + GAP;
    addSwitch({
      at: 4.44 + k * 0.055,
      duration: 1.2 + R() * 0.4,
      pattern: 'neon',
      apply: (lv) => {
        mat.emissiveIntensity = lv * 2.6;
        mat.color.setScalar(0.85 - lv * 0.65);
        neonLevels[k + 1] = lv;
      },
    });
  });

  const neonLight = new THREE.PointLight(AMBER, 0, 7, 2);
  neonLight.position.set(0, 2.9, 3.95);
  root.add(neonLight);
  const neonFill = new THREE.PointLight(ENERGY, 0, 3, 2);
  neonFill.position.set(-1.3, 2.9, 3.7);
  detail(neonFill);
  tickers.push(() => {
    const avg = neonLevels.slice(1).reduce((a, b) => a + (b || 0), 0) / word.length;
    neonLight.intensity = avg * 4.5;
    neonFill.intensity = (neonLevels[0] || 0) * 0.9;
  });

  /* ---------------------------------------------------------------- */
  /* "ABIERTO" en la vidriera                                          */
  /* ---------------------------------------------------------------- */
  const openMat = new THREE.MeshBasicMaterial({
    map: openSignTexture(),
    transparent: true,
    color: new THREE.Color('#3a2a30'),
    depthWrite: false,
  });
  const openSign = new THREE.Mesh(new THREE.PlaneGeometry(0.66, 0.25), openMat);
  openSign.position.set(2.05, 1.85, 2.93);
  root.add(openSign);
  cyl(root, M.cord, 0.002, 0.002, 0.45, [1.8, 2.2, 2.93], 4);
  cyl(root, M.cord, 0.002, 0.002, 0.45, [2.3, 2.2, 2.93], 4);
  const openLight = new THREE.PointLight('#ff4d7a', 0, 2.6, 2);
  openLight.position.set(2.05, 1.85, 3.25);
  detail(openLight);
  const pink = new THREE.Color('#ff3d6e');
  const dim = new THREE.Color('#3a2a30');
  addSwitch({
    at: 5.55,
    duration: 1.0,
    pattern: 'neon',
    apply: (lv) => {
      openMat.color.copy(dim).lerp(pink.clone().multiplyScalar(4.5), lv);
      openLight.intensity = lv * 1.2;
    },
  });

  /* ---------------------------------------------------------------- */
  /* Polvo flotando en la luz                                          */
  /* ---------------------------------------------------------------- */
  const DUST = 380;
  const dustPos = new Float32Array(DUST * 3);
  const dustSeed = new Float32Array(DUST);
  for (let i = 0; i < DUST; i++) {
    dustPos[i * 3] = -3.6 + R() * 7.2;
    dustPos[i * 3 + 1] = 0.3 + R() * 2.7;
    dustPos[i * 3 + 2] = -2.7 + R() * 5.4;
    dustSeed[i] = R() * 100;
  }
  const dustGeo = new THREE.BufferGeometry();
  dustGeo.setAttribute('position', new THREE.BufferAttribute(dustPos, 3));
  const dustMat = new THREE.PointsMaterial({
    color: '#ffd9a8',
    size: 0.018,
    transparent: true,
    opacity: 0,
    depthWrite: false,
    blending: THREE.AdditiveBlending,
  });
  const dust = new THREE.Points(dustGeo, dustMat);
  root.add(dust);
  const basePos = dustPos.slice();
  tickers.push((t, dt, s) => {
    dustMat.opacity = smooth(2.3, 3.0, s) * 0.55;
    if (dustMat.opacity <= 0) return;
    for (let i = 0; i < DUST; i++) {
      const sd = dustSeed[i];
      dustPos[i * 3] = basePos[i * 3] + Math.sin(t * 0.13 + sd) * 0.12;
      dustPos[i * 3 + 1] = basePos[i * 3 + 1] + Math.sin(t * 0.09 + sd * 1.7) * 0.15;
      dustPos[i * 3 + 2] = basePos[i * 3 + 2] + Math.cos(t * 0.11 + sd) * 0.12;
    }
    dustGeo.attributes.position.needsUpdate = true;
  });

  /* ---------------------------------------------------------------- */
  /* Update                                                            */
  /* ---------------------------------------------------------------- */
  function update(time, dt, s, reducedMotion) {
    for (const sw of switches) sw.update(s, dt, reducedMotion);
    for (const c of cables) {
      const u = c.mesh.userData.uniforms;
      u.uFill.value = clamp01((s - c.start) / c.span);
      u.uTime.value = reducedMotion ? 0 : time;
      // brillo fuerte mientras viaja la energía, después queda tenue
      u.uPower.value = 1 - 0.6 * smooth(2.2, 3.2, s) - 0.15 * smooth(5.0, 6.0, s);
    }
    for (const fn of tickers) fn(time, dt, s);
    const shadowsDirty = moved;
    moved = false;
    return shadowsDirty;
  }

  return { root, update };
}
