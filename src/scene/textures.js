import * as THREE from 'three';

// Texturas generadas con canvas: sin archivos de imagen.

export function rng(seed = 1) {
  let s = seed >>> 0;
  return () => {
    s = (s * 1664525 + 1013904223) >>> 0;
    return s / 4294967296;
  };
}

function makeCanvas(w, h) {
  const c = document.createElement('canvas');
  c.width = w;
  c.height = h;
  return [c, c.getContext('2d')];
}

function finish(canvas, { repeat = [1, 1], srgb = true } = {}) {
  const t = new THREE.CanvasTexture(canvas);
  t.wrapS = t.wrapT = THREE.RepeatWrapping;
  t.repeat.set(repeat[0], repeat[1]);
  if (srgb) t.colorSpace = THREE.SRGBColorSpace;
  t.anisotropy = 8;
  return t;
}

export function woodFloorTexture() {
  const S = 1024;
  const [c, g] = makeCanvas(S, S);
  const r = rng(7);
  const plankW = 128;
  for (let x = 0; x < S; x += plankW) {
    let y = -Math.floor(r() * 500);
    while (y < S) {
      const len = 320 + r() * 520;
      const light = 38 + r() * 14;
      g.fillStyle = `hsl(${26 + r() * 8}, ${34 + r() * 14}%, ${light}%)`;
      g.fillRect(x, y, plankW, len);
      for (let i = 0; i < 46; i++) {
        g.strokeStyle = `rgba(45,24,10,${0.04 + r() * 0.09})`;
        g.lineWidth = 0.8 + r() * 1.6;
        const gx = x + r() * plankW;
        g.beginPath();
        g.moveTo(gx, y);
        g.bezierCurveTo(
          gx + (r() - 0.5) * 12, y + len * 0.3,
          gx + (r() - 0.5) * 12, y + len * 0.7,
          gx + (r() - 0.5) * 6, y + len,
        );
        g.stroke();
      }
      g.fillStyle = 'rgba(20,10,4,0.6)';
      g.fillRect(x, y, plankW, 3);
      y += len;
    }
    g.fillStyle = 'rgba(20,10,4,0.65)';
    g.fillRect(x, 0, 3, S);
  }
  return finish(c, { repeat: [2.2, 1.6] });
}

// Baldosas de vereda tipo "vainilla" (9 panes por baldosa).
export function sidewalkTexture() {
  const S = 512;
  const [c, g] = makeCanvas(S, S);
  const r = rng(21);
  const tile = S / 4;
  for (let i = 0; i < 4; i++) {
    for (let j = 0; j < 4; j++) {
      const l = 52 + r() * 8;
      g.fillStyle = `hsl(36, 8%, ${l}%)`;
      g.fillRect(i * tile, j * tile, tile, tile);
      const pane = tile / 3;
      for (let a = 0; a < 3; a++) {
        for (let b = 0; b < 3; b++) {
          g.fillStyle = `rgba(255,255,255,${0.03 + r() * 0.05})`;
          g.fillRect(i * tile + a * pane + 4, j * tile + b * pane + 4, pane - 8, pane - 8);
        }
      }
      g.strokeStyle = 'rgba(0,0,0,0.35)';
      g.lineWidth = 3;
      g.strokeRect(i * tile + 1.5, j * tile + 1.5, tile - 3, tile - 3);
    }
  }
  // manchas
  for (let k = 0; k < 900; k++) {
    g.fillStyle = `rgba(0,0,0,${r() * 0.06})`;
    g.fillRect(r() * S, r() * S, 1 + r() * 3, 1 + r() * 3);
  }
  return finish(c, { repeat: [5, 1.1] });
}

// Ruido suave para paredes y losas (se multiplica con el color del material).
export function plasterTexture(seed = 3, strength = 0.08) {
  const S = 256;
  const [c, g] = makeCanvas(S, S);
  const r = rng(seed);
  g.fillStyle = '#fff';
  g.fillRect(0, 0, S, S);
  for (let k = 0; k < 5000; k++) {
    const v = Math.floor(255 * (1 - r() * strength * 2));
    g.fillStyle = `rgb(${v},${v},${v})`;
    g.fillRect(r() * S, r() * S, 1 + r() * 2, 1 + r() * 2);
  }
  return finish(c, { repeat: [3, 2] });
}

// Cartel "ABIERTO" para el neón de la vidriera.
export function openSignTexture() {
  const [c, g] = makeCanvas(512, 192);
  g.clearRect(0, 0, 512, 192);
  g.lineJoin = 'round';
  g.lineCap = 'round';
  // marco redondeado
  g.strokeStyle = '#fff';
  g.lineWidth = 9;
  const rr = (x, y, w, h, r) => {
    g.beginPath();
    g.moveTo(x + r, y);
    g.arcTo(x + w, y, x + w, y + h, r);
    g.arcTo(x + w, y + h, x, y + h, r);
    g.arcTo(x, y + h, x, y, r);
    g.arcTo(x, y, x + w, y, r);
    g.closePath();
    g.stroke();
  };
  rr(16, 16, 480, 160, 70);
  g.font = '700 92px "Archivo Variable", "Arial Rounded MT Bold", sans-serif';
  g.textAlign = 'center';
  g.textBaseline = 'middle';
  g.lineWidth = 7;
  g.strokeText('ABIERTO', 256, 100);
  const t = finish(c, { srgb: true });
  t.wrapS = t.wrapT = THREE.ClampToEdgeWrapping;
  return t;
}

// Pantalla de la caja registradora.
export function screenTexture() {
  const [c, g] = makeCanvas(256, 176);
  const grd = g.createLinearGradient(0, 0, 256, 176);
  grd.addColorStop(0, '#12324a');
  grd.addColorStop(1, '#0a1622');
  g.fillStyle = grd;
  g.fillRect(0, 0, 256, 176);
  g.fillStyle = '#ffb547';
  g.fillRect(18, 18, 70, 10);
  g.fillStyle = 'rgba(255,255,255,0.75)';
  for (let i = 0; i < 4; i++) g.fillRect(18, 48 + i * 22, 140 - i * 18, 8);
  g.fillStyle = '#5ee0ff';
  g.fillRect(176, 112, 62, 44);
  const t = finish(c);
  t.wrapS = t.wrapT = THREE.ClampToEdgeWrapping;
  return t;
}
