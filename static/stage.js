// The 3D stage: a gavel on its block, with coins and ballots around it.
// The home page plays the opening on it and then keeps it alive; the big screen uses it too.
//
// Everything is worked out from the time t in seconds, so to change the pacing of
// the opening you only need to edit the numbers in T.
import * as THREE from "./vendor/three.min.js";

export const T = {
  hit1: 1.25,               // gavel strikes, coins and ballots explode
  cards: [1.9, 3.1, 4.3, 5.5],  // each feature card arrives
  cardStay: 1.35,
  word: 6.65,               // letters fly in
  hit2: 7.6,                // second strike, letters jump
  settle: 8.5,              // the name flies to the logo, the camera moves to the gavel
  page: 9.3,                // the name has become the logo; headline and tiles arrive
  end: 9.9,                 // the opening is over and the stage just lives on
};

const INK = "#0f1f2a", GOLD = "#ffb31a", BLUE = "#2446d8", PAPER = "#f7f8fa", GREEN = "#0b7a4b";

const CARDS = [
  { title: ["Sell", "your stuff"], line: "Highest bid takes it", back: GOLD, text: INK, icon: tag },
  { title: ["Stand", "for a post"], line: "CR, monitor or representative", back: GREEN, text: "#fff", icon: person },
  { title: ["Plan a", "mass bunk"], line: "Everyone votes, majority wins", back: BLUE, text: "#fff", icon: tick },
  { title: ["Pick", "the day"], line: "Set the date before you start", back: PAPER, text: INK, icon: calendar },
];

/* ---------- Easing ---------- */

const clamp = (x) => Math.min(1, Math.max(0, x));
const span = (t, from, to) => clamp((t - from) / (to - from));
const mix = (a, b, k) => a + (b - a) * k;
const smooth = (k) => k * k * (3 - 2 * k);
const easeOut = (k) => 1 - (1 - k) ** 4;
const easeIn = (k) => k ** 3;
const overshoot = (k) => 1 + 2.4 * (k - 1) ** 3 + 1.4 * (k - 1) ** 2;

// Repeatable "random" numbers, so the explosion looks the same every time.
let seed = 7;
const random = (from = 0, to = 1) => {
  seed = (seed * 16807) % 2147483647;
  return mix(from, to, seed / 2147483647);
};

/* ---------- Drawing textures ---------- */

function draw(width, height, paint) {
  const c = document.createElement("canvas");
  c.width = width;
  c.height = height;
  paint(c.getContext("2d"), width, height);
  const texture = new THREE.CanvasTexture(c);
  texture.colorSpace = THREE.SRGBColorSpace;
  texture.anisotropy = 8;
  return texture;
}

const font = (size) => `800 ${size}px Anek, sans-serif`;

function tick(c, x, y, s) {
  c.strokeRect(x, y, s, s);
  c.beginPath();
  c.moveTo(x + s * 0.2, y + s * 0.5);
  c.lineTo(x + s * 0.45, y + s * 0.75);
  c.lineTo(x + s * 1.1, y - s * 0.08);
  c.stroke();
}

function tag(c, x, y, s) {
  c.beginPath();
  c.moveTo(x, y + s * 0.5);
  c.lineTo(x + s * 0.4, y);
  c.lineTo(x + s * 1.15, y);
  c.lineTo(x + s * 1.15, y + s);
  c.lineTo(x + s * 0.4, y + s);
  c.closePath();
  c.stroke();
  c.font = font(s * 0.72);
  c.fillText("₹", x + s * 0.52, y + s * 0.77);
}

function calendar(c, x, y, s) {
  c.strokeRect(x, y, s, s);
  c.fillRect(x, y, s, s * 0.28);
  for (let i = 0; i < 6; i++) {
    c.fillStyle = i === 4 ? BLUE : INK;
    const size = s * (i === 4 ? 0.22 : 0.12);
    c.fillRect(x + s * (0.24 + (i % 3) * 0.26) - size / 2, y + s * (0.48 + (i > 2) * 0.27) - size / 2, size, size);
  }
}

function person(c, x, y, s) {
  c.beginPath();
  c.arc(x + s / 2, y + s * 0.24, s * 0.24, 0, 7);
  c.fill();
  c.beginPath();
  c.arc(x + s / 2, y + s * 1.04, s * 0.48, Math.PI, 0);
  c.fill();
}

