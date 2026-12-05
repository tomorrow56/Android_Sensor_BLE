/* ============================================================
   3D Digital Twin & Environment Dashboard
   Three.js + Web Bluetooth API
   ============================================================ */
'use strict';

// ── BLE UUIDs ──────────────────────────────────────────────
const SERVICE_UUID        = '0000180a-0000-1000-8000-00805f9b34fb';
const CHARACTERISTIC_UUID = '00002a57-0000-1000-8000-00805f9b34fb';

// ── BLE state ──────────────────────────────────────────────
let bleDevice = null, bleServer = null, bleChar = null;
let isConnected = false, isReceiving = false;
let isDemoMode = false, demoTimer = null, demoT = 0;
let bleBuffer = '';

// ── Stats ──────────────────────────────────────────────────
let pktCount = 0, lastPktMs = 0, rateBuffer = [];

// ── Sensor state ──────────────────────────────────────────
const sensor = {
  accel:  { x:0, y:0, z:0 },
  gyro:   { x:0, y:0, z:0 },
  mag:    { x:0, y:0, z:0 },
  grav:   { x:0, y:0, z:0 },
  light:  0,
  prox:   0,
  gpsLat: 0, gpsLng: 0, gpsAlt: 0, gpsSpd: 0,
};

// ── Low-pass filter ────────────────────────────────────────
const lp = {
  accel: { x:0, y:0, z:0 },
  gyro:  { x:0, y:0, z:0 },
  mag:   { x:0, y:0, z:0 },
  light: 0,
  pitch: 0, roll: 0, yaw: 0,
};
const LP = 0.12;
const lp1 = (p, n) => p + LP * (n - p);

// ── Three.js globals ───────────────────────────────────────
let scene, camera, renderer;
let phoneGroup;           // root group for the phone model
let particleSystem;       // magnetic field particles
let ambientLight, sunLight, rimLight;
let envSkyMesh;           // background gradient mesh
let scanRing;             // rotating scan ring
let glowSphere;           // inner glow sphere

// ── Rotation state ────────────────────────────────────────
let targetPitch = 0, targetRoll = 0, targetYaw = 0;
let currentPitch = 0, currentRoll = 0, currentYaw = 0;

// ── Environment state ─────────────────────────────────────
let currentEnv = 'dark';  // 'dark' | 'dim' | 'indoor' | 'bright' | 'outdoor'
const ENV_THRESHOLDS = [
  { name: 'DARK',    max: 10,   sky: 0x020208, amb: 0x0a0a1a, sun: 0x1a1a3a, label: '暗闇',    badge: '#1a237e' },
  { name: 'DIM',     max: 50,   sky: 0x050510, amb: 0x0d1020, sun: 0x2a2a5a, label: '薄暗い',  badge: '#283593' },
  { name: 'INDOOR',  max: 500,  sky: 0x0a0a20, amb: 0x101828, sun: 0x3a4a7a, label: '室内',    badge: '#1565c0' },
  { name: 'BRIGHT',  max: 5000, sky: 0x0d1530, amb: 0x152035, sun: 0x4a6a9a, label: '明るい',  badge: '#0277bd' },
  { name: 'OUTDOOR', max: Infinity, sky: 0x0a1a3a, amb: 0x1a2a40, sun: 0x6a9aba, label: '屋外', badge: '#0288d1' },
];

// ── Particle state ────────────────────────────────────────
const PARTICLE_COUNT = 1200;
let particlePositions, particleVelocities;

