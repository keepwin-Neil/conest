"""她此刻的情绪。

之前情绪只是 `needs.mood` 里的一个 0-100 的数。那表达不了三件事：

1. **有类型。** 生气不等于难过，虽然都会让 mood 变低。
   生气的人会顶一句，难过的人不说话。同一个数字，两种反应。

2. **有对象。** "生你的气"和"今天过得不顺"，完全是两回事。
   前者会让她对你短一句，后者只会让她安静。

3. **会过去。** 气会消，高兴会淡。真实情绪不是一直挂在那儿的。
   难过最久，气来得快去得也快，紧张一小时就没了。

所以情绪在这里是**若干个带对象、带衰减的实例**：

    Feeling(kind="生气", strength=0.7, about="user", since="...")

而 `needs.mood` 保留，它是"底层心情"——一个慢变的底噪。
两者叠加才是她此刻的样子：

    needs.mood  慢慢漂（一天掉几个点）
    feelings    事件触发的（一句话就能点起来，几小时后消）
"""
from __future__ import annotations

import math
from dataclasses import dataclass
from typing import Sequence

from . import clock

# 每种情绪的半衰期（小时）。气来得快去得也快，难过最久。
HALF_LIFE = {
    "开心": 4.0,
    "生气": 3.0,
    "委屈": 9.0,
    "难过": 20.0,
    "紧张": 1.0,
    "想他": 12.0,
}

# 强度 1.0 时对整体心情的拉动（点）。
WEIGHT = {
    "开心": +13.0,
    "生气": -15.0,
    "委屈": -9.0,
    "难过": -17.0,
    "紧张": -7.0,
    "想他": -4.0,
}

# 同一类型同一个对象，最多叠到这里。
CEILING = 1.0
# 低于这个强度就当它过去了，删掉。
FLOOR = 0.04

# 会明显改变语气的情绪。voice 用这几个。
CURT_KINDS = ("生气", "委屈", "难过")

# 情绪 → 一句话的可能反应。本地生成用。
REACTIONS = {
    "生气": ("……", "嗯。", "我不想说这个。", "随便你。"),
    "委屈": ("没事。", "……我没事。", "嗯。", "我知道。"),
    "难过": ("……", "让我待一会儿。", "没事的。"),
    "开心": ("嗯！", "今天挺好的。", "你说得对。"),
    "紧张": ("等下。", "我有点慌。", "你等我一下。"),
    "想他": ("你回来了。", "刚才在想你。", "也没什么。"),
}


@dataclass
class Feeling:
    kind: str
    strength: float
    about: str = ""      # "" / "user" / 某个角色的 id / "self"
    since: str = ""

    def faded(self, now) -> float:
        """按半衰期衰减到 now 的强度。"""
        if not self.since:
            return self.strength
        try:
            start = clock.parse(self.since)
        except ValueError:
            return self.strength
        hours = max(0.0, (now - start).total_seconds() / 3600.0)
        half = HALF_LIFE.get(self.kind, 6.0)
        return self.strength * (0.5 ** (hours / half))

    def as_dict(self) -> dict:
        return {
            "kind": self.kind,
            "strength": round(self.strength, 3),
            "about": self.about,
            "since": self.since,
        }

    @classmethod
    def from_dict(cls, row: dict) -> "Feeling":
        return cls(
            kind=str(row.get("kind", "平静")),
            strength=float(row.get("strength", 0.0)),
            about=str(row.get("about", "")),
            since=str(row.get("since", "")),
        )


# ---- 增删查 ------------------------------------------------------------

