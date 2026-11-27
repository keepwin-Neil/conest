"""Bake a transparent 2D texture mesh driven by a hierarchical pet skeleton."""

from collections.abc import Iterator, Mapping, Sequence
from dataclasses import dataclass
from math import ceil, cos, exp, floor, radians, sin, sqrt

from PIL import Image

type Point = tuple[float, float]
type Joint = tuple[str, str | None, float, float] | tuple[str, str | None, float, float, float]
type Matrix = tuple[float, float, float, float, float, float]
type MeshStrip = tuple[tuple[int, int, int, int], tuple[float, ...]]


@dataclass(frozen=True)
class LocalTransform:
    """An authored joint pose; translations are fractions of artwork height."""

    angle: float = 0
    sx: float = 1
    sy: float = 1
    dx: float = 0
    dy: float = 0


type Pose = Mapping[str, float | LocalTransform]


@dataclass(frozen=True)
class SkinRegion:
    """A material's normalized polygon and the bones allowed to deform it."""

    bones: tuple[str, ...]
    polygon: tuple[Point, ...]
    feather: float


@dataclass(frozen=True)
class _Bone:
    name: str
    parent: int | None
    bind: Point
    tip: Point
    radius: float


@dataclass(frozen=True)
class _Material:
    bones: tuple[int, ...]
    polygon: tuple[Point, ...]
    feather: float
    bounds: tuple[float, float, float, float]

    def strength(self, point: Point) -> float:
        x, y = point
        x0, y0, x1, y1 = self.bounds
        f = self.feather
        if not (x0 - f <= x <= x1 + f and y0 - f <= y <= y1 + f):
            return 0
        inside = False
        nearest = f * f
        for a, b in zip(self.polygon, (*self.polygon[1:], self.polygon[0])):
            ax, ay = a
            bx, by = b
            if (ay > y) != (by > y) and x < ax + (bx - ax) * (y - ay) / (by - ay):
                inside = not inside
            nearest = min(nearest, _segment_distance_squared(point, a, b))
        if inside:
            return 1
        t = 1 - sqrt(nearest) / f if f else 0
        return t * t * (3 - 2 * t)


def _radius(name: str) -> float:
    # Distances are normalized by art height so broad and slender designs can share a rig scale.
    if name == "head":
        return 0.20
    if name == "pelvis":
        return 0.15
    if name in {"spine", "neck"}:
        return 0.12
    return 0.075


def _segment_distance_squared(point: Point, start: Point, end: Point) -> float:
    dx, dy = end[0] - start[0], end[1] - start[1]
    px, py = point[0] - start[0], point[1] - start[1]
    length = dx * dx + dy * dy
    if length:
        progress = max(0.0, min(1.0, (px * dx + py * dy) / length))
        px -= dx * progress
        py -= dy * progress
    return px * px + py * py


