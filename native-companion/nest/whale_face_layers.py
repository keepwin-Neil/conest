"""Small pre-scaled Pillow layers for the blue whale's original face.

Apply to a freshly drawn RGBA base frame, before any whole-body transform.
``origin`` is where the original top left lands on that frame, not the face
corner. Gaze accepts a common float or a (screen-left, screen-right) pair.
"""
from __future__ import annotations

import json
import math
from functools import lru_cache
from pathlib import Path

from PIL import Image, ImageChops

_Gaze = float | tuple[float, float]
_LEVELS = 96
_Subpixel = 16


def _unit(value: float, *, signed: bool = False) -> float:
    value = float(value)
    if math.isnan(value):
        return 0.
    return min(1., max(-1. if signed else 0., value))


def _smooth(value: float) -> float:
    t = min(1., max(0., value))
    return t*t*(3-2*t)


def _eyes(value: _Gaze) -> tuple[float, float]:
    if isinstance(value, (tuple, list)):
        a, b = value
        return _unit(a, signed=True), _unit(b, signed=True)
    a = _unit(value, signed=True)
    return a, a


def _over(canvas: Image.Image, image: Image.Image, xy: tuple[int, int]) -> None:
    """Composite with Pillow's in-place RGBA support and clip off-canvas ROI."""
    x, y = xy
    left, top = max(x, 0), max(y, 0)
    right, bottom = min(x + image.width, canvas.width), min(y + image.height, canvas.height)
    if left < right and top < bottom:
        canvas.alpha_composite(image, dest=(left, top), source=(left - x, top - y, right - x, bottom - y))


def _blend(a: Image.Image, b: Image.Image, amount: float) -> Image.Image:
    if amount <= 0:
        return a
    if amount >= 1:
        return b
    # Straight-alpha blending would darken the transparent contour.
    return Image.blend(a.convert('RGBa'), b.convert('RGBa'), amount).convert('RGBA')


def _attenuate(patch: Image.Image, amount: float) -> Image.Image:
    # Callers may composite into the result; the preloaded plate is read-only.
    out = patch.copy()
    if amount < 1:
        out.putalpha(patch.getchannel('A').point([round(n*amount) for n in range(256)]))
    return out


def _masked(patch: Image.Image, mask: Image.Image) -> Image.Image:
    out = patch.copy()
    out.putalpha(ImageChops.multiply(out.getchannel('A'), mask))
    return out


class _Region:
    """Only used during construction to resample all component PNGs together."""

    def __init__(self, box, folder, layers, scale, origin):
        sx, sy, ex, ey = box
        ox, oy = origin
        fx, fy = ox+scale*sx, oy+scale*sy
        self.xy = (math.floor(fx), math.floor(fy))
        self.size = (max(1, math.ceil(ox+scale*ex)-self.xy[0]),
                     max(1, math.ceil(oy+scale*ey)-self.xy[1]))
        self.folder, self.layers = folder, layers
        # Let LANCZOS sample the actual registered subpixel bounds instead of
        # rounding each asset's top left and inconsistently scaling its edges.
        self.pad = min(96, math.ceil(1/scale) + 3) if scale > .01 else 6
        self.src_xy = (sx-self.pad, sy-self.pad)
        self.src_size = (ex-sx+2*self.pad, ey-sy+2*self.pad)
        x = (self.xy[0]-fx)/scale+self.pad
        y = (self.xy[1]-fy)/scale+self.pad
        self.bounds = (x, y, x+self.size[0]/scale, y+self.size[1]/scale)
        self.scale = scale

    def load(self, key: str) -> Image.Image:
        item = self.layers[key]
        x, y = item['source_offset']
        padded = Image.new('RGBA', self.src_size)
        with Image.open(self.folder/item['file']) as opened:
            padded.paste(opened.convert('RGBA'), (x-self.src_xy[0], y-self.src_xy[1]))
        a, b, c, d = self.bounds
        if 0 <= a < c <= padded.width and 0 <= b < d <= padded.height:
            return padded.resize(self.size, Image.Resampling.LANCZOS, box=self.bounds)
        # At exceptionally tiny scales a 1px subpixel ROI can cover hundreds
        # of source pixels. Sample its actual intersection without giant pads.
        footprint = (max(0, a), max(0, b), min(padded.width, c), min(padded.height, d))
        xx, yy, xr, yb = footprint
        if xx >= xr or yy >= yb:
            return Image.new('RGBA', self.size)
        if self.size == (1, 1):
            pixel = padded.resize((1, 1), Image.Resampling.BOX, box=footprint).getpixel((0, 0))
            coverage = (xr-xx)*(yb-yy)*self.scale*self.scale
            return Image.new('RGBA', (1, 1), (*pixel[:3], round(pixel[3]*coverage)))
        return padded.transform(self.size, Image.Transform.AFFINE,
                                (1/self.scale, 0, a, 0, 1/self.scale, b), Image.Resampling.BILINEAR)


