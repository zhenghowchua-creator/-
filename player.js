import * as THREE from 'three';
import { collide } from './collision.js';
import { PLAYER, PLUNGE, PACK, GUARD } from './config.js';
import { camera, loadModel, ISLAND_R } from './world.js';
import { sfx, walk, setLoop } from './audio.js';

// 持刀姿势 [x,y,z,rx,ry,rz]
const IDLE=[.3,-.3,-.5,.55,.25,-.15], PLUNGE_POSE=[.1,-.12,-.6,-1.4,0,0];
const GUARD_POSE=[.12,-.02,-.42,-.72,.18,.28], PARRY_POSE=[.16,.02,-.38,-1.18,.32,.62];
let guardBlend=0;
const SWINGS=[
  [[.42,-.05,-.45,1.2,-.6,-.5], [-.2,-.42,-.6,-.5,1.1,.9]],   // 袈裟斩：右上到左下
  [[-.1,-.22,-.45,.1,1.4,1.5],  [.4,-.22,-.6,0,-1.1,1.5]],    // 横斩：左到右
  [[.4,-.48,-.45,-.6,-.7,.8],   [-.1,-.02,-.6,1,.8,-.6]],     // 逆袈裟：右下上撩
  [[.3,-.25,-.25,.05,.1,1.5],   [.08,-.16,-.9,0,.05,1.5]],    // 突刺
  [[.15,0,-.35,1.7,.05,0],      [.08,-.38,-.65,-.55,.1,0]],   // 上段直劈
];
export const player = { pos:new THREE.Vector3(0,0,14), yaw:0, pitch:0 };
// 模型里刀尖朝 -z，握柄中心在 (0,3,330)，全长 880
const BLADE_SCALE=1/880;
const blade=new THREE.Group(); camera.add(blade);
const temp=new THREE.Mesh(new THREE.BoxGeometry(.015,.035,.8), new THREE.MeshStandardMaterial({color:0xcfd8e6,metalness:.8,roughness:.25}));
temp.position.z=-.45; blade.add(temp);
loadModel('blade.glb', 1, m=>{ m.position.set(0,-3*BLADE_SCALE,-330*BLADE_SCALE); blade.remove(temp); blade.add(m); });
export const bladeGroups=[blade];
export function resetPlayer(){
  Object.assign(player,{ hp:PLAYER.hp, vy:0, y:0, cd:0, swing:1, hand:0, dodge:0, hurt:0, shake:0, airSlash:0, dodgeCd:0, healing:0, combo:-1, doubled:false, plunge:false, boost:0, slow:1, noDodge:false, bound:false, invuln:0, stamina:PLAYER.stamina, rest:0, fall:0, guardGauge:GUARD.max, guardHeld:false, guardPhase:'idle', guardWindow:0, guardPressedAt:0, parryFlash:0, guardFailFlash:0 });
  guardBlend=0; player.pos.set(0,0,14); player.yaw=player.pitch=0;
}
export function attack(onHit){
  if(player.healing>0 || player.guardHeld || player.guardPhase!=='idle' || player.parryFlash>0) return;
  guardBlend=0;
  if(player.y>0 && player.doubled && !player.plunge && Math.abs(player.vy)<PLUNGE.apex && player.stamina>=PLUNGE.staminaCost){
    player.stamina-=PLUNGE.staminaCost; player.rest=PLAYER.staminaDelay;
    player.plunge=true; player.vy=-PLUNGE.speed; sfx('swordswing.mp3'); return;
  }
  if(player.cd>0 || player.plunge) return;
  if(player.y>0) player.airSlash=PLUNGE.window;
  player.cd=PLAYER.cooldown; player.swing=0; player.combo=(player.combo+1)%SWINGS.length; sfx('swordswing.mp3'); onHit();
}
export function jump(){
  if(player.bound || player.slow<1) return;
  if(player.y===0) player.vy=PLAYER.jump;
  else if(player.airSlash>0 && !player.doubled){ Object.assign(player,{doubled:true,vy:PLAYER.jump,airSlash:0}); }
}
export function showBlades(on){ blade.visible=on; }
export function pressGuard(){
  if(player.hp<=0 || player.bound || player.healing>0 || player.plunge || player.guardHeld || player.guardPhase==='parry' || player.guardPhase==='parrySuccess') return false;
  // 招架可打断冲刺；冲刺剩余无敌时间立即失效，冷却与体力不返还。
  if(player.dodge>0){ player.dodge=0; player.invuln=0; }
  player.guardHeld=true; player.guardPressedAt=performance.now();
  if(player.guardGauge>=GUARD.max-.001){ player.guardPhase='parry'; player.guardWindow=GUARD.parryWindow; }
  else { player.guardPhase='normal'; player.guardWindow=0; }
  return true;
}
export function releaseGuard(){
  if(!player.guardHeld) return;
  player.guardHeld=false;
  const heldFor=(performance.now()-player.guardPressedAt)/1000;
  if(player.guardPhase==='normal' || player.guardPhase==='depleted' || ((player.guardPhase==='parry'||player.guardPhase==='parrySuccess') && heldFor>=GUARD.parryWindow)) player.guardPhase='idle';
  // 短按后仍保留剩余的0.1秒判定窗口；成功/失败由窗口结束时结算。
}
export function cancelGuard(){
  player.guardHeld=false; player.guardPhase='idle'; player.guardWindow=0; player.guardPressedAt=0; player.parryFlash=0;
}
export function dodge(){
  if(player.noDodge || player.dodgeCd>0 || player.stamina<PLAYER.dodgeCost) return;
  // 冲刺可打断普通招架或尚未结算的精准招架窗口。
  if(player.guardHeld || player.guardPhase!=='idle') cancelGuard();
  player.parryFlash=0;
  Object.assign(player,{ stamina:player.stamina-PLAYER.dodgeCost, dodge:PLAYER.dodgeTime, invuln:PLAYER.dodgeInvuln,
    dodgeCd:PLAYER.dodgeTime+PLAYER.dodgeCooldown, rest:PLAYER.dodgeTime+PLAYER.staminaDelay, cd:0 });
}
export function resolveGuardHit(n){
  if(player.guardPhase==='parry'){
    player.guardPhase='parrySuccess'; player.parryFlash=GUARD.parryFlash; player.shake=.08;
    return { perfect:true, damage:0 };
  }
  // 精准招架只能触发一次；同一次按住期间的后续攻击按普通招架处理。
  if(player.guardPhase==='parrySuccess' && player.guardHeld) player.guardPhase='normal';
  if(player.guardPhase==='normal' && player.guardHeld && player.guardGauge>0){
    return { perfect:false, damage:Math.round(n*(1-GUARD.damageReduction)), guarded:true };
  }
  return { perfect:false, damage:n, guarded:false };
}
export function hurtPlayer(n){
  if(player.invuln>0 || player.hp<=0) return false;
  player.hp=Math.max(0,player.hp-n); player.hurt=PLAYER.regenDelay; player.shake=.3; return true;
}
export function updatePlayer(dt, input){
  const s=Math.sin(player.yaw), c=Math.cos(player.yaw);
  const dead=player.hp<=0;
  if(dead){ cancelGuard(); player.dodge=0; player.invuln=0; player.fall=Math.min(1,player.fall+dt*1.1); }
  let x=dead?0:input.x, z=dead?0:input.y;
  player.moving=Math.hypot(x,z)>.1; player.stick=Math.atan2(x,z);
  if(player.dodge>0 && !x && !z) z=-1;
  const guarding=player.guardPhase==='normal' && player.guardHeld;
  const speed=player.dodge>0?PLAYER.dodgeSpeed:PLAYER.speed*(player.healing>0?PACK.slow:1)*(guarding?GUARD.moveRate:1);
  const rate=player.bound?0:player.slow*(player.boost>0?2:1);
  player.pos.x+=(x*c+z*s)*speed*rate*dt; player.pos.z+=(z*c-x*s)*speed*rate*dt;
  player.pos.clampLength(0,ISLAND_R);
  const p=player.pos;
  collide(p,.35);
  player.vy-=20*dt; player.y=Math.max(0,player.y+player.vy*dt); let landed=false;
  if(!player.y){ player.vy=0; player.doubled=false; if(player.plunge){ player.plunge=false; player.shake=.35; landed=true; } }
  for(const k of ['cd','dodge','hurt','shake','airSlash','dodgeCd','invuln','rest','boost','parryFlash','guardFailFlash']) player[k]=Math.max(0,player[k]-dt);
  let guardDrainDt=dt;
  if(player.guardPhase==='parry' || player.guardPhase==='parrySuccess') {
    const elapsed=Math.min(dt,player.guardWindow);
    player.guardWindow=Math.max(0,player.guardWindow-elapsed);
    guardDrainDt=Math.max(0,dt-elapsed);
    if(player.guardWindow<=0){
      if(player.guardHeld) player.guardPhase='normal';
      else if(player.guardPhase==='parry') { player.guardGauge=Math.max(0,player.guardGauge-GUARD.failCost); player.guardFailFlash=.25; player.guardPhase='idle'; }
      else player.guardPhase='idle';
    }
  }
  if(player.guardPhase==='normal' && player.guardHeld){
    player.guardGauge=Math.max(0,player.guardGauge-GUARD.rate*guardDrainDt);
    if(player.guardGauge<=0) player.guardPhase='depleted';
  } else if(!dead && !player.guardHeld && player.guardPhase!=='parry') {
    player.guardGauge=Math.min(GUARD.max,player.guardGauge+GUARD.rate*dt);
  }
  if(!player.hurt && player.hp>0) player.hp=Math.min(PLAYER.hp,player.hp+PLAYER.hp*PLAYER.regenPct*dt);
  if(!player.rest) player.stamina=Math.min(PLAYER.stamina,player.stamina+PLAYER.staminaRegen*dt);

  const moving=Math.hypot(x,z)>.1 && !player.y;
  walk.playbackRate=Math.hypot(x,z)>.85?1.5:1; setLoop(walk,moving);

  const jitter=()=>(Math.random()-.5)*player.shake*.4;
  const f=player.fall*player.fall; // 倒地
  camera.position.set(p.x+jitter(), (1.65+player.y)*(1-f)+.25*f+jitter(), p.z);
  camera.rotation.set(player.pitch, player.yaw, f*1.25, 'YXZ');

  player.swing=Math.min(1,player.swing+dt/.34);
  const t=player.swing, [from,to]=SWINGS[Math.max(0,player.combo)];
  const guardTarget=(player.guardPhase==='normal'||player.guardPhase==='parry'||player.guardPhase==='parrySuccess')?1:0;
  guardBlend+=(guardTarget-guardBlend)*(1-Math.exp(-dt*24));
  let o=IDLE.map((v,i)=>v+(GUARD_POSE[i]-v)*guardBlend);
  if(player.parryFlash>0){ const k=Math.min(1,player.parryFlash/GUARD.parryFlash); o=o.map((v,i)=>v+(PARRY_POSE[i]-v)*k); }
  if(player.plunge) o=PLUNGE_POSE;
  else if(t<1 && guardBlend<.05){ // 蓄势 → 劈出 → 收刀
    const [a,b,k]=t<.25?[IDLE,from,t/.25]:t<.62?[from,to,((t-.25)/.37)**.6]:[to,IDLE,(t-.62)/.38];
    o=a.map((v,i)=>v+(b[i]-v)*k);
  }
  blade.position.set(o[0],o[1],o[2]); blade.rotation.set(o[3],o[4],o[5]);
  return landed;
}
