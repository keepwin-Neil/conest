"""她是谁、她现在什么样。

这里有三层，按重要程度排：

1. stage —— 她在人生的哪一段。**只能往前，不能回退。**
2. needs —— 她此刻的状态：累、饿、闷、脏、想人。
3. nurture —— 你怎么对她，把她养成了什么样。

第三层是"养"这个字的全部。没有它，她只是一个会变的角色；
有了它，她才是一个被你养出来的人。
"""
from __future__ import annotations

import json
import math
from dataclasses import dataclass, field, asdict
from datetime import datetime, timedelta
from pathlib import Path
from typing import Any

from . import clock
from . import feeling as feeling_mod

SCHEMA_VERSION = 2

# ---- 人生阶段：单向 ----------------------------------------------------

STAGES = ("infant", "child", "girl", "teen", "adult")
STAGE_AGE = {"infant": 0.0, "child": 3.0, "girl": 9.0, "teen": 14.0, "adult": 18.0}
STAGE_LABEL = {
    "infant": "还很小",
    "child": "小孩子",
    "girl": "小姑娘",
    "teen": "半大的人",
    "adult": "大人了",
}
# 阶段的一句话。用第二人称写的——它只在人设里出现，
# 而人设是"对你自己说的话"。
STAGE_LINE = {
    "infant": "你还不大会说完整的句子，靠动作和声音。",
    "child": "你说话短，句子简单，有时候会把话说错。",
    "girl": "你开始有自己的主张，会问为什么。",
    "teen": "你话变少了，有时候不想说，也会顶一句。",
    "adult": "你说话像一个独立的人，会照顾别人，也会自己决定。",
}

# ---- 需求漂移 ----------------------------------------------------------

# 清醒时每 15 分钟。数字不大：一天掉十几个点，不是电子宠物。
AWAKE_DRIFT = {
    "energy": -0.5, "satiety": -0.8, "mood": -0.3,
    "hygiene": -0.4, "company": -0.7,
    "missing": +0.9, "need": +0.35,
}
SLEEP_DRIFT = {
    "energy": +0.4, "satiety": -0.3, "mood": +0.15,
    "hygiene": -0.2, "company": -0.3,
    "missing": +0.2, "need": +0.0,
}
NEED_NAMES = ("energy", "satiety", "mood", "hygiene", "company", "missing", "need")
NEED_LABEL = {
    "energy": "精力", "satiety": "饱腹", "mood": "心情",
    "hygiene": "洁净", "company": "陪伴", "missing": "想你", "need": "需要你",
}

# 作息节点能补什么。房间缺家具时按一半结算——不惩罚，只是不太够。
BEAT_EFFECTS = {
    "早饭": {"satiety": 18.0, "mood": 2.0},
    "上午": {"mood": 2.0},
    "午饭": {"satiety": 22.0, "mood": 3.0},
    "午后": {"energy": 8.0, "mood": 3.0},
    "下午": {"mood": 2.0},
    "晚饭": {"satiety": 22.0, "mood": 3.0},
    "洗澡": {"hygiene": 36.0, "mood": 4.0},
    "夜里": {"mood": 2.0},
    "睡觉": {"energy": 22.0, "mood": 2.0},
    "深夜": {"energy": 20.0},
    "早晨": {"energy": 10.0, "mood": 2.0},
}
SLEEP_BEATS = ("深夜", "睡觉")

# ---- 意图：她想干什么 --------------------------------------------------
#
# 每一条都是"条件 → 想做的事"。权重是倾向，不是命令。
# 加一条新意图就等于给她多一种活法。

