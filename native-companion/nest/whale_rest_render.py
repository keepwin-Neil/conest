"""Ground-anchored seated pose for the original whale, with live face layers."""
from __future__ import annotations

import json
import math
from functools import lru_cache
from pathlib import Path

from PIL import Image, ImageDraw

from .pet_whale_visual import HEIGHT, SOLE, WIDTH, smooth
from .whale_layers import bound, projection

ROOT=Path(__file__).resolve().parents[1]
PACK=ROOT/'assets'/'whale-rest'


def _view(source, key):
    cover=Image.open(source/key)
    try: return cover.convert('RGBA')
    finally:cover.close()


def _seated_span(proportion):
    # Across the lower pose, the original waist width barely changes first.
    # The skirt spreads below it, and the two foreboots are much farther apart.
    return 1.0+1.52*smooth((proportion-.34)/.47)


class RestRenderer:
    def __init__(self, layers, *, folder=PACK, zoom=1):
        self.layers=layers
        self.zoom=zoom
        self.w,self.h=WIDTH*zoom,HEIGHT*zoom
        self.sole=SOLE*zoom
        if layers.scene!=(self.w,self.h): raise ValueError('rest and main renderer canvas differ')
        info=json.loads((folder/'manifest.json').read_text(encoding='utf-8'))
        full=_view(folder,'seated.png')
        if list(full.size)!=info['size']:raise ValueError('seated canvas does not match its manifest')
        src_scale=info['scale'];self.scale_factor=zoom/src_scale
        if info['sole_y']!=SOLE*src_scale or info['size']!=[WIDTH*src_scale,HEIGHT*src_scale]:
            raise ValueError('seated pose has a different foot anchor')
        self.shift_y=float(info['upper_dy'])*self.scale_factor
        self.shift_x=float(info['upper_dx'])*self.scale_factor
        self.seat_join=float(info['lower_join_y'])*self.scale_factor
        self.stand_join=self.seat_join-self.shift_y
        self.head_bottom=float(info['head_influence_bottom'])*self.scale_factor-self.shift_y
        if not 0<self.head_bottom<self.stand_join<self.seat_join<self.sole:raise ValueError('seat and torso anchors are not ordered')
        self.seat=full.resize((self.w,self.h),Image.Resampling.LANCZOS)
        with Image.open(ROOT/'assets'/'blue-whale-pet.png') as original:
            scale,origin=projection(original.convert('RGBA'),110*zoom,self.w,self.sole)
        self.art_scale=scale;self.art_origin=origin

    def _mark_brows(self,frame,value):
        if abs(value)<.035:return
        z=self.zoom;ox,oy=self.art_origin;s=self.art_scale
        ink=Image.new('RGBA',frame.size);d=ImageDraw.Draw(ink)
        # Follow the small exposed cheek/brow patches in the original drawing;
        # the inner tips stop before the central fringe.
        groups=[((414,558),(432,548),(454,552)),((612,550),(639,544),(665,552))]
        for points in groups:
            q=[]
            for i,(x,y) in enumerate(points):
                rise=-value*(16 if i==1 else 11)
                q.append((ox+x*s,oy+(y+rise)*s))
            rgba=(44,37,80,round(38+92*min(1.,abs(value))))
            d.line(q,fill=rgba,width=max(1,z//2),joint='curve')
        frame.alpha_composite(ink)

    def _upper_and_fold(self,frame,p):
        z=self.zoom;w,h=self.w,self.h
        q=bound(p.sit,0.,1.)
        depth=self.shift_y*q
        torso=self.stand_join+depth
        take=self.head_bottom
        # Shoelaces and hems are mapped towards a seated base, while the head
        # is reposed independently. The torso bend decays to zero at the join.
        xs=[0,round(w*.235),round(w*.40),round(w*.5),round(w*.60),round(w*.765),w]
        ys=sorted({0,round((take-36*z)*.7+depth),round(take-9*z+depth),round(take+depth),round(torso),round(self.sole-16*z),round(self.sole),h})
        tilt=math.radians(max(-12.,min(12.,p.head)))
        cosine,sine=math.cos(tilt),math.sin(tilt)
        pivot_x=w*.50; pivot_y=take-12*z

        def point(x,y):
            if y<=torso:
                sy=y-depth;slide_x=self.shift_x*q
            elif y<=self.sole:
                sy=self.stand_join+(y-torso)*(self.sole-self.stand_join)/(self.sole-torso)
                slide_x=self.shift_x*q*(1.-(y-torso)/(self.sole-torso))
            else:sy=float(y);slide_x=0.
            sx=x-slide_x
            upper=smooth((take+2*z-sy)/(21*z))
            if upper:
                rx,ry=sx-pivot_x,sy-pivot_y
                tx=pivot_x+cosine*rx+sine*ry
                ty=pivot_y-sine*rx+cosine*ry
                sx+=(tx-sx)*upper+.47*z*p.gaze_x*upper
                sy+=(ty-sy)*upper+1.2*z*p.breath*upper
            shoulder=1.-min(1.,abs(sy-(take+2*z))/(17*z))
            if shoulder>0.:
                sx=w*.5+(sx-w*.5)/(1.-.065*bound(p.shoulder)*shoulder)
                sy+=2.3*z*bound(p.shoulder)*shoulder
            # Above the sole plane, spread from a settled hip rather than
            # making the entire character shorter. Feet remain on that plane.
            fold=(sy-self.stand_join)/max(1.,self.sole-self.stand_join)
            common=1.+(_seated_span(fold)-1.)*smooth(q)
            sx=w*.5+(sx-w*.5)/common
            return sx,sy

        table=[[(x,y,*point(x,y)) for x in xs] for y in ys]
        tiles=[]
        for top,bottom in zip(table,table[1:]):
            for k in range(len(xs)-1):
                a,b,c,d=top[k],bottom[k],bottom[k+1],top[k+1]
                tiles.append(((a[0],a[1],c[0],c[1]),a[2:]+b[2:]+c[2:]+d[2:]))
        return frame.transform(frame.size,Image.Transform.MESH,tiles,Image.Resampling.BILINEAR)

    @lru_cache(maxsize=56)
    def _seat_under(self,k):
        q=k/100.0
        depth=self.shift_y*(1.-q)
        now_join=self.seat_join-depth
        # Share the waist/sole mapping with the moving upper. Lower panels are
        # a separate drawing, not a rescale of the original standing legs.
        rows=sorted({0,round(now_join),*[round(now_join+(self.sole-now_join)*t) for t in (.18,.34,.48,.63,.81)],self.sole,self.h})
        def mapped(y):
            if y<now_join:return y+depth,1.
            if y>self.sole:return y,_seated_span(1.)/(1.+(_seated_span(1.)-1.)*smooth(q))
            u=(y-now_join)/(self.sole-now_join)
            span=_seated_span(u)
            return self.seat_join+u*(self.sole-self.seat_join),span/(1.+(span-1.)*smooth(q))
        mesh=[]
        for y,y1 in zip(rows,rows[1:]):
            a,ka=mapped(y);b,kb=mapped(y1)
            mid=self.w/2
            mesh.append(((0,y,self.w,y1),(mid-mid*ka,a,mid-mid*kb,b,mid+mid*kb,b,mid+mid*ka,a)))
        return self.seat.transform(self.seat.size,Image.Transform.MESH,mesh,Image.Resampling.BILINEAR)

    def render(self,p,angles=None):
        angles=dict(angles or {})
        angles['scarf_tail']=bound(angles.get('scarf_tail',0.)+p.scarf,-3.,3.)
        # Tiny coordinated balance response; the eye/mouth textures still
        # come from the same live layers throughout the whole transition.
        angles['hat_spray']=bound(angles.get('hat_spray',0.)-.18*p.head,-4.9,4.9)
        for k,sign in (('hair_tip_l',-1.),('hair_tip_r',1.)):
            angles[k]=bound(angles.get(k,0.)+sign*p.shoulder*.82,-3.,3.)
        source=self.layers.draw(gaze_x=p.gaze_x,gaze_y=p.gaze_y,blink=p.lid,mouth=p.mouth,
                                smile=max(0.,p.brow*.10),angles=angles)
        self._mark_brows(source,p.brow)
        base=self._upper_and_fold(source,p)
        # Swap the already aligned lower drawing at weight transfer. No
        # crossfade between two sets of boots or outlines; only feather the
        # seam at the waist below. The same threshold works when rising.
        if p.sit>=.69:
            seat=self._seat_under(round(bound(p.sit,0.,1.)*100))
            width,height=base.size
            head_start=max(0,round(self.seat_join-self.shift_y*(1.-p.sit)-9*self.zoom))
            box=(0,head_start,width,height)
            lower=seat.crop(box)
            # Feather across the coat seam, so the live face, shoulder and
            # scarf knot remain in the same image as the seated hem and boots.
            fade=max(1,round(13*self.zoom))
            mask=Image.new('L',(1,height-head_start))
            mask.putdata([round(255*smooth(i/fade)) for i in range(height-head_start)])
            base.paste(lower,(0,head_start),mask.resize(lower.size))
        return base
