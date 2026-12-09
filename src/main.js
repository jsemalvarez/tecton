import './style.css';
import { createExperience } from './scene/experience.js';
import { STAGES } from './scene/camera.js';

const root = document.documentElement;
const reducedMotion = window.matchMedia('(prefers-reduced-motion: reduce)').matches;
const lowPower = window.matchMedia('(max-width: 900px), (pointer: coarse)').matches;

let canvas = document.getElementById('scene');
const stories = [...document.querySelectorAll('.story')];
const contact = document.getElementById('contacto');
const footer = document.getElementById('footer');

/* ------------------------------------------------------------------ */
/* Scroll → etapa (s = 0…6)                                            */
/* Cada etapa queda completa cuando su sección está centrada.          */
/* ------------------------------------------------------------------ */
let anchors = [];

function measure() {
  const vh = window.innerHeight;
  anchors = stories.map((el, i) => {
    if (i === 0) return 0;
    const top = el.getBoundingClientRect().top + window.scrollY;
    return top + el.offsetHeight / 2 - vh / 2;
  });
}

function stageFromScroll(y) {
  if (y <= anchors[0]) return 0;
  for (let i = 0; i < anchors.length - 1; i++) {
    if (y < anchors[i + 1]) return i + (y - anchors[i]) / (anchors[i + 1] - anchors[i]);
  }
  return STAGES;
}

/* ------------------------------------------------------------------ */
/* Enlaces internos con scroll animado: al pasar, el local se enciende */
/* ------------------------------------------------------------------ */
let autoScroll = null;

function scrollToY(target, duration, done) {
  const max = document.documentElement.scrollHeight - window.innerHeight;
  target = Math.min(max, Math.max(0, target));
  const start = window.scrollY;
  const dist = target - start;
  if (reducedMotion || Math.abs(dist) < 2) {
    window.scrollTo(0, target);
    done?.();
    return;
  }
  const t0 = performance.now();
  const ease = (t) => (t < 0.5 ? 4 * t * t * t : 1 - Math.pow(-2 * t + 2, 3) / 2);
  const job = { cancel: false };
  autoScroll = job;
  const step = (now) => {
    if (job.cancel) return;
    const t = Math.min(1, (now - t0) / duration);
    window.scrollTo(0, start + dist * ease(t));
    if (t < 1) requestAnimationFrame(step);
    else {
      autoScroll = null;
      done?.();
    }
  };
  requestAnimationFrame(step);
}

const stopAuto = () => {
  if (autoScroll) autoScroll.cancel = true;
  autoScroll = null;
};
window.addEventListener('wheel', stopAuto, { passive: true });
window.addEventListener('touchstart', stopAuto, { passive: true });
window.addEventListener('keydown', stopAuto);

// a dónde scrollear para cada destino
function targetY(el) {
  const vh = window.innerHeight;
  const stage = el.dataset.stage;
  if (stage !== undefined) return anchors[Number(stage)];
  const top = el.getBoundingClientRect().top + window.scrollY;
  if (el === contact) {
    // el formulario queda centrado en el espacio libre bajo el header; si no entra, arriba de todo
    const card = el.querySelector('.contact__inner').getBoundingClientRect();
    const head = document.querySelector('.header').offsetHeight;
    return card.top + window.scrollY - head - Math.max(12, (vh - head - card.height) / 2);
  }
  return top;
}

const finePointer = window.matchMedia('(pointer: fine)').matches;

document.addEventListener('click', (e) => {
  const link = e.target.closest('a[href^="#"]');
  if (!link) return;
  const hash = link.getAttribute('href');
  e.preventDefault();
  if (hash === '#') return; // datos de contacto pendientes
  const y = hash === '#top' ? 0 : (() => {
    const el = document.querySelector(hash);
    return el ? targetY(el) : null;
  })();
  if (y === null) return;
  const dist = Math.abs(y - window.scrollY) / window.innerHeight;
  scrollToY(y, 700 + Math.min(2800, dist * 320), () => {
    // al llegar al formulario, el cursor queda listo en el primer campo
    if (hash === '#contacto' && finePointer) form.querySelector('input')?.focus({ preventScroll: true });
  });
});

/* ------------------------------------------------------------------ */
/* Interfaz                                                            */
/* ------------------------------------------------------------------ */
let lastUi = -1;
function updateUi(s) {
  const key = Math.round(window.scrollY);
  if (key === lastUi) return;
  lastUi = key;

  stories.forEach((el, i) => el.classList.toggle('is-active', Math.abs(s - i) < 0.42 || (i === 0 && s < 0.4)));
  root.classList.toggle('is-scrolled', window.scrollY > 40);
  // el botón "Pedí tu presupuesto" se oculta cuando ya estás en el formulario
  root.classList.toggle('is-at-contact', contact.getBoundingClientRect().top < window.innerHeight * 0.55);
}

// el letrero del footer se enciende al aparecer
new IntersectionObserver(
  (entries, obs) => {
    if (entries.some((en) => en.isIntersecting)) {
      footer.classList.add('is-lit');
      obs.disconnect();
    }
  },
  { threshold: 0.35 },
).observe(footer);

