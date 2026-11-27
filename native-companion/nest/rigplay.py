"""实时骨骼：把 24 个关键帧变成连续动作。

原项目的骨骼模块（`nest/rig/`）能算出任意一帧的姿态，但只接受整数帧。
24 帧看久了还是"一格一格"。

所以这里做两件事：

    1. 在相邻两帧之间**插值角度**（关节角度、缩放、位移都插）
    2. 按真实时间取帧（t 是浮点数），不是按帧号递增

结果：24 个关键帧变成一条连续的曲线，动作就顺了。

代价是每帧都要重新渲染（约 20~25ms），所以用 30fps。
桌宠不需要 60fps——它只需要看起来在呼吸。
"""
from __future__ import annotations

from pathlib import Path

from PIL import Image

from .rig.actions import MOTION_CLIPS, frame_angles
from .rig.core import LocalTransform, Rig
from .rig.data import PET_REGIONS, PET_RIGS

# 渲染出来的高度（屏幕上就是这么大）
TARGET_HEIGHT = 110
# 一秒多少帧
FPS = 30


def _lerp(a: float, b: float, t: float) -> float:
    return a + (b - a) * t


def _blend(
    first: dict, second: dict, t: float
) -> dict[str, float | LocalTransform]:
    """两帧姿态之间插值。整帧之间没有过渡，这里补上。"""
    out: dict[str, float | LocalTransform] = {}
    for key in set(first) | set(second):
        left = first.get(key)
        right = second.get(key)
        if left is None:
            left = right
        if right is None:
            right = left
        if isinstance(left, LocalTransform) or isinstance(right, LocalTransform):
            a = left if isinstance(left, LocalTransform) else LocalTransform()
            b = right if isinstance(right, LocalTransform) else LocalTransform()
            out[key] = LocalTransform(
                angle=_lerp(a.angle, b.angle, t),
                sx=_lerp(a.sx, b.sx, t),
                sy=_lerp(a.sy, b.sy, t),
                dx=_lerp(a.dx, b.dx, t),
                dy=_lerp(a.dy, b.dy, t),
            )
        else:
            out[key] = _lerp(float(left), float(right), t)
    return out


def pose(appearance: str, clip: str, frame: float) -> dict:
    """取某一个时刻的姿态。frame 可以是小数。"""
    motion = MOTION_CLIPS[clip]
    total = motion.frame_count
    value = max(0.0, min(float(frame), total - 0.001))
    index = int(value)
    fraction = value - index
    if motion.loop:
        following = (index + 1) % total
    else:
        following = min(index + 1, total - 1)
    first = frame_angles(appearance, clip, index)
    if fraction == 0 or following == index:
        return first
    second = frame_angles(appearance, clip, following)
    return _blend(first, second, fraction)


