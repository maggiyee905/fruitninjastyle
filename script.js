"use strict";

const canvas = document.getElementById("game");
const ctx = canvas.getContext("2d");
const overlay = document.getElementById("overlay");
const overlayTitle = document.getElementById("overlayTitle");
const overlayText = document.getElementById("overlayText");
const startButton = document.getElementById("startButton");
const restartButton = document.getElementById("restartButton");
const pauseButton = document.getElementById("pauseButton");
const muteButton = document.getElementById("muteButton");
const statusText = document.getElementById("status");
const scoreText = document.getElementById("score");
const timerText = document.getElementById("timer");
const W = canvas.width;
const H = canvas.height;
const GRAVITY = 590;
const ROUND_SECONDS = 60;
const TYPES = [
  { color: "#ff667a", highlight: "#ffc1b9", leaf: "#5bbd75" },
  { color: "#ffb448", highlight: "#ffe1a2", leaf: "#63b976" },
  { color: "#91d967", highlight: "#d8ffad", leaf: "#398e67" },
  { color: "#b18cf6", highlight: "#e2c9ff", leaf: "#65bf84" }
];
let fruits, trail, particles, halves, popups;
let dragging = false;
let activePointer = null;
let lastPointer = null;
let swipeCount = 0;
let spawnTimer, elapsed, timeLeft, score, spawnCount;
let state = "ready";
let frameId = null;
let lastTime = 0;
let muted = false;
let audioContext = null;

function prepareAudio() {
  if (muted) return;
  try {
    const AudioClass = window.AudioContext || window.webkitAudioContext;
    if (!AudioClass) return;
    if (!audioContext) audioContext = new AudioClass();
    if (audioContext.state === "suspended") audioContext.resume().catch(() => {});
  } catch (_) { /* Audio is optional. */ }
}

function tone(from, to, duration, type = "triangle", volume = 0.055) {
  if (muted || !audioContext || audioContext.state !== "running") return;
  try {
    const now = audioContext.currentTime;
    const oscillator = audioContext.createOscillator();
    const gain = audioContext.createGain();
    oscillator.type = type;
    oscillator.frequency.setValueAtTime(from, now);
    oscillator.frequency.exponentialRampToValueAtTime(Math.max(20, to), now + duration);
    gain.gain.setValueAtTime(volume, now);
    gain.gain.exponentialRampToValueAtTime(0.001, now + duration);
    oscillator.connect(gain);
    gain.connect(audioContext.destination);
    oscillator.start(now);
    oscillator.stop(now + duration);
  } catch (_) { /* Keep playing if audio is unavailable. */ }
}

function reset() {
  fruits = [];
  trail = [];
  particles = [];
  halves = [];
  popups = [];
  dragging = false;
  activePointer = null;
  lastPointer = null;
  swipeCount = 0;
  spawnTimer = 0.65;
  spawnCount = 0;
  elapsed = 0;
  timeLeft = ROUND_SECONDS;
  score = 0;
  scoreText.textContent = "0";
  timerText.textContent = "60";
}

function showOverlay(title, message, button) {
  overlayTitle.textContent = title;
  overlayText.textContent = message;
  startButton.textContent = button;
  overlay.classList.remove("hidden");
}

function startGame() {
  prepareAudio();
  reset();
  state = "playing";
  statusText.textContent = "SLICING";
  pauseButton.disabled = false;
  pauseButton.textContent = "Ⅱ PAUSE";
  overlay.classList.add("hidden");
  lastTime = performance.now();
  if (frameId === null) frameId = requestAnimationFrame(loop);
}

function clearDrag() {
  dragging = false;
  activePointer = null;
  lastPointer = null;
  trail = [];
  swipeCount = 0;
}

function finish(reason) {
  if (state !== "playing") return;
  state = "over";
  clearDrag();
  pauseButton.disabled = true;
  statusText.textContent = reason === "bomb" ? "BOMB HIT" : "TIME UP";
  if (reason === "bomb") tone(210, 35, 0.42, "sawtooth", 0.095);
  else tone(560, 280, 0.35, "sine", 0.075);
  showOverlay(reason === "bomb" ? "BOOM! GAME OVER" : "TIME'S UP!",
    `Final score: ${score}. ${reason === "bomb" ? "You sliced a bomb!" : "Great slicing!"}`,
    "PLAY AGAIN →");
}

