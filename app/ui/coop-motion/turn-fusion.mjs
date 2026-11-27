// Coop 负责根位置、步态与交互。本模块只平滑自有形象的观察方向，并移除根节点的翻片因子。
const clamp = (value, low, high) => Math.max(low, Math.min(high, value));
const unit = value => clamp(value, -1, 1);
const smooth = value => {
  const a = clamp(value, 0, 1);
  return a * a * (3 - 2 * a);
};
const positive = (value, fallback) => Number.isFinite(value) && value > 0 ? value : fallback;
const channel = value => ({ value, drive: value });

// 临界阻尼的解析步进。改变目标时位置和速度都连续，视线可以先于肩部抵达。
function advance(state, goal, rate, dt) {
  const u = rate * dt;
  if (!(u > 0)) return;
  if (u > 50) {
    state.value = state.drive = goal;
    return;
  }
  const gain = -Math.expm1(-u);
  const carry = u * Math.exp(-u);
  state.value = unit(state.value + gain * (goal - state.value) + carry * (state.drive - goal));
  state.drive = unit(state.drive + gain * (goal - state.drive));
}

export class TurnFusion {
  #yaw;
  #gaze;
  #yawRate;
  #gazeRate;
  #time;
  #target = 0;

  constructor({ initialYaw = 0, initialGaze = initialYaw, yawRate = 14, gazeRate = 31 } = {}) {
    const yaw = Number.isFinite(initialYaw) ? unit(initialYaw) : 0;
    this.#yaw = channel(yaw);
    this.#gaze = channel(Number.isFinite(initialGaze) ? unit(initialGaze) : yaw);
    this.#target = Math.sign(yaw);
    this.#yawRate = positive(yawRate, 14);
    this.#gazeRate = positive(gazeRate, 31);
  }

  // now 是单调秒，朝向及视线用屏幕坐标。0 是正面，yaw 是混合参数而非角度。
  tick(now, target, look, active = true) {
    if (target === -1 || target === 0 || target === 1) this.#target = target;
    let dt = 0;
    if (Number.isFinite(now) && (this.#time === undefined || now >= this.#time)) {
      dt = this.#time === undefined ? 0 : now - this.#time;
      this.#time = now;
    }
    const goal = this.#target;
    const screenLook = typeof look === 'number' ? look : Array.isArray(look) ? look[0] : look?.x;
    const weight = active && Number.isFinite(screenLook)
      ? .80 * smooth((.65 - Math.abs(goal - this.#yaw.value)) / .45)
      : 0;
    const gazeGoal = weight ? goal + (unit(screenLook) - goal) * weight : goal;
    advance(this.#yaw, goal, this.#yawRate, dt);
    advance(this.#gaze, gazeGoal, this.#gazeRate, dt);
    return {
      yaw: this.#yaw.value,
      gaze: this.#gaze.value,
      yawVelocity: this.#yawRate * (this.#yaw.drive - this.#yaw.value),
      gazeVelocity: this.#gazeRate * (this.#gaze.drive - this.#gaze.value),
      targetFacing: goal,
    };
  }
}

const roots = new WeakMap();
const number = '[+-]?(?:\\d+(?:\\.\\d*)?|\\.\\d+)(?:e[+-]?\\d+)?';
const scalePair = new RegExp(`(\\bscale\\s*\\(\\s*)(${number})(\\s*,\\s*|\\s+)(${number})\\s*\\)`, 'i');

/** 保留正常呼吸、俯仰和落地伸缩，去掉 Coop scaleX 乘上的 faceVis 翻片。 */
export function unwrapRoot(group, frame = {}) {
  if (typeof group?.getAttribute !== 'function' || typeof group?.setAttribute !== 'function') return null;
  const transform = group.getAttribute('transform');
  if (typeof transform !== 'string') return null;
  const prev = roots.get(group);
  // Kit 缓存自己写过的原串，不一定在下一帧重写 DOM。
  if (prev?.written === transform) return prev.width;
  const pair = scalePair.exec(transform);
  if (!pair) return null;
  const originalX = Number(pair[2]);
  const y = Number(pair[4]);
  if (!Number.isFinite(originalX) || !Number.isFinite(y) || y <= 0) return null;

  const vis = Number.isFinite(frame.facing) ? Math.abs(unit(frame.facing)) : 0;
  const drag = frame.mode === 'drag';
  const ref = prev?.ref;
  // 靠近零时，两位伸缩中的竖向通道仍可靠，避免从四位精度的横缩除以近零。
  const estimate = ref ? ref.x - (drag ? .61 : .70) * (y - ref.y) : y * (drag ? .87 : 1);
  const exact = vis > .12 ? Math.abs(originalX) / vis : estimate;
  const blend = smooth((vis - .12) / .28);
  const width = clamp(estimate + (exact - estimate) * blend, y * .45, y * 2.5);
  const nextRef = blend >= 1 ? { x: width, y } : ref;
  if (originalX > 0 && Math.abs(originalX - width) < .000005) {
    roots.set(group, { ref: nextRef });
    return originalX;
  }
  // 六位小数区分自己的结果和 Kit 的四位格式，只替换横向数字。
  const text = width.toFixed(6);
  const applied = Number(text) > 0 ? Number(text) : width;
  const at = pair.index + pair[1].length;
  const written = transform.slice(0, at) + (Number(text) > 0 ? text : String(width)) + transform.slice(at + pair[2].length);
  group.setAttribute('transform', written);
  roots.set(group, { written, width: applied, ref: nextRef });
  return applied;
}
