"""Keyframed local joint motion for the desktop pets."""

from dataclasses import dataclass
from functools import cache
from math import cos, hypot, sin, tau
from pathlib import Path

from .core import LocalTransform
from .data import GREETING_SIDE, PET_RIGS


@dataclass(frozen=True)
class MotionClip:
    frame_count: int
    frame_ms: int
    loop: bool = False


MOTION_CLIPS = {
    "idle": MotionClip(24, 110, loop=True),
    "reply": MotionClip(33, 45),
    "wave": MotionClip(46, 45),
    "expression": MotionClip(33, 45),
}

_DRIVE_FRAMES = {"idle": 18, "reply": 15, "wave": 28}
_HAIR_STEP_MS = 5


@dataclass
class _HairSpring:
    joint: str
    frequency: float
    damping: float
    attachment: float
    angle: float = 0
    velocity: float = 0

    def advance(self, parent_angle: float) -> None:
        dt = _HAIR_STEP_MS / 1000
        # The parent's spring competes with gravity toward the rest direction.
        # Damping is against world motion, so a sudden head turn doesn't drag
        # every point of a lock through the same angle.
        equilibrium = self.attachment * parent_angle
        restoring = self.frequency**2 * (equilibrium - self.angle)
        acceleration = restoring - 2 * self.damping * self.frequency * self.velocity
        self.velocity += acceleration * dt
        self.angle += self.velocity * dt


# Sleeves, the book, and the skirt grip constrain the range for each costume.
_GREETINGS = {
    "blue-whale-pet.png": (18, 26, 13),
    "deepseek-standard-pet.png": (5, 13, 9),
    "gpt-standard-pet.png": (8, 19, 11),
    "claude-standard-pet.png": (10, 23, 14),
    "starcat-standard-pet.png": (10, 22, 13),
}

_REPLY_KEYS = (
    (0.00, (0.00, 0.00, 0.00)),
    (0.14, (-0.18, -0.12, 0.00)),
    (0.42, (1.00, 1.00, -0.35)),
    (0.62, (0.80, 0.70, 0.55)),
    (0.86, (0.05, -0.12, 0.28)),
    (1.00, (0.00, 0.00, 0.00)),
)

_WAVE_KEYS = (
    (0.00, (0.00, 0.00, 0.00, 0.00)),
    (0.13, (-0.14, -0.07, 0.00, 0.18)),
    (0.31, (0.76, 0.91, 0.48, -0.60)),
    (0.43, (1.00, 1.00, -0.82, -0.82)),
    (0.55, (0.89, 0.95, 1.00, -0.85)),
    (0.66, (0.85, 0.92, -0.69, -0.60)),
    (0.78, (0.62, 0.73, 0.33, -0.31)),
    (1.00, (0.00, 0.00, 0.00, 0.00)),
)

_EXPRESSION_KEYS = (
    (0.00, (0.00, 0.00)),
    (0.20, (0.00, 0.82)),
    (0.38, (0.00, 1.00)),
    (0.48, (1.00, 1.00)),
    (0.57, (0.97, 1.00)),
    (0.70, (0.00, 0.87)),
    (1.00, (0.00, 0.00)),
)


def _interpolate(progress: float, keys: tuple[tuple[float, tuple[float, ...]], ...]) -> tuple[float, ...]:
    for (begin, first), (end, second) in zip(keys, keys[1:]):
        if progress <= end:
            mix = (progress - begin) / (end - begin)
            eased = mix * mix * (3 - 2 * mix)
            return tuple(start + (finish - start) * eased for start, finish in zip(first, second))
    return keys[-1][1]


def _expression(blink: float, smile: float) -> dict[str, LocalTransform]:
    return {
        "eye_l": LocalTransform(sy=1 - .83 * blink),
        "eye_r": LocalTransform(sy=1 - .86 * blink),
        "mouth": LocalTransform(sx=1 + .20 * smile, sy=1 + .12 * smile),
        "smile_l": LocalTransform(dx=.002 * smile, dy=-.004 * smile),
        "smile_r": LocalTransform(dx=-.002 * smile, dy=-.004 * smile),
    }