function togglePause() {
  if (state === "playing") {
    state = "paused";
    clearDrag();
    statusText.textContent = "PAUSED";
    pauseButton.textContent = "▶ RESUME";
    showOverlay("PAUSED", `Score: ${score}. ${Math.ceil(timeLeft)} seconds remaining.`, "RESUME →");
  } else if (state === "paused") {
    state = "playing";
    statusText.textContent = "SLICING";
    pauseButton.textContent = "Ⅱ PAUSE";
    overlay.classList.add("hidden");
    lastTime = performance.now();
    if (frameId === null) frameId = requestAnimationFrame(loop);
  }
}

function spawnObject() {
  const bombChance = Math.min(0.19, 0.07 + elapsed * 0.002);
  const bomb = spawnCount > 2 && Math.random() < bombChance;
  const radius = bomb ? 25 : 23 + Math.random() * 9;
  // Keep new launches apart from nearby objects to make bombs identifiable and avoid unfair clusters.
  let x = 115 + Math.random() * (W - 230);
  for (let attempt = 0; attempt < 15; attempt++) {
    const candidate = 115 + Math.random() * (W - 230);
    if (!fruits.some(item => item.y > H - 190 && Math.abs(item.x - candidate) < 115)) {
      x = candidate;
      break;
    }
  }
  const type = TYPES[Math.floor(Math.random() * TYPES.length)];
  fruits.push({ x, y: H + radius + 8, vx: (Math.random() - 0.5) * 115,
    vy: -(465 + Math.random() * 105), radius, type, bomb,
    rotation: 0, spin: (Math.random() - 0.5) * 2.5 });
  spawnCount++;
}

// Closest point on the entire swipe segment, not just the pointer endpoints.
function segmentHitsCircle(ax, ay, bx, by, cx, cy, radius) {
  const dx = bx - ax;
  const dy = by - ay;
  const lengthSquared = dx * dx + dy * dy;
  const t = lengthSquared === 0 ? 0 : Math.max(0, Math.min(1,
    ((cx - ax) * dx + (cy - ay) * dy) / lengthSquared));
  const px = ax + t * dx;
  const py = ay + t * dy;
  return (cx - px) ** 2 + (cy - py) ** 2 <= radius * radius;
}

function makeSliceEffects(fruit) {
  for (const side of [-1, 1]) {
    halves.push({ x: fruit.x, y: fruit.y, vx: fruit.vx + side * 95,
      vy: fruit.vy * 0.35 - 65, angle: fruit.rotation, spin: side * 5,
      radius: fruit.radius, side, color: fruit.type.color, life: 0.65 });
  }
  for (let i = 0; i < 16; i++) {
    const angle = Math.random() * Math.PI * 2;
    const speed = 45 + Math.random() * 160;
    particles.push({ x: fruit.x, y: fruit.y, vx: Math.cos(angle) * speed,
      vy: Math.sin(angle) * speed, life: 0.4 + Math.random() * 0.25,
      maxLife: 0.65, color: fruit.type.color });
  }
}

function sliceAlong(a, b) {
  if (state !== "playing" || !dragging) return;
  // Check bombs first, so a swipe crossing fruit and a bomb always loses.
  for (let i = fruits.length - 1; i >= 0; i--) {
    const fruit = fruits[i];
    if (fruit.bomb && segmentHitsCircle(a.x, a.y, b.x, b.y, fruit.x, fruit.y, fruit.radius)) {
      sparkBomb(fruit.x, fruit.y);
      finish("bomb");
      return;
    }
  }
  for (let i = fruits.length - 1; i >= 0; i--) {
    const fruit = fruits[i];
    if (!fruit.bomb && segmentHitsCircle(a.x, a.y, b.x, b.y, fruit.x, fruit.y, fruit.radius)) {
      fruits.splice(i, 1);
      swipeCount++;
      // Each fruit gives 10, plus 5 for the second fruit, 10 for the third, etc. in one drag.
      const points = 10 + (swipeCount - 1) * 5;
      score += points;
      scoreText.textContent = String(score);
      popups.push({ x: fruit.x, y: fruit.y - 22, text: swipeCount > 1 ? `+${points} COMBO` : "+10", life: 0.65 });
      makeSliceEffects(fruit);
      tone(520, 920, 0.095, "triangle", 0.045);
    }
  }
}

function sparkBomb(x, y) {
  for (let i = 0; i < 34; i++) {
    const angle = Math.random() * Math.PI * 2;
    const speed = 80 + Math.random() * 210;
    particles.push({ x, y, vx: Math.cos(angle) * speed,
      vy: Math.sin(angle) * speed, life: 0.55, maxLife: 0.55,
      color: i % 2 ? "#ffae53" : "#fff1a4" });
  }
}

function getPointer(event) {
  const rect = canvas.getBoundingClientRect();
  return { x: (event.clientX - rect.left) * W / rect.width,
    y: (event.clientY - rect.top) * H / rect.height, life: 0.18 };
}

