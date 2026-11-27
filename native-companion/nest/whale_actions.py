"""Procedural poses for the front-facing blue whale rig (positive y is down)."""
from __future__ import annotations

from collections.abc import Mapping
from dataclasses import dataclass
from math import atan2, cos, degrees, hypot, isfinite, pi, radians, sin, tau
from typing import NamedTuple

from .rig.core import LocalTransform, SkinRegion
from .rig.data import PET_RIGS

Pose = dict[str, float | LocalTransform]
Point = tuple[float, float]

DURATIONS: dict[str, float] = {
    "wave": 1.56, "nod": .92, "hop": .94, "doze": 2.10, "startle": .72, "look": 1.18,
}

# Trace the lower boot in the native alpha crop (art-right is wearer-right's
# opposite). The otherwise unweighted sole and its thin clear border must move
# with the shoe, not with the pelvis. The feather blends into the fur cuffs.
_BOOT_R = ((.338, .895), (.469, .895), (.497, .911), (.500, 1.035), (.296, 1.035), (.312, .925))
WHALE_FOOT_REGIONS: tuple[SkinRegion, ...] = (
    SkinRegion(("foot_r",), _BOOT_R, .022),
    SkinRegion(("foot_l",), tuple((1 - x, y) for x, y in _BOOT_R), .022),
)

_STANCE = .58  # overlap around both heel strikes; never two feet in the air
_TRANSFER = (_STANCE - .5) / 2
# Rig joints have x in fractions of width and y in fractions of height; local
# translations use height for both. The native alpha crop is 73×110 on screen.
_ASPECT = 73 / 110
_BIND = {name: (x * _ASPECT, y) for name, _, x, y, _ in PET_RIGS["blue-whale-pet.png"]}


@dataclass(frozen=True)
class FootState:
    """Wearer left/right; advance is fore (+1) to aft (-1) during contact.

    Lift is 0..1. Positive weight_shift loads the wearer's left foot (art x+).
    Roll is in screen degrees for a step towards art x+, before facing is applied.
    """

    left_contact: bool
    right_contact: bool
    left_lift: float
    right_lift: float
    left_advance: float
    right_advance: float
    left_roll: float
    right_roll: float
    weight_shift: float

    @property
    def support(self) -> str:
        if self.left_contact and self.right_contact:
            return "both"
        return "l" if self.left_contact else "r"


class _Step(NamedTuple):
    contact: bool
    lift: float
    advance: float
    roll: float


def _clamp(value: float) -> float:
    return min(1.0, max(0.0, value))


def _ease(value: float) -> float:
    t = _clamp(value)
    return t * t * (3 - 2 * t)


def _step(phase: float) -> _Step:
    p = phase % 1.0
    if p < _STANCE:
        u = p / _STANCE
        # Nearly linear backwards on the ground, with a heel-to-toe rock.
        advance = 1 - 2 * (.80 * u + .20 * _ease(u))
        roll = -5 * (1 - _ease(u / .24)) + 10 * _ease((u - .66) / .34)
        return _Step(True, 0.0, advance, roll)
    u = (p - _STANCE) / (1 - _STANCE)
    lift = sin(pi * u) ** 1.28
    roll = 10 - 15 * _ease(u) - 14 * lift
    return _Step(False, lift, -1 + 2 * _ease(u), roll)


def _weight(phase: float) -> float:
    return sin(tau * (phase - _TRANSFER))


def foot_state(phase: float) -> FootState:
    """Return support, swing and weight transfer for a phase in full cycles."""
    p = phase % 1.0
    left, right = _step(p), _step(p + .5)
    return FootState(
        left.contact, right.contact, left.lift, right.lift,
        left.advance, right.advance, left.roll, right.roll, _weight(p),
    )


def _offset(
    pose: Pose, key: str, angle: float = 0.0, *,
    dx: float = 0.0, dy: float = 0.0, sx: float = 1.0, sy: float = 1.0,
) -> None:
    if not (angle or dx or dy or sx != 1 or sy != 1):
        return
    before = pose.get(key, 0.0)
    if not isinstance(before, LocalTransform):
        if not (dx or dy or sx != 1 or sy != 1):
            pose[key] = before + angle
            return
        before = LocalTransform(angle=before)
    pose[key] = LocalTransform(
        before.angle + angle, before.sx * sx, before.sy * sy,
        before.dx + dx, before.dy + dy,
    )