// ── Init Three.js ─────────────────────────────────────────
function initThree() {
  const canvas    = document.getElementById('canvas3d');
  const container = document.getElementById('viewportWrap');

  scene = new THREE.Scene();

  // Camera
  camera = new THREE.PerspectiveCamera(45, container.clientWidth / container.clientHeight, 0.1, 500);
  camera.position.set(0, 1.5, 9);
  camera.lookAt(0, 0, 0);

  // Renderer
  renderer = new THREE.WebGLRenderer({ canvas, antialias: true, alpha: false });
  renderer.setSize(container.clientWidth, container.clientHeight);
  renderer.setPixelRatio(Math.min(window.devicePixelRatio, 2));
  renderer.shadowMap.enabled = true;
  renderer.shadowMap.type = THREE.PCFSoftShadowMap;
  renderer.toneMapping = THREE.ACESFilmicToneMapping;
  renderer.toneMappingExposure = 1.2;

  // ── Background sky gradient (large sphere) ──
  const skyGeo = new THREE.SphereGeometry(200, 32, 16);
  const skyMat = new THREE.ShaderMaterial({
    side: THREE.BackSide,
    uniforms: {
      topColor:    { value: new THREE.Color(0x020208) },
      bottomColor: { value: new THREE.Color(0x000005) },
      offset:      { value: 0.3 },
      exponent:    { value: 0.6 },
    },
    vertexShader: `
      varying vec3 vWorldPos;
      void main() {
        vWorldPos = (modelMatrix * vec4(position, 1.0)).xyz;
        gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
      }
    `,
    fragmentShader: `
      uniform vec3 topColor;
      uniform vec3 bottomColor;
      uniform float offset;
      uniform float exponent;
      varying vec3 vWorldPos;
      void main() {
        float h = normalize(vWorldPos).y + offset;
        gl_FragColor = vec4(mix(bottomColor, topColor, max(pow(max(h, 0.0), exponent), 0.0)), 1.0);
      }
    `,
  });
  envSkyMesh = new THREE.Mesh(skyGeo, skyMat);
  scene.add(envSkyMesh);

  // ── Lights ──
  ambientLight = new THREE.AmbientLight(0x0a0a1a, 1.0);
  scene.add(ambientLight);

  sunLight = new THREE.DirectionalLight(0x2a2a5a, 2.0);
  sunLight.position.set(5, 8, 5);
  sunLight.castShadow = true;
  sunLight.shadow.mapSize.set(1024, 1024);
  scene.add(sunLight);

  rimLight = new THREE.PointLight(0x00d4ff, 1.5, 20);
  rimLight.position.set(-4, 2, -3);
  scene.add(rimLight);

  const fillLight = new THREE.PointLight(0x7c6af7, 0.8, 15);
  fillLight.position.set(4, -2, 3);
  scene.add(fillLight);

  // ── Ground plane ──
  const groundGeo = new THREE.PlaneGeometry(40, 40);
  const groundMat = new THREE.MeshStandardMaterial({
    color: 0x050510,
    roughness: 0.9,
    metalness: 0.1,
  });
  const ground = new THREE.Mesh(groundGeo, groundMat);
  ground.rotation.x = -Math.PI / 2;
  ground.position.y = -3.5;
  ground.receiveShadow = true;
  scene.add(ground);

  // Grid
  const grid = new THREE.GridHelper(30, 30, 0x00d4ff, 0x0a0a20);
  grid.position.y = -3.49;
  grid.material.opacity = 0.3;
  grid.material.transparent = true;
  scene.add(grid);

  // ── Build procedural phone model ──
  buildPhoneModel();

  // ── Scan ring ──
  buildScanRing();

  // ── Particle system (magnetic field) ──
  buildParticles();

  // ── Orbit controls (mouse drag) ──
  setupOrbitControls(canvas, container);

  // ── Resize ──
  window.addEventListener('resize', () => {
    const w = container.clientWidth, h = container.clientHeight;
    camera.aspect = w / h;
    camera.updateProjectionMatrix();
    renderer.setSize(w, h);
  });

  // ── Animate ──
  animLoop();
}

