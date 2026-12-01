"""Runtime compositing for the original whale: independent textures and follow-through."""
from __future__ import annotations

import json
import math
from dataclasses import dataclass
from pathlib import Path

from PIL import Image

from .pet_whale_visual import HEIGHT, SOLE, WIDTH

PACK = Path(__file__).resolve().parents[1] / 'assets' / 'whale-layered'
SCENE = (WIDTH, HEIGHT)
BASE_SCALE_HEIGHT = 110


def bound(value, lo=-1., hi=1.):
    return min(hi, max(lo, value))


def projection(source, height=BASE_SCALE_HEIGHT, width=WIDTH, sole=SOLE):
    # Use the same 110-pixel subject height, center and soles as the authored atlas.
    visible = source.getchannel('A').point(lambda a: 255 if a >= 128 else 0).getbbox()
    if not visible or visible[3] - visible[1] <= 1:
        raise ValueError('original art has no visible subject')
    x1,y1,x2,y2=visible
    s=height/(y2-y1)
    return s,(width/2-(x1+x2)*s/2,sole-y2*s)


def _load(path):
    with Image.open(path) as src:
        return src.convert('RGBA')


def _project(tile, scale, origin, offset=(0,0)):
    ox,oy=origin
    x=ox+offset[0]*scale; y=oy+offset[1]*scale
    left,top=math.floor(x),math.floor(y)
    right,bottom=math.ceil(x+tile.width*scale),math.ceil(y+tile.height*scale)
    # Lanczos reduction for the illustration; keep fractional alignment of the local origin.
    r=tile.resize((max(1,round(tile.width*scale)),max(1,round(tile.height*scale))),Image.Resampling.LANCZOS)
    if max(abs(x-left),abs(y-top))>.035:
        r=r.transform((right-left,bottom-top),Image.Transform.AFFINE,(1.,0.,left-x,0.,1.,top-y),Image.Resampling.BILINEAR)
    return r,(left,top)


@dataclass(frozen=True,slots=True)
class Piece:
    id: str
    kind: str
    art: Image.Image
    xy: tuple[int,int]
    pivot: tuple[float,float]

    def draw(self, target, angle, shift=(0.,0.)):
        x,y=self.xy
        dx,dy=shift
        if max(abs(angle),abs(dx),abs(dy))<.012:
            target.alpha_composite(self.art,(x,y));return
        rad=math.radians(angle); cos,sin=math.cos(rad),math.sin(rad)
        # Bounds are fixed relative to the cutout, not recropped when the outline moves.
        g=max(12,math.ceil(max(self.art.size)*.19))
        px=self.pivot[0]-x;py=self.pivot[1]-y
        qx=px+g+dx; qy=py+g+dy
        warped=self.art.transform((self.art.width+g*2,self.art.height+g*2),Image.Transform.AFFINE,
                                  (cos,sin,px-cos*qx-sin*qy,-sin,cos,py+sin*qx-cos*qy),Image.Resampling.BILINEAR)
        target.alpha_composite(warped,(x-g,y-g))