def _delta(a: Point, b: Point) -> Point:
    return b[0] - a[0], b[1] - a[1]


def _aim(segment: Point, start: Point, end: Point) -> tuple[float, float, float]:
    """Aim one bind segment between translated ends; solve the local offset."""
    x, y = segment
    dx, dy = _delta(start, end)
    tx, ty = x + dx, y + dy
    angle = degrees(atan2(x * ty - y * tx, x * tx + y * ty))
    foreshortening = hypot(tx, ty) / hypot(x, y) - 1
    return angle, x * foreshortening, y * foreshortening


def _leg(
    pose: Pose, side: str, knee: Point, shoe: Point, roll: float, hip: Point = (0.0, 0.0),
) -> None:
    """Place landmarks in pelvis space without scaling the shoe's texture."""
    thigh, shin, foot = (f"{bone}_{side}" for bone in ("thigh", "shin", "foot"))
    a, kx, ky = _aim(_delta(_BIND[thigh], _BIND[shin]), hip, knee)
    b, fx, fy = _aim(_delta(_BIND[shin], _BIND[foot]), knee, shoe)
    _offset(pose, thigh, a, dx=hip[0], dy=hip[1])
    _offset(pose, shin, b - a, dx=kx, dy=ky)
    _offset(pose, foot, roll - b, dx=fx, dy=fy)


def _follow(
    pose: Pose, head: float, delayed: float, tip: float, scarf: float, amount: float,
) -> None:
    # The hood already inherits the head turn. Counter part of that immediate
    # motion, then restore it from a later sample. The scarf hangs from the coat.
    _offset(pose, "hood_top", amount * (.78 * delayed - .64 * head))
    _offset(pose, "hood_tip", amount * .85 * (tip - delayed))
    _offset(pose, "hood_fin_l", amount * .32 * (delayed - head))
    _offset(pose, "hood_fin_r", amount * .32 * (delayed - head))
    _offset(pose, "cloth_front", amount * .72 * scarf)
    _offset(pose, "cloth_front_tip", amount * (.81 * tip - .32 * scarf))


def walk_pose(
    pose_dict: Mapping[str, float | LocalTransform], phase: float, amount: float, facing: int = 1,
) -> Pose:
    """Overlay a full gait cycle (1.0 = two steps); facing is in art space.

    The host may mirror the entire completed frame instead. Weight is clamped
    to 0..1. No canvas movement or recropping is performed here.
    """
    out = dict(pose_dict)
    amount = _clamp(amount)
    if not amount or not isfinite(phase):
        return out
    p = phase % 1.0
    direction = -1 if facing < 0 else 1
    step = foot_state(p)
    weight = step.weight_shift
    bounce = cos(2 * tau * (p - _TRANSFER))
    root_x, root_y = .024 * weight * amount, .013 * bounce * amount
    _offset(out, "pelvis", dx=root_x, dy=root_y)

    # Both shoes roll along the same baseline. Limit inward crossover because
    # the original front view is a single textured mesh, not independent layers.
    left_x = amount * (.008 + direction * .048 * step.left_advance)
    right_x = amount * (-.008 + direction * .048 * step.right_advance)
    bind_gap = _BIND["foot_l"][0] - _BIND["foot_r"][0]
    spread = max(0.0, .096 - (bind_gap + left_x - right_x)) / 2
    for side, lift, advance, roll, shoe_x in (
        ("l", step.left_lift, step.left_advance, step.left_roll, left_x + spread),
        ("r", step.right_lift, step.right_advance, step.right_roll, right_x - spread),
    ):
        roll *= direction * amount
        up = lift * amount
        shoe_y = -.091 * up - .034 * abs(sin(radians(roll)))
        _leg(
            out, side,
            (.50 * (shoe_x - root_x) + direction * .035 * up, -.044 * up - .51 * root_y),
            (shoe_x - root_x, shoe_y - root_y), roll, hip=(0, -.010 * up),
        )
        # Clockwise bending moves a downward arm towards art x-, opposite the
        # same-side leg's forward travel; most of the counter-swing is at the cuff.
        counter = direction * advance * amount
        outward = 1 if side == "r" else -1
        _offset(out, f"arm_{side}", 11 * counter + 3.0 * outward * amount)
        _offset(out, f"forearm_{side}", 8.0 * counter)
        _offset(out, f"hand_{side}", 6.0 * counter)
        _offset(out, f"cloth_{side}_tip", -2.7 * counter)

    def head_drive(when: float) -> float:
        return -2.8 * _weight(when) + 2.3 * direction * cos(tau * when)

    _offset(out, "spine", -3.8 * weight * amount)
    _offset(out, "neck", -1.7 * weight * amount)
    _offset(out, "head", (head_drive(p) + 5.5 * weight) * amount, dx=-.009 * weight * amount)
    _follow(out, head_drive(p), head_drive(p - .11), head_drive(p - .22), head_drive(p - .17), amount)
    return out