class _Eye:
    def __init__(self, side, spec, folder, layers, scale, origin):
        region = _Region(spec['box'], folder, layers, scale, origin)
        self.xy, self.size = region.xy, region.size
        self.scale = scale
        self.travel = tuple(n*scale for n in spec['travel'])
        self.iris = region.load(side+'_iris')
        self.iris.putalpha(region.load(side+'_iris_mask').getchannel('A'))
        self.white = region.load(side+'_white')
        self.lashes = region.load(side+'_lashes')
        self.lower = region.load(side+'_lower_lid')
        self.clear = ImageChops.invert(region.load(side+'_foreground_holdout').getchannel('A'))
        self.aperture = region.load(side+'_aperture').getchannel('A')
        self.white.putalpha(self.aperture)
        self.white_rgb = self.white.convert('RGB')
        self.skin = region.load(side+'_skin')
        self.shut = self.skin.copy()
        self.shut.alpha_composite(_masked(region.load(side+'_closed'), self.clear))
        self._closed_lid = _masked(region.load(side+'_closed'), self.clear)
        self._render = lru_cache(maxsize=40)(self._make_patch)
        self._shift = lru_cache(maxsize=32)(self._shift_iris)
        self._movement = lru_cache(maxsize=16)(self._deform_open)
        fold_x = [origin[0]+scale*u-self.xy[0] for u, _ in spec['fold']]
        fold_y = [origin[1]+scale*v-self.xy[1] for _, v in spec['fold']]
        # Pre-evaluate a smooth crease along short vertical mesh strips. The
        # iris stays in place while the lid moves over it, rather than fading.
        step = max(3, round(6*scale))
        xs = tuple(range(0, self.size[0], step)) + (self.size[0],)
        pivots = []
        for x in xs:
            x_sample = min(max(x, fold_x[0]), fold_x[2])
            q = 0.
            for i, p in enumerate(fold_x):
                j, k = (i+1)%3, (i+2)%3
                q += fold_y[i]*(x_sample-fold_x[j])*(x_sample-fold_x[k])/((p-fold_x[j])*(p-fold_x[k]))
            pivots.append(q)
        self.strips = tuple(zip(xs[:-1], xs[1:], pivots[:-1], pivots[1:]))

    def _shift_iris(self, qx: int, qy: int) -> Image.Image:
        if qx == qy == 0:
            return self.iris
        return self.iris.transform(self.size, Image.Transform.AFFINE,
                                   (1, 0, -qx/_Subpixel, 0, 1, -qy/_Subpixel),
                                   Image.Resampling.BILINEAR)

    def _deform_open(self, level: int):
        b = level/_LEVELS
        ratio = 1 - .93*b
        h = self.size[1]
        mesh = []
        for left, right, pl, pr in self.strips:
            tl, tr = pl*(1-1/ratio), pr*(1-1/ratio)
            span_y = h/ratio
            mesh.append(((left, 0, right, h),
                         (left, tl, left, tl+span_y, right, tr+span_y, right, tr)))

        def warp(im):
            return im.transform(self.size, Image.Transform.MESH, mesh, Image.Resampling.BILINEAR)

        whites = warp(self.white)
        return (whites.convert('RGB'), whites.getchannel('A'), warp(self.lashes), warp(self.lower))

    @staticmethod
    def _surface(white_rgb, aperture, iris):
        rgba = Image.composite(iris.convert('RGB'), white_rgb, iris.getchannel('A'))
        rgba.putalpha(aperture)
        return rgba

    def _open_gaze(self, iris, qx, qy):
        if qx == qy == 0:
            return Image.new('RGBA', self.size)
        look = self._surface(self.white_rgb, self.aperture, iris)
        # Tiny motion starts at the exact source pixel colors rather than an
        # abrupt swap into the repaired eye white/iris contour on the first tick.
        amount = _smooth(max(abs(qx), abs(qy)) / max(2, 1.7*self.scale*_Subpixel))
        return _attenuate(look, amount)

    def _make_patch(self, qx, qy, level):
        if level == _LEVELS:
            return self.shut
        iris = self._shift(qx, qy)
        if level == 0:
            return self._open_gaze(iris, qx, qy)
        white, aperture, upper, lower = self._movement(level)
        eye = self._surface(white, aperture, iris)
        eye.alpha_composite(lower)
        eye.alpha_composite(upper)
        eye = _masked(eye, self.clear)
        b = level/_LEVELS
        closed_amount = _smooth((b-.78)/.22)
        if closed_amount:
            eye = _blend(eye, self._closed_lid, closed_amount)
        patch = self.skin.copy()
        patch.alpha_composite(eye)
        if b < .12:
            patch = _blend(self._open_gaze(iris, qx, qy), patch, _smooth(b/.12))
        return patch

    def apply(self, canvas, x, y, blink):
        qx = round(self.travel[0]*x*_Subpixel)
        qy = round(self.travel[1]*y*_Subpixel)
        if blink == _LEVELS:
            _over(canvas, self.shut, self.xy)
        elif qx or qy or blink:
            _over(canvas, self._render(qx, qy, blink), self.xy)