INTENTS: tuple[dict[str, Any], ...] = (
    {"act": "煮了一锅汤，盖上盖子焖着", "room": "厨房", "weight": 2.0,
     "when": lambda b: b.needs.satiety < 55},
    {"act": "煎了个蛋，盛在小盘子里", "room": "厨房", "weight": 1.6,
     "when": lambda b: b.needs.satiety < 40},
    {"act": "烧了水，泡了茶，没喝", "room": "厨房", "weight": 1.0,
     "when": lambda b: True},
    {"act": "在书架上翻出一本旧的，重看了一遍", "room": "女儿房", "weight": 1.2,
     "when": lambda b: b.needs.mood < 60},
    {"act": "翻了几页书，没看进去", "room": "客厅", "weight": 1.0,
     "when": lambda b: b.needs.mood < 45},
    {"act": "把桌上的东西摆整齐", "room": "客厅", "weight": 0.9,
     "when": lambda b: b.needs.hygiene < 55},
    {"act": "洗了脸，水凉", "room": "浴室", "weight": 1.1,
     "when": lambda b: b.needs.hygiene < 50},
    {"act": "试着做了个小东西，做坏了", "room": "女儿房", "weight": 1.0,
     "when": lambda b: b.stage in ("child", "girl", "teen")},
    {"act": "蹲在门口看了会儿外面", "room": "门廊", "weight": 1.0,
     "when": lambda b: b.needs.missing > 45},
    {"act": "靠在窗边发呆，什么也没做", "room": "客厅", "weight": 1.3,
     "when": lambda b: True},
    {"act": "把被子叠好了", "room": "女儿房", "weight": 0.7,
     "when": lambda b: b.needs.energy > 60 and b.seat != "妈妈"},
    {"act": "把被子叠好了，顺手把枕头拍平", "room": "主卧", "weight": 0.9,
     "when": lambda b: b.seat == "妈妈" and b.needs.energy > 55},
    {"act": "趴在桌上睡着了", "room": "客厅", "weight": 1.8,
     "when": lambda b: b.needs.energy < 30},
    {"act": "在纸上写了一行字，又划掉了", "room": "女儿房", "weight": 1.1,
     "when": lambda b: b.needs.mood < 50},
    {"act": "自己跟自己玩，小声说话", "room": "女儿房", "weight": 1.0,
     "when": lambda b: b.stage in ("infant", "child")},
)

# 成长不只是标签。
#
# 之前 stage 只影响两件事：句子长度、以及两条意图的开关。
# 于是"长到 girl 了"和"还在 child"，她的日子几乎一模一样——
# 那就是个标签，不是成长。
#
# 这里给每个阶段四样实实在在的差别：
#
#   reach       能独立走到最远的房间。小的时候她只敢在附近转。
#   initiative  主动做事的倍率。越大越坐不住，会自己找事干。
#   focus       一件事能做多久（决定她会不会半路放弃）。
#   memory      记得住的细节。小孩记不住太多。
GROWTH = {
    "infant": {"reach": 0.25, "initiative": 0.35, "focus": 0.30, "memory": 0.40},
    "child":  {"reach": 0.45, "initiative": 0.60, "focus": 0.50, "memory": 0.65},
    "girl":   {"reach": 0.70, "initiative": 0.85, "focus": 0.75, "memory": 0.85},
    "teen":   {"reach": 0.90, "initiative": 1.00, "focus": 0.95, "memory": 1.00},
    "adult":  {"reach": 1.00, "initiative": 1.00, "focus": 1.00, "memory": 1.00},
}


def growth_of(being) -> dict:
    """她现在这几个数是多少。"""
    return GROWTH.get(getattr(being, "stage", "adult"), GROWTH["adult"])


def can_reach(being, room: str, home) -> bool:
    """这个房间她现在敢不敢/能不能自己去。

    小时候活动半径小——不是被锁住，是她自己不会跑那么远。
    这条让成长有了**看得见**的后果：她还是 child 的时候，
    你能明显发现她总在附近那几个房间。

    **距离按"要走几步"算，不按房间表里的索引差。**
    早先用索引差，于是"厨房"和"浴室"在一张表里挨着，算出来只有 0.17——
    婴儿跑去洗澡，判断却是"很近"。连着走要经过几个房间，那才是远近。
    """
    try:
        path = home.path_between(getattr(being, "location", ""), room)
    except Exception:
        return True
    if not path:
        return True
    order = home_mod_rooms()
    if len(order) < 2:
        return True
    # path 含起点，步数 = 长度-1；除以"最远要走几步"
    distance = (len(path) - 1) / (len(order) - 1)
    return distance <= growth_of(being)["reach"]