# 情绪分正负。同一个人身上，强烈的负面上来会压住正面——反过来也一样。
#
# 之前没有这一层，于是被凶之后她的状态是「很委屈 + 很开心 + 有点生气」，
# 说出来自相矛盾。人不会同时既很开心又很委屈，尤其是对同一个人。
POSITIVE = frozenset({"开心"})
NEGATIVE = frozenset({"生气", "委屈", "难过", "紧张"})
# 一方强到这个数，就开始压另一方
DOMINATE = 0.35
# 主导情绪每 1.0 强度，把对面压掉这么多倍率。
# 1.5 的意思是：强度 0.7 的委屈，会把开心压到 0（而不是留一点尾巴）。
# 留着尾巴的话，说出来还是"很委屈，有点开心"——自相矛盾。
SUPPRESS = 1.5


def _polarity(kind: str) -> str:
    if kind in POSITIVE:
        return "positive"
    if kind in NEGATIVE:
        return "negative"
    return ""          # 想他 / 其它：不参与互斥


def feel(
    feelings: list[dict],
    kind: str,
    strength: float = 0.6,
    *,
    about: str = "",
    now=None,
) -> dict:
    """起一种情绪。同一类型同一对象会叠加强度，但有上限。

    **而且会压制对立的情绪。** 委屈压下去的时候，同一对象的开心要跟着掉——
    不是清零（那太假），是按比例压，压到说不出矛盾的话为止。
    """
    if kind not in HALF_LIFE:
        kind = "开心"
    moment = now or clock.now()
    stamp = clock.stamp(moment)

    for row in feelings:
        if row.get("kind") == kind and row.get("about") == about:
            row["strength"] = min(CEILING, float(row.get("strength", 0)) + strength)
            row["since"] = stamp
            _suppress_opposite(feelings, kind, about)
            return row

    row = Feeling(kind=kind, strength=min(CEILING, strength), about=about, since=stamp).as_dict()
    feelings.append(row)
    _suppress_opposite(feelings, kind, about)
    return row


def _suppress_opposite(feelings: list[dict], kind: str, about: str) -> None:
    """把同一对象上对立的情绪压下去。

    只看同一个人：对他生气，不该影响她对别人开心。
    """
    mine = _polarity(kind)
    if not mine:
        return
    strong = 0.0
    for row in feelings:
        if row.get("kind") == kind and row.get("about") == about:
            strong = max(strong, float(row.get("strength", 0)))
    if strong < DOMINATE:
        return

    other = "negative" if mine == "positive" else "positive"
    keep = max(0.0, 1.0 - strong * SUPPRESS)
    for row in feelings:
        if row.get("about") != about:
            continue
        if _polarity(row.get("kind", "")) != other:
            continue
        row["strength"] = float(row.get("strength", 0)) * keep


def settle(feelings: list[dict], now=None) -> list[dict]:
    """按时间衰减，顺手清掉已经过去了的。返回还活着的。"""
    moment = now or clock.now()
    alive: list[dict] = []
    for row in feelings:
        feeling = Feeling.from_dict(row)
        strength = feeling.faded(moment)
        if strength < FLOOR:
            continue
        row["strength"] = round(strength, 3)
        alive.append(row)
    return alive


def strongest(feelings: Sequence[dict]) -> dict | None:
    if not feelings:
        return None
    return max(feelings, key=lambda row: float(row.get("strength", 0)))


def about_user(feelings: Sequence[dict]) -> list[dict]:
    return [row for row in feelings if row.get("about") == "user"]


def is_upset_with_user(feelings: Sequence[dict], threshold: float = 0.45) -> bool:
    """她是不是正在生你的气。voice 用它决定要不要短一句。"""
    for row in about_user(feelings):
        if row.get("kind") in CURT_KINDS and float(row.get("strength", 0)) >= threshold:
            return True
    return False


def mood_shift(feelings: Sequence[dict]) -> float:
    """这些情绪给底层心情带来多少偏移。"""
    total = 0.0
    for row in feelings:
        weight = WEIGHT.get(row.get("kind", ""), 0.0)
        total += weight * float(row.get("strength", 0.0))
    return total