/* ------------------------------------------------------------------ */
/* Formulario (sin backend: muestra confirmación)                      */
/* ------------------------------------------------------------------ */
const form = document.getElementById('contact-form');
const status = document.getElementById('form-status');
form.addEventListener('submit', (e) => {
  e.preventDefault();
  let ok = true;
  for (const field of form.querySelectorAll('[required]')) {
    const bad = !field.value.trim();
    field.setAttribute('aria-invalid', String(bad));
    if (bad) ok = false;
  }
  if (!ok) {
    status.style.color = '#ff8f8f';
    status.textContent = 'Completá tu nombre y cómo contactarte.';
    return;
  }
  // TODO: conectar con el backend / servicio de formularios que use Tecton.
  status.style.color = '';
  status.textContent = '¡Gracias! Te contactamos a la brevedad.';
  form.reset();
});

document.getElementById('year').textContent = new Date().getFullYear();

/* ------------------------------------------------------------------ */
/* Escena 3D                                                           */
/* Si el 3D falla (un shader que no compila, la placa que pierde el    */
/* contexto) o va demasiado lento, se reintenta en modo liviano; si    */
/* tampoco anda, la página sigue sin 3D en vez de quedar en negro.     */
/* ------------------------------------------------------------------ */
const wait = (ms) => new Promise((r) => setTimeout(r, ms));

// El texto aparece apenas cargan las fuentes; el local 3D aparece con un fundido cuando sus
// shaders terminan de compilarse (en algunas PC con Windows tarda unos segundos).
Promise.race([document.fonts?.ready, wait(1500)]).then(() => root.classList.add('is-ready'));

let experience = null;
let sceneReady = false;
let firstFrame = true;

function startScene(forceLite) {
  sceneReady = false;
  firstFrame = true;
  root.classList.remove('scene-ready');
  try {
    experience = createExperience(canvas, { mobile: lowPower, forceLite });
  } catch (err) {
    showWithout3d(err);
    return;
  }
  const exp = experience;
  Promise.race([exp.ready, wait(20000)]).then(() => {
    if (experience === exp) sceneReady = true;
  });
}

function showWithout3d(reason) {
  console.warn('Se muestra la versión sin 3D:', reason);
  experience?.dispose();
  experience = null;
  root.classList.remove('scene-ready');
  root.classList.add('no-webgl');
  onResize();
}

function onSceneFailure(reason) {
  if (experience.lite) {
    showWithout3d(reason);
    return;
  }
  console.warn('El 3D falló en modo completo, se reintenta en modo liviano:', reason);
  experience.dispose();
  // un canvas nuevo: el contexto del anterior puede estar perdido
  const fresh = canvas.cloneNode(false);
  canvas.replaceWith(fresh);
  canvas = fresh;
  startScene(true);
}

const pointer = { x: 0, y: 0, tx: 0, ty: 0 };
window.addEventListener(
  'pointermove',
  (e) => {
    if (e.pointerType !== 'mouse') return;
    pointer.tx = (e.clientX / window.innerWidth) * 2 - 1;
    pointer.ty = (e.clientY / window.innerHeight) * 2 - 1;
  },
  { passive: true },
);

function onResize() {
  measure();
  experience?.resize();
  lastUi = -1;
}
window.addEventListener('resize', onResize);
document.fonts?.ready.then(onResize);
measure();

let sSmooth = stageFromScroll(window.scrollY);
let shiftSmooth = 0;
let last = performance.now();

// ?lite=1 / ?lite=0 fuerza el modo liviano o el completo (para probar)
const liteParam = new URLSearchParams(location.search).get('lite');
startScene(liteParam === null ? null : liteParam === '1');

function frame(now) {
  const dt = Math.min(0.05, (now - last) / 1000);
  last = now;
  const sTarget = stageFromScroll(window.scrollY);
  const k = 1 - Math.exp(-dt * (reducedMotion ? 14 : 4.5));
  sSmooth += (sTarget - sSmooth) * k;
  if (Math.abs(sTarget - sSmooth) < 0.0005) sSmooth = sTarget;

  pointer.x += (pointer.tx - pointer.x) * k;
  pointer.y += (pointer.ty - pointer.y) * k;

  updateUi(sTarget);
  if (experience && sceneReady) {
    // al llegar al contacto, el local se corre para dejar lugar al formulario
    const top = contact.getBoundingClientRect().top;
    const c = Math.min(1, Math.max(0, 1 - top / window.innerHeight));
    shiftSmooth += (c - shiftSmooth) * k;
    experience.setShift(shiftSmooth);
    let failure;
    try {
      experience.render(now / 1000, dt, sSmooth, pointer, reducedMotion);
      failure = experience.failed();
    } catch (err) {
      failure = err;
    }
    if (failure) onSceneFailure(failure);
  }

  if (firstFrame && sceneReady && experience) {
    firstFrame = false;
    requestAnimationFrame(() => root.classList.add('scene-ready'));
  }
  requestAnimationFrame(frame);
}
requestAnimationFrame(frame);

// para depurar desde la consola
if (import.meta.env.DEV) {
  window.__tecton = {
    stage: () => sSmooth,
    anchors: () => anchors,
    get experience() {
      return experience;
    },
  };
}