def _authored_pose(filename: str, clip: str, progress: float) -> dict[str, float | LocalTransform]:
    if clip == "idle":
        phase = tau * progress
        # Bring the base animation to rest before the loop seam.
        sway = sin(phase) * (1 - cos(phase)) / 2
        follow = sway * 0.65 + sin(phase * 2) * 0.35
        blink = max(0, 1 - abs(progress * _DRIVE_FRAMES["idle"] - 14) / 2)
        return {
            "neck": sway * .55,
            "head": sway * 1.50,
            "hood_top": sway * 3.0,
            "hood_tip": follow * 2.0,
            "cloth_l": sway * .85,
            "cloth_l_tip": follow * 1.4,
            "cloth_r": -sway * .80,
            "cloth_r_tip": -follow * 1.4,
            "cloth_front": -sway * 1.1,
            "cloth_front_tip": follow * 1.3,
            "tail": sway * 5.5,
            "tail_mid": follow * 3.8,
            "tail_tip": follow * 2.5,
            **_expression(blink, 0),
        }

    if clip == "expression":
        return _expression(*_interpolate(progress, _EXPRESSION_KEYS))
    side = GREETING_SIDE[filename]
    # Positive screen rotation raises the wearer's right arm on the viewer's left.
    direction = 1.0 if side == "r" else -1.0
    if clip == "reply":
        neck, head, follow = _interpolate(progress, _REPLY_KEYS)
        return {
            "neck": direction * neck * 2.1,
            "head": direction * head * 5.2,
            "hood_top": direction * follow * 4.0,
            "hood_tip": direction * follow * 3.0,
            "cloth_front_tip": direction * follow * 2.0,
            "tail_mid": direction * follow * 3.0,
            **_expression(max(0, head * .30), max(0, head * .72)),
        }

    shoulder, elbow, wrist, head = _interpolate(progress, _WAVE_KEYS)
    shoulder_peak, elbow_peak, wrist_peak = _GREETINGS[filename]
    return {
        f"arm_{side}": direction * shoulder_peak * shoulder,
        f"forearm_{side}": direction * elbow_peak * elbow,
        f"hand_{side}": direction * wrist_peak * wrist,
        "head": direction * head * 2.3,
        "hood_tip": direction * head * 2.0,
        f"cloth_{side}": direction * shoulder * 2.2,
        f"cloth_{side}_tip": direction * wrist * 2.8,
        "cloth_front": direction * wrist * 1.4,
        "tail_tip": -direction * head * 2.3,
    }


def _hair_chains(filename: str) -> tuple[tuple[_HairSpring, ...], ...]:
    points = {name: (x, y) for name, _, x, y, _ in PET_RIGS[filename]}
    chains = []
    for root in ("fringe", "hair_l", "hair_r"):
        names = (root, f"{root}_mid", f"{root}_tip")
        a, b = points[names[0]], points[names[-1]]
        length = hypot(b[0] - a[0], b[1] - a[1])
        # Short bangs are stiffer. Longer strands and tips trail for longer.
        stiffness = min(1.4, max(.85, (.37 / length)**.5))
        chains.append(tuple(
            _HairSpring(name, frequency * stiffness, damping, attachment)
            for name, frequency, damping, attachment in zip(names, (30, 23, 19), (.70, .62, .52), (.96, .92, .90))
        ))
    return tuple(chains)


@cache
def _hair_frames(filename: str, clip: str) -> tuple[dict[str, float | LocalTransform], ...]:
    motion = MOTION_CLIPS[clip]
    chains = _hair_chains(filename)
    steps = motion.frame_ms // _HAIR_STEP_MS
    frames: list[dict[str, float | LocalTransform]] = [{}]
    for frame in range(1, motion.frame_count):
        for step in range(1, steps + 1):
            progress = ((frame - 1) + step / steps) / _DRIVE_FRAMES[clip]
            pose = _authored_pose(filename, clip, progress) if progress < 1 else {}
            head = float(pose.get("neck", 0)) + float(pose.get("head", 0))
            for chain in chains:
                parent_angle = head
                for spring in chain:
                    spring.advance(parent_angle)
                    parent_angle = spring.angle
        for chain in chains:
            parent_angle = head
            for spring in chain:
                local = spring.angle - parent_angle
                if abs(local) > .02:
                    pose[spring.joint] = local
                parent_angle = spring.angle
        frames.append(pose)
    return tuple(frames)


def frame_angles(appearance: str, clip: str, frame_index: int) -> dict[str, float | LocalTransform]:
    """Return a sampled pose with independently simulated hair chains."""
    motion = MOTION_CLIPS[clip]
    if not 0 <= frame_index < motion.frame_count:
        raise IndexError(frame_index)
    if frame_index == 0 or (not motion.loop and frame_index == motion.frame_count - 1):
        return {}
    filename = f"{Path(appearance).stem}.png"
    if clip == "expression":
        return _authored_pose(filename, clip, frame_index / (motion.frame_count - 1))
    return _hair_frames(filename, clip)[frame_index].copy()
