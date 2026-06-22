/* =====================================================================
   NEXUS :: GESTURE PUZZLE — CORE ENGINE
   Sections:
     1. DOM refs & global state
     2. Web Audio sound effects
     3. LocalStorage (save / leaderboard / achievements)
     4. Camera + MediaPipe Hands setup
     5. Gesture recognition (pinch, fist, palm, two-hand, swipe)
     6. Puzzle engine (slicing, shuffle, drag, snap, render)
     7. HUD updates (fps, timer, score, progress)
     8. Particle / scanline FX
     9. UI wiring (panels, buttons, settings)
    10. Main render loop
===================================================================== */

/* ---------------------------------------------------------------- 1 */
const videoEl   = document.getElementById('webcam');
const overlay   = document.getElementById('overlay');
const fxCanvas  = document.getElementById('fx');
const octx      = overlay.getContext('2d');
const fxctx     = fxCanvas.getContext('2d');

const els = {
  fps: document.getElementById('fpsVal'),
  handStatus: document.getElementById('handStatus'),
  time: document.getElementById('timeVal'),
  score: document.getElementById('scoreVal'),
  progressFill: document.getElementById('progressFill'),
  progressPct: document.getElementById('progressPct'),
  gestureBadge: document.getElementById('gestureBadge'),
  startOverlay: document.getElementById('startOverlay'),
  startError: document.getElementById('startError'),
  btnStart: document.getElementById('btnStart'),
  winOverlay: document.getElementById('winOverlay'),
  winTime: document.getElementById('winTime'),
  winScore: document.getElementById('winScore'),
  btnPlayAgain: document.getElementById('btnPlayAgain'),
  settingsPanel: document.getElementById('settingsPanel'),
  achievementToast: document.getElementById('achievementToast'),
  difficultySelect: document.getElementById('difficultySelect'),
  imageUpload: document.getElementById('imageUpload'),
  btnShuffle: document.getElementById('btnShuffle'),
  btnHint: document.getElementById('btnHint'),
  btnFullscreen: document.getElementById('btnFullscreen'),
  btnSettings: document.getElementById('btnSettings'),
  btnTheme: document.getElementById('btnTheme'),
  pinchThreshold: document.getElementById('pinchThreshold'),
  smoothing: document.getElementById('smoothing'),
  aiHelperToggle: document.getElementById('aiHelperToggle'),
  soundToggle: document.getElementById('soundToggle'),
  mirrorToggle: document.getElementById('mirrorToggle'),
  leaderboardList: document.getElementById('leaderboardList'),
  btnResetProgress: document.getElementById('btnResetProgress'),
};

const STATE = {
  running: false,
  hands: [],                // latest detected hands' landmarks (array of 21-point arrays)
  fps: 0, lastFrameTime: performance.now(), frameCount:0, fpsAccum:0,
  gesture: 'NONE',
  pinch: { active:false, x:0, y:0, hand:0 },
  twoHandPinchDist: null,
  swipeTracker: { x:null, t:null },
  selectedPiece: null,
  hoverGhostSlot: null,
  zoom: 1,
  startTime: null,
  elapsed: 0,
  score: 0,
  config: {
    gridSize: 3,
    pinchThreshold: 0.055,
    smoothing: 0.5,
    aiHelper: true,
    sound: true,
    mirror: true,
  },
};