/* ---------- Building the things on the stage ---------- */

function buildGavel() {
  const wood = new THREE.MeshStandardMaterial({ color: "#6b2f16", roughness: 0.32, metalness: 0.05 });
  const brass = new THREE.MeshStandardMaterial({ color: "#f0b040", roughness: 0.2, metalness: 1 });
  const lathe = (points, material) => {
    const mesh = new THREE.Mesh(
      new THREE.LatheGeometry(points.map(([r, y]) => new THREE.Vector2(r, y)), 64), material);
    mesh.castShadow = mesh.receiveShadow = true;
    return mesh;
  };

  const head = [[0, -0.75], [0.5, -0.75], [0.58, -0.68], [0.58, -0.5], [0.5, -0.44], [0.44, -0.3],
    [0.5, 0], [0.44, 0.3], [0.5, 0.44], [0.58, 0.5], [0.58, 0.68], [0.5, 0.75], [0, 0.75]];
  const handle = [[0, 0], [0.13, 0.02], [0.17, 0.12], [0.15, 0.3], [0.1, 0.55], [0.12, 1.5], [0.09, 2.6], [0.12, 3.1]];

  const gavel = new THREE.Group();
  const headMesh = lathe(head, wood);
  headMesh.position.x = -3.2;
  gavel.add(headMesh);
  for (const y of [-0.37, 0.37]) {
    const band = new THREE.Mesh(new THREE.CylinderGeometry(0.5, 0.5, 0.09, 64), brass);
    band.position.set(-3.2, y, 0);
    gavel.add(band);
  }
  const stick = lathe(handle, wood);
  stick.rotation.z = Math.PI / 2;
  gavel.add(stick);
  gavel.position.set(3.2, 1.1, 0);

  const block = new THREE.Group();
  block.add(lathe([[0, 0], [1.3, 0], [1.25, 0.1], [1.05, 0.18], [1.05, 0.28], [0.95, 0.35], [0, 0.35]], wood));
  const ring = new THREE.Mesh(new THREE.CylinderGeometry(1.07, 1.07, 0.06, 64), brass);
  ring.position.y = 0.23;
  block.add(ring);
  return { gavel, block };
}

function buildSwarm(count, geometry, material, speed) {
  const mesh = new THREE.InstancedMesh(geometry, material, count);
  mesh.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
  mesh.frustumCulled = false;
  const items = Array.from({ length: count }, (_, i) => {
    const angle = random(0, Math.PI * 2);
    const depth = random(-7, 5.5);
    // Pieces near the camera stay off to the side, so they never hide a card.
    const reach = random(depth > -1 ? 3.6 : 1, 8.5);
    return {
      x: Math.cos(angle) * reach, y: 4 + Math.sin(angle) * reach * 0.75, z: depth,
      spin: new THREE.Vector3(random(-3, 3), random(-3, 3), random(-3, 3)),
      turn: random(0, 6), pace: random(0.75, 1.3) * speed,
      orbit: (i / count) * Math.PI * 2, ring: random(4.6, 6.2), lift: random(-0.35, 0.35),
      size: random(0.7, 1.15),
      halo: random(3.1, 6.6), high: random(-0.5, 0.9), drift: random(0.08, 0.2), // after the opening
    };
  });
  return { mesh, items };
}

function buildCard({ title, line, back, text, icon }) {
  const w = 4.4, h = 2.75, r = 0.22;
  const shape = new THREE.Shape();
  shape.moveTo(-w / 2 + r, -h / 2);
  for (const [x, y, from] of [[w / 2 - r, -h / 2 + r, -0.5], [w / 2 - r, h / 2 - r, 0], [-w / 2 + r, h / 2 - r, 0.5], [-w / 2 + r, -h / 2 + r, 1]])
    shape.absarc(x, y, r, from * Math.PI, (from + 0.5) * Math.PI);

  const card = new THREE.Group();
  card.add(new THREE.Mesh(
    new THREE.ExtrudeGeometry(shape, { depth: 0.12, bevelSize: 0.03, bevelThickness: 0.03, bevelSegments: 3, curveSegments: 10 }),
    new THREE.MeshStandardMaterial({ color: back, roughness: 0.45 })));

  const face = draw(1408, 880, (c) => {
    c.fillStyle = back;
    c.roundRect(0, 0, 1408, 880, 70);
    c.fill();
    c.fillStyle = c.strokeStyle = text;
    c.lineWidth = 26;
    c.lineJoin = "round";
    c.font = font(236);
    c.fillText(title[0], 96, 330);
    c.fillText(title[1], 96, 540);
    c.font = "600 74px Anek, sans-serif";
    c.fillText(line, 100, 740);
    icon(c, 1060, 120, 190);
  });
  const front = new THREE.Mesh(new THREE.PlaneGeometry(w, h),
    new THREE.MeshBasicMaterial({ map: face, transparent: true, toneMapped: false, fog: false }));
  front.position.z = 0.16;
  card.add(front);
  return card;
}

