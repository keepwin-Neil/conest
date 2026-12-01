import {TurnFusion, unwrapRoot} from './turn-fusion.mjs';

const SVG = 'http://www.w3.org/2000/svg';
const VIEW = [0, 0, 256, 282];
const CENTER = 128;
const FLOOR = 256;
const ART = ['front-body.png', 'turn-eyes.png', 'turn-feet.png'];
const STAND = [
  [104, 212, 104, 241],
  [150, 212, 150, 241],
];
const clamp = (value, low, high) => Math.max(low, Math.min(high, value));
const lerp = (a, b, t) => a + (b - a) * t;
const finite = (value, fallback = 0) => (Number.isFinite(value) ? value : fallback);
const smooth = value => {
  const a = clamp(value, 0, 1);
  return a * a * (3 - 2 * a);
};
const rect = ([x, y, width, height]) => [x, y, x + width, y + height];

function loadImage(url) {
  return new Promise((resolve, reject) => {
    const image = new Image();
    image.onload = () => resolve(image);
    image.onerror = () => reject(new Error(`小鲸鱼素材载入失败：${url.pathname}`));
    image.src = url.href;
  });
}

async function loadLayers(base) {
  const response = await fetch(new URL('turn-layers.json', base), {mode: 'same-origin', redirect: 'error'});
  if (!response.ok) throw new Error(`小鲸鱼图层清单读取失败：${response.status}`);
  return response.json();
}

const tuple = (value, size) => Array.isArray(value) && value.length === size && value.every(Number.isFinite);
const box = value => tuple(value, 4) && value[2] > 0 && value[3] > 0;
const pairOf = (values, check) => Array.isArray(values) && values.length === 2 && values.every(check);
const axis = (values, low, high) =>
  Array.isArray(values) &&
  values.length >= 2 &&
  values[0] === low &&
  values.at(-1) === high &&
  values.every((value, index) => Number.isFinite(value) && (index === 0 || value > values[index - 1]));

function validate(layers, body, eyeAtlas, footAtlas) {
  const {projection, bodyBox, eyes, feet} = layers;
  const take = (image, width, height) => image.naturalWidth === width && image.naturalHeight === height;
  if (
    layers.version !== 1 ||
    !projection ||
    !tuple([projection.centerX, projection.floorY, projection.topY, projection.logoHeight], 4) ||
    projection.floorY <= projection.topY ||
    projection.logoHeight <= 0 ||
    !box(bodyBox) ||
    !take(body, bodyBox[2], bodyBox[3]) ||
    !eyes ||
    !tuple(eyes.tile, 2) ||
    !pairOf(eyes.boxes, box) ||
    !pairOf(eyes.anchors, value => tuple(value, 2)) ||
    !axis(eyes.x, -1, 1) ||
    !axis(eyes.y, -1, 1) ||
    !axis(eyes.blink, 0, 1) ||
    !take(eyeAtlas, eyes.tile[0] * eyes.x.length * eyes.y.length, eyes.tile[1] * eyes.blink.length * 2) ||
    !feet ||
    !tuple(feet.tile, 2) ||
    !pairOf(feet.boxes, box) ||
    !pairOf(feet.hips, value => tuple(value, 2)) ||
    !pairOf(feet.plants, value => tuple(value, 2)) ||
    !take(footAtlas, feet.tile[0] * 2, feet.tile[1])
  ) {
    throw new Error('小鲸鱼原画、眼睛及鞋靴图层的尺寸不匹配');
  }
}

function canvasOf(width, height) {
  const canvas = document.createElement('canvas');
  canvas.width = width;
  canvas.height = height;
  return canvas;
}

function canvas2d(width, height) {
  const canvas = canvasOf(width, height);
  const context = canvas.getContext('2d');
  if (!context) throw new Error('小鲸鱼图层需要 2D 贴图画布');
  return {canvas, context};
}

function interpolateAxis(axisValues, value) {
  const high = axisValues.findIndex(item => item >= value);
  if (high <= 0) return [[high === -1 ? axisValues.length - 1 : 0, 1]];
  if (axisValues[high] === value) return [[high, 1]];
  const low = high - 1;
  const t = (value - axisValues[low]) / (axisValues[high] - axisValues[low]);
  return [
    [low, 1 - t],
    [high, t],
  ];
}

function closure(eye) {
  switch (eye?.shape) {
    case 'up':
    case 'down':
    case 'lt':
    case 'gt':
      return 1;
    case 'lid':
      return 1 - clamp(finite(eye.ry, 14) / 14, 0, 1);
    default:
      return 0;
  }
}

