"""动作图集：把烘焙好的那 136 帧放出来。

原项目把桌宠的骨架动作**离线烘焙**成一张精灵图集（`assets/*-motion.png`）。

关键：**帧数、格子大小、每个动作的位置，全部写在 PNG 的元数据里**，
不是靠除法猜出来的。

    conest-motion: {"cell": [120, 161], "columns": 8,
                    "clips": {"idle": [0, 24, 110], "reply": [24, 33, 45],
                              "wave": [57, 46, 45], "expression": [103, 33, 45]}}

`clips` 里每个动作是 `[起始帧, 帧数, 每帧毫秒]`。运行时读它，然后按格子切。

所以这一层做两件事：**读元数据**、**算坐标**。动作本身（关节、弹簧、阻尼）
在烘焙时就算完了，我们只管放。
"""
from __future__ import annotations

import json
import struct
import zlib
from dataclasses import dataclass
from pathlib import Path

# 图集是 8 列的网格（元数据里也写了，这里只是读不到时的兜底）
COLUMNS = 8

# 读不到元数据时用的默认值。数字来自烘焙时的那份定义。
DEFAULT_CLIPS: tuple[tuple[str, int, int, int], ...] = (
    ("idle", 0, 24, 110),
    ("reply", 24, 33, 45),
    ("wave", 57, 46, 45),
    ("expression", 103, 33, 45),
)
DEFAULT_CELL = (120, 161)


@dataclass(frozen=True)
class Clip:
    """一段动作。"""

    name: str
    frames: int          # 这一串有几帧
    frame_ms: int        # 每帧停多久
    start: int = 0       # 在图集里的起始帧号
    loop: bool = False

    @property
    def duration_ms(self) -> int:
        return self.frames * self.frame_ms

    def box(self, step: int, *, frame_w: int, frame_h: int) -> tuple[int, int, int, int]:
        """第 step 帧在图集里的矩形 (x1, y1, x2, y2)。走完就停在最后一帧。"""
        index = self.start + (step % self.frames if self.loop else min(step, self.frames - 1))
        row, column = divmod(index, COLUMNS)
        x1, y1 = column * frame_w, row * frame_h
        return x1, y1, x1 + frame_w, y1 + frame_h


@dataclass(frozen=True)
class Atlas:
    """一张图集：格子多大、有哪几段动作。"""

    cell: tuple[int, int]
    columns: int
    clips: dict[str, Clip]

    @property
    def frames(self) -> int:
        return sum(clip.frames for clip in self.clips.values())

    def get(self, name: str) -> Clip:
        return self.clips.get(name) or self.clips["idle"]

    def actions(self) -> tuple[str, ...]:
        return tuple(self.clips)


# 只有 idle 循环。其余播一遍就回待机。
LOOPING = frozenset({"idle"})


def _build(cell: tuple[int, int], columns: int,
           raw: dict[str, list[int]]) -> Atlas:
    clips = {}
    for name, (start, count, frame_ms) in raw.items():
        clips[name] = Clip(
            name, int(count), int(frame_ms),
            start=int(start), loop=name in LOOPING,
        )
    return Atlas(cell=(int(cell[0]), int(cell[1])),
                 columns=int(columns), clips=clips)


def default_atlas() -> Atlas:
    """读不到元数据时用这个。"""
    return _build(
        DEFAULT_CELL, COLUMNS,
        {name: [start, count, ms] for name, start, count, ms in DEFAULT_CLIPS},
    )