/* ---------------------------------------------------------------- 2 */
// Lightweight Web Audio synth — no external sound files required.
const AudioFX = (() => {
  let ctx;
  function ensure(){ if(!ctx) ctx = new (window.AudioContext||window.webkitAudioContext)(); return ctx; }
  function tone(freq, dur, type='sine', vol=0.18, glideTo=null){
    if(!STATE.config.sound) return;
    const c = ensure();
    const osc = c.createOscillator();
    const gain = c.createGain();
    osc.type = type;
    osc.frequency.setValueAtTime(freq, c.currentTime);
    if(glideTo) osc.frequency.exponentialRampToValueAtTime(glideTo, c.currentTime + dur);
    gain.gain.setValueAtTime(vol, c.currentTime);
    gain.gain.exponentialRampToValueAtTime(0.001, c.currentTime + dur);
    osc.connect(gain).connect(c.destination);
    osc.start(); osc.stop(c.currentTime + dur);
  }
  return {
    pickup(){ tone(420,0.12,'triangle',0.15,620); },
    drop(){ tone(220,0.12,'sine',0.15,140); },
    snap(){ tone(660,0.18,'square',0.12,990); },
    complete(){ tone(523,0.16,'sine',0.18,784); setTimeout(()=>tone(784,0.25,'sine',0.18,1046),140); },
  };
})();

/* ---------------------------------------------------------------- 3 */
const Storage = {
  KEY_SAVE: 'nexus_puzzle_save',
  KEY_LEADERBOARD: 'nexus_puzzle_leaderboard',
  KEY_ACHIEVEMENTS: 'nexus_puzzle_achievements',
  saveGame(data){ localStorage.setItem(this.KEY_SAVE, JSON.stringify(data)); },
  loadGame(){ try{ return JSON.parse(localStorage.getItem(this.KEY_SAVE)); }catch(e){ return null; } },
  clearGame(){ localStorage.removeItem(this.KEY_SAVE); },
  addScore(entry){
    const list = this.getLeaderboard();
    list.push(entry);
    list.sort((a,b)=>b.score-a.score);
    localStorage.setItem(this.KEY_LEADERBOARD, JSON.stringify(list.slice(0,10)));
  },
  getLeaderboard(){ try{ return JSON.parse(localStorage.getItem(this.KEY_LEADERBOARD)) || []; }catch(e){ return []; } },
  unlock(name){
    const list = this.getAchievements();
    if(!list.includes(name)){ list.push(name); localStorage.setItem(this.KEY_ACHIEVEMENTS, JSON.stringify(list)); showAchievement(name); }
  },
  getAchievements(){ try{ return JSON.parse(localStorage.getItem(this.KEY_ACHIEVEMENTS)) || []; }catch(e){ return []; } },
};

function showAchievement(name){
  els.achievementToast.textContent = '🏆 ACHIEVEMENT UNLOCKED: ' + name;
  els.achievementToast.classList.remove('hidden');
  clearTimeout(showAchievement._t);
  showAchievement._t = setTimeout(()=>els.achievementToast.classList.add('hidden'), 3200);
}

function refreshLeaderboardUI(){
  els.leaderboardList.innerHTML = '';
  Storage.getLeaderboard().forEach(e=>{
    const li = document.createElement('li');
    li.textContent = `${e.score} pts — ${e.grid}×${e.grid} — ${e.time}`;
    els.leaderboardList.appendChild(li);
  });
}

/* ---------------------------------------------------------------- 4 */
let camera = null, handsModel = null;

async function initCamera(){
  const stream = await navigator.mediaDevices.getUserMedia({ video:{ width:1280, height:720, facingMode:'user' }, audio:false });
  videoEl.srcObject = stream;
  await videoEl.play();
}

function initMediaPipeHands(){
  handsModel = new Hands({
    locateFile: (file) => `https://cdn.jsdelivr.net/npm/@mediapipe/hands/${file}`,
  });
  handsModel.setOptions({
    maxNumHands: 2,
    modelComplexity: 1,
    minDetectionConfidence: 0.6,
    minTrackingConfidence: 0.6,
  });
  handsModel.onResults(onHandsResults);

  // camera_utils Camera drives the detection loop in sync with the video element
  camera = new Camera(videoEl, {
    onFrame: async () => { await handsModel.send({ image: videoEl }); },
    width: 1280, height: 720,
  });
  camera.start();
}

