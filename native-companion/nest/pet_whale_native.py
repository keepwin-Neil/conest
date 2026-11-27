"""Display, pacing and mouse gestures for the original blue-whale desktop figure."""
from __future__ import annotations
from dataclasses import dataclass
import ctypes
from ctypes import wintypes
import math
import time
from PIL import Image

from . import motion
from .pet_refresh_clock import FramePump, monitor_hz
from .pet_surface import LayeredSurface
from .pet_whale_visual import WhaleVisual, SOLE, smooth, tweak
from .whale_actions import DURATIONS

FRAME = 0x801B
CAPTURE_CHANGED = 0x215
CANCEL_MODE = 0x001F
BODY_STRIDE = 11.5  # shorter steps fit the actual artwork and reduce planted-foot drift


@dataclass
class WhaleBody(motion.Body):
    step_speed: float = 0.0
    facing: int = 1
    support_mix: float = 0.0

    def step(self, dt):
        dt=max(0.,min(.060,dt))
        super().step(dt)
        wanted=min(1.,self.step_speed/28.) if self.mode=='walk' else 0.
        self.support_mix+=(wanted-self.support_mix)*(-math.expm1(-15.0*dt))

    def _idle(self,dt):
        super()._idle(dt)
        self.step_speed=0.

    def _walk(self, dt):
        if self.target_x is None:
            self.stop();return
        distance=self.target_x-self.x;remaining=abs(distance)
        if remaining<.12:
            self.x=self.target_x; self.stop();return
        sign=1 if distance>0 else -1
        wants=min(43.0,math.sqrt(2*205*remaining))
        speed=self.step_speed;change=191.*dt if wants>=speed else 230.*dt
        self.step_speed=speed+max(-change,min(change,wants-speed))
        advance=min(remaining,(self.step_speed+speed)*.5*dt)
        old_x=self.x
        self.x=self.clamp_x(self.x+sign*advance)
        self.phase=(self.phase+abs(self.x-old_x)/(2*BODY_STRIDE)*math.tau)%math.tau
        if advance>=remaining or (advance>.001 and abs(self.x-old_x)<1e-8):self.stop()

    def walk_to(self, target):
        dest=self.clamp_x(target)
        if abs(dest-self.x)<1.:return self.stop()
        facing=1 if dest>self.x else -1
        if self.mode!='walk' or facing!=self.facing:self.step_speed=0.
        self.facing=facing;super().walk_to(dest)

    def stop(self):
        self.mode='idle';self.target_x=None;self.step_speed=0.;self.vx=self.vy=0.