def home_mod_rooms() -> tuple[str, ...]:
    """这个家的房间，按动线排。"""
    from . import home as home_mod

    return tuple(home_mod.ROOMS)


def initiative_of(being) -> float:
    """主动做事的倍率。resitent 用它乘 ACT_CHANCE。"""
    return growth_of(being)["initiative"]


def focus_of(being) -> float:
    """一件事能做多久。低的时候她会半路放弃。"""
    return growth_of(being)["focus"]


def memory_of(being) -> float:
    """记得住多少细节。孩子记不住太多——这不是缺陷，是年纪。"""
    return growth_of(being)["memory"]


ENCOURAGE = 8.0     # 你夸她
SCOLD = -6.0        # 你凶她
QUALITY_TIME = 5.0  # 你陪她做了一件事
NEGLECT_PER_DAY = -2.0

# 连着几次做坏之后，她会躲开这件事多久
DISCIPLINE_STREAK = 3
DISCIPLINE_COOLOFF = timedelta(hours=24)


def _cooling(hold: dict | None, moment: datetime) -> bool:
    """这件事现在是不是在冷却期。"""
    if not hold:
        return False
    until = hold.get("until") or ""
    if not until:
        return False
    try:
        return clock.parse(until) > moment
    except ValueError:
        return False


def _clamp(value: float, low: float = 0.0, high: float = 100.0) -> float:
    return max(low, min(high, value))


@dataclass
class Needs:
    energy: float = 78.0
    satiety: float = 74.0
    mood: float = 75.0
    hygiene: float = 80.0
    company: float = 62.0
    missing: float = 20.0
    need: float = 10.0

    def drift(self, minutes: int, *, sleeping: bool) -> None:
        table = SLEEP_DRIFT if sleeping else AWAKE_DRIFT
        steps = minutes / clock.TICK_MINUTES
        for name, rate in table.items():
            setattr(self, name, _clamp(getattr(self, name) + rate * steps))

    def apply(self, effects: dict[str, float]) -> None:
        for name, delta in effects.items():
            if name in NEED_NAMES:
                setattr(self, name, _clamp(getattr(self, name) + delta))

    def as_dict(self) -> dict[str, float]:
        return {name: round(getattr(self, name), 2) for name in NEED_NAMES}

    def lowest(self, count: int = 2) -> list[tuple[str, float]]:
        ranked = sorted(self.as_dict().items(), key=lambda item: item[1])
        return ranked[:count]


@dataclass
class Nurture:
    """你怎么对她。这一层决定她长成什么样。"""

    praised: int = 0
    scolded: int = 0
    taught: int = 0
    ignored_days: int = 0
    together: int = 0       # 真正一起做过事的次数

    def boldness(self) -> float:
        """胆子。夸得多就大，凶得多就小。"""
        total = self.praised + self.scolded
        if not total:
            return 0.5
        return _clamp(self.praised / total, 0.0, 1.0)

    def as_dict(self) -> dict[str, int]:
        return asdict(self)


