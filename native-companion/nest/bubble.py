"""气泡里的语法。

Coopanion 那个桌宠有个很聪明的约定：**台词和动作写在同一个字符串里。**

    【开心】今天也辛苦啦！<眨眼>要不要歇一会儿？

    【词, 词】  先做这些动作，然后换一个新气泡继续说
    <词>        说到这儿的时候做一个动作，不换气泡

这不是代码，是一个**约定**——所以可以照这个形状来，不必照抄实现。

我们这边暂时没有动画系统，所以两种标记先这样落地：

    【动作】  只影响气泡的样子（字号、颜色），不换气泡
    <动作>   在话里显示成一个浅色的小注（舞台上的一行提示）

等有了骨架动画，把它们接到真动作上就行，语法不用改。
"""
from __future__ import annotations

import re

# 【…】在开头，可能有好几个
MOOD = re.compile(r"^【([^】]+)】")
# <…>在任意位置
BEAT = re.compile(r"<([^>]+)>")


def parse(text: str) -> list[tuple[str, str]]:
    """把一句带标记的话拆成有序的片段。

    返回的每项是 (kind, value)：
        ("mood", "开心")      开头的气泡状态
        ("say", "今天也辛苦啦！")
        ("do", "眨眼")
    """
    body = (text or "").strip()
    out: list[tuple[str, str]] = []

    while True:
        found = MOOD.match(body)
        if not found:
            break
        for word in found.group(1).split(","):
            word = word.strip()
            if word:
                out.append(("mood", word))
        body = body[found.end():].lstrip()

    cursor = 0
    for found in BEAT.finditer(body):
        chunk = body[cursor:found.start()]
        if chunk:
            out.append(("say", chunk))
        word = found.group(1).strip()
        if word:
            out.append(("do", word))
        cursor = found.end()
    tail = body[cursor:]
    if tail:
        out.append(("say", tail))
    return out


def plain(text: str) -> str:
    """只剩话。气泡要显示给用户看的，就是这一段。"""
    return "".join(value for kind, value in parse(text) if kind == "say").strip()


def moods(text: str) -> list[str]:
    return [value for kind, value in parse(text) if kind == "mood"]


def beats(text: str) -> list[str]:
    return [value for kind, value in parse(text) if kind == "do"]


def with_stage(text: str) -> str:
    """话 + 浅色的动作提示。桌宠气泡用这个。"""
    parts = []
    for kind, value in parse(text):
        if kind == "say":
            parts.append(value)
        elif kind == "do":
            parts.append(f"（{value}）")
    return "".join(parts).strip()


# 情绪 → 气泡配色。没有动画的时候，颜色是最便宜的表情。
TONE = {
    "开心": ("#f7f2ea", "#b8703f"),
    "害羞": ("#fbf0ee", "#c07f7f"),
    "生气": ("#faf0ee", "#a4553f"),
    "难过": ("#f2f3f6", "#6b7a90"),
    "困":   ("#f4f2ee", "#8a7d6a"),
    "惊讶": ("#fdf6e8", "#b8952f"),
}


def tone(text: str) -> tuple[str, str]:
    """按第一个情绪给一组 (底色, 字色)。没有就用默认。"""
    for word in moods(text):
        if word in TONE:
            return TONE[word]
    return "#f7f2ea", "#3a3226"