def build_rig(artwork: Path, *, height: int = TARGET_HEIGHT) -> Rig | None:
    """按某张立绘建一套骨骼。没有这套骨骼就返回 None。"""
    name = Path(artwork).name
    if name not in PET_RIGS or name not in PET_REGIONS:
        return None
    with Image.open(artwork) as source:
        rgba = source.convert("RGBA")
    bounds = rgba.getchannel("A").point(lambda v: 255 if v >= 128 else 0).getbbox()
    if bounds is None:
        return None
    sprite = rgba.crop(bounds)
    width = max(8, round(height * 0.72))
    sprite.thumbnail((width, height), Image.Resampling.LANCZOS)
    return Rig(
        sprite, PET_RIGS[name],
        regions=PET_REGIONS[name],
        padding=max(12, height // 4),
    )


def render(
    rig: Rig, appearance: str, clip: str, frame: float,
    life: "Life | None" = None, look: float = 0.0,
    walk_phase: float = 0.0, walk_amount: float = 0.0,
) -> Image.Image:
    """渲染一帧，裁掉透明边，缩到目标高度。

    `life` 传进来时，会先叠加眨眼、张望、呼吸——
    所以同一个动作每播一遍都不完全一样。
    `look` 是看向鼠标的角度。
    """
    shape = pose(appearance, clip, frame)
    if life is not None:
        shape = life.apply(shape, look)
    if walk_phase:
        shape = walk_pose(shape, walk_phase, walk_amount)
    image = rig.render(shape)
    box = image.getchannel("A").point(lambda v: 255 if v >= 24 else 0).getbbox()
    if box:
        image = image.crop(box)
    if image.height != TARGET_HEIGHT and image.height > 0:
        scale = TARGET_HEIGHT / image.height
        image = image.resize(
            (max(1, round(image.width * scale)), TARGET_HEIGHT),
            Image.Resampling.LANCZOS,
        )
    return image


def walk_pose(pose: dict, phase: float, strength: float = 1.0) -> dict:
    """走路的姿态：腿交替，手臂反向摆，上身轻微扭。

    `phase` 是用**走过的距离**推出来的（不是时间）——
    走快走慢，步子都踩在同一个节奏上；停下来就停在哪一步。

    这是"走"和"滑"的唯一区别：位置一直在变，但姿势不变，就是滑。
    """
    import math

    if not phase or strength <= 0:
        return pose

    swing = math.sin(phase) * strength
    out = dict(pose)

    def bend(name: str, degrees: float) -> None:
        value = out.get(name)
        if isinstance(value, LocalTransform):
            out[name] = LocalTransform(
                angle=value.angle + degrees, sx=value.sx, sy=value.sy,
                dx=value.dx, dy=value.dy,
            )
        elif isinstance(value, (int, float)):
            out[name] = float(value) + degrees
        else:
            out[name] = degrees

    # 大腿前后摆，小腿在后摆时收
    bend("thigh_l", swing * 9.0)
    bend("thigh_r", -swing * 9.0)
    bend("shin_l", max(0.0, -swing) * 12.0)
    bend("shin_r", max(0.0, swing) * 12.0)
    # 手臂反向
    bend("arm_l", -swing * 6.0)
    bend("arm_r", swing * 6.0)
    # 上身跟着轻轻扭
    bend("spine", swing * 2.0)
    return out


class Life:
    """让她不是"循环播放"，而是"一直在动"。

    一个 24 帧的 idle 循环，2.6 秒重复一次。看两分钟就会觉得是录像。
    真正让人觉得活的，不是帧率，是**不重复**：

        眨眼    每 2.5~7.5 秒一次，每次 160 毫秒，随机时间点
        张望    每 3~8 秒一次，头轻轻偏一点，两三秒后回正
        呼吸    一条慢正弦，永远不在同一个相位

    这三样都不改变骨骼数据，只在渲染前叠加到姿态上。
    所以任何动作（走、挥手、说话）都自带这些细节。
    """

    BLINK_SECONDS = 0.16
    GLANCE_SECONDS = 3.0

    def __init__(self, seed: int | None = None):
        import random

        self.rng = random.Random(seed)
        self.t = 0.0
        self._next_blink = self.rng.uniform(1.5, 5.0)
        self._blink_start = -1.0
        self._next_glance = self.rng.uniform(3.0, 8.0)
        self._glance_start = -1.0
        self._glance_angle = 0.0

    def advance(self, dt: float) -> None:
        import random as _random

        self.t += dt
        if self.t >= self._next_blink:
            self._blink_start = self.t
            self._next_blink = self.t + self.rng.uniform(2.5, 7.5)
        if self.t >= self._next_glance:
            self._glance_start = self.t
            self._glance_angle = self.rng.uniform(-2.6, 2.6)
            self._next_glance = self.t + self.rng.uniform(3.0, 8.0)

    def blink(self) -> float:
        """0 = 睁着，1 = 闭到底。"""
        import math

        if self._blink_start < 0:
            return 0.0
        elapsed = self.t - self._blink_start
        if elapsed > self.BLINK_SECONDS:
            return 0.0
        return math.sin(elapsed / self.BLINK_SECONDS * math.pi)

    def glance(self) -> float:
        """头偏多少度。慢慢偏过去，停一下，慢慢回来。"""
        if self._glance_start < 0:
            return 0.0
        elapsed = self.t - self._glance_start
        if elapsed > self.GLANCE_SECONDS:
            return 0.0
        if elapsed < 0.5:
            weight = elapsed / 0.5
        elif elapsed < self.GLANCE_SECONDS - 0.6:
            weight = 1.0
        else:
            weight = max(0.0, (self.GLANCE_SECONDS - elapsed) / 0.6)
        return self._glance_angle * weight

    def breathe(self) -> float:
        """一条慢正弦。永远不在同一个相位。"""
        import math

        return math.sin(self.t * 1.7) * 0.9

    def apply(self, pose: dict, look: float = 0.0) -> dict:
        """把这几样叠加到一个姿态上。

        `look` 是"看向鼠标"的额外角度（度）——她头会朝你在的地方偏。
        这个和随机的张望叠加：随机的负责"她自己也会看看别处"，
        look 负责"你在动的时候她跟着看"。
        """
        out = dict(pose)

        closed = self.blink()
        if closed > 0:
            for key in ("eye_l", "eye_r"):
                eye = out.get(key)
                if isinstance(eye, LocalTransform):
                    out[key] = LocalTransform(
                        angle=eye.angle, sx=eye.sx,
                        sy=max(0.08, eye.sy * (1.0 - 0.92 * closed)),
                        dx=eye.dx, dy=eye.dy,
                    )

        turn = self.glance() + look
        if turn:
            for key, weight in (("head", 0.65), ("neck", 0.35)):
                value = out.get(key)
                if isinstance(value, (int, float)):
                    out[key] = float(value) + turn * weight

        sway = self.breathe()
        value = out.get("neck")
        if isinstance(value, (int, float)):
            out["neck"] = float(value) + sway * 0.3
        return out


def deform(image: Image.Image, *, tilt: float = 0.0, squash: float = 1.0) -> Image.Image:
    """整体形变：倾斜（被拖着走）和压扁（落地）。

    这是"图"这一层的形变，不动骨骼——所以很便宜，
    但它给人的感觉是"身体有重量"，比单纯移动窗口强得多。
    """
    if abs(tilt) < 0.3 and abs(squash - 1.0) < 0.01:
        return image
    result = image
    if abs(tilt) >= 0.3:
        result = result.rotate(
            tilt, resample=Image.Resampling.BICUBIC, expand=False
        )
    if abs(squash - 1.0) >= 0.01:
        height = max(1, round(result.height * squash))
        width = max(1, round(result.width * (1.0 + (1.0 - squash) * 0.35)))
        result = result.resize((width, height), Image.Resampling.BICUBIC)
    return result