// ── Procedural smartphone model ───────────────────────────
function buildPhoneModel() {
  phoneGroup = new THREE.Group();
  scene.add(phoneGroup);

  // Body — rounded box approximation using BoxGeometry + bevel via shader
  const bodyW = 1.0, bodyH = 2.1, bodyD = 0.12;

  // Back panel (dark glass)
  const backGeo = new THREE.BoxGeometry(bodyW, bodyH, bodyD);
  const backMat = new THREE.MeshStandardMaterial({
    color: 0x0a0a14,
    roughness: 0.05,
    metalness: 0.9,
    envMapIntensity: 1.5,
  });
  const backMesh = new THREE.Mesh(backGeo, backMat);
  backMesh.castShadow = true;
  phoneGroup.add(backMesh);

  // Frame (aluminium edge)
  const frameEdges = [
    // top, bottom, left, right
    { pos: [0,  bodyH/2 + 0.01, 0], rot: [0,0,0],       size: [bodyW + 0.04, 0.04, bodyD + 0.04] },
    { pos: [0, -bodyH/2 - 0.01, 0], rot: [0,0,0],       size: [bodyW + 0.04, 0.04, bodyD + 0.04] },
    { pos: [-bodyW/2 - 0.01, 0, 0], rot: [0,0,Math.PI/2], size: [bodyH, 0.04, bodyD + 0.04] },
    { pos: [ bodyW/2 + 0.01, 0, 0], rot: [0,0,Math.PI/2], size: [bodyH, 0.04, bodyD + 0.04] },
  ];
  const frameMat = new THREE.MeshStandardMaterial({ color: 0x888899, roughness: 0.2, metalness: 0.95 });
  for (const e of frameEdges) {
    const g = new THREE.BoxGeometry(...e.size);
    const m = new THREE.Mesh(g, frameMat);
    m.position.set(...e.pos);
    m.rotation.set(...e.rot);
    phoneGroup.add(m);
  }

  // Screen (front face — emissive dark glass with subtle glow)
  const screenGeo = new THREE.PlaneGeometry(bodyW - 0.06, bodyH - 0.1);
  const screenMat = new THREE.MeshStandardMaterial({
    color: 0x050510,
    emissive: 0x001122,
    emissiveIntensity: 0.5,
    roughness: 0.02,
    metalness: 0.1,
  });
  const screenMesh = new THREE.Mesh(screenGeo, screenMat);
  screenMesh.position.z = bodyD / 2 + 0.001;
  phoneGroup.add(screenMesh);

  // Screen content — dynamic texture (canvas)
  const texCanvas = document.createElement('canvas');
  texCanvas.width = 256; texCanvas.height = 512;
  const texCtx = texCanvas.getContext('2d');
  const screenTex = new THREE.CanvasTexture(texCanvas);

  const screenContentMat = new THREE.MeshBasicMaterial({ map: screenTex, transparent: true, opacity: 0.92 });
  const screenContentMesh = new THREE.Mesh(
    new THREE.PlaneGeometry(bodyW - 0.08, bodyH - 0.12),
    screenContentMat
  );
  screenContentMesh.position.z = bodyD / 2 + 0.003;
  phoneGroup.add(screenContentMesh);

  // Store references for animation
  phoneGroup.userData.texCanvas = texCanvas;
  phoneGroup.userData.texCtx = texCtx;
  phoneGroup.userData.screenTex = screenTex;
  phoneGroup.userData.screenMat = screenMat;

  // Camera bump (back)
  const camBumpGeo = new THREE.CylinderGeometry(0.12, 0.12, 0.04, 24);
  const camBumpMat = new THREE.MeshStandardMaterial({ color: 0x111120, roughness: 0.1, metalness: 0.9 });
  const camBump = new THREE.Mesh(camBumpGeo, camBumpMat);
  camBump.rotation.x = Math.PI / 2;
  camBump.position.set(-0.22, 0.7, -bodyD / 2 - 0.02);
  phoneGroup.add(camBump);

  // Camera lenses (3 lenses)
  const lensMat = new THREE.MeshStandardMaterial({ color: 0x050508, roughness: 0.0, metalness: 1.0 });
  const lensRingMat = new THREE.MeshStandardMaterial({ color: 0x555566, roughness: 0.1, metalness: 0.95 });
  const lensPositions = [[-0.22, 0.78], [-0.22, 0.62], [-0.22, 0.70]];
  for (let i = 0; i < 3; i++) {
    const [lx, ly] = [[-0.28, 0.76], [-0.16, 0.76], [-0.22, 0.64]][i];
    const ring = new THREE.Mesh(new THREE.CylinderGeometry(0.055, 0.055, 0.03, 20), lensRingMat);
    ring.rotation.x = Math.PI / 2;
    ring.position.set(lx, ly, -bodyD / 2 - 0.025);
    phoneGroup.add(ring);
    const lens = new THREE.Mesh(new THREE.CylinderGeometry(0.042, 0.042, 0.02, 20), lensMat);
    lens.rotation.x = Math.PI / 2;
    lens.position.set(lx, ly, -bodyD / 2 - 0.03);
    phoneGroup.add(lens);
  }

  // Home indicator (front bottom)
  const homeGeo = new THREE.CapsuleGeometry(0.02, 0.2, 4, 8);
  const homeMat = new THREE.MeshStandardMaterial({ color: 0x333344, roughness: 0.3, metalness: 0.5 });
  const home = new THREE.Mesh(homeGeo, homeMat);
  home.rotation.z = Math.PI / 2;
  home.position.set(0, -bodyH / 2 + 0.08, bodyD / 2 + 0.002);
  phoneGroup.add(home);

  // Inner glow sphere
  const glowGeo = new THREE.SphereGeometry(0.5, 16, 16);
  const glowMat = new THREE.MeshBasicMaterial({
    color: 0x00d4ff,
    transparent: true,
    opacity: 0.04,
    side: THREE.BackSide,
  });
  glowSphere = new THREE.Mesh(glowGeo, glowMat);
  phoneGroup.add(glowSphere);
}

// ── Scan ring ──────────────────────────────────────────────
function buildScanRing() {
  const ringGeo = new THREE.TorusGeometry(1.8, 0.015, 8, 80);
  const ringMat = new THREE.MeshBasicMaterial({
    color: 0x00d4ff,
    transparent: true,
    opacity: 0.35,
  });
  scanRing = new THREE.Mesh(ringGeo, ringMat);
  scanRing.rotation.x = Math.PI / 2;
  scene.add(scanRing);

  // Second ring (slightly larger, different color)
  const ring2Geo = new THREE.TorusGeometry(2.2, 0.008, 8, 80);
  const ring2Mat = new THREE.MeshBasicMaterial({
    color: 0x7c6af7,
    transparent: true,
    opacity: 0.2,
  });
  const ring2 = new THREE.Mesh(ring2Geo, ring2Mat);
  ring2.rotation.x = Math.PI / 2;
  ring2.userData.isRing2 = true;
  scene.add(ring2);
  scanRing.userData.ring2 = ring2;
}

// ── Particle system ────────────────────────────────────────
function buildParticles() {
  particlePositions  = new Float32Array(PARTICLE_COUNT * 3);
  particleVelocities = new Float32Array(PARTICLE_COUNT * 3);

  for (let i = 0; i < PARTICLE_COUNT; i++) {
    resetParticle(i);
  }

  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.BufferAttribute(particlePositions, 3));

  const mat = new THREE.PointsMaterial({
    color: 0xf06292,
    size: 0.04,
    transparent: true,
    opacity: 0.6,
    sizeAttenuation: true,
    blending: THREE.AdditiveBlending,
    depthWrite: false,
  });

  particleSystem = new THREE.Points(geo, mat);
  scene.add(particleSystem);
}

