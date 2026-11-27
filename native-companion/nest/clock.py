"""唯一时间源。

整个项目只有这一个地方能拿到"现在"。
注入它是为了让测试和重放能够指定时刻，不是为了让它可被改写。
"""
from __future__ import annotations

from datetime import date, datetime, timedelta, timezone

TZ = timezone(timedelta(hours=8))  # 家里用北京时间

TICK_MINUTES = 15          # 她的一步是 15 分钟
TICK = timedelta(minutes=TICK_MINUTES)


def now() -> datetime:
    return datetime.now(TZ)


def parse(value: str) -> datetime:
    moment = datetime.fromisoformat(value)
    return moment if moment.tzinfo else moment.replace(tzinfo=TZ)


def stamp(moment: datetime | None = None) -> str:
    return (moment or now()).isoformat(timespec="seconds")


def today(moment: datetime | None = None) -> date:
    return (moment or now()).date()


def day_key(moment: datetime | None = None) -> str:
    return today(moment).isoformat()


def part_of_day(moment: datetime) -> str:
    hour = moment.hour
    if hour < 5:
        return "深夜"
    if hour < 8:
        return "清晨"
    if hour < 12:
        return "上午"
    if hour < 14:
        return "午后"
    if hour < 18:
        return "下午"
    if hour < 22:
        return "晚上"
    return "夜里"
