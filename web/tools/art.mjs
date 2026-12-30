// Genera las ilustraciones de los diseños como SVG: node tools/art.mjs
import { mkdirSync, writeFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import path from 'node:path';

const out = path.join(path.dirname(fileURLToPath(import.meta.url)), '..', 'public', 'art');
mkdirSync(out, { recursive: true });
const save = (name, svg) => writeFileSync(path.join(out, `${name}.svg`), svg.replace(/\n\s*/g, ''));

// ───── Canchas vistas desde arriba ─────
function pitch(name, a, b, line, { w = 360, h = 200, stripes = 10, sw = 3, r = 0 } = {}) {
  const s = w / stripes, m = w * 0.04, cy = h / 2, bw = w * 0.13, bh = h * 0.62;
  let g = '';
  for (let i = 0; i < stripes; i++) g += `<rect x="${i * s}" width="${s + 0.5}" height="${h}" fill="${i % 2 ? b : a}"/>`;
  save(name, `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${w} ${h}" preserveAspectRatio="xMidYMid slice">${g}
    <g fill="none" stroke="${line}" stroke-width="${sw}"><rect x="${m}" y="${m * 0.7}" width="${w - 2 * m}" height="${h - 1.4 * m}" rx="${r}"/>
    <path d="M${w / 2} ${m * 0.7}V${h - m * 0.7}"/><circle cx="${w / 2}" cy="${cy}" r="${h * 0.19}"/>
    <path d="M${m} ${cy - bh / 2}h${bw}v${bh}h-${bw}M${w - m} ${cy - bh / 2}h-${bw}v${bh}h${bw}"/>
    <path d="M${m + bw} ${cy - h * 0.13}a${h * 0.15} ${h * 0.15} 0 0 1 0 ${h * 0.26}M${w - m - bw} ${cy - h * 0.13}a${h * 0.15} ${h * 0.15} 0 0 0 0 ${h * 0.26}"/>
    <path d="M${m} ${cy - h * 0.14}h-${m * 0.45}v${h * 0.28}h${m * 0.45}M${w - m} ${cy - h * 0.14}h${m * 0.45}v${h * 0.28}h-${m * 0.45}"/></g><circle cx="${w / 2}" cy="${cy}" r="${sw * 1.3}" fill="${line}"/></svg>`);
}
pitch('pitch-green', '#0c8350', '#0a7447', '#e8f5ee');
pitch('pitch-blue', '#0f6d92', '#0b5d80', '#e3f1f7');
pitch('pitch-grey', '#b1b9b4', '#a6afa9', '#eef1ef');
pitch('pitch-pale', '#e3eee7', '#d7e7dd', '#ffffff', { w: 440, h: 200, sw: 2 });
pitch('pitch-hero', '#0c8350', '#0a7447', '#ffffff66', { w: 1440, h: 470, stripes: 14, sw: 3 });
pitch('pitch-tall', '#0c8350', '#0a7447', '#ffffff59', { w: 720, h: 900, stripes: 8, sw: 4 });

// ───── Escenas ─────
const W = 800, H = 520;
let n = 7;
const rnd = () => ((n = (n * 16807) % 2147483647) / 2147483647);
const f = (x) => Math.round(x * 10) / 10;

function scene(name, o, { tall = false } = {}) {
  const h = tall ? 1200 : H, hz = tall ? 720 : 300, far = hz + 26; // horizonte y borde lejano de la cancha
  n = 7;
  const top = [W * (tall ? 0.29 : 0.29), W * (tall ? 0.71 : 0.71)], bot = [-W * 0.12, W * 1.12];
  const y = (t) => far + (h - far) * t, x = (side, t) => top[side] + (bot[side] - top[side]) * t;
  let s = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${W} ${h}" preserveAspectRatio="xMidYMid slice"><defs>
    <linearGradient id="s" x2="0" y2="1">${o.sky.map((c, i) => `<stop offset="${i / (o.sky.length - 1)}" stop-color="${c}"/>`).join('')}</linearGradient>
    <radialGradient id="g"><stop stop-color="#fff3c4" stop-opacity=".85"/><stop offset=".45" stop-color="#ffe9a8" stop-opacity=".28"/><stop offset="1" stop-color="#ffe9a8" stop-opacity="0"/></radialGradient>
    <pattern id="m" width="12" height="12" patternUnits="userSpaceOnUse"><path d="M0 0l12 12M12 0L0 12" stroke="${o.mesh}" stroke-width="1"/></pattern></defs><rect width="${W}" height="${h}" fill="url(#s)"/>`;
  // Ciudad en la loma
  let d = `M0 ${hz}`, hx = 0;
  while (hx < W) { const w = 36 + rnd() * 26, up = 34 + 62 * Math.exp(-(((hx - W * 0.62) / 300) ** 2)) + rnd() * 8; d += `V${f(hz - up)}H${f(hx + w)}`; hx += w; }
  s += `<path d="${d}V${hz + 40}H0z" fill="${o.hill}"/>`;
  if (o.lights) for (let i = 0; i < 26; i++) { const lx = rnd() * W, up = 30 + 58 * Math.exp(-(((lx - W * 0.62) / 300) ** 2)); s += `<rect x="${f(lx)}" y="${f(hz - rnd() * up + 4)}" width="4" height="4" fill="${o.lights}"/>`; }
  for (let i = 0; i < 9; i++) s += `<circle cx="${f(45 + i * 90 + rnd() * 20)}" cy="${hz + 14}" r="${f(30 + rnd() * 10)}" fill="${o.tree}"/>`;
  s += `<rect y="${hz - 48}" width="${W}" height="74" fill="url(#m)"/><path d="M0 ${hz - 48}H${W}" stroke="${o.rail}" stroke-width="2"/>`;
  s += `<rect y="${far - 4}" width="${W}" height="${h - far + 4}" fill="${o.ground}"/>`;
  // Césped en franjas con perspectiva
  let t0 = 0;
  for (let i = 0; t0 < 1; i++) { const t1 = Math.min(1, t0 + 0.05 + t0 * 0.28); s += `<path d="M${f(x(0, t0))} ${f(y(t0))}H${f(x(1, t0))}L${f(x(1, t1))} ${f(y(t1) + 0.6)}H${f(x(0, t1))}z" fill="${i % 2 ? o.grass[1] : o.grass[0]}"/>`; t0 = t1; }
  const q = 0.14, c = 0.36, gx = W / 2;
  s += `<g fill="none" stroke="#fff" stroke-width="4" stroke-linejoin="round"><path d="M${f(x(0, 1))} ${h}L${top[0]} ${far}H${top[1]}L${f(x(1, 1))} ${h}"/><path d="M${gx - 80} ${far}l-22 ${f((h - far) * q)}h204l-22 -${f((h - far) * q)}" stroke-width="3.5"/><path d="M${f(x(0, c))} ${f(y(c))}H${f(x(1, c))}" stroke-width="3.5"/><ellipse cx="${gx}" cy="${f(y(c))}" rx="84" ry="${tall ? 62 : 21}" stroke-width="3.5"/></g>`;
  s += `<path d="M${gx - 34} ${far}v-34h68v34" fill="#ffffff22" stroke="#fff" stroke-width="4"/>`;
  // Postes o estructura techada
  const lamp = (lx, ly) => `<circle cx="${lx}" cy="${ly + 8}" r="${tall ? 170 : 120}" fill="url(#g)" opacity="${o.glow}"/>`;
  if (o.roof) {
    for (const lx of [175, 400, 625]) s += lamp(lx, 60) + `<rect x="${lx - 28}" y="56" width="56" height="9" rx="4" fill="#fff8dc"/>`;
    s += `<path d="M0 0H${W}V52L400 -6 0 52z" fill="#dde6ee"/><path d="M0 52L400 -6 ${W} 52" fill="none" stroke="#9fb0c4" stroke-width="7"/><path d="M100 0v36M200 0v22M600 0v22M700 0v36" stroke="#b9c7d6" stroke-width="3"/><path d="M26 46V${h - 60}M${W - 26} 46V${h - 60}" stroke="#9fb0c4" stroke-width="14"/>`;
  } else {
    for (const lx of [96, 704]) { const ly = tall ? 130 : 46; s += `${lamp(lx, ly)}<path d="M${lx} ${ly}V${far}" stroke="${o.pole}" stroke-width="7"/><rect x="${lx - 34}" y="${ly - 14}" width="68" height="26" rx="4" fill="#22304f"/>${[-22, -7, 7, 22].map((k) => `<circle cx="${lx + k}" cy="${ly + 4}" r="5.5" fill="#fff6d6"/>`).join('')}`; }
  }
  save(name, s + '</svg>');
}
const grass = ['#12905a', '#0c8350'];
const night = { sky: ['#141d3d', '#1c2a5a', '#2b3a72'], hill: '#1a2550', lights: '#f3d27a', tree: '#0a4a37', mesh: '#ffffff2e', rail: '#ffffff80', ground: '#0a4a37', grass, glow: 1, pole: '#c9d3e4' };
const dusk = { sky: ['#3f4d94', '#6d5f8e', '#a87f7c'], hill: '#4a3b6b', lights: '#f3d27a', tree: '#12433a', mesh: '#ffffff2e', rail: '#ffffff80', ground: '#0a4a37', grass, glow: 0.8, pole: '#d5dbe8' };
scene('scene-night', night); scene('scene-dusk', dusk); scene('scene-roof', { ...night, roof: true });
scene('scene-day', { sky: ['#5aaeea', '#a5d6f5', '#dff1fa'], hill: '#9fcfa9', tree: '#5fa777', mesh: '#ffffff40', rail: '#ffffffaa', ground: '#2f7d55', grass: ['#1aa367', '#15935b'], glow: 0, pole: '#eef3f7' });
scene('tall-dusk', dusk, { tall: true }); scene('tall-night', night, { tall: true });

// ───── Marca ─────
const mark = (bg, r) => `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 64 64">${bg ? `<rect width="64" height="64" rx="${r}" fill="#FFC93C"/>` : ''}<rect x="13" y="13" width="38" height="38" rx="6" fill="none" stroke="#17223B" stroke-width="5.5"/><path d="M32 13v38" stroke="#17223B" stroke-width="5"/><circle cx="32" cy="32" r="8.5" fill="#17223B"/></svg>`;
save('logo', mark(true, 15));
writeFileSync(path.join(out, '..', 'favicon.svg'), mark(true, 15));