function resetParticle(i) {
  const theta = Math.random() * Math.PI * 2;
  const phi   = Math.acos(2 * Math.random() - 1);
  const r     = 1.5 + Math.random() * 2.5;
  particlePositions[i*3]   = r * Math.sin(phi) * Math.cos(theta);
  particlePositions[i*3+1] = r * Math.sin(phi) * Math.sin(theta);
  particlePositions[i*3+2] = r * Math.cos(phi);
  particleVelocities[i*3]   = (Math.random() - 0.5) * 0.02;
  particleVelocities[i*3+1] = (Math.random() - 0.5) * 0.02;
  particleVelocities[i*3+2] = (Math.random() - 0.5) * 0.02;
}

// ── Orbit controls ─────────────────────────────────────────
function setupOrbitControls(canvas, container) {
  let isDragging = false;
  let prevX = 0, prevY = 0;
  let camTheta = 0, camPhi = 0.3;
  let camDist = 9;

  function updateCamera() {
    camera.position.x = camDist * Math.sin(camTheta) * Math.cos(camPhi);
    camera.position.y = camDist * Math.sin(camPhi);
    camera.position.z = camDist * Math.cos(camTheta) * Math.cos(camPhi);
    camera.lookAt(0, 0, 0);
  }

  canvas.addEventListener('mousedown', e => { isDragging = true; prevX = e.clientX; prevY = e.clientY; });
  window.addEventListener('mouseup',   () => { isDragging = false; });
  window.addEventListener('mousemove', e => {
    if (!isDragging) return;
    camTheta -= (e.clientX - prevX) * 0.006;
    camPhi   += (e.clientY - prevY) * 0.004;
    camPhi = Math.max(-1.2, Math.min(1.2, camPhi));
    prevX = e.clientX; prevY = e.clientY;
    updateCamera();
  });
  canvas.addEventListener('wheel', e => {
    e.preventDefault();
    camDist += e.deltaY * 0.01;
    camDist = Math.max(4, Math.min(20, camDist));
    updateCamera();
  }, { passive: false });

  // Touch support
  let lastTouchDist = 0;
  canvas.addEventListener('touchstart', e => {
    if (e.touches.length === 1) { isDragging = true; prevX = e.touches[0].clientX; prevY = e.touches[0].clientY; }
    if (e.touches.length === 2) { lastTouchDist = Math.hypot(e.touches[0].clientX - e.touches[1].clientX, e.touches[0].clientY - e.touches[1].clientY); }
  });
  canvas.addEventListener('touchend',  () => { isDragging = false; });
  canvas.addEventListener('touchmove', e => {
    e.preventDefault();
    if (e.touches.length === 1 && isDragging) {
      camTheta -= (e.touches[0].clientX - prevX) * 0.006;
      camPhi   += (e.touches[0].clientY - prevY) * 0.004;
      camPhi = Math.max(-1.2, Math.min(1.2, camPhi));
      prevX = e.touches[0].clientX; prevY = e.touches[0].clientY;
      updateCamera();
    }
    if (e.touches.length === 2) {
      const d = Math.hypot(e.touches[0].clientX - e.touches[1].clientX, e.touches[0].clientY - e.touches[1].clientY);
      camDist -= (d - lastTouchDist) * 0.02;
      camDist = Math.max(4, Math.min(20, camDist));
      lastTouchDist = d;
      updateCamera();
    }
  }, { passive: false });
}

// ── Animation loop ─────────────────────────────────────────
let frameCount = 0;
function animLoop() {
  requestAnimationFrame(animLoop);
  frameCount++;
  const t = frameCount * 0.016;

  // Smooth rotation interpolation
  const SMOOTH = 0.08;
  currentPitch += (targetPitch - currentPitch) * SMOOTH;
  currentRoll  += (targetRoll  - currentRoll)  * SMOOTH;
  currentYaw   += (targetYaw   - currentYaw)   * SMOOTH;

  if (phoneGroup) {
    phoneGroup.rotation.x = currentPitch;
    phoneGroup.rotation.z = currentRoll;
    phoneGroup.rotation.y = currentYaw;

    // Gentle idle float
    phoneGroup.position.y = Math.sin(t * 0.7) * 0.08;

    // Update screen texture
    updateScreenTexture(t);
  }

  // Scan ring rotation
  if (scanRing) {
    const magMag = Math.sqrt(lp.mag?.x**2 + lp.mag?.y**2 + lp.mag?.z**2) || 30;
    const speed = 0.003 + (magMag / 100) * 0.015;
    scanRing.rotation.z += speed;
    if (scanRing.userData.ring2) {
      scanRing.userData.ring2.rotation.z -= speed * 0.6;
    }
  }

  // Particle update (magnetic field lines)
  updateParticles(t);

  // Glow sphere pulse
  if (glowSphere) {
    const aMag = Math.sqrt(lp.accel?.x**2 + lp.accel?.y**2 + lp.accel?.z**2) || 9.8;
    const pulse = 0.03 + (aMag / 20) * 0.06 + Math.sin(t * 2.5) * 0.01;
    glowSphere.material.opacity = pulse;
    const scale = 1.0 + Math.sin(t * 1.8) * 0.05;
    glowSphere.scale.setScalar(scale);
  }

  renderer.render(scene, camera);
}