def read_text_chunks(path: Path) -> dict[str, str]:
    """把 PNG 里的 tEXt / iTXt / zTXt 全读出来（纯标准库，不依赖 PIL）。"""
    try:
        raw_bytes = Path(path).read_bytes()
    except OSError:
        return {}
    if raw_bytes[:8] != b"\x89PNG\r\n\x1a\n":
        return {}
    out: dict[str, str] = {}
    pos = 8
    while pos + 8 <= len(raw_bytes):
        length = struct.unpack(">I", raw_bytes[pos:pos + 4])[0]
        kind = raw_bytes[pos + 4:pos + 8]
        data = raw_bytes[pos + 8:pos + 8 + length]
        pos += 12 + length
        if kind == b"tEXt":
            key, _, value = data.partition(b"\x00")
            out[key.decode("latin-1")] = value.decode("latin-1")
        elif kind == b"iTXt":
            key, _, rest = data.partition(b"\x00")
            if rest[:1] == b"\x01":
                continue
            parts = rest[2:].split(b"\x00", 2)
            if len(parts) == 3:
                out[key.decode("latin-1")] = parts[2].decode("utf-8", "replace")
        elif kind == b"zTXt":
            key, _, rest = data.partition(b"\x00")
            if rest[:1] == b"\x00":
                try:
                    out[key.decode("latin-1")] = zlib.decompress(rest[1:]).decode("latin-1")
                except zlib.error:
                    pass
        elif kind == b"IEND":
            break
    return out


def read_atlas(path: Path | None) -> Atlas | None:
    """读一张图集的元数据。读不到就返回 None，由调用方决定退回什么。"""
    if path is None:
        return None
    chunks = read_text_chunks(path)
    raw = chunks.get("conest-motion")
    if not raw:
        return None
    try:
        manifest = json.loads(raw)
        cell = manifest["cell"]
        columns = manifest.get("columns", COLUMNS)
        clips = manifest["clips"]
    except (ValueError, KeyError, TypeError):
        return None
    if not isinstance(clips, dict) or "idle" not in clips:
        return None
    try:
        return _build(tuple(cell), columns, clips)
    except (ValueError, TypeError):
        return None


# 模块级的默认值，方便 `sprite.BY_NAME["idle"]` 这种用法。
_LAST = default_atlas()
BY_NAME = _LAST.clips
TOTAL_FRAMES = _LAST.frames


def motion_path(artwork: Path | None) -> Path | None:
    """立绘旁边的那个动作图集。

    `blue-whale-pet.png` → `blue-whale-pet-motion.png`

    只算路径，不检查存在——调用方自己看有没有。
    """
    if artwork is None:
        return None
    return artwork.with_name(artwork.stem + "-motion.png")


def load_motion(artwork: Path | None) -> Atlas | None:
    """立绘对应的那张图集，连同它自己的元数据。"""
    path = motion_path(artwork)
    if path is None or not path.is_file():
        return None
    read = read_atlas(path)
    return read or default_atlas()


def grid(size: tuple[int, int], frames: int = TOTAL_FRAMES) -> tuple[int, int] | None:
    """从图集尺寸反推单帧大小。

    **只在读不到元数据时用。** 而且帧不是正方形：
    656 ÷ 8 = 82 宽，1377 ÷ 17 = 81 高——宽按列数除，高按行数除。
    """
    width, height = size
    if width <= 0 or height <= 0 or width % COLUMNS:
        return None
    frame_w = width // COLUMNS
    rows = -(-frames // COLUMNS)          # 向上取整：136 / 8 = 17
    if rows <= 0 or height % rows:
        return None
    frame_h = height // rows
    if frame_w <= 0 or frame_h <= 0:
        return None
    return frame_w, frame_h


def clip_for(action: str, atlas: Atlas | None = None) -> Clip:
    """她说 `<眨眼>` 的时候该播哪一段。

    词表是宽松的：认不出来的都当"回一句话"（reply）——
    有反应比精确更重要。
    """
    book = atlas or _LAST
    word = (action or "").strip()
    if word in book.clips:
        return book.clips[word]
    if word in ("挥手", "招手", "挥", "wave", "打招呼"):
        return book.get("wave")
    if word in ("待机", "idle", "呼吸"):
        return book.get("idle")
    return book.get("reply")


def actions(atlas: Atlas | None = None) -> tuple[str, ...]:
    """能叫得出来的动作名。"""
    return (atlas or _LAST).actions()
