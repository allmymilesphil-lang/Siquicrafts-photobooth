import type { Party } from '@shared/schemas/session';
import type { PoseId } from './poses';

/**
 * Small drawn characters for the "Who is in the photo?" cards and the pose ideas. Original SiquiCrafts drawings:
 * they are illustrations, never shown as if they were guests' photos.
 */
type Ctx = CanvasRenderingContext2D;
type Pt = [number, number];
interface Look {
  skin: string;
  hair: string;
  style: 'long' | 'short' | 'bun' | 'curly' | 'pony';
  top: string;
  glasses?: boolean;
}
const CREW = {
  ana: { skin: '#c98a5e', hair: '#2a1a16', style: 'long', top: '#ec3f7c' },
  marco: { skin: '#a9693f', hair: '#1d1413', style: 'short', top: '#03ae9e' },
  lia: { skin: '#e2b08a', hair: '#5a3420', style: 'bun', top: '#f7931e' },
  jun: { skin: '#8d5533', hair: '#17100f', style: 'curly', top: '#027ea7' },
  bea: { skin: '#d59b70', hair: '#33201b', style: 'pony', top: '#fec104' },
  tito: { skin: '#b87a4e', hair: '#3a3436', style: 'short', top: '#ff7a59', glasses: true }
} satisfies Record<string, Look>;
type Who = keyof typeof CREW;

const GROUPS: Record<Party, Array<[Who, number, number, number]>> = {
  classic: [['ana', 265, 445, 1.35], ['jun', 465, 435, 1.35]],
  couple: [['ana', 290, 445, 1.4], ['marco', 440, 430, 1.45]],
  barkada: [['jun', 285, 375, 1.05], ['bea', 440, 370, 1.05], ['marco', 160, 440, 1.15], ['ana', 362, 460, 1.15], ['lia', 565, 440, 1.15]],
  family: [['tito', 285, 405, 1.25], ['lia', 450, 415, 1.2], ['jun', 165, 500, 0.82], ['bea', 580, 505, 0.76]]
};
/** Where each hand goes (left, right), from the middle of the shoulders. */
const REACH: Record<PoseId, [Pt, Pt]> = {
  wave: [[-58, -2], [98, -178]],
  heart: [[-16, -238], [16, -238]],
  peace: [[-58, -2], [70, -140]],
  up: [[-92, -212], [92, -212]],
  hug: [[-126, -86], [126, -86]],
  cheeks: [[-34, -134], [34, -134]],
  silly: [[-74, -196], [74, -196]]
};
/** Poses whose arms are drawn behind the people. */
const BEHIND: PoseId[] = ['wave', 'heart', 'up', 'hug', 'silly'];
const W = 720;
const H = 540;

function line(c: Ctx, pts: Pt[], width: number, color: string) {
  c.beginPath();
  pts.forEach(([x, y], i) => (i ? c.lineTo(x, y) : c.moveTo(x, y)));
  c.lineWidth = width;
  c.strokeStyle = color;
  c.lineCap = c.lineJoin = 'round';
  c.stroke();
}
function oval(c: Ctx, x: number, y: number, rx: number, ry: number, color: string) {
  c.beginPath();
  c.ellipse(x, y, rx, ry, 0, 0, Math.PI * 2);
  c.fillStyle = color;
  c.fill();
}