// ── Screen texture update ──────────────────────────────────
function updateScreenTexture(t) {
  const { texCanvas, texCtx, screenTex } = phoneGroup.userData;
  const W = texCanvas.width, H = texCanvas.height;

  texCtx.clearRect(0, 0, W, H);

  // Background
  texCtx.fillStyle = '#050510';
  texCtx.fillRect(0, 0, W, H);

  // Status bar
  texCtx.fillStyle = 'rgba(0,212,255,0.08)';
  texCtx.fillRect(0, 0, W, 30);
  texCtx.fillStyle = '#00d4ff';
  texCtx.font = '12px monospace';
  texCtx.fillText('SENSOR BLE', 10, 20);
  texCtx.textAlign = 'right';
  texCtx.fillText(new Date().toLocaleTimeString('ja-JP'), W - 10, 20);
  texCtx.textAlign = 'left';

  // Divider
  texCtx.strokeStyle = 'rgba(0,212,255,0.2)';
  texCtx.lineWidth = 1;
  texCtx.beginPath(); texCtx.moveTo(0, 32); texCtx.lineTo(W, 32); texCtx.stroke();

  // Accel waveform mini
  const accelMag = Math.sqrt(lp.accel.x**2 + lp.accel.y**2 + lp.accel.z**2);
  texCtx.fillStyle = 'rgba(0,212,255,0.6)';
  texCtx.font = '10px monospace';
  texCtx.fillText('ACCEL', 10, 55);
  texCtx.fillStyle = '#00d4ff';
  texCtx.font = 'bold 18px monospace';
  texCtx.fillText(accelMag.toFixed(2) + ' m/s²', 10, 78);

  // Gyro
  const gyroMag = Math.sqrt(lp.gyro.x**2 + lp.gyro.y**2 + lp.gyro.z**2);
  texCtx.fillStyle = 'rgba(124,106,247,0.6)';
  texCtx.font = '10px monospace';
  texCtx.fillText('GYRO', 10, 105);
  texCtx.fillStyle = '#7c6af7';
  texCtx.font = 'bold 18px monospace';
  texCtx.fillText(gyroMag.toFixed(3) + ' r/s', 10, 128);

  // Mag
  const magMag = Math.sqrt(lp.mag.x**2 + lp.mag.y**2 + lp.mag.z**2);
  texCtx.fillStyle = 'rgba(240,98,146,0.6)';
  texCtx.font = '10px monospace';
  texCtx.fillText('MAG', 10, 155);
  texCtx.fillStyle = '#f06292';
  texCtx.font = 'bold 18px monospace';
  texCtx.fillText(magMag.toFixed(1) + ' μT', 10, 178);

  // Light
  texCtx.fillStyle = 'rgba(255,167,38,0.6)';
  texCtx.font = '10px monospace';
  texCtx.fillText('LIGHT', 10, 205);
  texCtx.fillStyle = '#ffa726';
  texCtx.font = 'bold 18px monospace';
  texCtx.fillText(lp.light.toFixed(0) + ' lux', 10, 228);

  // Divider
  texCtx.strokeStyle = 'rgba(0,212,255,0.1)';
  texCtx.beginPath(); texCtx.moveTo(10, 245); texCtx.lineTo(W-10, 245); texCtx.stroke();

  // Mini waveform (accel X)
  texCtx.strokeStyle = '#00d4ff';
  texCtx.lineWidth = 1.5;
  texCtx.globalAlpha = 0.7;
  texCtx.beginPath();
  for (let i = 0; i < W; i++) {
    const x = i;
    const y = H * 0.65 + Math.sin((i / W) * Math.PI * 6 + t * 3) * 20 * Math.min(accelMag / 10, 1);
    if (i === 0) texCtx.moveTo(x, y); else texCtx.lineTo(x, y);
  }
  texCtx.stroke();
  texCtx.globalAlpha = 1;

  // Home indicator
  texCtx.fillStyle = 'rgba(255,255,255,0.15)';
  texCtx.beginPath();
  texCtx.roundRect(W/2 - 30, H - 20, 60, 5, 3);
  texCtx.fill();

  screenTex.needsUpdate = true;
}