# Seconds; the last channel is the head impulse (degrees) used by the delayed
# accessories. The final key allows the hat and scarf to settle before the end.
_TRACKS = {
    # Arm elevation, wrist flick, head impulse.
    "wave": (
        (0., 0., 0., 0.), (.08, -.06, .0, .85), (.33, .98, -.78, -4.3),
        (.47, 1., .93, -5.), (.61, 1., -.88, -4.7), (.75, .98, 1., -4.3),
        (.89, .94, -.80, -3.8), (1.03, .75, .35, -3.1), (1.38, 0., 0., 0.),
    ),
    # Chin drop, eyelid squash, head impulse.
    "nod": (
        (0., 0., 0., 0.), (.09, -.18, .03, -1.3), (.27, 1., .39, 7.2),
        (.34, .96, .24, 6.9), (.48, -.31, .0, -2.2), (.63, .16, .07, 1.1), (.74, 0., 0., 0.),
    ),
    # Load, airborne rise, head impulse.
    "hop": (
        (0., 0., 0., 0.), (.19, 1., 0., 5.0), (.30, .05, .22, -2.1),
        (.42, 0., 1., -6.1), (.54, 0., .25, -1.2), (.64, .56, 0., 3.1),
        (.76, 0., 0., 0.),
    ),
    # Forward slump, eyes closing, head impulse.
    "doze": (
        (0., 0., 0., 0.), (.27, .21, .35, 1.5), (.63, .71, .91, 5.1),
        (.91, 1., 1., 7.2), (1.19, .86, 1., 6.2), (1.46, .90, 1., 6.5),
        (1.61, .80, .91, 5.8), (1.92, 0., 0., 0.),
    ),
    # Flinch, eyes opening, head impulse.
    "startle": (
        (0., 0., 0., 0.), (.024, -.16, .0, 1.3), (.102, 1., 1., -11.4),
        (.17, .81, .95, -9.2), (.28, .17, .44, -1.9), (.36, -.12, .13, 1.4),
        (.54, 0., 0., 0.),
    ),
    # Neck reach, eye lead, head impulse.
    "look": (
        (0., 0., 0., 0.), (.105, .10, .80, 1.2), (.30, 1., 1., 11.6),
        (.57, .93, .85, 10.8), (.71, .72, .33, 8.4), (.99, 0., 0., 0.),
    ),
}


def _sample(name: str, t: float) -> tuple[float, float, float]:
    keys = _TRACKS[name]
    for (a, p, q, r), (b, u, v, w) in zip(keys, keys[1:]):
        if t <= b:
            mix = _ease((t - a) / (b - a))
            return p + (u - p) * mix, q + (v - q) * mix, r + (w - r) * mix
    return 0., 0., 0.