function drawBody(c: Ctx, p: Look, pose: PoseId, i: number) {
  if (p.style === 'long') {
    c.beginPath();
    c.roundRect(-42, -190, 84, 130, 40);
    c.fillStyle = p.hair;
    c.fill();
  }
  c.beginPath();
  c.moveTo(-52, 190);
  c.lineTo(-50, -70);
  c.quadraticCurveTo(-46, -100, -14, -102);
  c.lineTo(14, -102);
  c.quadraticCurveTo(46, -100, 50, -70);
  c.lineTo(52, 190);
  c.fillStyle = p.top;
  c.fill();
  c.beginPath();
  c.moveTo(20, 190);
  c.lineTo(24, -101);
  c.quadraticCurveTo(47, -98, 50, -70);
  c.lineTo(52, 190);
  c.fillStyle = 'rgba(0,38,92,.12)';
  c.fill();
  c.beginPath();
  c.roundRect(-13, -124, 26, 36, 12);
  c.fillStyle = p.skin;
  c.fill();

  // Head
  c.save();
  c.translate(0, -118);
  c.rotate(pose === 'silly' ? (i % 2 ? 0.16 : -0.16) : Math.sin(i * 2) * 0.035);
  c.translate(0, 118);
  if (p.style === 'pony') {
    c.beginPath();
    c.ellipse(38, -138, 15, 36, -0.4, 0, Math.PI * 2);
    c.fillStyle = p.hair;
    c.fill();
  }
  if (p.style === 'bun') oval(c, 0, -208, 18, 17, p.hair);
  oval(c, -35, -152, 7, 10, p.skin);
  oval(c, 35, -152, 7, 10, p.skin);
  oval(c, 0, -156, 36, 41, p.skin);
  c.fillStyle = p.hair;
  c.beginPath();
  if (p.style === 'curly') {
    for (let k = 0; k < 9; k++) {
      const a = Math.PI + (k * Math.PI) / 8;
      c.moveTo(0, 0);
      c.ellipse(Math.cos(a) * 33, -170 + Math.sin(a) * 27, 14, 14, 0, 0, Math.PI * 2);
    }
  } else {
    c.moveTo(-38, -152);
    c.bezierCurveTo(-44, -214, 44, -214, 38, -152);
    c.bezierCurveTo(34, -176, 14, -184, -4, -182);
    c.bezierCurveTo(-22, -180, -34, -170, -38, -152);
  }
  c.fill();
  const eyesShut = pose === 'cheeks' || pose === 'heart';
  for (const e of [-13, 13]) {
    if (!eyesShut) {
      oval(c, e, -154, 3.8, 5, '#2b1a18');
      continue;
    }
    c.beginPath();
    c.arc(e, -152, 5.5, Math.PI, 0);
    c.lineWidth = 3;
    c.strokeStyle = '#2b1a18';
    c.stroke();
  }
  oval(c, -21, -141, 6, 4, 'rgba(236,63,124,.28)');
  oval(c, 21, -141, 6, 4, 'rgba(236,63,124,.28)');
  c.beginPath();
  c.moveTo(-13, -139);
  c.quadraticCurveTo(0, pose === 'silly' ? -116 : -122, 13, -139);
  c.closePath();
  c.fillStyle = pose === 'hug' || pose === 'peace' ? '#8f2f3a' : '#fff';
  c.fill();
  c.lineWidth = 2;
  c.strokeStyle = '#7d2b35';
  c.stroke();
  if (pose === 'silly') oval(c, 3, -123, 6, 7, '#ec5f7c');
  if (p.glasses) {
    c.lineWidth = 2.5;
    c.strokeStyle = '#00265c';
    for (const e of [-13, 13]) {
      c.beginPath();
      c.arc(e, -153, 10.5, 0, Math.PI * 2);
      c.stroke();
    }
    line(c, [[-3, -153], [3, -153]], 2.5, '#00265c');
  }
  c.restore();
}

function drawArms(c: Ctx, p: Look, pose: PoseId) {
  const upper = 76;
  REACH[pose].forEach(([hx, hy], n) => {
    const side = n ? 1 : -1;
    const sx = side * 41;
    const sy = -78;
    const dx = hx - sx;
    const dy = hy - sy;
    const len = Math.hypot(dx, dy) || 1;
    const bend = Math.sqrt(Math.max(0, upper * upper - (Math.min(148, len) / 2) ** 2));
    const nx = -dy / len;
    const ny = dx / len;
    // Elbows point outwards; in a hug they hang below the arms.
    const out = Math.sign(pose === 'hug' ? ny : nx * side) || 1;
    const ex = sx + dx / 2 + nx * bend * out;
    const ey = sy + dy / 2 + ny * bend * out;
    line(c, [[sx, sy], [ex, ey], [hx, hy]], 21, p.skin);
    line(c, [[sx, sy], [sx + (ex - sx) * 0.62, sy + (ey - sy) * 0.62]], 27, p.top);
    oval(c, hx, hy, 13, 13, p.skin);
    if (pose === 'peace' && side > 0) {
      line(c, [[hx, hy], [hx - 7, hy - 26]], 7, p.skin);
      line(c, [[hx, hy], [hx + 9, hy - 25]], 7, p.skin);
    }
  });
}