// ── Particle update ────────────────────────────────────────
function updateParticles(t) {
  if (!particleSystem) return;

  const magX = lp.mag.x || 0;
  const magY = lp.mag.y || 0;
  const magZ = lp.mag.z || 0;
  const magMag = Math.sqrt(magX**2 + magY**2 + magZ**2) || 30;

  // Normalised field direction
  const bx = magX / magMag, by = magY / magMag, bz = magZ / magMag;

  for (let i = 0; i < PARTICLE_COUNT; i++) {
    const px = particlePositions[i*3];
    const py = particlePositions[i*3+1];
    const pz = particlePositions[i*3+2];

    // Drift along field direction + noise
    particlePositions[i*3]   += particleVelocities[i*3]   + bx * 0.008;
    particlePositions[i*3+1] += particleVelocities[i*3+1] + by * 0.008;
    particlePositions[i*3+2] += particleVelocities[i*3+2] + bz * 0.008;

    // Boundary check — reset if too far
    const dist = Math.sqrt(px**2 + py**2 + pz**2);
    if (dist > 5 || dist < 0.3) resetParticle(i);
  }

  particleSystem.geometry.attributes.position.needsUpdate = true;

  // Color based on field strength
  const norm = Math.min(magMag / 80, 1);
  const r = 0.94 + norm * 0.06;
  const g = 0.38 - norm * 0.2;
  const b = 0.57 + norm * 0.2;
  particleSystem.material.color.setRGB(r, g, b);
  particleSystem.material.opacity = 0.4 + norm * 0.4;
  particleSystem.material.size = 0.03 + norm * 0.04;
}

// ── Environment update ─────────────────────────────────────
function updateEnvironment(lux) {
  const env = ENV_THRESHOLDS.find(e => lux < e.max) || ENV_THRESHOLDS[ENV_THRESHOLDS.length - 1];

  // Smoothly lerp sky colors
  const skyMat = envSkyMesh.material;
  const targetTop = new THREE.Color(env.sky);
  skyMat.uniforms.topColor.value.lerp(targetTop, 0.02);

  // Update lights
  const targetAmb = new THREE.Color(env.amb);
  ambientLight.color.lerp(targetAmb, 0.02);

  const targetSun = new THREE.Color(env.sun);
  sunLight.color.lerp(targetSun, 0.02);

  // Rim light intensity based on lux
  rimLight.intensity = 0.5 + Math.min(lux / 2000, 1) * 2.5;

  // Update env badge
  const badge = document.getElementById('envBadge');
  if (badge) {
    badge.textContent = env.label + ' — ' + env.name;
    badge.style.background = env.badge + '33';
    badge.style.borderColor = env.badge + '88';
    badge.style.color = env.badge;
  }
  document.getElementById('hudEnv').textContent = env.name;
}

// ── Ingest sensor data ─────────────────────────────────────
function ingestData(data) {
  if (data.accelerometer) {
    sensor.accel = data.accelerometer;
    lp.accel.x = lp1(lp.accel.x, data.accelerometer.x);
    lp.accel.y = lp1(lp.accel.y, data.accelerometer.y);
    lp.accel.z = lp1(lp.accel.z, data.accelerometer.z);

    // Pitch & Roll from accelerometer
    const ax = lp.accel.x, ay = lp.accel.y, az = lp.accel.z;
    const pitch = Math.atan2(ay, Math.sqrt(ax**2 + az**2));
    const roll  = Math.atan2(-ax, Math.sqrt(ay**2 + az**2));
    lp.pitch = lp1(lp.pitch, pitch);
    lp.roll  = lp1(lp.roll,  roll);
    targetPitch = lp.pitch;
    targetRoll  = lp.roll;
  }

  if (data.gyroscope) {
    sensor.gyro = data.gyroscope;
    lp.gyro.x = lp1(lp.gyro.x, data.gyroscope.x);
    lp.gyro.y = lp1(lp.gyro.y, data.gyroscope.y);
    lp.gyro.z = lp1(lp.gyro.z, data.gyroscope.z);
    // Integrate yaw
    targetYaw += lp.gyro.z * 0.04;
  }

  if (data.magnetometer) {
    sensor.mag = data.magnetometer;
    lp.mag = lp.mag || { x:0, y:0, z:0 };
    lp.mag.x = lp1(lp.mag.x, data.magnetometer.x);
    lp.mag.y = lp1(lp.mag.y, data.magnetometer.y);
    lp.mag.z = lp1(lp.mag.z, data.magnetometer.z);
  }

  if (data.light) {
    sensor.light = data.light.lux;
    lp.light = lp1(lp.light, data.light.lux);
    updateEnvironment(lp.light);
  }

  if (data.proximity) sensor.prox = data.proximity.distance;
  if (data.gps) {
    sensor.gpsLat = data.gps.latitude;
    sensor.gpsLng = data.gps.longitude;
    sensor.gpsAlt = data.gps.altitude;
    sensor.gpsSpd = data.gps.speed;
  }

  updateUI_data();
  updateStats();
}