class Rig:
    """Bind a texture to parent-before-child joints in normalized artwork coordinates.

    Each bone extends from a joint to its first child. A terminal joint binds to
    a circular area. A tuple may override the bone's influence radius as a
    fraction of image height. Local angles are clockwise degrees on screen.
    """

    def __init__(
        self, image: Image.Image, joints: Sequence[Joint], *,
        padding: int = 12, regions: Sequence[SkinRegion] = (),
    ) -> None:
        if not joints or padding < 0:
            raise ValueError("A rig requires joints and nonnegative padding")
        self.joints = tuple(joints)
        self.padding = padding
        width, height = image.size
        self._art_width, self._art_height = width, height
        self._texture = Image.new("RGBA", (width + 2 * padding, height + 2 * padding))
        self._texture.paste(image.convert("RGBA"), (padding, padding))
        index: dict[str, int] = {}
        points = [(padding + joint[2] * width, padding + joint[3] * height) for joint in joints]
        tips: dict[str, Point] = {}
        for joint, point in zip(joints, points):
            parent = joint[1]
            if parent is not None:
                tips.setdefault(parent, point)

        bones: list[_Bone] = []
        for joint, point in zip(joints, points):
            name, parent = joint[:2]
            if name in index or (parent is not None and parent not in index):
                raise ValueError("Rig joints must have unique names and follow their parents")
            radius = joint[4] if len(joint) == 5 else _radius(name)
            if radius <= 0:
                raise ValueError("Rig influence radius must be positive")
            bones.append(_Bone(
                name, index[parent] if parent is not None else None,
                point, tips.get(name, point), radius * height,
            ))
            index[name] = len(bones) - 1
        self._bones = tuple(bones)
        self._materials = tuple(
            _Material(tuple(index[name] for name in region.bones), polygon, region.feather * height,
                      (min(x for x, _ in polygon), min(y for _, y in polygon),
                       max(x for x, _ in polygon), max(y for _, y in polygon)))
            for region in regions
            for polygon in (tuple((padding + x * width, padding + y * height) for x, y in region.polygon),)
        )
        region_bones = {index for material in self._materials for index in material.bones}
        self._body_indices = tuple(index for index in range(len(bones)) if index not in region_bones)

        # A narrow transparent border travels with the art so filtered edge pixels stay intact.
        border = min(2, padding)
        grid_width, grid_height = width + 2 * border, height + 2 * border
        step = max(4, round(height / 22))
        offset = padding - border
        feature_bounds = [
            material.bounds for material in self._materials
            if any(self._bones[index].name.startswith(("eye_", "mouth", "smile_")) for index in material.bones)
        ]
        xs = self._axis(offset, grid_width, step, [(x0, x1) for x0, _, x1, _ in feature_bounds])
        ys = self._axis(offset, grid_height, step, [(y0, y1) for _, y0, _, y1 in feature_bounds])
        cols, rows = len(xs) - 1, len(ys) - 1
        self._vertices = tuple((x, y) for y in ys for x in xs)
        self._weights = tuple(self._bind(point) for point in self._vertices)
        triangles = []
        for row in range(rows):
            for col in range(cols):
                a = row * (cols + 1) + col
                b, c = a + 1, a + cols + 1
                d = c + 1
                # Alternate diagonals so texture strain is not biased toward one direction.
                if (row + col) % 2:
                    triangles.extend(((a, b, c), (b, d, c)))
                else:
                    triangles.extend(((a, b, d), (a, d, c)))
        self._triangles = tuple(triangles)

    @property
    def size(self) -> tuple[int, int]:
        return self._texture.size

    @staticmethod
    def _axis(start: int, length: int, step: int, details: Sequence[tuple[float, float]]) -> list[float]:
        count = ceil(length / step)
        points = {start + length * index / count for index in range(count + 1)}
        for lo, hi in details:
            points.update(lo + (hi - lo) * t / 4 for t in range(5))
        return sorted(points)

    def _bone_weights(self, point: Point, indices: tuple[int, ...], *, pelvis: bool = False) -> dict[int, float]:
        influences = [
            (index, exp(-4 * _segment_distance_squared(point, bone.bind, bone.tip) / bone.radius**2)
             + (0.025 if pelvis and index == 0 else 0))
            for index in indices for bone in (self._bones[index],)
        ]
        influences.sort(key=lambda pair: pair[1], reverse=True)
        influences = influences[:4]
        total = sum(weight for _, weight in influences)
        if not total:
            return {indices[0] if indices else 0: 1}
        return {index: weight / total for index, weight in influences if weight}

    def _bind(self, point: Point) -> tuple[tuple[int, float], ...]:
        weights = self._bone_weights(point, self._body_indices, pelvis=True)
        for material in self._materials:
            influence = material.strength(point)
            if influence:
                weights = {index: weight * (1 - influence) for index, weight in weights.items()}
                for index, weight in self._bone_weights(point, material.bones).items():
                    weights[index] = weights.get(index, 0) + weight * influence
        return tuple((index, weight) for index, weight in weights.items() if weight > 1e-6)

    def weights_at(self, x: float, y: float) -> dict[str, float]:
        """Return the material-constrained influences at a normalized position."""
        point = self.padding + x * self._art_width, self.padding + y * self._art_height
        return {self._bones[index].name: weight for index, weight in self._bind(point)}

    def _transforms(self, angles: Pose) -> tuple[list[Point], list[Matrix]]:
        posed: list[Point] = []
        matrices: list[Matrix] = []
        for bone in self._bones:
            x, y = bone.bind
            value = angles.get(bone.name, 0.0)
            pose = value if isinstance(value, LocalTransform) else LocalTransform(angle=value)
            angle = radians(pose.angle)
            c, s = cos(angle), sin(angle)
            a, b, d, e = c * pose.sx, -s * pose.sy, s * pose.sx, c * pose.sy
            bx = x + pose.dx * self._art_height
            by = y + pose.dy * self._art_height
            tx, ty = bx - a * x - b * y, by - d * x - e * y
            if bone.parent is not None:
                pa, pb, pd, pe, px, py = matrices[bone.parent]
                a, b, d, e = pa * a + pb * d, pa * b + pb * e, pd * a + pe * d, pd * b + pe * e
                tx, ty = pa * tx + pb * ty + px, pd * tx + pe * ty + py
                bx, by = pa * bx + pb * by + px, pd * bx + pe * by + py
            posed.append((bx, by))
            matrices.append((a, b, d, e, tx, ty))
        return posed, matrices

    def pose(self, angles: Pose) -> dict[str, Point]:
        """Return posed joint positions in the padded frame for drawing the skeleton."""
        joints, _ = self._transforms(angles)
        return {bone.name: point for bone, point in zip(self._bones, joints)}

    def render(self, angles: Pose) -> Image.Image:
        """Render the textured mesh in a fixed transparent frame."""
        if not any(angles.get(bone.name, 0.0) for bone in self._bones):
            return self._texture.copy()
        _, matrices = self._transforms(angles)
        posed = []
        for (x, y), weights in zip(self._vertices, self._weights):
            # Blend displacement so vertices with no moving influence stay
            # exactly at rest and remain outside the rasterized edit.
            px, py = x, y
            for index, weight in weights:
                a, b, d, e, tx, ty = matrices[index]
                px += weight * ((a - 1) * x + b * y + tx)
                py += weight * (d * x + (e - 1) * y + ty)
            posed.append((px, py))

        mesh = []
        affected = []
        for indices in self._triangles:
            source = tuple(self._vertices[index] for index in indices)
            target = tuple(posed[index] for index in indices)
            mesh.extend(_strips(source, target, self.size))
            if source != target:
                affected.extend((*source, *target))
        if not affected:
            return self._texture.copy()

        # Render a continuous mesh inside the edit, but retain untouched
        # translucent outlines byte-for-byte outside the affected triangles.
        width, height = self.size
        bounds = (
            max(0, floor(min(x for x, _ in affected)) - 1), max(0, floor(min(y for _, y in affected)) - 1),
            min(width, ceil(max(x for x, _ in affected)) + 1), min(height, ceil(max(y for _, y in affected)) + 1),
        )
        warped = self._texture.transform(self.size, Image.Transform.MESH, mesh, Image.Resampling.BILINEAR)
        frame = self._texture.copy()
        frame.paste(warped.crop(bounds), bounds[:2])
        return frame