function onHandsResults(results){
  STATE.hands = (results.multiHandLandmarks || []).map((lm, i) => ({
    landmarks: lm,
    handedness: results.multiHandedness?.[i]?.label || 'Unknown',
  }));
  els.handStatus.textContent = STATE.hands.length ? `${STATE.hands.length} DETECTED` : 'NO SIGNAL';
  els.handStatus.className = STATE.hands.length ? 'status-good' : 'status-bad';
  recognizeGestures();
}

/* ---------------------------------------------------------------- 5 */
// Helper: euclidean distance between two normalized landmarks
function dist(a,b){ return Math.hypot(a.x-b.x, a.y-b.y, (a.z||0)-(b.z||0)); }

function fingerCurled(lm, tipIdx, pipIdx, mcpIdx){
  // crude curl test: tip closer to wrist/mcp than pip => curled
  return dist(lm[tipIdx], lm[0]) < dist(lm[pipIdx], lm[0]) * 1.05;
}

function classifySingleHand(lm){
  const thumbTip = lm[4], indexTip = lm[8];
  const pinchDist = dist(thumbTip, indexTip);

  const curlIndex  = fingerCurled(lm, 8, 6, 5);
  const curlMiddle = fingerCurled(lm, 12, 10, 9);
  const curlRing   = fingerCurled(lm, 16, 14, 13);
  const curlPinky  = fingerCurled(lm, 20, 18, 17);
  const fistScore = [curlIndex,curlMiddle,curlRing,curlPinky].filter(Boolean).length;

  if(pinchDist < STATE.config.pinchThreshold) return 'PINCH';
  if(fistScore >= 3) return 'FIST';
  if(fistScore === 0) return 'OPEN_PALM';
  return 'NEUTRAL';
}

function recognizeGestures(){
  if(STATE.hands.length === 0){
    STATE.gesture = 'NONE';
    if(STATE.pinch.active) releasePiece();
    updateGestureBadge('— STANDBY —');
    return;
  }

  // Two-hand pinch -> zoom
  if(STATE.hands.length === 2){
    const c0 = STATE.hands[0].landmarks[9]; // middle MCP as hand-center proxy
    const c1 = STATE.hands[1].landmarks[9];
    const d = dist(c0,c1);
    if(STATE.twoHandPinchDist != null){
      const delta = d - STATE.twoHandPinchDist;
      STATE.zoom = clamp(STATE.zoom + delta*2.2, 0.6, 1.8);
    }
    STATE.twoHandPinchDist = d;
    STATE.gesture = 'TWO_HAND_ZOOM';
    updateGestureBadge('🔍 ZOOM ' + Math.round(STATE.zoom*100) + '%');
    return;
  } else {
    STATE.twoHandPinchDist = null;
  }

  const primary = STATE.hands[0];
  const lm = primary.landmarks;
  const g = classifySingleHand(lm);
  STATE.gesture = g;

  // Swipe detection using wrist x over time (only when hand is open, to avoid clash with pinch-drag)
  trackSwipe(lm[0].x);

  const indexTip = lm[8], thumbTip = lm[4];
  const midX = (indexTip.x + thumbTip.x)/2, midY = (indexTip.y + thumbTip.y)/2;
  const px = STATE.config.mirror ? (1-midX) : midX;

  switch(g){
    case 'PINCH':
      updateGestureBadge('🤏 PINCH — GRAB');
      handlePinch(px, midY);
      break;
    case 'OPEN_PALM':
      updateGestureBadge('🖐 OPEN PALM — RELEASE');
      if(STATE.pinch.active) releasePiece();
      break;
    case 'FIST':
      updateGestureBadge('✊ FIST — ROTATE');
      if(STATE.selectedPiece) STATE.selectedPiece.rotation = (STATE.selectedPiece.rotation + 1) % 4;
      break;
    default:
      updateGestureBadge('— NEUTRAL —');
      if(STATE.pinch.active) releasePiece();
  }
}