def describe(feelings: Sequence[dict]) -> str:
    """一句话说清她现在什么情绪。给 explain 和传记用。"""
    # 强度归零的不算。被压掉的正面情绪还在列表里，但已经不是她的状态了——
    # 留着会说出"很委屈，有点开心"这种自相矛盾的话。
    alive = [row for row in feelings if float(row.get("strength", 0)) >= FLOOR]
    if not alive:
        return "没什么特别的情绪"
    parts = []
    for row in sorted(alive, key=lambda r: -float(r.get("strength", 0)))[:3]:
        kind = row.get("kind", "")
        about = row.get("about", "")
        strength = float(row.get("strength", 0))
        word = "很" if strength >= 0.7 else "有点"
        who = {"user": "对你", "self": "对自己"}.get(about, f"对{about}" if about else "")
        parts.append(f"{word}{kind}{who}")
    return "，".join(parts)


def reaction(feelings: Sequence[dict], seed: int) -> str:
    """按最重的那个情绪挑一句。没有情绪就返回空。"""
    top = strongest(feelings)
    if not top:
        return ""
    if float(top.get("strength", 0)) < 0.35:
        return ""
    options = REACTIONS.get(top.get("kind", ""), ())
    if not options:
        return ""
    return options[(seed * 2654435761 + 17) % len(options)]


# ---- 触发规则 ----------------------------------------------------------
#
# 什么事件点起什么情绪。集中在这里，不散在各处。

def on_praise() -> tuple[tuple[str, float, str], ...]:
    return (("开心", 0.7, "user"),)


def on_scold() -> tuple[tuple[str, float, str], ...]:
    # 被凶一次：委屈大于生气。人在被亲近的人凶时，先委屈。
    return (("委屈", 0.75, "user"), ("生气", 0.4, "user"))


def on_neglect(days: int) -> tuple[tuple[str, float, str], ...]:
    strength = min(0.9, 0.25 + days * 0.12)
    return (("委屈", strength, "user"), ("想他", min(0.8, 0.3 + days * 0.1), "user"))


def on_miss() -> tuple[tuple[str, float, str], ...]:
    return (("想他", 0.35, "user"),)


def on_together(mate: str) -> tuple[tuple[str, float, str], ...]:
    return (("开心", 0.55, mate),)


def on_skill_fail(tries: int) -> tuple[tuple[str, float, str], ...]:
    if tries < 2:
        return ()
    return (("委屈", min(0.6, 0.2 + tries * 0.1), ""),)


def on_skill_success() -> tuple[tuple[str, float, str], ...]:
    return (("开心", 0.6, "self"),)


def on_return(days: int) -> tuple[tuple[str, float, str], ...]:
    """你回来了。

    这里有个反直觉的地方：**走了很久再回来，不是纯粹的开心。**

    走一天，她高兴；走三天，她高兴但有点怨；走七天以上，
    她先是松一口气，然后才敢有情绪。所以强度不是随天数单调上升的。

    短：开心为主。
    中：开心 + 委屈（"你终于来了"里带着"你怎么才来"）。
    长：委屈为主，开心被压住——她还没准备好马上高兴。
    """
    if days <= 1:
        return (("开心", 0.65, "user"),)
    if days <= 3:
        return (("开心", 0.55, "user"), ("委屈", 0.35, "user"))
    if days <= 7:
        return (("委屈", 0.6, "user"), ("开心", 0.3, "user"))
    # 太久了。开心要被压下去——按互斥规则，委屈 0.85 会把开心压到近乎没有
    return (("委屈", 0.85, "user"), ("开心", 0.2, "user"))


def on_quiet_request() -> tuple[tuple[str, float, str], ...]:
    """她自己要求待一会儿。这不算负面情绪，只是低落一点。"""
    return (("难过", 0.25, "self"),)


def on_late_company() -> tuple[tuple[str, float, str], ...]:
    """你陪了她很久。"""
    return (("开心", 0.5, "user"),)
