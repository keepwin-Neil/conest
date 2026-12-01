"""Playback for the resident's own transparent skeletal poses. No project state."""
from __future__ import annotations

import json
import math
from functools import lru_cache
from pathlib import Path

from PIL import Image

ASSETS = Path(__file__).resolve().parents[1] / 'assets' / 'whale-desktop'
WIDTH, HEIGHT = 154, 145
# Constant output box and soles plane, including the space for a head bow and hand gesture.
SOLE = 133


def smooth(t: float) -> float:
    t = max(0.0, min(1.0, t))
    return t * t * (3 - 2 * t)


class WhaleVisual:
    def __init__(self):
        with (ASSETS/'index.json').open(encoding='utf-8') as h:
            self.clips = json.load(h)['clips']
        with Image.open(ASSETS/'poses.png') as source:
            self.atlas = source.convert('RGBA')
        self.columns = self.atlas.width // WIDTH

    @lru_cache(maxsize=144)
    def raw(self, index):
        y, x = divmod(index,self.columns)
        return self.atlas.crop((x*WIDTH,y*HEIGHT,(x+1)*WIDTH,(y+1)*HEIGHT))

    def pose(self, name, phase):
        start,count = self.clips[name]
        if name.startswith('walk') or name=='idle':
            f=(phase%1.0)*count
        else:
            f=max(0.0,min(1.0,phase))*(count-1)
        base=int(f)
        nxt=(base+1)%count if name=='idle' or name.startswith('walk') else min(count-1,base+1)
        a=self.raw(start+base)
        # Neighboring poses are baked close together from the very same skeleton.
        t=f-base
        if t<.035 or nxt==base:return a
        b=self.raw(start+nxt)
        if t>.965:return b
        return Image.blend(a,b,t)


def tweak(frame, *, offset=0., lean=0., squash=1., gaze=0., height=0.):
    """Subpixel body offsets keep the same compositor and ground anchor."""
    if max(abs(offset),abs(lean),abs(squash-1),abs(gaze),abs(height))<.008:
        return frame
    # Feet are the pivot; head/hat follow first, without mirroring the design.
    theta=math.radians(lean)
    c,s=math.cos(theta),math.sin(theta)
    sx=max(.83,min(1.17,1.+(1.-squash)*.42))
    sy=max(.73,min(1.16,squash))
    a,b=c/sx,s/sx-gaze*.013
    d,e=-s/sy,c/sy
    x0=WIDTH/2;y0=SOLE
    x=x0+offset;y=y0-height
    return frame.transform(frame.size,Image.Transform.AFFINE,(a,b,x0-a*x-b*y,d,e,y0-d*x-e*y),Image.Resampling.BILINEAR)