class _Mouth:
    def __init__(self, spec, folder, layers, scale, origin):
        region = _Region(spec['box'], folder, layers, scale, origin)
        self.xy, self.size = region.xy, region.size
        self.anchor = tuple(origin[i]+scale*u-self.xy[i] for i, u in enumerate(spec['anchor']))
        self.skin, self.rest, self.smile, self.talk, self.talk_smile = (
            region.load(n) for n in ('mouth_skin', 'mouth_rest', 'mouth_smile', 'mouth_talk', 'mouth_talk_smile'))
        self._render = lru_cache(maxsize=64)(self._make_patch)

    def _squash(self, image, x, y):
        if x == y == 1:
            return image
        px, py = self.anchor
        return image.transform(self.size, Image.Transform.AFFINE,
                               (1/x, 0, px*(1-1/x), 0, 1/y, py*(1-1/y)), Image.Resampling.BILINEAR)

    def _make_patch(self, opening, smiling):
        t, s = opening/_LEVELS, smiling/_LEVELS
        curve = t*t*(2-t)
        smile_line = self._squash(self.smile, .72+.28*s, .66+.34*s)
        relaxed = _blend(self.rest, smile_line, _smooth(s/.38))
        speak = self._squash(_blend(self.talk, self.talk_smile, s), .76+.24*t, .22+.78*curve)
        expand = _smooth(t/.32)
        expression = _blend(relaxed, speak, expand)
        plate = _attenuate(self.skin, max(expand, _smooth(s/.38)))
        plate.alpha_composite(expression)
        return plate

    def apply(self, canvas, opening, smiling):
        if opening or smiling:
            _over(canvas, self._render(opening, smiling), self.xy)


class FaceLayers:
    """Preload small editable patches. The default pose is a byte-exact no-op.

    ``gaze_x``/``gaze_y`` in [-1, 1] are screen directions, positive right/down.
    A tuple per axis weights the two eyes independently. ``blink``, ``mouth``
    and ``smile`` in [0, 1] close, open and lift the features respectively.
    Inputs clamp at their endpoints; redraw the clean base before each frame.
    """

    def __init__(self, folder: Path, scale: float, origin: tuple[float, float]):
        folder = Path(folder)
        self.scale = float(scale)
        self.origin = tuple(map(float, origin))
        if not math.isfinite(self.scale) or self.scale <= 0:
            raise ValueError('scale must be finite and positive')
        if len(self.origin) != 2 or not all(map(math.isfinite, self.origin)):
            raise ValueError('origin must have two finite coordinates')
        with (folder/'manifest.json').open(encoding='utf-8') as handle:
            manifest = json.load(handle)
        if manifest['version'] != 1:
            raise ValueError('unknown face layer format')
        self._eyes = tuple(_Eye(side, manifest['eyes'][side], folder, manifest['layers'],
                                self.scale, self.origin) for side in ('left', 'right'))
        self._mouth = _Mouth(manifest['mouth'], folder, manifest['layers'], self.scale, self.origin)
        self.eye_anchors = tuple(self._map(manifest['eyes'][side]['anchor']) for side in ('left', 'right'))
        self.mouth_anchor = self._map(manifest['mouth']['anchor'])

    def _map(self, anchor):
        return tuple(self.origin[i]+self.scale*v for i, v in enumerate(anchor))

    def apply(self, canvas: Image.Image, *, gaze_x: _Gaze = 0., gaze_y: _Gaze = 0.,
              blink: float = 0., mouth: float = 0., smile: float = 0.) -> None:
        if canvas.mode != 'RGBA':
            raise ValueError('FaceLayers.apply requires an RGBA canvas')
        if gaze_x == gaze_y == blink == mouth == smile == 0.:
            return
        a, b = _eyes(gaze_x), _eyes(gaze_y)
        closed = round(_unit(blink)*_LEVELS)
        for eye, x, y in zip(self._eyes, a, b):
            eye.apply(canvas, x, y, closed)
        self._mouth.apply(canvas, round(_unit(mouth)*_LEVELS), round(_unit(smile)*_LEVELS))