function trackSwipe(x){
  const now = performance.now();
  if(STATE.swipeTracker.x != null && STATE.swipeTracker.t != null){
    const dt = now - STATE.swipeTracker.t;
    const dx = x - STATE.swipeTracker.x;
    if(dt < 260 && Math.abs(dx) > 0.32){
      if(dx > 0) onSwipe('left');   // hand moves screen-right => raw x increases (camera not mirrored in landmark space)
      else onSwipe('right');
      STATE.swipeTracker.x = null; STATE.swipeTracker.t = null;
      return;
    }
  }
  STATE.swipeTracker.x = x; STATE.swipeTracker.t = now;
}

let swipeLock = false;
function onSwipe(dir){
  if(swipeLock) return;
  swipeLock = true; setTimeout(()=>swipeLock=false, 700);
  if(dir === 'left') changePuzzleIndex(-1);
  else changePuzzleIndex(1);
  updateGestureBadge(dir==='left' ? '⟸ SWIPE — PREV PUZZLE' : '⟹ SWIPE — NEXT PUZZLE');
}

function updateGestureBadge(text){ els.gestureBadge.textContent = text; }

function clamp(v,min,max){ return Math.max(min, Math.min(max, v)); }

/* ---------------------------------------------------------------- 6 */
const Puzzle = {
  image: null,
  imageList: [],       // built-in gallery for swipe-to-change
  imageIndex: 0,
  pieces: [],           // {id, sx,sy,sw,sh, correctRow, correctCol, x,y, w,h, rotation, locked}
  grid: 3,
  boardX: 0, boardY: 0, boardW: 0, boardH: 0,
  solvedCount: 0,
};

function buildDefaultGallery(){
  // Procedurally generated gradient "images" so the game works with zero external assets.
  const palettes = [
    ['#00f6ff','#39ff8a'], ['#ff2bd6','#00f6ff'], ['#39ff8a','#ffd600'], ['#ff5e3a','#00f6ff'],
  ];
  Puzzle.imageList = palettes.map((p,i)=>makeGradientImage(p, i));
  Puzzle.image = Puzzle.imageList[0];
}

function makeGradientImage(colors, seed){
  const c = document.createElement('canvas'); c.width=600; c.height=600;
  const cx = c.getContext('2d');
  const grad = cx.createLinearGradient(0,0,600,600);
  grad.addColorStop(0, colors[0]); grad.addColorStop(1, colors[1]);
  cx.fillStyle = grad; cx.fillRect(0,0,600,600);
  cx.strokeStyle = 'rgba(255,255,255,0.25)'; cx.lineWidth = 4;
  for(let i=0;i<10;i++){
    cx.beginPath();
    cx.arc(60+seed*40+i*55%600, 60+i*70%600, 30+i*6, 0, Math.PI*2);
    cx.stroke();
  }
  cx.fillStyle = 'rgba(0,0,0,0.35)';
  cx.font = 'bold 40px sans-serif';
  cx.fillText('NEXUS #' + (seed+1), 30, 560);
  const img = new Image(); img.src = c.toDataURL();
  return img;
}

function sliceImageIntoPieces(){
  const g = Puzzle.grid;
  const img = Puzzle.image;
  Puzzle.pieces = [];
  const pieceSrcW = img.width / g, pieceSrcH = img.height / g;

  layoutBoard();
  const pieceW = Puzzle.boardW / g, pieceH = Puzzle.boardH / g;

  let id = 0;
  for(let r=0;r<g;r++){
    for(let c=0;c<g;c++){
      Puzzle.pieces.push({
        id: id++,
        sx: c*pieceSrcW, sy: r*pieceSrcH, sw: pieceSrcW, sh: pieceSrcH,
        correctRow: r, correctCol: c,
        w: pieceW, h: pieceH,
        x: Puzzle.boardX + c*pieceW, y: Puzzle.boardY + r*pieceH,
        rotation: 0, locked: false,
      });
    }
  }
  shufflePieces();
  Puzzle.solvedCount = 0;
}