class WhaleDesktop:
    def __init__(self, owner):
        self.owner=owner;self.visual=WhaleVisual();self.surface=None;self.pump=None
        self.next_monitor=0.;self.hz=60
        self.press=None;self.cue='';self.cue_at=0.;self.next_touch=0.;self.manual_walk=False
        self.last_pose=None;self.previous_pose=None;self.pose_key=None;self.pose_at=0.
        self.last_idle=None;self.next_blink=time.monotonic()+owner._rng.uniform(2.8,5.7)
        self.last_pace=time.monotonic();self.fell_since_grab=False
        self.layers=None;self.follow=None;self.layer_frame_kind='atlas'
        self.last_phrase='';self.phrase_at=0.;self.layer_probe=None
        try:
            from .whale_layers import WhaleLayers, FollowThrough
            self.layers=WhaleLayers(original=owner._artwork())
            self.follow=FollowThrough(self.layers.pieces)
        except (ImportError,OSError,ValueError,KeyError):
            pass  # keep the verified atlas if the optional artwork pack is absent
        self.rest_motion=None;self.rest_renderer=None;self.rest_probe=None
        if self.layers:
            try:
                from .whale_rest_motion import SleepAct
                from .whale_rest_render import RestRenderer
                self.rest_renderer=RestRenderer(self.layers)
                self.rest_motion=SleepAct()
            except (ImportError,OSError,KeyError,TypeError,ValueError):
                pass  # old assets keep the previous doze clip working

    @property
    def resting(self):
        return bool(self.rest_motion and self.rest_motion.active)

    def reset_timing(self):
        self.owner._last_tick=time.monotonic()

    def attach(self):
        p=self.owner
        self.surface=LayeredSurface(p._hwnd)
        self.check_display(force=True)
        try:
            self.pump=FramePump(p._hwnd,FRAME,self.hz)
            self.pump.start()
        except (OSError,ValueError,RuntimeError):
            if self.pump:self.pump.close()
            self.pump=None
        return self.pump is not None

    def check_display(self,force=False):
        now=time.monotonic();p=self.owner
        if not force and now<self.next_monitor:return
        self.next_monitor=now+1.4
        b=p.body
        if b:
            self.hz=max(60,min(240,monitor_hz(round(b.x+b.width/2),round(b.y+b.height-10))))
            if self.pump:self.pump.set_rate(0 if p._hidden else self.hz)

    def on_visibility(self):
        self.reset_timing();self.check_display(force=True)

    def close(self):
        if self.pump:self.pump.close();self.pump=None
        if self.surface:self.surface.close();self.surface=None

    def play(self,name, now=None):
        if name=='layers' and not self.layers:return False
        if name not in DURATIONS and name not in ('speak','layers'):return False
        now=time.monotonic() if now is None else now
        if self.rest_motion and name=='doze':
            if self.rest_motion.begin(now):
                self.cue='';self.cue_at=now;self.owner._say('')
                self.owner._next_walk=max(self.owner._next_walk,now+motion.PAUSE_MIN)
            return True
        if self.resting:self.rest_motion.cancel()
        self.cue=name;self.cue_at=now
        if self.follow and name in ('look','startle','layer','layers'):
            self.follow.bump(1.65 if name=='startle' else .64)
        return True

    def walking(self,direction=0,now=None):
        b=self.owner.body
        if not b or b.mode in ('fall','lift'):return False
        if self.resting:self.rest_motion.cancel()
        self.manual_walk=True;self.cue='';self.owner._drag_velocity=(0.,0.)
        sign=direction or (1 if b.right-b.width-b.x>=b.x-b.left else -1)
        target=b.clamp_x(b.x+sign*132)
        if abs(target-b.x)<26:target=b.clamp_x(b.x-sign*132)
        if abs(target-b.x)<3:self.play('look',now);return False
        b.walk_to(target)
        self.owner._next_walk=(time.monotonic() if now is None else now)+motion.PAUSE_MIN
        return True

    def sample(self, now=None):
        p=self.owner;b=p.body;now=time.monotonic() if now is None else now
        age=now-self.cue_at
        duration=3.35 if self.cue=='layers' else 1.06 if self.cue=='speak' else DURATIONS.get(self.cue,0.)
        mode=b.mode if b else 'idle'
        if mode in ('lift','fall'):
            # A held/released body stays expressive even before the pointer lets go.
            name='startle';phase=min(.68,max(.13,age/max(DURATIONS['startle'],.1)))
            height=0.
        elif self.cue and age<duration:
            name=self.cue;phase=max(0.,age/duration)
            if name=='hop':
                u=min(1.,max(0.,(phase-.22)/.53));height=17.*(4*u*(1-u))
            else:height=0.
        elif b and b.support_mix>.045:
            name='walk_r' if b.facing>0 else 'walk_l';phase=b.phase/math.tau;height=0.
        else:
            self.cue='';name='idle';height=0.
            if now>=self.next_blink+.19:self.next_blink=now+p._rng.uniform(2.7,5.7)
            if self.next_blink<=now<self.next_blink+.19:
                name='blink';phase=(now-self.next_blink)/.19
            else:phase=(now*.55)%1.0
        return name,phase,height

    def layered_pose(self,name,phase,now):
        if not self.layers or not self.follow:return None
        p=self.owner;b=p.body
        speed=0.;vy=0.;gx=gy=0.;vocal=0.;smile=0.
        if p._line and p._line!=self.last_phrase:self.phrase_at=now
        self.last_phrase=p._line
        if b:
            eye_x=b.x+b.width*.5;eye_y=b.y+b.height-82.
            point=p._cursor()
            dx,dy=point[0]-eye_x,point[1]-eye_y
            if dx*dx+dy*dy<260.**2:
                gx=max(-1.,min(1.,dx/88.));gy=max(-1.,min(1.,dy/72.))
            if b.mode=='walk':speed=b.step_speed*b.facing
            elif b.mode=='lift':speed,vy=p._drag_velocity
            elif b.mode=='fall':speed=b.vx;vy=b.vy
        blink=math.sin(math.pi*phase)**1.6 if name=='blink' else 0.
        if name=='look':gx=max(-.95,min(.95,gx+.81*math.sin(math.pi*phase)))
        if name=='layers':
            t=phase*3.35
            gx=.96*math.sin(t*3.95);gy=.51*math.sin(t*2.75-.44)
            blink=max(0.,1.-abs((t-1.24)/.096))
            vocal=.85*(.25+.75*math.sin(t*29.)**2) if 1.78<t<2.66 else 0.
            smile=.55 if t>1.75 else .18
            speed+=130.*math.sin(t*6.)*(math.sin(math.pi*phase)**2)
        elif name=='speak' or (p._line and now-self.phrase_at<min(1.75,.21+len(p._line)*.082)):
            vocal=.28+.67*abs(math.sin((now-self.phrase_at)*24.))
            smile=.25
        elif b and b.mode in ('lift','fall'):
            vocal=.40 if abs(vy)>115 or b.mode=='lift' else .04
            blink=.25 if vy>160 else 0.
        else:smile=.16 if p._hover else 0.
        a=self.follow.update(now,(gx,gy),speed=speed,drag_y=vy,speaking=vocal)
        active=name in ('idle','blink','speak','look','layers') or (b and b.mode in ('lift','fall'))
        if not active:return None
        frame=self.layers.draw(gaze_x=self.follow.gx,gaze_y=self.follow.gy,blink=blink,mouth=self.follow.mouth,smile=smile,angles=a)
        if self.layer_probe:self.layer_probe(now,name,frame,(self.follow.gx,self.follow.gy,blink,self.follow.mouth),a)
        return frame

    def _rest_frame(self, now):
        if not self.resting:return None
        pose=self.rest_motion.pose(now)
        if pose.stage=='idle':return None
        a=self.follow.update(now,(pose.gaze_x,pose.gaze_y),speaking=pose.mouth)
        frame=self.rest_renderer.render(pose,a)
        if self.rest_probe:self.rest_probe(now,pose,frame)
        return frame

    def sprite(self):
        p=self.owner;b=p.body;now=time.monotonic()
        rest=self._rest_frame(now)
        if rest is not None:
            name='rest-chain';height=0.;raw=rest
        else:
            name,phase,height=self.sample(now)
            raw=self.layered_pose(name,phase,now)
        has_layers=raw is not None
        self.layer_frame_kind='rest' if rest is not None else 'layers' if has_layers else 'atlas'
        if not has_layers:raw=self.visual.pose('idle' if name=='layers' else name,phase)
        if name.startswith('walk') and b.support_mix<.98:
            raw=Image.blend(self.visual.pose('idle',0),raw,smooth(b.support_mix))
        key='rest-chain' if rest is not None else ('layer-rest' if name in ('idle','blink','look','speak','layers') else 'layer-held') if has_layers else ('idle' if name=='blink' else name)
        if self.pose_key!=key:
            self.previous_pose=self.last_pose;self.pose_key=key;self.pose_at=now
        if self.previous_pose is not None and now-self.pose_at<.090:
            raw=Image.blend(self.previous_pose,raw,smooth((now-self.pose_at)/.090))
        else:self.previous_pose=None
        self.last_pose=raw
        frac_x=b.x-round(b.x) if b else 0.
        frac_y=b.y-round(b.y) if b else 0.
        breathe=1.+.009*math.sin(now*4.30) if name in ('idle','blink') else 1.
        return tweak(raw,offset=frac_x,lean=p._tilt*.36,squash=p._squash*breathe,gaze=p._look_now*(.032 if has_layers else .10),height=height-frac_y)

    def tap(self, now):
        p=self.owner
        if self.resting:
            b=p.body;gx=gy=0.
            if b:
                x,y=p._cursor()
                gx=max(-1.,min(1.,(x-b.x-b.width/2)/82.))
                gy=max(-1.,min(1.,(y-b.y-b.height+70.)/56.))
            if self.rest_motion.poke(now,gaze_x=gx,gaze_y=gy):
                self.next_touch=now+.35;self.reset_timing();p._paint();return
        if now<self.next_touch:return
        self.next_touch=now+.35
        asleep=self.cue=='doze' and now-self.cue_at<DURATIONS['doze']
        self.play('startle' if asleep or p._sleeping() else 'nod',now)
        # The first response is handled locally; it does not need chat or disk I/O.
        self.reset_timing()
        p._paint()

    def down(self,point,now):
        b=self.owner.body
        if not b:return
        self.press={'start':point,'origin':(b.x,b.y),'drag':False,'samples':[(now,point)]}
        if b.mode!='fall': b.stop()

    def motion(self,point,now,move):
        p=self.owner;b=p.body;q=self.press
        if not q or not b:return False
        dx,dy=point[0]-q['start'][0],point[1]-q['start'][1]
        if not q['drag']:
            if dx*dx+dy*dy<25:return True
            if b.mode=='fall':q['origin']=(b.x-dx,b.y-dy)
            q['drag']=True;b.lift();p._drag_origin=q['start'];p._say('');self.play('startle',now)
        target=(b.clamp_x(q['origin'][0]+dx),max(b.top+0.,min(b.floor(),q['origin'][1]+dy)))
        b.x,b.y=target
        if not q['samples'] or q['samples'][-1][1]!=point:q['samples'].append((now,point))
        q['samples']=[item for item in q['samples'][-16:] if now-item[0]<=.095] or [(now,point)]
        p._drag_velocity=self.velocity(q['samples'],now)
        move()
        return True

    @staticmethod
    def velocity(samples,now):
        if not samples:return 0.,0.
        t0,p0=samples[0];t1,p1=samples[-1]
        if t1-t0<.010 or now-t1>.105:return 0.,0.
        fade=max(0.,min(1.,(.107-(now-t1))/.075))
        return tuple(max(-1050.,min(1050.,(end-start)/(t1-t0)))*fade for start,end in zip(p0,p1))

    def up(self,point,now,move,cancel=False):
        p=self.owner;b=p.body;q=self.press
        if not q or not b:return
        if q['drag'] and not cancel:self.motion(point,now,move)
        self.press=None;p._drag_origin=None
        if not q['drag']:
            if not cancel:self.tap(now)
            return
        vx,vy=(0.,0.) if cancel else self.velocity(q['samples'],now)
        if self.follow:self.follow.bump(.68 if vy<0 else -.32)
        p._drag_velocity=(0.,0.)
        if b.y<b.floor()-.15 or abs(vx)>115 or vy<-115:
            b.release(vx*.43,min(300.,vy*.34));self.reset_timing()
        else:
            b.y=b.floor();b.stop();move()
        self.cue='';self.manual_walk=False
        p._next_walk=now+motion.PAUSE_MIN