// ── Update UI data displays ────────────────────────────────
function updateUI_data() {
  const r2d = v => (v * 180 / Math.PI).toFixed(1);
  const f2  = v => v.toFixed(2);
  const f1  = v => v.toFixed(1);

  // HUD
  document.getElementById('hudPitch').textContent = r2d(lp.pitch) + '°';
  document.getElementById('hudRoll').textContent  = r2d(lp.roll)  + '°';
  document.getElementById('hudYaw').textContent   = r2d(targetYaw % (Math.PI*2)) + '°';

  const aMag = Math.sqrt(lp.accel.x**2 + lp.accel.y**2 + lp.accel.z**2);
  const gMag = Math.sqrt(lp.gyro.x**2  + lp.gyro.y**2  + lp.gyro.z**2);
  const mMag = Math.sqrt((lp.mag?.x||0)**2 + (lp.mag?.y||0)**2 + (lp.mag?.z||0)**2);

  document.getElementById('hudAccel').textContent = aMag.toFixed(2);
  document.getElementById('hudGyro').textContent  = gMag.toFixed(3);
  document.getElementById('hudLux').textContent   = lp.light.toFixed(0);
  document.getElementById('hudMag').textContent   = mMag.toFixed(1);

  // Attitude
  document.getElementById('attPitch').textContent = r2d(lp.pitch) + '°';
  document.getElementById('attRoll').textContent  = r2d(lp.roll)  + '°';
  document.getElementById('attYaw').textContent   = r2d(targetYaw % (Math.PI*2)) + '°';

  // Accel
  document.getElementById('aX').textContent = f2(sensor.accel.x);
  document.getElementById('aY').textContent = f2(sensor.accel.y);
  document.getElementById('aZ').textContent = f2(sensor.accel.z);
  document.getElementById('aMag').textContent = aMag.toFixed(2) + ' m/s²';

  // Gyro
  document.getElementById('gX').textContent = f2(sensor.gyro.x);
  document.getElementById('gY').textContent = f2(sensor.gyro.y);
  document.getElementById('gZ').textContent = f2(sensor.gyro.z);

  // Mag
  document.getElementById('mX').textContent = f1(sensor.mag.x);
  document.getElementById('mY').textContent = f1(sensor.mag.y);
  document.getElementById('mZ').textContent = f1(sensor.mag.z);
  document.getElementById('magMag').textContent = mMag.toFixed(1);

  // Light gauge
  const luxNorm = Math.min(lp.light / 10000, 1) * 100;
  document.getElementById('luxVal').textContent = lp.light.toFixed(0);
  document.getElementById('luxBar').style.width = luxNorm + '%';
  // Color shift: dark blue → warm orange
  const hue = 220 - luxNorm * 1.8;
  document.getElementById('luxBar').style.background = `hsl(${hue},80%,50%)`;

  // Prox gauge
  const proxNorm = Math.min(sensor.prox / 10, 1) * 100;
  document.getElementById('proxVal').textContent = sensor.prox.toFixed(1);
  document.getElementById('proxBar').style.width = proxNorm + '%';

  // GPS
  document.getElementById('gpsLat').textContent = sensor.gpsLat.toFixed(6);
  document.getElementById('gpsLng').textContent = sensor.gpsLng.toFixed(6);
  document.getElementById('gpsAlt').textContent = sensor.gpsAlt.toFixed(1) + ' m';
  document.getElementById('gpsSpd').textContent = sensor.gpsSpd.toFixed(2) + ' m/s';
}

function updateStats() {
  const now = Date.now();
  pktCount++;
  document.getElementById('pktCount').textContent  = pktCount;
  document.getElementById('footerPkt').textContent = pktCount;
  document.getElementById('lastTime').textContent  = new Date(now).toLocaleTimeString('ja-JP');

  if (lastPktMs > 0) {
    rateBuffer.push(1000 / (now - lastPktMs));
    if (rateBuffer.length > 20) rateBuffer.shift();
    const avg = rateBuffer.reduce((a,b)=>a+b,0) / rateBuffer.length;
    document.getElementById('sampleRate').textContent = avg.toFixed(1) + ' Hz';
  }
  lastPktMs = now;
}

// ── BLE ────────────────────────────────────────────────────
async function connectBLE() {
  if (!navigator.bluetooth) {
    alert('このブラウザはWeb Bluetooth APIをサポートしていません。\nChrome / Edge をお使いください。');
    return;
  }
  try {
    bleDevice = await navigator.bluetooth.requestDevice({
      filters: [{ services: [SERVICE_UUID] }],
      optionalServices: [SERVICE_UUID],
    });
    bleDevice.addEventListener('gattserverdisconnected', onBLEDisconnect);
    bleServer = await bleDevice.gatt.connect();
    const svc = await bleServer.getPrimaryService(SERVICE_UUID);
    bleChar   = await svc.getCharacteristic(CHARACTERISTIC_UUID);
    isConnected = true;
    document.getElementById('deviceName').textContent = bleDevice.name || 'Unknown';
    updateUI_conn();
    hideOverlay();
  } catch (e) {
    console.error('connectBLE error:', e);
    if (e.name !== 'NotFoundError') alert('接続エラー: ' + e.message);
  }
}

async function disconnectBLE() {
  if (isReceiving) await stopReceiving();
  if (bleServer?.connected) bleServer.disconnect();
  isConnected = false;
  bleDevice = bleServer = bleChar = null;
  document.getElementById('deviceName').textContent = '—';
  updateUI_conn();
}