function layoutBoard(){
  const size = Math.min(overlay.width, overlay.height) * 0.62 * STATE.zoom;
  Puzzle.boardW = size; Puzzle.boardH = size;
  Puzzle.boardX = overlay.width/2 - size/2;
  Puzzle.boardY = overlay.height/2 - size/2;
}

function shufflePieces(){
  const g = Puzzle.grid;
  const margin = 40;
  Puzzle.pieces.forEach(p=>{
    p.locked = false;
    p.rotation = 0;
    // scatter pieces around the board, avoiding exact correct slot
    const angle = Math.random()*Math.PI*2;
    const radius = Puzzle.boardW*0.55 + Math.random()*120;
    p.x = clamp(overlay.width/2 + Math.cos(angle)*radius - p.w/2, margin, overlay.width-p.w-margin);
    p.y = clamp(overlay.height/2 + Math.sin(angle)*radius - p.h/2, margin, overlay.height-p.h-margin);
  });
  Puzzle.solvedCount = 0;
  updateProgressUI();
}

function correctSlotPos(piece){
  const pieceW = Puzzle.boardW / Puzzle.grid, pieceH = Puzzle.boardH / Puzzle.grid;
  return {
    x: Puzzle.boardX + piece.correctCol*pieceW,
    y: Puzzle.boardY + piece.correctRow*pieceH,
    w: pieceW, h: pieceH,
  };
}

function nearestPieceToPoint(px, py){
  let best=null, bestDist=Infinity;
  Puzzle.pieces.forEach(p=>{
    if(p.locked) return;
    const cx = p.x+p.w/2, cy = p.y+p.h/2;
    const d = Math.hypot(cx-px, cy-py);
    if(d < bestDist){ bestDist = d; best = p; }
  });
  return (best && bestDist < Math.max(best.w,best.h)*1.4) ? best : null;
}

function handlePinch(nx, ny){
  const px = nx*overlay.width, py = ny*overlay.height;
  if(!STATE.pinch.active){
    const piece = nearestPieceToPoint(px,py);
    if(piece){
      STATE.pinch.active = true;
      STATE.selectedPiece = piece;
      AudioFX.pickup();
    }
  }
  if(STATE.selectedPiece){
    const sp = STATE.selectedPiece;
    const targetX = px - sp.w/2, targetY = py - sp.h/2;
    const sm = STATE.config.smoothing;
    sp.x = sp.x + (targetX - sp.x) * (1-sm);
    sp.y = sp.y + (targetY - sp.y) * (1-sm);

    // AI ghost helper: highlight nearest correct slot
    if(STATE.config.aiHelper){
      STATE.hoverGhostSlot = correctSlotPos(sp);
    }
  }
}

function releasePiece(){
  STATE.pinch.active = false;
  const sp = STATE.selectedPiece;
  STATE.selectedPiece = null;
  STATE.hoverGhostSlot = null;
  if(!sp) return;
  AudioFX.drop();

  const slot = correctSlotPos(sp);
  const cx = sp.x+sp.w/2, cy = sp.y+sp.h/2;
  const scx = slot.x+slot.w/2, scy = slot.y+slot.h/2;
  const d = Math.hypot(cx-scx, cy-scy);
  const snapThreshold = Math.max(slot.w, slot.h) * 0.32;

  if(d < snapThreshold && sp.rotation === 0){
    sp.x = slot.x; sp.y = slot.y; sp.locked = true;
    Puzzle.solvedCount++;
    AudioFX.snap();
    STATE.score += 100;
    spawnSnapParticles(slot.x+slot.w/2, slot.y+slot.h/2);
    updateProgressUI();
    checkWin();
  }
}