/** 小鲸鱼 B。`kit` 来自本机 Coop 的 body.js，外部资源只从同源 art/ 读取。 */
export async function createWhaleFigure({kit, assetBase, getFacing, getInspecting}) {
  if (typeof kit?.createRig !== 'function') throw new Error('缺少本机 Coop 的 kit.createRig');
  const page = new URL(location.href);
  const base = new URL(assetBase, page);
  if (
    base.protocol !== page.protocol ||
    base.host !== page.host ||
    base.username ||
    base.password ||
    !base.pathname.endsWith('/')
  ) {
    throw new Error('小鲸鱼素材需要同源目录');
  }
  const [layers, body, eyeAtlas, footAtlas] = await Promise.all([
    loadLayers(base),
    ...ART.map(name => loadImage(new URL(name, base))),
  ]);
  validate(layers, body, eyeAtlas, footAtlas);

  const {projection, bodyBox, eyes, feet} = layers;
  const scale = projection.logoHeight / (projection.floorY - projection.topY);
  const px = x => CENTER + (x - projection.centerX) * scale;
  const py = y => FLOOR + (y - projection.floorY) * scale;
  const point = ([x, y]) => [px(x), py(y)];
  const area = ([x, y, w, h]) => [px(x), py(y), w * scale, h * scale];
  const hips = feet.hips.map(point);
  const plants = feet.plants.map(point);
  const eyeAnchors = eyes.anchors.map(point);
  const headPivot = [CENTER, py(704)];
  const stand = kit.STAND ?? STAND;

  const parts = [
    {id: 'coat', tex: 'coat', parent: 'coat', box: area(bodyBox), grid: [20, 40], z: 2},
    ...eyes.boxes.map((bounds, i) => ({
      id: `eye${i}`,
      tex: `eye${i}`,
      parent: 'head',
      box: area(bounds),
      grid: [1, 1],
      z: 3 + i,
    })),
    ...feet.boxes.map((bounds, i) => ({
      id: `foot${i}`,
      tex: `foot${i}`,
      parent: `foot${i}`,
      box: area(bounds),
      grid: [12, 18],
      z: i,
    })),
  ];
  const deformers = {head: {kind: 'rot', pivot: headPivot}};
  for (const part of parts) {
    if (part.parent !== 'head') deformers[part.id] = {kind: 'warp', rect: rect(part.box)};
  }

  const holder = document.createElementNS(SVG, 'foreignObject');
  for (const [key, value] of Object.entries({
    x: 0,
    y: 0,
    width: VIEW[2],
    height: VIEW[3],
    'pointer-events': 'none',
    'data-own-figure': 'original-whale',
  }))
    holder.setAttribute(key, value);
  const canvas = canvasOf(VIEW[2] * 2, VIEW[3] * 2);
  canvas.style.cssText = 'display:block;width:100%;height:100%;pointer-events:none';
  holder.append(canvas);

  const [eyeWidth, eyeHeight] = eyes.tile;
  const [footWidth, footHeight] = feet.tile;
  const eyeTextures = [canvas2d(eyeWidth, eyeHeight), canvas2d(eyeWidth, eyeHeight)];
  const rig = kit.createRig(canvas, {view: VIEW, parts, deformers});
  try {
    rig.upload('coat', body);
    for (let i = 0; i < 2; i++) {
      const tile = canvas2d(footWidth, footHeight);
      tile.context.drawImage(footAtlas, i * footWidth, 0, footWidth, footHeight, 0, 0, footWidth, footHeight);
      rig.upload(`foot${i}`, tile.canvas);
    }
  } catch (error) {
    rig.dispose();
    throw error;
  }

  const eyeKeys = ['', ''];
  function paintEye(index, x, y, blink) {
    const qx = Math.round(clamp(x, -1, 1) * 40) / 40;
    const qy = Math.round(clamp(y, -1, 1) * 24) / 24;
    const qb = Math.round(clamp(blink, 0, 1) * 48) / 48;
    const key = `${qx}:${qy}:${qb}`;
    if (qx === 0 && qy === 0 && qb === 0) return false; // 露出底片的原画睁眼像素
    if (key === eyeKeys[index]) return true;

    const {canvas: tile, context} = eyeTextures[index];
    const xWeights = interpolateAxis(eyes.x, qx);
    const yWeights = interpolateAxis(eyes.y, qy);
    const blinkWeights = interpolateAxis(eyes.blink, qb);
    context.clearRect(0, 0, eyeWidth, eyeHeight);
    // 用预乘 alpha 加权各帧。直接用覆盖合成会重复加深细睫毛和原生遮罩的边缘。
    context.globalCompositeOperation = 'lighter';
    for (const [a, wa] of xWeights)
      for (const [b, wb] of yWeights)
        for (const [c, wc] of blinkWeights) {
          context.globalAlpha = wa * wb * wc;
          const sx = (b * eyes.x.length + a) * eyeWidth;
          const sy = (index * eyes.blink.length + c) * eyeHeight;
          context.drawImage(eyeAtlas, sx, sy, eyeWidth, eyeHeight, 0, 0, eyeWidth, eyeHeight);
        }
    context.globalAlpha = 1;
    context.globalCompositeOperation = 'source-over';
    rig.upload(`eye${index}`, tile);
    eyeKeys[index] = key;
    return true;
  }

  const turn = new TurnFusion();
  let disposed = false;
  let frames = 0;
  let lastFrame = null;
  let lastT;
  let heading = 1;
  let stepMix = 0;
  let backend = 'webgl';

  return {
    draw(group, face = {}, frame = {}) {
      if (disposed) return;
      if (holder.parentNode !== group) group.append(holder);
      const scaleX = unwrapRoot(group, frame);
      if (!Number.isFinite(scaleX) || scaleX <= 0) throw new Error('本机 Coop 的根变换与小鲸鱼图层不匹配');
      const t = finite(frame.t, lastT ?? 0);
      const dt = lastT === undefined ? 1 / 60 : clamp(t - lastT, 0, 0.05);
      lastT = Math.max(t, lastT ?? t);
      const reportedHeading = getFacing?.() ?? frame.facing;
      if (Number.isFinite(reportedHeading) && reportedHeading !== 0) heading = Math.sign(reportedHeading);

      const observing = Boolean(getInspecting?.());
      const restful = frame.mode === 'sleep' || frame.mode === 'drag';
      const moving = ['walk', 'run', 'dance'].includes(frame.mode);
      const airborne = frame.mode === 'air' || frame.mode === 'drag';
      const seated = clamp(finite(frame.sit), 0, 1);
      const lookX = clamp((finite(frame.look?.[0]) * heading) / 5, -1, 1);
      const lookY = restful ? 0 : clamp(finite(frame.look?.[1]) / 4, -1, 1);
      const yawTarget = observing || restful ? 0 : heading;
      const turnState = turn.tick(t, yawTarget, restful ? 0 : lookX);
      const {yaw, gaze, yawVelocity} = turnState;
      const blink = clamp(Math.max(finite(frame.blink), finite(frame.eyeClose)), 0, 1);
      const closures = [0, 1].map(i => Math.max(blink, closure(face.eyes?.[heading > 0 ? i : 1 - i])));
      const hidden = {};
      for (let i = 0; i < 2; i++) {
        if (!paintEye(i, gaze * (moving ? 0.7 : 0.92), lookY * 0.76, closures[i])) hidden[`eye${i}`] = true;
      }

      const stepGoal = moving || airborne || seated > 0.005 ? 1 : 0;
      stepMix = lerp(stepMix, stepGoal, -Math.expm1(-(stepGoal ? 17 : 20) * dt));
      if (stepMix < 0.001) stepMix = 0;
      const tuck = clamp(finite(frame.low) * 0.57, 0, 16);
      const gesture = frame.gesture?.kind;
      const gestureArc = Math.sin(Math.PI * clamp(finite(frame.gesture?.k), 0, 1)) ** 2;
      const nod = gesture === 'nod' || gesture === 'bow' ? gestureArc * 2.7 : 0;
      const swing = clamp(finite(frame.swing) * heading, -24, 24);
      const angle = clamp(1.65 * yaw - 0.1 * yawVelocity + 0.08 * finite(frame.tilt) + 0.033 * swing, -3.1, 3.1);
      const head = {
        a: angle,
        tx: 5.2 * yaw - 0.16 * yawVelocity + 0.055 * swing + 0.7 * gaze,
        ty: tuck + 0.82 * lookY + nod,
      };
      const rad = (angle * Math.PI) / 180;
      const cos = Math.cos(rad);
      const sin = Math.sin(rad);
      const chinEnd = py(770);
      const shoulderSpan = py(950) - chinEnd;
      const skirtY = py(1100);

      function bodyWarp(x, y) {
        const dx = x - headPivot[0];
        const dy = y - headPivot[1];
        // 头、帽、刘海、脸和原嘴在这一段用同一个刚体变换。网格只从下颌以下开始混合。
        const headDX = head.tx + (cos - 1) * dx - sin * dy;
        const headDY = head.ty + sin * dx + (cos - 1) * dy;
        if (y <= chinEnd) return [headDX, headDY];
        const coatWeight = smooth((y - chinEnd) / shoulderSpan);
        const hemWeight = smooth((y - py(915)) / (skirtY - py(915)));
        const side = clamp((x - CENTER) / 70, -1.22, 1.22);
        const farSide = Math.max(0, side * yaw);
        const coatDX =
          yaw * lerp(4.6, 1.35, hemWeight) -
          side * (2.05 * Math.abs(yaw) + 2.2 * farSide) +
          0.055 * swing * (1 - hemWeight * 0.55);
        const coatDY = tuck + side * yaw * lerp(1.5, 0.55, hemWeight) - 0.8 * seated * hemWeight;
        return [lerp(headDX, coatDX, coatWeight), lerp(headDY, coatDY, coatWeight)];
      }

      const state = {head, coat: {fn: (_u, _v, x, y) => bodyWarp(x, y)}, z: {}, tint: {}};
      const gaitBlend = smooth((yaw + 0.72) / 1.44);
      const nearFoot = yaw < 0 ? 1 : 0;
      const bootLine = py(1221);
      const footPositions = [];

      function legDelta(i, coordinate) {
        const bind = finite(stand[i]?.[coordinate], STAND[i][coordinate]);
        return finite(frame.legs?.[i]?.[coordinate], bind) - bind;
      }

      for (let i = 0; i < 2; i++) {
        const id = `foot${i}`;
        const [hipX, hipY] = hips[i];
        const [pinX, pinY] = plants[i];
        const [hipDX, hipDY] = bodyWarp(hipX, hipY);
        const far = i === 0 ? Math.max(0, -yaw) : Math.max(0, yaw);
        const near = i === 0 ? Math.max(0, yaw) : Math.max(0, -yaw);
        // 左右贴图永久驻留各自的脚槽。步态在两套方向之间连续混合，转向过零也不交换鞋图。
        const gaitX = clamp(lerp(-legDelta(1 - i, 2), legDelta(i, 2), gaitBlend) * 0.8, -14.5, 14.5) * stepMix;
        const gaitY =
          clamp(lerp(legDelta(1 - i, 3), legDelta(i, 3), gaitBlend) * 0.89, -13, airborne ? 11 : 0) * stepMix;
        const targetX = gaitX + yaw * (2.0 + 0.8 * near) + (i === 0 ? 1 : -1) * Math.abs(yaw) * 0.8;
        const targetY = gaitY - 3.2 * far;
        const toeTurn = yaw * (1.3 + 0.85 * near);
        const deform = (_u, _v, x, y) => {
          const throughAnkle = smooth((y - hipY) / (bootLine - hipY));
          const toe = smooth((y - bootLine) / (pinY - bootLine)) - 1;
          const narrow = clamp((x - pinX) / 15, -1.3, 1.3) * far * 1.0;
          return [lerp(hipDX, targetX + toeTurn * toe - narrow, throughAnkle), lerp(hipDY, targetY, throughAnkle)];
        };
        state[id] = {fn: deform};
        state.z[id] = i === nearFoot ? 1 : 0;
        if (far > 0) state.tint[id] = [0.73, 0.82, 0.97, far * 0.15];
        const [footDX, footDY] = deform(0, 0, pinX, pinY);
        footPositions.push([pinX + footDX, pinY + footDY]);
      }

      backend = rig.gl?.isContextLost?.() ? 'context-lost' : 'webgl';
      if (backend === 'webgl') {
        rig.render(state, {hidden});
        frames++;
      }
      const trackedEyes = eyeAnchors.map(([x, y]) => rig.point('head', state, x, y));
      const restEyeDistance = Math.hypot(eyeAnchors[1][0] - eyeAnchors[0][0], eyeAnchors[1][1] - eyeAnchors[0][1]);
      const eyeDistance = Math.hypot(trackedEyes[1][0] - trackedEyes[0][0], trackedEyes[1][1] - trackedEyes[0][1]);
      lastFrame = {
        yaw,
        heading,
        scaleX,
        feet: footPositions,
        gaze,
        gazeY: lookY,
        blink: closures,
        nearFoot,
        stepMix,
        head: {angle, shift: [head.tx, head.ty], eyeScale: eyeDistance / restEyeDistance},
        mode: frame.mode ?? 'idle',
        targetYaw: yawTarget,
        outerFacing: finite(frame.facing),
        backend,
      };
    },
    dispose() {
      if (disposed) return;
      disposed = true;
      holder.remove();
      rig.dispose();
    },
    get diagnostics() {
      return {backend, rigFrames: frames, lastFrame};
    },
    anchors: {
      gaze: [CENTER, py(615)],
      tear: [CENTER + 15, py(660)],
      tears: [
        [CENTER - 15, py(660)],
        [CENTER + 15, py(660)],
      ],
      z: [173, 46],
      hearts: [98, 155, 92],
      bubble: [CENTER, 18],
    },
    extent: [44, 15, 212, 257],
    hits: [
      [CENTER, 97, 59],
      [CENTER, 177, 55],
      [CENTER, 233, 28],
    ],
    colors: {z: '#7793d6'},
    groupTilt(mode, tilt, lean) {
      return mode === 'air' || mode === 'drag'
        ? finite(tilt) * 0.77
        : clamp(finite(tilt) * 0.17 + finite(lean) * 0.08, -2, 2);
    },
  };
}