function beginDrag(event) {
  if (state !== "playing" || dragging) return;
  if (event.pointerType === "mouse" && event.button !== 0) return;
  dragging = true;
  activePointer = event.pointerId;
  swipeCount = 0;
  lastPointer = getPointer(event);
  trail = [lastPointer];
  canvas.setPointerCapture(event.pointerId);
}

function moveDrag(event) {
  if (state !== "playing" || !dragging || event.pointerId !== activePointer) return;
  if (event.pointerType === "mouse" && (event.buttons & 1) === 0) { endDrag(event); return; }
  const point = getPointer(event);
  // The last pointer position is kept independently of the fading visual trail.
  if (lastPointer) sliceAlong(lastPointer, point);
  if (state !== "playing") return;
  lastPointer = point;
  trail.push(point);
  if (trail.length > 14) trail.shift();
}

function endDrag(event) {
  if (event.pointerId !== activePointer) return;
  clearDrag();
  if (canvas.hasPointerCapture(event.pointerId)) canvas.releasePointerCapture(event.pointerId);
}

function update(dt) {
  elapsed += dt;
  timeLeft = Math.max(0, ROUND_SECONDS - elapsed);
  timerText.textContent = String(Math.ceil(timeLeft));
  if (timeLeft <= 0) { finish("timeout"); return; }
  spawnTimer -= dt;
  if (spawnTimer <= 0) {
    spawnObject();
    spawnTimer = Math.max(0.42, 0.95 - elapsed * 0.007) + Math.random() * 0.42;
  }
  for (let i = fruits.length - 1; i >= 0; i--) {
    const fruit = fruits[i];
    fruit.vy += GRAVITY * dt;
    fruit.x += fruit.vx * dt;
    fruit.y += fruit.vy * dt;
    fruit.rotation += fruit.spin * dt;
    if (fruit.y - fruit.radius > H && fruit.vy > 0) fruits.splice(i, 1);
  }
  for (let i = halves.length - 1; i >= 0; i--) {
    const half = halves[i];
    half.vy += GRAVITY * dt;
    half.x += half.vx * dt;
    half.y += half.vy * dt;
    half.angle += half.spin * dt;
    half.life -= dt;
    if (half.life <= 0) halves.splice(i, 1);
  }
  for (let i = particles.length - 1; i >= 0; i--) {
    const p = particles[i];
    p.x += p.vx * dt;
    p.y += p.vy * dt;
    p.life -= dt;
    if (p.life <= 0) particles.splice(i, 1);
  }
  for (let i = popups.length - 1; i >= 0; i--) {
    popups[i].y -= 40 * dt;
    popups[i].life -= dt;
    if (popups[i].life <= 0) popups.splice(i, 1);
  }
  for (let i = trail.length - 1; i >= 0; i--) {
    trail[i].life -= dt;
    if (trail[i].life <= 0) trail.splice(i, 1);
  }
}

function drawFruit(fruit) {
  ctx.save();
  ctx.translate(fruit.x, fruit.y);
  ctx.rotate(fruit.rotation);
  if (fruit.bomb) {
    ctx.fillStyle = "#141924";
    ctx.strokeStyle = "#fbd37e";
    ctx.lineWidth = 4;
    ctx.beginPath(); ctx.arc(0, 0, fruit.radius, 0, Math.PI * 2); ctx.fill(); ctx.stroke();
    ctx.fillStyle = "#ffdf85";
    ctx.font = "bold 27px system-ui";
    ctx.textAlign = "center";
    ctx.textBaseline = "middle";
    ctx.fillText("!", 0, 1);
    ctx.strokeStyle = "#f5b35a";
    ctx.lineWidth = 4;
    ctx.beginPath(); ctx.moveTo(4, -fruit.radius); ctx.lineTo(10, -fruit.radius - 11); ctx.stroke();
    ctx.fillStyle = "#fff2a4";
    ctx.beginPath(); ctx.arc(12, -fruit.radius - 13, 4, 0, Math.PI * 2); ctx.fill();
  } else {
    ctx.fillStyle = fruit.type.color;
    ctx.beginPath(); ctx.arc(0, 0, fruit.radius, 0, Math.PI * 2); ctx.fill();
    ctx.fillStyle = fruit.type.highlight;
    ctx.beginPath(); ctx.ellipse(-fruit.radius * 0.33, -fruit.radius * 0.3,
      fruit.radius * 0.22, fruit.radius * 0.12, -0.7, 0, Math.PI * 2); ctx.fill();
    ctx.strokeStyle = "#68483b";
    ctx.lineWidth = 3;
    ctx.beginPath(); ctx.moveTo(0, -fruit.radius + 4); ctx.lineTo(3, -fruit.radius - 8); ctx.stroke();
    ctx.fillStyle = fruit.type.leaf;
    ctx.beginPath(); ctx.ellipse(10, -fruit.radius - 5, 11, 5, -0.45, 0, Math.PI * 2); ctx.fill();
  }
  ctx.restore();
}