// Solid-looking letters: many thin copies of the same letter, one behind the other.
function buildWord(word) {
  const size = 300, unit = 1 / 150, layers = 16;
  const measure = document.createElement("canvas").getContext("2d");
  measure.font = font(size);
  measure.letterSpacing = `${-0.03 * size}px`; // as in the logo on the page
  const total = measure.measureText(word).width;
  const group = new THREE.Group();

  [...word].forEach((char, i) => {
    const width = measure.measureText(char).width + 40;
    const middle = measure.measureText(word.slice(0, i)).width + (width - 40) / 2 - total / 2;
    const texture = draw(Math.ceil(width), size * 1.2, (c, w) => {
      c.font = font(size);
      c.fillStyle = "#fff";
      c.textAlign = "center";
      c.fillText(char, w / 2, size * 0.92);
    });
    const plane = new THREE.PlaneGeometry(width * unit, size * 1.2 * unit);
    const gold = i < 3;
    const side = new THREE.MeshStandardMaterial({
      map: texture, alphaTest: 0.5, color: gold ? "#a85f00" : "#5f7f95", roughness: 0.4, metalness: 0.3, side: THREE.DoubleSide,
    });
    const front = new THREE.MeshBasicMaterial({ map: texture, transparent: true, alphaTest: 0.1, color: gold ? GOLD : "#ffffff", toneMapped: false, fog: false });
    const letter = new THREE.Group();
    for (let n = 0; n <= layers; n++) {
      const layer = new THREE.Mesh(plane, n === layers ? front : side);
      layer.position.z = n * 0.028;
      letter.add(layer);
    }
    letter.userData = { x: middle * unit, from: new THREE.Vector3(random(-9, 9), random(4, 9), random(5, 9)), turn: random(-5, 5) };
    group.add(letter);
  });
  group.userData.width = total * unit;
  return group;
}

/* ---------- The stage ---------- */