function drawPeople(c: Ctx, people: Array<[Who, number, number, number]>, pose: PoseId) {
  const armsFirst = BEHIND.includes(pose);
  for (const part of ['first', 'second'] as const) {
    people.forEach(([who, x, y, scale], i) => {
      c.save();
      c.translate(x, y);
      c.scale(scale, scale);
      if ((part === 'first') === armsFirst) drawArms(c, CREW[who], pose);
      else drawBody(c, CREW[who], pose, i);
      c.restore();
    });
  }
}

function drawBeach(c: Ctx) {
  const g = c.createLinearGradient(0, 0, 0, H);
  g.addColorStop(0, '#bfeef0');
  g.addColorStop(0.55, '#fff0cf');
  c.fillStyle = g;
  c.fillRect(0, 0, W, H);
  oval(c, 590, 130, 52, 52, '#ffd34d');
  c.beginPath();
  c.moveTo(0, 262);
  c.quadraticCurveTo(110, 190, 235, 262);
  c.fillStyle = '#7fc9b9';
  c.fill();
  c.fillStyle = '#12b5b5';
  c.fillRect(0, 262, W, 130);
  c.fillStyle = '#54d3cd';
  c.fillRect(0, 338, W, 60);
  c.beginPath();
  c.moveTo(0, 398);
  c.quadraticCurveTo(200, 370, 420, 396);
  c.quadraticCurveTo(600, 414, W, 384);
  c.lineTo(W, H);
  c.lineTo(0, H);
  c.fillStyle = '#f6dfae';
  c.fill();
}

/** A group on the beach, filling the canvas. The whole group always fits; a tall canvas gets more sky. */
export function drawParty(canvas: HTMLCanvasElement, party: Party) {
  const c = canvas.getContext('2d')!;
  const group = GROUPS[party].map(([, x, , scale]) => [x - 105 * scale, x + 105 * scale] as const);
  const left = Math.max(0, Math.min(...group.map((g) => g[0])));
  const right = Math.min(W, Math.max(...group.map((g) => g[1])));
  const k = Math.max(canvas.width / W, Math.min(canvas.height / H, canvas.width / (right - left)));
  const x = Math.min(0, Math.max(canvas.width - W * k, canvas.width / 2 - ((left + right) / 2) * k));
  c.setTransform(1, 0, 0, 1, 0, 0);
  c.fillStyle = '#bfeef0';
  c.fillRect(0, 0, canvas.width, canvas.height);
  c.setTransform(k, 0, 0, k, x, canvas.height - H * k);
  drawBeach(c);
  drawPeople(c, GROUPS[party], party === 'classic' ? 'wave' : party === 'barkada' ? 'up' : 'hug');
}

/** The group in one pose, as a landscape picture: stands in for a photo on the sample prints. */
export function sampleScene(party: Party, pose: PoseId): HTMLCanvasElement {
  const canvas = document.createElement('canvas');
  canvas.width = W;
  canvas.height = H;
  const c = canvas.getContext('2d')!;
  drawBeach(c);
  drawPeople(c, GROUPS[party], pose);
  return canvas;
}

/** One character showing a pose idea, filling a square canvas. */
export function drawPose(canvas: HTMLCanvasElement, pose: PoseId) {
  const c = canvas.getContext('2d')!;
  const k = canvas.width / 290;
  c.setTransform(1, 0, 0, 1, 0, 0);
  c.clearRect(0, 0, canvas.width, canvas.height);
  c.setTransform(k, 0, 0, k, canvas.width / 2, 262 * k);
  drawPeople(c, [['ana', 0, 0, 1]], pose);
}