function checkWin(){
  if(Puzzle.solvedCount === Puzzle.pieces.length){
    AudioFX.complete();
    STATE.running = false;
    els.winTime.textContent = formatTime(STATE.elapsed);
    els.winScore.textContent = STATE.score;
    els.winOverlay.classList.remove('hidden');
    Storage.addScore({ score: STATE.score, grid: Puzzle.grid, time: formatTime(STATE.elapsed) });
    refreshLeaderboardUI();
    if(Puzzle.grid >= 5) Storage.unlock('HARD MODE MASTER');
    if(STATE.elapsed < 60) Storage.unlock('SPEED SOLVER');
    Storage.unlock('FIRST PUZZLE SOLVED');
  }
}

function updateProgressUI(){
  const pct = Math.round((Puzzle.solvedCount/Puzzle.pieces.length)*100) || 0;
  els.progressFill.style.width = pct + '%';
  els.progressPct.textContent = pct;
}

function changePuzzleIndex(delta){
  if(Puzzle.imageList.length === 0) return;
  Puzzle.imageIndex = (Puzzle.imageIndex + delta + Puzzle.imageList.length) % Puzzle.imageList.length;
  Puzzle.image = Puzzle.imageList[Puzzle.imageIndex];
  sliceImageIntoPieces();
}

function hintNearestPiece(){
  // Highlight one unsolved piece's correct slot briefly via ghost rendering.
  const unsolved = Puzzle.pieces.filter(p=>!p.locked);
  if(!unsolved.length) return;
  const p = unsolved[Math.floor(Math.random()*unsolved.length)];
  STATE.hoverGhostSlot = correctSlotPos(p);
  setTimeout(()=>{ if(!STATE.selectedPiece) STATE.hoverGhostSlot=null; }, 1500);
}

/* ---------------------------------------------------------------- 8 */
let particles = [];
function spawnSnapParticles(x,y){
  for(let i=0;i<18;i++){
    particles.push({
      x,y, vx:(Math.random()-0.5)*6, vy:(Math.random()-0.5)*6,
      life:1, color: Math.random()>0.5 ? '#00f6ff' : '#39ff8a',
    });
  }
}
function updateParticles(){
  fxctx.clearRect(0,0,fxCanvas.width, fxCanvas.height);
  particles.forEach(p=>{
    p.x += p.vx; p.y += p.vy; p.life -= 0.025;
    fxctx.globalAlpha = Math.max(p.life,0);
    fxctx.fillStyle = p.color;
    fxctx.beginPath(); fxctx.arc(p.x,p.y,3,0,Math.PI*2); fxctx.fill();
  });
  fxctx.globalAlpha = 1;
  particles = particles.filter(p=>p.life>0);
}

/* ---------------------------------------------------------------- 7 / render */
function formatTime(s){
  const m = Math.floor(s/60).toString().padStart(2,'0');
  const sec = Math.floor(s%60).toString().padStart(2,'0');
  return `${m}:${sec}`;
}

const HAND_CONNECTIONS = [
  [0,1],[1,2],[2,3],[3,4],
  [0,5],[5,6],[6,7],[7,8],
  [0,9],[9,10],[10,11],[11,12],
  [0,13],[13,14],[14,15],[15,16],
  [0,17],[17,18],[18,19],[19,20],
  [5,9],[9,13],[13,17],
];

function drawHandSkeleton(){
  STATE.hands.forEach(h=>{
    const lm = h.landmarks;
    octx.strokeStyle = '#00f6ffcc';
    octx.lineWidth = 2;
    octx.shadowColor = '#00f6ff';
    octx.shadowBlur = 6;
    HAND_CONNECTIONS.forEach(([a,b])=>{
      const pa = toCanvasPt(lm[a]), pb = toCanvasPt(lm[b]);
      octx.beginPath(); octx.moveTo(pa.x,pa.y); octx.lineTo(pb.x,pb.y); octx.stroke();
    });
    lm.forEach((pt,i)=>{
      const p = toCanvasPt(pt);
      octx.beginPath();
      octx.fillStyle = (i===4||i===8) ? '#39ff8a' : '#00f6ff';
      octx.arc(p.x,p.y, i===0?6:4, 0, Math.PI*2);
      octx.fill();
    });
    octx.shadowBlur = 0;
  });
}