function onBLEDisconnect() {
  isConnected = isReceiving = false;
  updateUI_conn();
}

async function startReceiving() {
  if (!bleChar) { alert('デバイスが接続されていません'); return; }
  try {
    bleChar.addEventListener('characteristicvaluechanged', onBLEData);
    await bleChar.startNotifications();
    isReceiving = true;
    updateUI_conn();
  } catch (e) {
    console.error('startReceiving error:', e);
    alert('データ受信の開始に失敗しました: ' + e.message);
  }
}

async function stopReceiving() {
  if (!bleChar) return;
  try {
    await bleChar.stopNotifications();
    bleChar.removeEventListener('characteristicvaluechanged', onBLEData);
  } catch(e) { console.warn(e); }
  isReceiving = false;
  updateUI_conn();
}

function onBLEData(event) {
  try {
    bleBuffer += new TextDecoder('utf-8').decode(event.target.value);
    const start = bleBuffer.indexOf('{');
    const end   = bleBuffer.lastIndexOf('}');
    if (start !== -1 && end > start) {
      try {
        const data = JSON.parse(bleBuffer.slice(start, end + 1));
        bleBuffer = bleBuffer.slice(end + 1);
        ingestData(data);
      } catch(_) {
        if (bleBuffer.length > 4096) bleBuffer = '';
      }
    } else if (bleBuffer.length > 4096) bleBuffer = '';
  } catch(e) { bleBuffer = ''; }
}

// ── Demo mode ──────────────────────────────────────────────
function startDemo() {
  isDemoMode = true;
  document.getElementById('demoBanner').style.display = 'block';
  document.getElementById('deviceName').textContent = 'Demo';
  updateUI_conn(true);
  hideOverlay();

  demoTimer = setInterval(() => {
    demoT += 0.04;
    const t = demoT;
    ingestData({
      timestamp: Date.now(),
      accelerometer: {
        x: Math.sin(t * 1.1) * 2 + Math.sin(t * 4.3) * 0.4,
        y: Math.cos(t * 0.8) * 3 + Math.sin(t * 3.1) * 0.6,
        z: 9.8 + Math.sin(t * 1.7) * 0.8,
      },
      gyroscope: {
        x: Math.sin(t * 2.1) * 0.6,
        y: Math.cos(t * 1.5) * 0.4,
        z: Math.sin(t * 2.8) * 0.3,
      },
      magnetometer: {
        x: Math.sin(t * 0.3) * 25 + 10,
        y: Math.cos(t * 0.5) * 20 - 8,
        z: Math.sin(t * 0.2) * 35 + 15,
      },
      gravity: { x: Math.sin(t*0.6)*2, y: Math.cos(t*0.4)*3, z: 9.5 },
      light:     { lux: 300 + Math.sin(t * 0.15) * 250 + Math.random() * 30 },
      proximity: { distance: 5 + Math.sin(t * 1.2) * 4 },
      gps: { latitude: 35.6895, longitude: 139.6917, altitude: 50 + Math.sin(t*0.1)*10, speed: Math.abs(Math.sin(t*0.3))*2, accuracy: 10 },
    });
  }, 33);
}

function stopDemo() {
  clearInterval(demoTimer);
  isDemoMode = false;
  document.getElementById('demoBanner').style.display = 'none';
}

// ── UI helpers ─────────────────────────────────────────────
function updateUI_conn(forceReceiving = false) {
  const pill = document.getElementById('statusPill');
  const st   = document.getElementById('statusText');
  const recv = isReceiving || forceReceiving;

  if (recv) {
    pill.className = 'pill receiving';
    st.textContent = '受信中';
  } else if (isConnected) {
    pill.className = 'pill connected';
    st.textContent = '接続済み';
  } else {
    pill.className = 'pill disconnected';
    st.textContent = '未接続';
  }

  document.getElementById('connectBtn').disabled    = isConnected;
  document.getElementById('disconnectBtn').disabled = !isConnected;
  document.getElementById('startBtn').disabled      = !isConnected || recv;
  document.getElementById('stopBtn').disabled       = !recv || isDemoMode;
}

function hideOverlay() {
  const ov = document.getElementById('idleOverlay');
  ov.classList.add('hidden');
  setTimeout(() => { ov.style.display = 'none'; }, 500);
}

// ── Event listeners ────────────────────────────────────────
document.getElementById('connectBtn').addEventListener('click', connectBLE);
document.getElementById('overlayConnectBtn').addEventListener('click', connectBLE);
document.getElementById('disconnectBtn').addEventListener('click', disconnectBLE);
document.getElementById('startBtn').addEventListener('click', startReceiving);
document.getElementById('stopBtn').addEventListener('click', stopReceiving);
document.getElementById('demoBtn').addEventListener('click', startDemo);
document.getElementById('overlayDemoBtn').addEventListener('click', startDemo);

// ── Boot ───────────────────────────────────────────────────
initThree();
updateUI_conn();