def _eyes(pose: Pose, sy: float, *, dx: float = 0.0, wake: float = 0.0) -> None:
    for key in ("eye_l", "eye_r"):
        if wake > 0:
            before = pose.get(key, 0.)
            if not isinstance(before, LocalTransform):
                before = LocalTransform(angle=before)
            # A click visibly opens even an eye that was closed on input.
            opened = before.sy + (1.31 - before.sy) * wake
            pose[key] = LocalTransform(before.angle, before.sx, opened, before.dx + dx, before.dy)
        else:
            _offset(pose, key, dx=dx, sy=sy)


def cue_pose(
    pose_dict: Mapping[str, float | LocalTransform], name: str, t_seconds: float, amount: float = 1.0,
) -> Pose:
    """Overlay a one-shot native-whale cue on a copy of the baseline pose."""
    out = dict(pose_dict)
    amount = _clamp(amount)
    t = t_seconds
    if not amount or not 0 < t < DURATIONS.get(name, 0.0):
        return out
    primary, detail, head = _sample(name, t)
    p, q = primary * amount, detail * amount
    _follow(
        out, head, _sample(name, t - .069)[2], _sample(name, t - .165)[2],
        _sample(name, t - .113)[2], amount,
    )
    if name == "wave":
        _offset(out, "spine", -2.2 * p)
        _offset(out, "arm_r", 17 * p, dx=-.009 * p, dy=-.013 * p)
        _offset(out, "forearm_r", 42 * p + 11 * q)
        _offset(out, "hand_r", -10 * p + 17 * q)
        _offset(out, "hand_tip_r", 9 * q)
        _offset(out, "arm_l", 4.5 * p)
        _offset(out, "cloth_r_tip", 2.8 * p)
        _offset(out, "head", head * amount + 2.2 * p, dx=.009 * p)
        _offset(out, "mouth", sx=1 + .14 * max(0., p))
    elif name == "nod":
        _offset(out, "neck", 1.8 * p)
        _offset(out, "head", 5.4 * p, dy=.056 * p, sy=1 - .096 * max(0., p))
        _eyes(out, 1 - q)
    elif name == "hop":
        root_y = .065 * p - .086 * q
        _offset(out, "pelvis", dy=root_y)
        _offset(out, "spine", sy=1 - .052 * p + .037 * q)
        for side, outward in (("l", -1), ("r", 1)):
            _leg(out, side, (-outward * .024 * p, -.53 * (.065 * p) - .014 * q),
                 (-outward * .013 * p, -.065 * p - .015 * q), outward * 6 * q)
            _offset(out, f"arm_{side}", outward * (-7 * p + 21 * q))
            _offset(out, f"forearm_{side}", outward * (8 * p + 11 * q))
        _offset(out, "head", head * amount, dy=.013 * p - .018 * q)
        _eyes(out, 1 - .38 * p)
    elif name == "doze":
        _offset(out, "spine", 1.35 * p, dy=.032 * p, sy=1 - .034 * p)
        _offset(out, "neck", 2.25 * p, dy=.009 * p)
        _offset(out, "head", 3.60 * p, sy=1 - .021 * p)
        _offset(out, "arm_r", -5 * p)
        _offset(out, "arm_l", 6 * p)
        _eyes(out, 1 - .93 * q)
        _offset(out, "mouth", sy=1 + .28 * q, sx=1 - .15 * q)
    elif name == "startle":
        _offset(out, "neck", -3.8 * p)
        _offset(out, "head", -7.6 * p, dy=-.062 * p, sy=1 + .035 * p)
        _offset(out, "spine", dy=-.011 * p)
        for side, outward in (("l", -1), ("r", 1)):
            _offset(out, f"arm_{side}", outward * 23 * p)
            _offset(out, f"forearm_{side}", outward * 14 * p)
            _offset(out, f"hand_{side}", outward * 8 * p)
        _eyes(out, 1., wake=q)
        _offset(out, "mouth", sy=1 + .61 * q, sx=1 + .12 * q)
    elif name == "look":
        _offset(out, "neck", 4.8 * p)
        _offset(out, "head", 6.8 * p, dx=.033 * p, dy=-.004 * p)
        _eyes(out, 1 - .07 * q, dx=.010 * q)
    return out
