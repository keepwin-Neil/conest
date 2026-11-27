"""Clock-only sit, sleep and wake choreography for the native whale."""
from __future__ import annotations

from dataclasses import dataclass
from math import isfinite, sin, tau


@dataclass(frozen=True)
class RestPose:
    """An additive pose over idle; the neutral values are all zero.

    ``sit`` is upright (0) to seated (1), ``lid`` is eye closure, and
    ``mouth`` is opening (both 0..1). ``brow`` raises the brows and positive
    ``shoulder`` shrugs up toward the ears. Positive ``head`` is chin down;
    ``scarf`` is the separate flap angle (both angles in degrees, scarf ±3).
    Gaze is screen-right/down; ``breath`` is signed expansion. Brow, shoulder,
    gaze and breath are in -1..1.
    """

    stage: str = "idle"
    sit: float = 0.0
    lid: float = 0.0
    brow: float = 0.0
    mouth: float = 0.0
    head: float = 0.0
    shoulder: float = 0.0
    scarf: float = 0.0
    gaze_x: float = 0.0
    gaze_y: float = 0.0
    breath: float = 0.0


_IDLE = RestPose()
_SETTLE_AT = .48
_ASLEEP_AT = 1.24
_LOOK_AT = .24
_RISE_AT = .59
_STOOD_AT = 1.10
_END_AT = 1.52
_BREATH_PERIOD = 2.85


def _ease(t: float, start: float, end: float) -> float:
    u = max(0.0, min(1.0, (t - start) / (end - start)))
    return u * u * (3.0 - 2.0 * u)


def _track(t: float, *keys: tuple[float, float]) -> float:
    """Ease between keys and hold their values outside the track."""
    left, before = keys[0]
    for right, after in keys[1:]:
        if t < right:
            return before + (after - before) * _ease(t, left, right)
        left, before = right, after
    return before


def _reached(now: float, anchor: float, offset: float) -> bool:
    # Compare deadlines in the caller's clock domain, so at + offset hits
    # the boundary even where (at + offset) - at would round down.
    return now > anchor and now >= anchor + offset


def _dozing(began: float, now: float) -> RestPose:
    t = now - began
    stage = (
        "asleep" if _reached(now, began, _ASLEEP_AT) else
        "settling" if _reached(now, began, _SETTLE_AT) else "drowsy"
    )
    # Reduce before multiplying: this pose can hold for arbitrarily long.
    phase = (now % _BREATH_PERIOD - began % _BREATH_PERIOD) / _BREATH_PERIOD
    return RestPose(
        stage,
        sit=_ease(t, _SETTLE_AT, 1.10),
        lid=_track(t, (.045, 0.), (.29, .64), (.46, .41), (1.14, 1.)),
        brow=_track(t, (.07, 0.), (.37, .19), (.75, -.20), (1.14, -.12)),
        mouth=_track(t, (.12, 0.), (.39, .56), (.80, .04), (1.14, .08)),
        head=_track(t, (.13, 0.), (.34, 3.05), (.46, 2.25), (1.04, 7.10), (1.20, 6.25)),
        shoulder=_track(t, (.21, 0.), (.46, -.12), (.96, .24), (1.20, .18)),
        scarf=_track(t, (.30, 0.), (.52, .55), (.63, .43), (1.17, 1.40), (1.37, .20)),
        breath=.46 * _ease(t, .28, 1.30) * sin(tau * phase),
    )


@dataclass(frozen=True)
class _Wake:
    at: float
    origin: RestPose
    gaze_x: float
    gaze_y: float


def _waking(wake: _Wake, now: float) -> RestPose:
    t = now - wake.at
    origin = wake.origin
    heft = .45 + .55 * origin.sit
    # The scarf starts after the flinch, then trails the rise with a damped
    # counter-swing. It is the only remaining motion once upright.
    scarf = _track(t, (.15, origin.scarf), (.28, -2.20 * heft), (.45, .76 * heft),
                   (.63, .18 * heft), (.78, .18 * heft), (1.04, -1.44 * heft),
                   (1.20, .66 * heft), (1.35, -.24 * heft), (_END_AT, 0.))
    if _reached(now, wake.at, _STOOD_AT):
        return RestPose("resting", scarf=scarf)
    stage = (
        "rising" if _reached(now, wake.at, _RISE_AT) else
        "recognizing" if _reached(now, wake.at, _LOOK_AT) else "startled"
    )
    look_head = .88 + .75 * wake.gaze_y
    gaze = _track(t, (.052, 0.), (_LOOK_AT, 1.), (.66, 1.), (1.03, 0.))
    return RestPose(
        stage,
        # Use the height at input, not a completed sit or the last frame.
        sit=origin.sit * (1.0 - _ease(t, _RISE_AT, _STOOD_AT)),
        lid=_track(t, (0., origin.lid), (.070, 0.), (.29, 0.), (.37, .13), (.47, 0.)),
        brow=_track(t, (0., origin.brow), (.070, .86), (.17, .77), (.41, .21),
                    (.58, .21), (.92, 0.)),
        mouth=_track(t, (.025, origin.mouth), (.124, .48), (.22, .32), (.43, .035), (.80, 0.)),
        head=_track(t, (.070, origin.head), (.18, -4.40), (.41, look_head),
                    (_RISE_AT, look_head), (.73, look_head + 1.40 * origin.sit), (_STOOD_AT, 0.)),
        shoulder=_track(t, (.074, origin.shoulder), (.19, .64), (.44, .15),
                        (_RISE_AT, .15), (.71, .15 + .16 * origin.sit), (1.02, 0.)),
        scarf=scarf,
        gaze_x=wake.gaze_x * gaze,
        gaze_y=wake.gaze_y * gaze,
        breath=_track(t, (.028, origin.breath), (.21, .22), (.43, 0.), (.84, .16 * origin.sit),
                      (_STOOD_AT, 0.)),
    )


def _gaze(value: float) -> float:
    return max(-1.0, min(1.0, value)) if isfinite(value) else 0.0


class SleepAct:
    """A latched sit with one interruptible wake, independent of frame rate.

    Supply absolute seconds from a single monotonic clock. A wake finishes
    when ``pose`` samples the end, not when an input happens to arrive late.
    """

    def __init__(self) -> None:
        self._began: float | None = None
        self._wake: _Wake | None = None

    @property
    def active(self) -> bool:
        return self._began is not None

    def begin(self, now: float) -> bool:
        """Enter drowsy once; an active sequence keeps its original timing."""
        if self.active or not isfinite(now):
            return False
        self._began = now
        return True

    def poke(self, now: float, gaze_x: float = 0., gaze_y: float = 0.) -> bool:
        """Consume touches while active; only the first valid one starts wake."""
        began = self._began
        if began is None:
            return False
        if self._wake is None and isfinite(now) and now >= began:
            self._wake = _Wake(now, _dozing(began, now), _gaze(gaze_x), _gaze(gaze_y))
        return True

    def cancel(self) -> None:
        """Drop the whole action and return to neutral without a wake."""
        self._began = None
        self._wake = None

    def pose(self, now: float) -> RestPose:
        began = self._began
        if began is None:
            return _IDLE
        wake = self._wake
        if not isfinite(now):
            now = began if wake is None else wake.at
        if wake is None or now < wake.at:
            return _dozing(began, max(now, began))
        if _reached(now, wake.at, _END_AT):
            self.cancel()
            return _IDLE
        return _waking(wake, now)