function toCanvasPt(pt){
  const x = STATE.config.mirror ? (1-pt.x) : pt.x;
  return { x: x*overlay.width, y: pt.y*overlay.height };
}

function drawPuzzle(){
  // Board outline
  octx.strokeStyle = 'rgba(0,246,255,0.35)';
  octx.lineWidth = 2;
  octx.strokeRect(Puzzle.boardX, Puzzle.boardY, Puzzle.boardW, Puzzle.boardH);
  // grid lines
  const g = Puzzle.grid;
  octx.strokeStyle = 'rgba(0,246,255,0.15)';
  for(let i=1;i<g;i++){
    const gx = Puzzle.boardX + (Puzzle.boardW/g)*i;
    octx.beginPath(); octx.moveTo(gx, Puzzle.boardY); octx.lineTo(gx, Puzzle.boardY+Puzzle.boardH); octx.stroke();
    const gy = Puzzle.boardY + (Puzzle.boardH/g)*i;
    octx.beginPath(); octx.moveTo(Puzzle.boardX, gy); octx.lineTo(Puzzle.boardX+Puzzle.boardW, gy); octx.stroke();
  }

  // AI ghost placement
  if(STATE.hoverGhostSlot){
    const s = STATE.hoverGhostSlot;
    octx.save();
    octx.globalAlpha = 0.5;
    octx.strokeStyle = '#39ff8a';
    octx.lineWidth = 3;
    octx.setLineDash([8,6]);
    octx.strokeRect(s.x, s.y, s.w, s.h);
    octx.restore();
  }

  // pieces (locked first, then floating, selected last so it's on top)
  const order = [...Puzzle.pieces].sort((a,b)=>(a===STATE.selectedPiece?1:0)-(b===STATE.selectedPiece?1:0));
  order.forEach(p=>{
    octx.save();
    octx.translate(p.x+p.w/2, p.y+p.h/2);
    octx.rotate(p.rotation * Math.PI/2);
    if(p===STATE.selectedPiece){ octx.shadowColor='#39ff8a'; octx.shadowBlur=18; }
    else if(!p.locked){ octx.shadowColor='#00f6ff'; octx.shadowBlur=6; }
    try{
      octx.drawImage(Puzzle.image, p.sx,p.sy,p.sw,p.sh, -p.w/2,-p.h/2, p.w,p.h);
    }catch(e){/* image not ready yet */}
    octx.strokeStyle = p.locked ? 'rgba(57,255,138,0.8)' : 'rgba(0,246,255,0.6)';
    octx.lineWidth = p.locked ? 2 : 1.5;
    octx.strokeRect(-p.w/2,-p.h/2,p.w,p.h);
    octx.restore();
  });
}

function resizeCanvases(){
  [overlay, fxCanvas].forEach(c=>{
    c.width = window.innerWidth; c.height = window.innerHeight;
  });
  if(Puzzle.pieces.length) layoutBoard();
}
window.addEventListener('resize', resizeCanvases);

/* ---------------------------------------------------------------- main loop */
function mainLoop(now){
  if(!STATE.running){ requestAnimationFrame(mainLoop); return; }

  // FPS calc
  const dt = now - STATE.lastFrameTime;
  STATE.lastFrameTime = now;
  STATE.fpsAccum += 1000/Math.max(dt,1);
  STATE.frameCount++;
  if(STATE.frameCount >= 12){
    STATE.fps = Math.round(STATE.fpsAccum/STATE.frameCount);
    els.fps.textContent = STATE.fps;
    STATE.fpsAccum = 0; STATE.frameCount = 0;
  }

  // timer
  STATE.elapsed = (now - STATE.startTime)/1000;
  els.time.textContent = formatTime(STATE.elapsed);
  els.score.textContent = STATE.score;

  octx.clearRect(0,0,overlay.width, overlay.height);
  drawPuzzle();
  drawHandSkeleton();
  updateParticles();

  requestAnimationFrame(mainLoop);
}
requestAnimationFrame(mainLoop);