// spot: the element the gavel should fill. logo: where the name flies to at the end of the
// opening. onMoment is called with the name of every moment as it happens.
export async function createStage(canvas, { spot, logo, opening = false, still = false, onMoment = () => {} }) {
  await Promise.all([
    document.fonts.load(font(40), "BidBol"), document.fonts.load(font(40), "₹"), document.fonts.load("600 40px Anek", "Bid"),
  ]);

  const phone = Math.min(innerWidth, innerHeight) < 600;
  const renderer = new THREE.WebGLRenderer({ canvas, antialias: true, powerPreference: "high-performance" });
  let sharpness = Math.min(devicePixelRatio, phone ? 1.75 : 2);
  renderer.setPixelRatio(sharpness);
  renderer.toneMapping = THREE.ACESFilmicToneMapping;
  renderer.shadowMap.enabled = true;
  renderer.shadowMap.type = THREE.PCFShadowMap;

  const scene = new THREE.Scene();
  scene.background = new THREE.Color(INK);
  scene.fog = new THREE.Fog(INK, 11, 26);
  const pmrem = new THREE.PMREMGenerator(renderer);
  scene.environment = pmrem.fromScene(new THREE.RoomEnvironment(), 0.04).texture;
  scene.environmentIntensity = 0.55;

  const key = new THREE.SpotLight("#fff1d6", 260, 30, 0.6, 0.7);
  key.position.set(-4, 9, 6);
  key.castShadow = true;
  key.shadow.mapSize.set(1024, 1024);
  key.shadow.bias = -0.0005;
  const flash = new THREE.PointLight(GOLD, 0, 22);
  flash.position.set(0, 1, 1.5);
  scene.add(key, key.target, flash);

  const floor = new THREE.Mesh(new THREE.PlaneGeometry(80, 80), new THREE.MeshStandardMaterial({ color: "#16303f", roughness: 0.75 }));
  floor.rotation.x = -Math.PI / 2;
  floor.receiveShadow = true;
  scene.add(floor);

  const { gavel, block } = buildGavel();
  scene.add(gavel, block);

  const coinFace = draw(256, 256, (c) => {
    c.fillStyle = "#ffc23d";
    c.fillRect(0, 0, 256, 256);
    c.strokeStyle = c.fillStyle = "#a86400";
    c.lineWidth = 12;
    c.beginPath();
    c.arc(128, 128, 104, 0, 7);
    c.stroke();
    c.font = font(170);
    c.textAlign = "center";
    c.fillText("₹", 128, 186);
  });
  const metal = { metalness: 0.75, roughness: 0.28 };
  const coinSide = new THREE.MeshStandardMaterial({ color: "#f2a41c", ...metal });
  const coinTop = new THREE.MeshStandardMaterial({ map: coinFace, ...metal });
  const coins = buildSwarm(phone ? 90 : 150, new THREE.CylinderGeometry(0.3, 0.3, 0.07, 32), [coinSide, coinTop, coinTop], 1);

  const paper = draw(128, 176, (c, w, h) => {
    c.fillStyle = "#fff";
    c.fillRect(0, 0, w, h);
    c.strokeStyle = BLUE;
    c.lineWidth = 12;
    tick(c, 34, 60, 56);
  });
  const ballots = buildSwarm(phone ? 36 : 60, new THREE.PlaneGeometry(0.5, 0.69),
    new THREE.MeshStandardMaterial({ map: paper, side: THREE.DoubleSide, roughness: 0.8 }), 0.85);
  scene.add(coins.mesh, ballots.mesh);

  // The cards and the name are only needed for the opening.
  const cards = opening ? CARDS.map(buildCard) : [];
  const word = opening ? buildWord("BidBol") : null;
  if (opening) scene.add(...cards, word);

  const wave = new THREE.Mesh(new THREE.RingGeometry(0.9, 1, 96),
    new THREE.MeshBasicMaterial({ color: GOLD, transparent: true, blending: THREE.AdditiveBlending, depthWrite: false }));
  wave.rotation.x = -Math.PI / 2;
  wave.position.y = 0.04;
  scene.add(wave);

  const sparkCount = 260;
  const sparkPaths = Array.from({ length: sparkCount }, () => {
    const angle = random(0, 6.28), out = random(2, 11);
    return [Math.cos(angle) * out, random(1, 8), Math.sin(angle) * out];
  });
  const sparks = new THREE.Points(new THREE.BufferGeometry(),
    new THREE.PointsMaterial({ color: "#ffd98a", size: 0.07, transparent: true, blending: THREE.AdditiveBlending, depthWrite: false }));
  sparks.geometry.setAttribute("position", new THREE.Float32BufferAttribute(new Float32Array(sparkCount * 3), 3));
  sparks.frustumCulled = false;
  scene.add(sparks);

  /* ----- Time ----- */

  const OPENING_HITS = [{ at: T.hit1, lead: 1.05, height: 1.15, power: 1 }, { at: T.hit2, lead: 1.05, height: 0.42, power: 0.75 }];
  let t = opening ? 0 : T.end + 1;
  let hits = opening ? [...OPENING_HITS] : [];
  const settled = (t) => smooth(span(t, T.settle, T.end)); // 0 during the opening, 1 when it is over
  const lastHit = (t) => hits.findLast((hit) => hit.at <= t);

  /* ----- Camera and size ----- */

  const camera = new THREE.PerspectiveCamera(42, 1, 0.1, 80);
  const halfTan = Math.tan((camera.fov * Math.PI) / 360);
  const look = new THREE.Vector3(), heart = new THREE.Vector3(1, 1.4, 0); // the middle of the gavel
  const size = { w: 1, h: 1, cards: 1, word: 1, gavel: 1, x: 0, y: 0 };

  function measure() {
    const frame = canvas.getBoundingClientRect(), box = spot.getBoundingClientRect();
    size.w = canvas.clientWidth || 1;
    size.h = canvas.clientHeight || 1;
    camera.aspect = size.w / size.h;
    // How far back must the camera be for something this wide and tall to fit?
    const fit = (w, h) => Math.max(w / (2 * halfTan * camera.aspect), h / (2 * halfTan));
    size.cards = fit(5.1, 5);
    size.word = word ? fit(word.userData.width * 1.18, 6.4) : 10;
    size.gavel = size.h / (2 * halfTan * Math.min(box.width / 6, box.height / 4));
    size.x = size.w / 2 - (box.x + box.width / 2 - frame.x);
    size.y = size.h / 2 - (box.y + box.height / 2 - frame.y);
  }
  function resize() {
    measure();
    renderer.setPixelRatio(sharpness);
    renderer.setSize(size.w, size.h, false);
  }

  /* ----- Mouse and touch: the view leans, pieces move away, a tap blasts them ----- */

  const area = canvas.parentElement;
  const pointer = { x: 0, y: 0, toX: 0, toY: 0, push: 0, tapAt: -9, tapX: 0, tapY: 0 };
  const point = (event) => {
    const frame = canvas.getBoundingClientRect();
    pointer.toX = ((event.clientX - frame.x) / frame.width) * 2 - 1;
    pointer.toY = 1 - ((event.clientY - frame.y) / frame.height) * 2;
    pointer.push = 1;
  };
  function blast(event) {
    point(event);
    Object.assign(pointer, { tapAt: t, tapX: pointer.toX, tapY: pointer.toY });
  }
  if (!still) {
    area.addEventListener("pointermove", point, { passive: true });
    area.addEventListener("pointerdown", (event) => t < T.settle && blast(event));
    // After the opening a finger may be scrolling, so only a finished tap counts.
    area.addEventListener("click", (event) => t >= T.settle && !event.target.closest("a, button") && blast(event));
  }

  function followPointer(step) {
    const k = 1 - Math.exp(-step * 7);
    pointer.x = mix(pointer.x, pointer.toX, k);
    pointer.y = mix(pointer.y, pointer.toY, k);
    pointer.push *= Math.exp(-step * 0.5);
  }

  const ahead = new THREE.Vector3(), ray = new THREE.Vector3(), gap = new THREE.Vector3();
  // The line from the camera through a point of the screen, one unit deep.
  const rayThrough = (x, y) => {
    ray.set(x, y, 0.5).unproject(camera).sub(camera.position);
    return ray.clone().divideScalar(ray.dot(ahead));
  };

  let pushers = [];
  function findPushers(t) {
    camera.getWorldDirection(ahead);
    pushers = [];
    if (pointer.push > 0.02) pushers.push({ line: rayThrough(pointer.x, pointer.y), power: 1.1 * pointer.push, reach: 1.6 });
    const age = t - pointer.tapAt;
    if (age < 1.6)
      pushers.push({ line: rayThrough(pointer.tapX, pointer.tapY), power: 3.2 * easeOut(clamp(age / 0.35)) * (1 - smooth(clamp((age - 0.35) / 1.25))), reach: 2.6 });
  }
  function dodge(position) {
    for (const { line, power, reach } of pushers) {
      const deep = gap.copy(position).sub(camera.position).dot(ahead);
      if (deep < 0.5) continue;
      gap.sub(ray.copy(line).multiplyScalar(deep));
      const d = gap.length() + 0.001;
      const force = power * Math.exp(-((d / reach) ** 2));
      position.addScaledVector(gap, force / d).addScaledVector(ahead, -force * 0.6);
    }
  }

  /* ----- One function per moving thing ----- */

  // Angle of the gavel: 0 is touching the block, bigger is higher.
  function gavelAngle(t) {
    const hover = settled(t) * (0.46 + 0.05 * Math.sin(t * 1.6)); // waiting above the block
    const last = lastHit(t), next = hits.find((hit) => hit.at > t && t > hit.at - hit.lead);
    let angle = hover;
    if (last) {
      const after = t - last.at;
      angle = mix(Math.abs(Math.sin(after * 13)) * 0.16 * Math.exp(-after * 6), hover, smooth(clamp((after - 0.35) / 0.9)));
    }
    if (next) {
      const drop = next.at - next.lead * 0.21;
      angle = t < drop
        ? mix(angle, next.height, smooth(span(t, next.at - next.lead, next.at - next.lead * 0.29)))
        : next.height * (1 - easeIn(span(t, drop, next.at)));
    }
    return Math.max(angle, t < 0.4 ? 0.35 * (1 - span(t, 0, 0.4)) : 0);
  }

  const dummy = new THREE.Object3D();
  function moveSwarm({ mesh, items }, t) {
    const age = t - T.hit1, home = settled(t);
    mesh.visible = age > 0;
    if (!mesh.visible) return;
    const gather = smooth(span(t, T.word - 0.5, T.hit2));
    const pop = easeOut(span(t, T.hit2, T.hit2 + 0.6)) * 1.2;
    let kick = 0; // every strike throws the pieces outwards for a moment
    if (home > 0)
      for (const { at, power } of hits)
        if (t > at) kick += power * 1.5 * (1 - Math.exp((at - t) * 12)) * Math.exp((at - t) * 1.5);
    items.forEach((p, i) => {
      // Fast burst that almost freezes in the air, like slow motion.
      const out = 1 - Math.exp(-age * 3.4 * p.pace) + Math.min(age, 9) * 0.018;
      let x = p.x * out, y = 0.6 + (p.y - 0.6) * out - Math.min(age, 9) * 0.07, z = p.z * out;
      if (gather > 0) {
        const angle = p.orbit + t * 0.9, radius = p.ring + pop;
        x = mix(x, Math.cos(angle) * radius, gather);
        y = mix(y, 2.6 + p.lift - Math.sin(angle) * 1.7, gather);
        z = mix(z, Math.sin(angle) * radius - 1, gather);
      }
      if (home > 0) {
        const angle = p.orbit * 7 + t * p.drift, radius = p.halo * (1 + kick);
        x = mix(x, heart.x + Math.cos(angle) * radius, home);
        // A tilted ring, like Saturn's: in front it passes below the gavel, behind it above.
        y = mix(y, Math.max(0.3, heart.y + 0.3 + p.high * (1 + kick) - Math.sin(angle) * 1.25 + Math.sin(t * p.pace + p.turn) * 0.08), home);
        z = mix(z, Math.sin(angle) * radius * 0.9 - 0.4, home);
      }
      const turned = p.turn + (1 - Math.exp(-age * 2)) * 3 + age * mix(0.35, 0.16, home);
      dummy.position.set(x, y, z);
      dodge(dummy.position);
      dummy.rotation.set(p.spin.x * turned, p.spin.y * turned, p.spin.z * turned);
      dummy.scale.setScalar(p.size * easeOut(span(age, 0, 0.15)) * mix(1, 0.72, home));
      dummy.updateMatrix();
      mesh.setMatrixAt(i, dummy.matrix);
    });
    mesh.instanceMatrix.needsUpdate = true;
  }

  function moveCard(card, i, t) {
    const start = T.cards[i], enter = span(t, start, start + 0.5), leave = span(t, start + T.cardStay - 0.3, start + T.cardStay);
    card.visible = enter > 0 && leave < 1;
    const side = i % 2 ? -1 : 1, come = overshoot(enter), go = easeIn(leave);
    const rest = (t - start) * 0.05;
    card.position.set(side * (mix(3, 0, come) - go * 7), 4 + mix(-2.5, 0, come) + go * 1.5, mix(-9, 0, come) + go * 6);
    card.rotation.set(
      mix(-0.9, 0.04, come) - pointer.y * 0.25,
      side * (mix(Math.PI * 1.1, -0.2 + rest * 3, come) - go * 1.2) + pointer.x * 0.35,
      side * mix(0.5, 0.03, come));
  }

  const target = new THREE.Vector3();
  function moveWord(t) {
    if (!word) return;
    word.visible = t > T.word && t < T.page;
    if (!word.visible) return;
    const fly = smooth(span(t, T.settle, T.page - 0.04));
    word.position.set(0, mix(3.95, 2.75, easeIn(span(t, T.hit2 - 0.2, T.hit2 + 0.05))), 0);
    word.quaternion.identity();
    word.scale.setScalar(1);
    if (fly > 0) {
      // Shrink onto the logo in the top bar, five units in front of the camera.
      const frame = canvas.getBoundingClientRect(), box = logo.getBoundingClientRect();
      target.copy(rayThrough(((box.x + box.width / 2 - frame.x) / size.w) * 2 - 1, 1 - ((box.y + box.height / 2 - frame.y) / size.h) * 2));
      target.multiplyScalar(5).add(camera.position);
      const small = ((box.width / size.h) * 2 * 5 * halfTan) / word.userData.width;
      word.position.lerp(target, fly);
      word.position.addScaledVector(camera.up, Math.sin(fly * Math.PI) * 0.4);
      word.quaternion.slerp(camera.quaternion, fly);
      word.scale.setScalar(mix(1, small, easeOut(fly) * 0.5 + fly * 0.5));
    }
    word.children.forEach((letter, i) => {
      const { x, from, turn } = letter.userData;
      const k = easeOut(span(t, T.word + i * 0.07, T.word + 0.5 + i * 0.07));
      const since = t - T.hit2 - i * 0.035;
      const jump = since > 0 ? Math.sin(Math.min(since * 7, Math.PI)) * 0.42 : 0;
      letter.position.set(mix(from.x, x, k), mix(from.y, 0, k) + jump, mix(from.z, 0, k));
      letter.rotation.set(turn * (1 - k), turn * (1 - k) + (Math.sin(t * 1.5 + i * 0.5) * 0.07 + pointer.x * 0.3) * (1 - fly), 0);
    });
  }

  const eye = new THREE.Vector3(), a = new THREE.Vector3(), b = new THREE.Vector3();
  function moveCamera(t) {
    const narrow = Math.max(1, 1.25 / camera.aspect), home = settled(t);
    // Shot 1: low, sliding past the block.
    const slide = smooth(span(t, 0, T.hit1));
    eye.set(mix(-4.2, -1.2, slide), mix(0.7, 1.5, slide), mix(5.2, 6.4, slide) * narrow);
    look.set(0.4, 1.1, 0);
    // Shot 2: up among the coins, facing the cards.
    const rise = smooth(span(t, T.hit1 + 0.12, T.cards[0] + 0.35));
    const drift = Math.sin(t * 0.8) * 0.5;
    eye.lerp(a.set(drift, 4 + drift * 0.3, size.cards), rise);
    look.lerp(b.set(0, 4, 0), rise);
    // Shot 3: back down for the name.
    const fall = smooth(span(t, T.word - 0.35, T.word + 0.7));
    eye.lerp(a.set(mix(-1.6, 0, span(t, T.word, T.hit2)), 2.5, size.word), fall);
    look.lerp(b.set(0, 2, 0), fall);
    eye.x += pointer.x * 0.9;
    eye.y = Math.max(0.5, eye.y + pointer.y * 0.5);
    // Shot 4, for as long as the page is open: slowly around the gavel.
    const turn = -0.4 + Math.sin(t * 0.19) * 0.22 + pointer.x * 0.2, tilt = 0.27 + Math.sin(t * 0.27) * 0.04 + pointer.y * 0.09;
    a.set(Math.sin(turn) * Math.cos(tilt), Math.sin(tilt), Math.cos(turn) * Math.cos(tilt)).multiplyScalar(size.gavel).add(heart);
    eye.lerp(a, home);
    look.lerp(heart, home);

    let shake = 0;
    for (const { at, power } of hits)
      if (t > at) shake += power * mix(0.3, 0.14, home) * Math.exp((at - t) * 7);
    camera.position.set(eye.x + Math.sin(t * 91) * shake, eye.y + Math.sin(t * 77) * shake, eye.z);
    camera.lookAt(look);
    camera.setViewOffset(size.w, size.h, size.x * home, size.y * home, size.w, size.h);
    camera.updateMatrixWorld();
    scene.fog.near = mix(Math.max(11, size.word), size.gavel + 0.5, home);
    scene.fog.far = scene.fog.near + mix(15, 9, home);
  }

  function moveEffects(t) {
    const hit = lastHit(t);
    const age = hit ? t - hit.at : 99, power = hit?.power ?? 0;
    const tapAge = t - pointer.tapAt;
    flash.intensity = 300 * power * Math.exp(-age * 6) + 160 * Math.exp(-tapAge * 6);
    wave.visible = age < 0.9;
    wave.scale.setScalar(1 + easeOut(clamp(age / 0.9)) * 11 * Math.min(1, 0.3 + power));
    wave.material.opacity = 0.9 * (1 - clamp(age / 0.9));
    sparks.visible = age < 1.1;
    if (sparks.visible) {
      const position = sparks.geometry.attributes.position;
      const out = (1 - Math.exp(-age * 4)) * 0.6 * Math.min(1, 0.4 + power);
      sparkPaths.forEach(([x, y, z], i) => position.setXYZ(i, x * out, Math.max(0.03, 0.4 + y * out - 4 * age * age), z * out));
      position.needsUpdate = true;
      sparks.material.opacity = 1 - clamp(age / 1.1);
    }
  }

  function render() {
    gavel.rotation.z = -gavelAngle(t);
    moveCamera(t);
    findPushers(t);
    moveSwarm(coins, t);
    moveSwarm(ballots, t);
    cards.forEach((card, i) => moveCard(card, i, t));
    moveWord(t);
    moveEffects(t);
    renderer.render(scene, camera);
  }

  /* ----- The loop ----- */

  const MOMENTS = [["hit", T.hit1], ...T.cards.map((at) => ["card", at]), ["word", T.word], ["name", T.hit2], ["page", T.page]];

  // If a computer or phone cannot keep up, draw fewer pixels instead of dropping frames.
  let slow = 0, counted = 0;
  function keepSmooth(ms) {
    slow += ms;
    if (++counted < 40) return;
    if (slow / counted > 24 && sharpness > 0.8) {
      sharpness = Math.max(0.8, sharpness * 0.75);
      resize();
    }
    slow = counted = 0;
  }

  let previous = null, waiting = 0, visible = true;
  function frame(now) {
    waiting = 0;
    if (!visible) return;
    // A slow frame must not skip part of the story, so each step is capped.
    const step = previous === null ? 0 : Math.min((now - previous) / 1000, 0.05);
    if (previous !== null) keepSmooth(Math.min(now - previous, 100));
    previous = now;
    const before = t;
    t += step;
    for (const [name, at] of MOMENTS) if (before < at && t >= at) onMoment(name);
    for (const hit of hits) if (before < hit.at && t >= hit.at && t > T.end) onMoment("strike", hit.power);
    if (t > T.end) hits = hits.filter((hit) => t - hit.at < 5);
    followPointer(step);
    render();
    waiting = requestAnimationFrame(frame);
  }
  const wake = () => {
    if (waiting || still) return;
    previous = null;
    waiting = requestAnimationFrame(frame);
  };

  resize();

  // The graphics card prepares each material the first time it is drawn, which can take
  // a second. So everything is drawn once, out of sight, before the clock starts.
  const gl = renderer.getContext(), pixel = new Uint8Array(4);
  const start = t, wanted = hits;
  render();
  await renderer.compileAsync(scene, camera);
  for (const moment of opening ? [T.hit1 + 0.1, ...T.cards.map((at) => at + 0.6), T.word + 0.6, T.end] : [t]) {
    t = moment;
    hits = [{ at: t - 0.1, lead: 0, height: 0, power: 0.1 }]; // shows the sparks and the ring as well
    render();
    gl.readPixels(0, 0, 1, 1, gl.RGBA, gl.UNSIGNED_BYTE, pixel); // waits until it is really drawn
    await new Promise(requestAnimationFrame);
  }
  t = start;
  hits = wanted;
  render();

  addEventListener("resize", () => {
    resize();
    if (still) render();
  });
  // Rest while the stage is scrolled out of view.
  new IntersectionObserver(([entry]) => {
    visible = entry.isIntersecting;
    if (visible) wake();
  }).observe(canvas);
  wake();

  return {
    // power: about 0.5 for a tap, 1 or more for a big moment.
    strike(power = 0.5) {
      if (t < T.end || hits.some((hit) => hit.at > t)) return;
      const lead = 0.42;
      hits.push({ at: t + lead, lead, height: 0.95 + Math.min(power, 1) * 0.2, power });
    },
    skip() {
      if (t >= T.end) return;
      if (t < T.page) onMoment("page");
      t = T.end + 0.01;
      hits = [];
    },
    restart() {
      if (!opening) return false; // the cards and the name were never built
      t = 0;
      hits = [...OPENING_HITS];
      pointer.tapAt = -9;
      previous = null;
      wake();
      return true;
    },
    measure,
  };
}