function drawHalf(half) {
  ctx.save();
  ctx.translate(half.x, half.y);
  ctx.rotate(half.angle);
  ctx.globalAlpha = Math.min(1, half.life * 3);
  ctx.fillStyle = half.color;
  ctx.beginPath();
  ctx.arc(0, 0, half.radius, half.side === -1 ? Math.PI / 2 : -Math.PI / 2,
    half.side === -1 ? Math.PI * 1.5 : Math.PI / 2, half.side === -1);
  ctx.closePath(); ctx.fill();
  ctx.strokeStyle = "#fff0ca"; ctx.lineWidth = 3; ctx.stroke();
  ctx.restore();
}

function draw() {
  const background = ctx.createLinearGradient(0, 0, 0, H);
  background.addColorStop(0, "#302046");
  background.addColorStop(1, "#17142d");
  ctx.fillStyle = background;
  ctx.fillRect(0, 0, W, H);
  ctx.strokeStyle = "#ffffff0c";
  ctx.lineWidth = 1;
  for (let x = 0; x < W; x += 60) {
    ctx.beginPath(); ctx.moveTo(x, 0); ctx.lineTo(x, H); ctx.stroke();
  }
  for (let y = 0; y < H; y += 60) {
    ctx.beginPath(); ctx.moveTo(0, y); ctx.lineTo(W, y); ctx.stroke();
  }
  for (const fruit of fruits) drawFruit(fruit);
  for (const half of halves) drawHalf(half);
  for (const p of particles) {
    ctx.globalAlpha = Math.max(0, p.life / p.maxLife);
    ctx.fillStyle = p.color;
    ctx.beginPath(); ctx.arc(p.x, p.y, 3.5, 0, Math.PI * 2); ctx.fill();
  }
  ctx.globalAlpha = 1;
  for (const popup of popups) {
    ctx.globalAlpha = Math.min(1, popup.life * 3);
    ctx.fillStyle = "#fff0a6";
    ctx.font = "bold 18px system-ui";
    ctx.textAlign = "center";
    ctx.fillText(popup.text, popup.x, popup.y);
  }
  ctx.globalAlpha = 1;
  if (trail.length > 1) {
    ctx.lineCap = "round";
    ctx.lineJoin = "round";
    for (let i = 1; i < trail.length; i++) {
      const a = trail[i - 1];
      const b = trail[i];
      ctx.globalAlpha = Math.max(0, Math.min(a.life, b.life) / 0.18);
      ctx.strokeStyle = "#bafaff";
      ctx.lineWidth = 3 + 4 * ctx.globalAlpha;
      ctx.shadowColor = "#68dfff";
      ctx.shadowBlur = 14;
      ctx.beginPath(); ctx.moveTo(a.x, a.y); ctx.lineTo(b.x, b.y); ctx.stroke();
    }
  }
  ctx.globalAlpha = 1;
  ctx.shadowBlur = 0;
}

function loop(now) {
  frameId = null;
  const dt = Math.min((now - lastTime) / 1000, 0.04);
  lastTime = now;
  if (state === "playing") update(dt);
  draw();
  if (state === "playing") frameId = requestAnimationFrame(loop);
}

canvas.addEventListener("pointerdown", beginDrag);
canvas.addEventListener("pointermove", moveDrag);
canvas.addEventListener("pointerup", endDrag);
canvas.addEventListener("pointercancel", endDrag);
window.addEventListener("blur", () => { if (state === "playing") togglePause(); });
window.addEventListener("keydown", event => {
  const key = event.key.toLowerCase();
  if ((state === "playing" || state === "paused") &&
      [" ", "arrowup", "arrowdown", "arrowleft", "arrowright", "p"].includes(key)) event.preventDefault();
  if (key === "p" && !event.repeat) togglePause();
});
startButton.addEventListener("click", () => {
  if (state === "paused") togglePause();
  else startGame();
});
restartButton.addEventListener("click", startGame);
pauseButton.addEventListener("click", togglePause);
muteButton.addEventListener("click", () => {
  muted = !muted;
  muteButton.textContent = muted ? "♪ MUTED" : "♪ SOUND ON";
  muteButton.setAttribute("aria-pressed", String(muted));
  if (!muted) prepareAudio();
});
reset();
draw();