/* ---------------------------------------------------------------- 9 UI wiring */
function setGrid(n){
  Puzzle.grid = n;
  sliceImageIntoPieces();
}

els.difficultySelect.addEventListener('change', e=> setGrid(parseInt(e.target.value,10)));
els.btnShuffle.addEventListener('click', shufflePieces);
els.btnHint.addEventListener('click', hintNearestPiece);
els.btnFullscreen.addEventListener('click', ()=>{
  if(!document.fullscreenElement) document.documentElement.requestFullscreen();
  else document.exitFullscreen();
});
els.btnTheme.addEventListener('click', ()=>{
  document.body.classList.toggle('dark-mode');
  document.body.classList.toggle('light-mode');
});
els.btnSettings.addEventListener('click', ()=> els.settingsPanel.classList.toggle('hidden'));
document.querySelectorAll('[data-close]').forEach(btn=>{
  btn.addEventListener('click', ()=> document.getElementById(btn.dataset.close).classList.add('hidden'));
});

els.pinchThreshold.addEventListener('input', e=> STATE.config.pinchThreshold = parseFloat(e.target.value));
els.smoothing.addEventListener('input', e=> STATE.config.smoothing = parseFloat(e.target.value));
els.aiHelperToggle.addEventListener('change', e=> STATE.config.aiHelper = e.target.checked);
els.soundToggle.addEventListener('change', e=> STATE.config.sound = e.target.checked);
els.mirrorToggle.addEventListener('change', e=> STATE.config.mirror = e.target.checked);
els.btnResetProgress.addEventListener('click', ()=>{
  Storage.clearGame();
  localStorage.removeItem(Storage.KEY_LEADERBOARD);
  localStorage.removeItem(Storage.KEY_ACHIEVEMENTS);
  refreshLeaderboardUI();
});

els.imageUpload.addEventListener('change', (e)=>{
  const file = e.target.files[0];
  if(!file) return;
  const img = new Image();
  img.onload = ()=>{
    Puzzle.imageList.unshift(img);
    Puzzle.imageIndex = 0;
    Puzzle.image = img;
    sliceImageIntoPieces();
  };
  img.src = URL.createObjectURL(file);
});

els.btnPlayAgain.addEventListener('click', ()=>{
  els.winOverlay.classList.add('hidden');
  STATE.score = 0; STATE.startTime = performance.now();
  shufflePieces();
  STATE.running = true;
});

// periodic autosave
setInterval(()=>{
  if(!STATE.running) return;
  Storage.saveGame({
    grid: Puzzle.grid, score: STATE.score, elapsed: STATE.elapsed,
    imageIndex: Puzzle.imageIndex,
  });
}, 4000);

/* ---------------------------------------------------------------- 9 START */
els.btnStart.addEventListener('click', async ()=>{
  els.btnStart.disabled = true;
  els.startError.textContent = '';
  try{
    await initCamera();
    resizeCanvases();
    buildDefaultGallery();
    setGrid(parseInt(els.difficultySelect.value,10));
    initMediaPipeHands();

    STATE.running = true;
    STATE.startTime = performance.now();
    els.startOverlay.style.display = 'none';
    refreshLeaderboardUI();
  }catch(err){
    console.error(err);
    els.startError.textContent = 'Camera/MediaPipe init failed: ' + err.message + ' — check permissions & network access to CDN.';
    els.btnStart.disabled = false;
  }
});

// init canvas sizing immediately so HUD looks right pre-start
resizeCanvases();