def _strips(source: Sequence[Point], target: Sequence[Point], size: tuple[int, int]) -> Iterator[MeshStrip]:
    """Scan-convert a triangle to Pillow's inverse-mapped rectangular mesh strips."""
    (ax, ay), (bx, by), (cx, cy) = target
    (sx, sy), (tx, ty), (ux, uy) = source
    dx1, dy1, dx2, dy2 = bx - ax, by - ay, cx - ax, cy - ay
    determinant = dx1 * dy2 - dx2 * dy1
    if abs(determinant) < 1e-6:
        return

    # Inverse affine transform from posed to bind coordinates.
    m11 = ((tx - sx) * dy2 - (ux - sx) * dy1) / determinant
    m12 = ((ux - sx) * dx1 - (tx - sx) * dx2) / determinant
    m21 = ((ty - sy) * dy2 - (uy - sy) * dy1) / determinant
    m22 = ((uy - sy) * dx1 - (ty - sy) * dx2) / determinant
    ox, oy = sx - ax * m11 - ay * m12, sy - ax * m21 - ay * m22

    edges = []
    for (x0, y0), (x1, y1) in zip(target, (target[1], target[2], target[0])):
        if y0 != y1:
            slope = (x1 - x0) / (y1 - y0)
            edges.append((min(y0, y1), max(y0, y1), x0 - y0 * slope, slope))

    width, height = size
    first = max(0, ceil(min(ay, by, cy) - 0.5))
    last = min(height, ceil(max(ay, by, cy) - 0.5))
    for row in range(first, last):
        y = row + 0.5
        edges_x = [offset + y * slope for low, high, offset, slope in edges if low <= y < high]
        if len(edges_x) != 2:
            continue
        left = max(0, ceil(min(edges_x) - 0.5))
        right = min(width, ceil(max(edges_x) - 0.5))
        if left >= right:
            continue
        slx, sly = left * m11 + row * m12 + ox, left * m21 + row * m22 + oy
        srx, sry = right * m11 + row * m12 + ox, right * m21 + row * m22 + oy
        yield (left, row, right, row + 1), (
            slx, sly, slx + m12, sly + m22, srx + m12, sry + m22, srx, sry,
        )