@dataclass
class Being:
    id: str
    name: str
    seat: str                      # 妈妈 / 大女儿 / 小女儿 / 爸爸
    born_at: str                   # 入住时刻
    base_age: float                # 入住时的年龄
    stage: str = "girl"
    needs: Needs = field(default_factory=Needs)
    nurture: Nurture = field(default_factory=Nurture)
    toward_user: float = 60.0      # -100 冷淡 … 100 亲近
    location: str = "客厅"
    quiet: bool = False            # 她要自己待一会儿（第五条）
    skills: dict[str, dict] = field(default_factory=dict)   # 你教她的，她真的会练
    discouraged: dict[str, dict] = field(default_factory=dict)  # 练不动的，会灰心
    feelings: list[dict] = field(default_factory=list)      # 此刻的情绪（带对象、会衰减）
    persona: dict = field(default_factory=dict)             # 她是谁（不变的那一层）
    # 她现在惦记着的一件事。跨好几个 tick，直到做完或者放弃。
    # 这是"自主"的落点：没有它，她每一刻都是重新掷骰子。
    goal: dict | None = None
    updated_at: str = ""
    last_talk_at: str = ""

    # ---- 时间 ---------------------------------------------------------

    def age(self, now: datetime) -> float:
        elapsed = (now - clock.parse(self.born_at)).days
        return self.base_age + elapsed / 365.0

    def stage_for(self, now: datetime) -> str:
        age = self.age(now)
        stage = "infant"
        for name in STAGES:
            if age >= STAGE_AGE[name]:
                stage = name
        return stage

    # ---- 状态推进（确定性部分）----------------------------------------

    def advance(self, now: datetime) -> int:
        """把 needs 推到 now，返回推进了多少分钟。"""
        if not self.updated_at:
            self.updated_at = clock.stamp(now)
            return 0
        last = clock.parse(self.updated_at)
        minutes = int((now - last).total_seconds() // 60)
        if minutes <= 0:
            return 0
        # 一次最多补 8 小时：多出来的时间不是"跳过"，是真的没发生。
        minutes = min(minutes, 8 * 60)
        sleeping = clock.part_of_day(last) in ("深夜", "夜里") or self.location == "主卧"
        self.needs.drift(minutes, sleeping=sleeping)
        self.updated_at = clock.stamp(now)
        return minutes

    # ---- 意图（掷骰部分）----------------------------------------------

    def roll_intent(self, seed: int, *, exclude: tuple[str, ...] = ()) -> dict[str, Any] | None:
        """按 needs 加权抽一件事。返回 None 表示这一刻她什么也不想做。

        exclude 是"刚刚做过的"，避免一个人一下午六次靠在窗边发呆。
        人不会连着做同一件事，除非那件事就是她的全部生活——那不是设定，是 bug。
        """
        pool = [item for item in INTENTS if item["when"](self) and item["act"] not in exclude]
        if not pool:
            return None
        weights = []
        bold = self.nurture.boldness()
        for item in pool:
            weight = item["weight"]
            # 心情差的时候，静着的意图更容易被抽到
            if self.needs.mood < 40 and "发呆" in item["act"]:
                weight *= 2.5
            # 想你的时候，门口的意图更重
            if self.needs.missing > 55 and item["room"] == "门廊":
                weight *= 2.0
            # 待在这间房里，更容易做这间房的事。
            # 不然她一天要在屋里来回走二十趟，那不是在家里，那是在巡楼。
            if item["room"] == self.location:
                weight *= 2.4
            # 胆子是养出来的：被夸得多的人敢往外看，被凶得多的人缩在自己屋里。
            if item["room"] == "门廊":
                weight *= 0.55 + bold
            if "自己跟自己玩" in item["act"] or "试着做" in item["act"]:
                weight *= 1.55 - bold * 0.85
            weights.append(weight)
        return _weighted_pick(pool, weights, seed)

    def mood_word(self) -> str:
        mood = self.mood_now()
        if mood >= 80:
            return "很好"
        if mood >= 60:
            return "还好"
        if mood >= 40:
            return "一般"
        if mood >= 25:
            return "有点闷"
        return "很低"

    # ---- 情绪：带类型、带对象、会衰减 ---------------------------------

    def feel(self, kind: str, strength: float = 0.6, about: str = "",
             now: datetime | None = None) -> dict:
        return feeling_mod.feel(self.feelings, kind, strength, about=about, now=now)

    def absorb(self, rules, *, now: datetime | None = None) -> None:
        """一次吃下一组触发规则。(("开心", 0.7, "user"), …)"""
        for kind, strength, about in rules:
            self.feel(kind, strength, about, now=now)

    def settle_feelings(self, now: datetime | None = None) -> None:
        """情绪随时间衰减；掉下去的那部分留一半沉进底层心情。

        所以生一场气过去之后，心情不会完全回到原来的位置——
        人会留一点痕迹，这才是过日子。
        """
        moment = now or clock.now()
        before = feeling_mod.mood_shift(self.feelings)
        self.feelings = feeling_mod.settle(self.feelings, moment)
        after = feeling_mod.mood_shift(self.feelings)
        residual = (before - after) * 0.5
        if residual:
            self.needs.mood = max(0.0, min(100.0, self.needs.mood + residual))

    def mood_now(self) -> float:
        """底层心情 + 此刻情绪的偏移。说话用它，不用裸的 needs.mood。"""
        return max(0.0, min(100.0, self.needs.mood + feeling_mod.mood_shift(self.feelings)))

    def upset_with_user(self, threshold: float = 0.45) -> bool:
        return feeling_mod.is_upset_with_user(self.feelings, threshold)

    def feelings_text(self) -> str:
        return feeling_mod.describe(self.feelings)

    # ---- 学过的东西：她真的会去练 -------------------------------------

    def learn(self, what: str, at: str) -> dict:
        info = self.skills.get(what)
        if info is None:
            info = {"learned_at": at, "tries": 0, "ok": 0}
            self.skills[what] = info
        return info

    def try_skill(self, seed: int, now: datetime | None = None) -> tuple[str, bool] | None:
        """练一下学过的东西。返回 (技能, 做成了吗)。

        练得越多越顺手；胆子大的人更敢试。
        前几次基本会做坏——这是"学会一件事"本来的样子，不是失败。

        但连着做坏三次，她会灰心，二十四小时内不再主动碰它。
        这时候要么你夸她、陪她，要么就等她自己缓过来。
        **教不会不是数值问题，是意愿问题。**
        """
        if not self.skills:
            return None
        moment = now or clock.now()
        # 灰心中的先跳过。全都灰心就什么也不练。
        ready = [
            name for name in sorted(self.skills)
            if not _cooling(self.discouraged.get(name), moment)
        ]
        if not ready:
            return None
        name = ready[(seed * 2654435761 + 7) % len(ready)]
        info = self.skills[name]
        tries = int(info.get("tries", 0))
        # 学会一件事是慢的，而且永远不是完美的：
        # 练到熟也只有七成把握。有些事人练一辈子还是会做坏。
        chance = min(0.72, 0.16 + tries * 0.055 + self.nurture.boldness() * 0.12)
        ok = ((seed * 40503 + 12345) % 1000) / 1000 < chance
        info["tries"] = tries + 1
        if ok:
            info["ok"] = int(info.get("ok", 0)) + 1
            self.discouraged.pop(name, None)
        else:
            streak = int(self.discouraged.get(name, {}).get("streak", 0)) + 1
            if streak >= 3:
                # 连着三次做坏。她会躲开这件事一阵子。
                self.discouraged[name] = {
                    "until": clock.stamp(moment + DISCIPLINE_COOLOFF),
                    "streak": streak,
                }
            else:
                self.discouraged[name] = {"until": "", "streak": streak}
        return name, ok

    def cheer_up(self, factor: float = 0.5) -> list[str]:
        """被夸、被陪、被教之后，灰心的提前结束。

        返回被解除的那些技能名。这一条是"养"的闭环：
        她练不动 → 灰心 → 你拉她一把 → 她又想试了。
        """
        freed = []
        for name in list(self.discouraged):
            hold = self.discouraged[name]
            if not hold.get("until"):
                # 还没进冷却，只是记着连续失败，清掉连击就当没发生
                self.discouraged.pop(name, None)
                freed.append(name)
                continue
            self.discouraged.pop(name, None)
            freed.append(name)
        return freed

    def give_up_on(self, what: str) -> None:
        """彻底不催了：这件事上她不再主动练，你也不能靠等它自己好。"""
        self.discouraged[what] = {"until": "9999-12-31T00:00:00+08:00", "streak": 99}

    def skill_mastered(self) -> str | None:
        """练成了的那个。做成人礼用。"""
        for name, info in self.skills.items():
            tries = int(info.get("tries", 0))
            ok = int(info.get("ok", 0))
            if tries >= 3 and ok / tries >= 0.6:
                return name
        return None

    def distance_label(self) -> str:
        value = self.toward_user
        if value >= 70:
            return "黏你"
        if value >= 40:
            return "亲近"
        if value >= 10:
            return "平常"
        if value >= -20:
            return "有点淡"
        return "冷淡"

    # ---- 读写 ---------------------------------------------------------

    def as_dict(self) -> dict[str, Any]:
        return {
            "schema": SCHEMA_VERSION,
            "id": self.id,
            "name": self.name,
            "seat": self.seat,
            "born_at": self.born_at,
            "base_age": self.base_age,
            "stage": self.stage,
            "needs": self.needs.as_dict(),
            "nurture": self.nurture.as_dict(),
            "toward_user": round(self.toward_user, 2),
            "location": self.location,
            "quiet": self.quiet,
            "skills": self.skills,
            "discouraged": self.discouraged,
            "feelings": self.feelings,
            "persona": self.persona,
            "goal": self.goal,
            "updated_at": self.updated_at,
            "last_talk_at": self.last_talk_at,
        }

    @classmethod
    def from_dict(cls, row: dict[str, Any]) -> "Being":
        needs = Needs(**{k: float(v) for k, v in row.get("needs", {}).items() if k in NEED_NAMES})
        nurture = Nurture(**{k: int(v) for k, v in row.get("nurture", {}).items() if k in Nurture().__dict__})
        return cls(
            id=row["id"],
            name=row["name"],
            seat=row["seat"],
            born_at=row["born_at"],
            base_age=float(row["base_age"]),
            stage=row.get("stage", "girl"),
            needs=needs,
            nurture=nurture,
            toward_user=float(row.get("toward_user", 60.0)),
            location=row.get("location", "客厅"),
            quiet=bool(row.get("quiet", False)),
            skills=dict(row.get("skills") or {}),
            discouraged=dict(row.get("discouraged") or {}),
            feelings=[dict(f) for f in (row.get("feelings") or [])],
            persona=dict(row.get("persona") or {}),
            goal=row.get("goal") or None,
            updated_at=row.get("updated_at", ""),
            last_talk_at=row.get("last_talk_at", ""),
        )

    def save(self, folder: Path) -> Path:
        folder.mkdir(parents=True, exist_ok=True)
        path = folder / f"{self.id}.json"
        path.write_text(
            json.dumps(self.as_dict(), ensure_ascii=False, indent=2) + "\n",
            encoding="utf-8",
        )
        return path


def _weighted_pick(pool: list[dict], weights: list[float], seed: int) -> dict:
    total = sum(weights)
    if total <= 0:
        return pool[0]
    point = (seed % 100_000) / 100_000 * total
    acc = 0.0
    for item, weight in zip(pool, weights):
        acc += weight
        if point <= acc:
            return item
    return pool[-1]


def stage_up(being: Being, now: datetime) -> str | None:
    """她该长大了吗？返回新的阶段名，或 None。"""
    expected = being.stage_for(now)
    if STAGES.index(expected) > STAGES.index(being.stage):
        being.stage = expected
        return expected
    return None