class WhaleLayers:
    def __init__(self, folder: Path = PACK, original: Path | None = None, *, preview_scale=1):
        cloth=folder/'cloth'; root=folder.parent
        source=_load(original or root/'blue-whale-pet.png')
        meta=json.loads((cloth/'manifest.json').read_text(encoding='utf-8'))
        if tuple(meta['sourceSize'])!=source.size:raise ValueError('layer sourceSize does not match original artwork')
        zoom=int(bound(int(preview_scale),1,4))
        self.scene=(WIDTH*zoom,HEIGHT*zoom)
        scale,origin=projection(source,BASE_SCALE_HEIGHT*zoom,WIDTH*zoom,SOLE*zoom)
        base=_load(cloth/'base.png')
        if base.size!=source.size:raise ValueError('layer base does not match original artwork')
        bg,pt=_project(base,scale,origin)
        self.base=Image.new('RGBA',self.scene);self.base.alpha_composite(bg,pt)
        from .whale_face_layers import FaceLayers
        self.face=FaceLayers(folder/'face',scale,origin)
        self.pieces=[]
        for record in meta['parts']:
            png=_load(cloth/record['file']); patch,xy=_project(png,scale,origin,tuple(record['offset']))
            pivot=(origin[0]+scale*record['pivot'][0],origin[1]+scale*record['pivot'][1])
            self.pieces.append(Piece(record['id'],record['kind'],patch,xy,pivot))
        if not self.pieces:raise ValueError('no accessory parts')
        self.foreground=None
        foreground=cloth/'foreground.png'
        if foreground.is_file():self.foreground=_project(_load(foreground),scale,origin)

    def draw(self, *, gaze_x=0., gaze_y=0., blink=0., mouth=0., smile=0., angles=None):
        canvas=self.base.copy()
        base_alpha=canvas.getchannel("A")
        self.face.apply(canvas,gaze_x=gaze_x,gaze_y=gaze_y,blink=blink,mouth=mouth,smile=smile)
        canvas.putalpha(base_alpha)  # only colors in the eye/mouth plates change
        for piece in self.pieces:
            angle=(angles or {}).get(piece.id,0.)
            if isinstance(angle,(tuple,list)):
                piece.draw(canvas,angle[0],(angle[1],angle[2]))
            else:
                piece.draw(canvas,angle)
        if self.foreground:
            canvas.alpha_composite(*self.foreground)
        return canvas


@dataclass(slots=True)
class Swing:
    angle: float = 0.
    speed: float = 0.

    def step(self,target,dt,hz,damping,limit):
        target=bound(target,-limit,limit)
        # Bounded fixed substeps make occasional long frames safe without a snap.
        count=max(1,math.ceil(dt/.006));sub=dt/count
        w=math.tau*hz
        for _ in range(count):
            self.speed+=(w*w*(target-self.angle)-2*w*damping*self.speed)*sub
            self.angle+=self.speed*sub
        if self.angle>limit or self.angle< -limit:
            self.angle=bound(self.angle,-limit,limit);self.speed*=.30
        return self.angle


class FollowThrough:
    def __init__(self,pieces):
        self.pieces={p.id:p.kind for p in pieces};self.swing={k:Swing() for k in self.pieces}
        self.kick=0.;self.last_t=None;self.last_v=0.;self.gx=0.;self.gy=0.;self.mouth=0.

    def bump(self,amount=1.):
        self.kick=bound(self.kick+amount,-2.,2.)

    def update(self,now,gaze=(0.,0.), *, speed=0., drag_y=0., speaking=0.):
        dt=0. if self.last_t is None else bound(now-self.last_t,0.,.050)
        self.last_t=now
        gx,gy=gaze
        k=-math.expm1(-19.*dt)
        self.gx+=(bound(gx)-self.gx)*k;self.gy+=(bound(gy)-self.gy)*k
        self.mouth+=(bound(speaking,0.,1.)-self.mouth)*(-math.expm1(-33.*dt))
        impulse=bound((speed-self.last_v)*.026,-4.,4.)
        self.last_v+=(speed-self.last_v)*(-math.expm1(-12.*dt))
        self.kick*=math.exp(-6.7*dt)
        result={}
        for i,(name,kind) in enumerate(self.pieces.items()):
            side=-1 if name.endswith('_l') else 1
            signal=math.sin(now*(2.4 if kind=='scarf' else 2.9)-i*.51)
            if kind=='hat':
                aim=-.012*speed-.28*impulse+1.15*self.gx+1.25*self.kick*side+.36*signal
                hz,damping,limit=3.15,.62,(5.0 if name=="hat_spray" else 3.0)
            elif kind=='hair':
                aim=-.014*speed-.40*impulse+.95*self.gx+.94*self.kick*side+.40*signal
                hz,damping,limit=2.55,.61,3.0
            elif kind=='scarf':
                aim=-.031*speed-.62*impulse-.35*self.gx-1.85*self.kick+.49*signal+.009*drag_y
                hz,damping,limit=2.02,.56,3.0
            else:
                aim=-.01*speed+.32*signal;hz,damping,limit=2.7,.62,4.
            angle=self.swing[name].step(aim,dt,hz,damping,limit)
            result[name]=angle
        return result
