"""桌宠怎么动。

这一层是纯算术：位置、速度、重力、边界。不碰窗口，不碰 Win32。
所以它能被测试——而"看起来对不对"要靠人眼，两者分开。

三种状态：

    idle    站着。偶尔自己决定走两步。
    walk    朝一个目标横向移动，带一点上下起伏（不然像滑行）。
    fall    被拎起来松手了，受重力，落地弹一下，慢慢停。

数值都按"像素/秒"算，和帧率无关——掉帧也不会走得忽快忽慢。
"""
from __future__ import annotations

from dataclasses import dataclass

# 走路速度。太快像在追人，太慢像卡住。
WALK_SPEED = 62.0
# 重力
GRAVITY = 2200.0
# 落地反弹保留多少速度
BOUNCE = 0.42
# 慢到这个速度以下就停住
SETTLE = 90.0
# 走动时的上下起伏：幅度和频率。
#
# **注意：小女儿不走这条。** 她有烘焙好的走路循环（`walk_r`/`walk_l`），
# 用的是 `pet_whale_native.WhaleBody`，它覆写了 `_walk`。
# 这两个参数只对**没有走路循环的角色**生效（目前是大女儿，用 rigplay 实时骨骼）。
#
# 我今天在这上面调了半天"蹦"，而她一步没蹦过——原因就在这里。
BOB_AMPLITUDE = 9.0
BOB_HZ = 2.4
# 走一段之后歇多久（秒）——她不是巡逻机器人。
#
# 原来是 7~22 秒。实测下来她**每 8 秒换一个区域**，两分钟换十五次——
# 那不叫过日子，那叫在屏幕上乱窜。
#
# 人不是这样。她在一个地方待着：看书就是半小时，发呆就是十分钟。
# 所以停顿拉到几分钟级，而且长短差得开——有时坐一会儿，有时坐很久。
PAUSE_MIN = 90.0
PAUSE_MAX = 600.0
# 一次走多远（占可用宽度的比例）。不会每次都跑到屏幕另一头。
WALK_SPAN = 0.28
# 一个"半步"大约走多少像素。步子节奏按距离算，不按时间——
# 这样走快走慢，脚都踩在同一个节奏上。
STRIDE = 34.0


def approach(current: float, target: float, dt: float, *, half_life: float = 0.16) -> float:
    """指数缓动。和帧率无关——掉帧也只是少走一步，不会突然跳过去。

    转头、倾斜、压扁回弹都用它。`half_life` 是"走完一半距离要多久"。
    """
    import math

    if half_life <= 0:
        return target
    weight = 1.0 - math.exp(-dt / half_life)
    return current + (target - current) * weight


@dataclass
class Body:
    """一个小方块的运动状态。窗口就是按它摆的。"""

    x: float
    y: float
    width: int
    height: int
    left: int
    top: int
    right: int
    bottom: int
    vx: float = 0.0
    vy: float = 0.0
    mode: str = "idle"
    target_x: float | None = None
    landed: bool = False          # 刚落地，供渲染层做"压扁"
    phase: float = 0.0            # 走路相位（按距离推进）
    _bob: float = 0.0

    # ---- 边界 ---------------------------------------------------------

    def floor(self) -> float:
        """站在地上的 y。"""
        return self.bottom - self.height

    def clamp_x(self, value: float) -> float:
        return max(self.left, min(value, self.right - self.width))

    # ---- 一帧 ---------------------------------------------------------

    def step(self, dt: float) -> None:
        if self.mode == "fall":
            self._fall(dt)
        elif self.mode == "walk":
            self._walk(dt)
        else:
            self._idle(dt)

    def _idle(self, dt: float) -> None:
        # 站着的时候也只有呼吸：位置不动。
        self.vx = self.vy = 0.0

    def _walk(self, dt: float) -> None:
        if self.target_x is None:
            self.mode = "idle"
            return
        distance = self.target_x - self.x
        # 快到的时候减速——匀速走到点会"啪"地停住，看起来就是一顿。
        speed = min(WALK_SPEED, max(18.0, abs(distance) * 3.2))
        step = speed * dt
        if abs(distance) <= step:
            self.x = self.target_x
            self.target_x = None
            self.mode = "idle"
            self._bob = 0.0
            self.y = self.floor()
            return
        direction = 1.0 if distance > 0 else -1.0
        self.x = self.clamp_x(self.x + direction * step)
        # 相位按**走过的距离**推进：一步半个周期，两步一个完整摆动。
        self.phase += abs(step) / STRIDE * 3.141592653589793
        # 起伏跟着**步子**走，不是跟着时间：一步一沉，才像踩在地上。
        self.y = self.floor() - abs(__import__("math").sin(self.phase)) * BOB_AMPLITUDE

    def _fall(self, dt: float) -> None:
        self.vy += GRAVITY * dt
        self.y += self.vy * dt
        self.x = self.clamp_x(self.x + self.vx * dt)
        if self.y >= self.floor():
            self.y = self.floor()
            impact = abs(self.vy)
            if impact > SETTLE:
                self.vy = -impact * BOUNCE
                self.vx *= 0.72
                self.landed = True
            else:
                self.vy = 0.0
                self.vx = 0.0
                self.mode = "idle"
                self.landed = impact > 200      # 摔得重才压扁

    # ---- 动作 ---------------------------------------------------------

    def walk_to(self, target: float) -> None:
        self.target_x = self.clamp_x(target)
        self.mode = "walk"

    def release(self, vx: float, vy: float) -> None:
        """松手：带着速度飞出去。"""
        self.vx = vx
        self.vy = vy
        self.mode = "fall"

    def lift(self) -> None:
        """被拎起来：停住重力，跟着鼠标。"""
        self.mode = "lift"
        self.vx = self.vy = 0.0

    def is_moving(self) -> bool:
        return self.mode != "idle"
