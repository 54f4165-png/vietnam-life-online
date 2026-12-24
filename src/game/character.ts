import * as THREE from 'three';
import type { EquippedGear, HairStyle, MixamoActionKey, PlayerAppearance, PlayerEmote } from './types';
import { MixamoAnimationController, type MixamoAnimState } from './assetManager';
import { MIXAMO_ACTION_MAP, MixamoRuntimeAnimator } from './mixamoEngine';
import { MixamoRiderIK } from './riderIK';
import { BUILTIN_ACTIONS, bindLocalFallbacks, motionDuration, sampleAvatarPose } from './avatarMotion';

export type CharacterPose = 'locomotion' | 'sit' | 'ride_moto' | 'ride_bike' | 'stand_counter';

export interface CharacterRig {
  root: THREE.Group;
  bodyGroup: THREE.Group;
  headGroup: THREE.Group;
  leftShoulder: THREE.Group;
  leftElbow: THREE.Group;
  rightShoulder: THREE.Group;
  rightElbow: THREE.Group;
  leftHip: THREE.Group;
  leftKnee: THREE.Group;
  rightHip: THREE.Group;
  rightKnee: THREE.Group;
  helmetMesh: THREE.Group;
  coffeeCupMesh: THREE.Group;
  umbrellaMesh: THREE.Group;
  shadowPlane: THREE.Mesh;
  nameSprite: THREE.Sprite;
  updateAppearance: (appearance: PlayerAppearance) => void;
  updateEquipped: (equipped: EquippedGear) => void;
  setLabel: (label: string, isNpc: boolean) => void;
  setEmote: (emote: PlayerEmote | null) => void;
  setSpeaking: (speaking: boolean) => void;
  showChatBubble: (text: string, durationSec?: number) => void;
  clearChatBubble: () => void;
  setLod: (level: 'near' | 'mid' | 'far') => void;
  attachMixamoModel: (
    modelRoot: THREE.Group,
    clips: THREE.AnimationClip[],
    opts?: { scale?: number; rotationY?: number; offsetY?: number }
  ) => void;
  attachMixamoBundle: (
    modelRoot: THREE.Group,
    embeddedClips: THREE.AnimationClip[],
    boundClips?: Partial<Record<MixamoActionKey, THREE.AnimationClip>>,
    opts?: {
      modelId?: string;
      cacheKey?: string;
      boundClipUrls?: Partial<Record<MixamoActionKey, string>>;
      scale?: number;
      heightMeters?: number;
      rotationY?: number;
      offsetY?: number;
      phaseSeed?: number;
    }
  ) => void;
  triggerMixamoAction: (action: MixamoActionKey, fadeSec?: number) => boolean;
  getAvailableMixamoActions: () => MixamoActionKey[];
  getLocalActions: () => MixamoActionKey[];
  cancelMixamoAction: () => void;
  getModelId: () => string | null;
  getAnimState: () => MixamoActionKey;
  hasMixamo: () => boolean;
  clearMixamoModel: () => void;
  animate: (params: {
    dt: number;
    time: number;
    speed: number;
    maxSpeed: number;
    isGrounded: boolean;
    verticalVel: number;
    isSprinting?: boolean;
    pose?: CharacterPose;
    riderLean?: number;
    forcedAnimState?: MixamoActionKey | null;
  }) => void;
}

function makeNameTagTexture(label: string, isNpc: boolean): THREE.CanvasTexture {
  const canvas = document.createElement('canvas');
  canvas.width = 320;
  canvas.height = 68;
  const ctx = canvas.getContext('2d')!;
  ctx.clearRect(0, 0, canvas.width, canvas.height);

  const text = isNpc ? `NPC · ${label}` : label;
  ctx.font = isNpc
    ? '600 22px "Be Vietnam Pro", system-ui, sans-serif'
    : '700 24px "Be Vietnam Pro", system-ui, sans-serif';
  const measured = Math.min(286, ctx.measureText(text).width + 30);
  const rx = (canvas.width - measured) / 2;
  const ry = 14;
  const rh = 38;
  const rad = 10;

  // Rounded backdrop
  ctx.fillStyle = isNpc ? 'rgba(18, 26, 36, 0.72)' : 'rgba(16, 24, 34, 0.84)';
  ctx.beginPath();
  ctx.moveTo(rx + rad, ry);
  ctx.lineTo(rx + measured - rad, ry);
  ctx.quadraticCurveTo(rx + measured, ry, rx + measured, ry + rad);
  ctx.lineTo(rx + measured, ry + rh - rad);
  ctx.quadraticCurveTo(rx + measured, ry + rh, rx + measured - rad, ry + rh);
  ctx.lineTo(rx + rad, ry + rh);
  ctx.quadraticCurveTo(rx, ry + rh, rx, ry + rh - rad);
  ctx.lineTo(rx, ry + rad);
  ctx.quadraticCurveTo(rx, ry, rx + rad, ry);
  ctx.closePath();
  ctx.fill();

  ctx.strokeStyle = isNpc ? 'rgba(148, 163, 184, 0.45)' : 'rgba(229, 169, 60, 0.8)';
  ctx.lineWidth = 2;
  ctx.stroke();

  ctx.fillStyle = isNpc ? '#cbd5e1' : '#ffffff';
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.fillText(text, canvas.width / 2, ry + rh / 2 + 1, measured - 18);

  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.needsUpdate = true;
  return tex;
}

function makeChatBubbleTexture(rawText: string): THREE.CanvasTexture {
  const canvas = document.createElement('canvas');
  canvas.width = 512;
  canvas.height = 128;
  const ctx = canvas.getContext('2d')!;
  ctx.clearRect(0, 0, canvas.width, canvas.height);

  const text = rawText.length > 52 ? `${rawText.slice(0, 49)}...` : rawText;
  ctx.font = '600 22px "Be Vietnam Pro", system-ui, sans-serif';
  const maxBoxW = 480;
  const words = text.split(' ');
  const lines: string[] = [];
  let line = '';
  for (const w of words) {
    const test = line ? `${line} ${w}` : w;
    if (ctx.measureText(test).width > maxBoxW - 44 && line) {
      lines.push(line);
      line = w;
      if (lines.length === 2) break;
    } else {
      line = test;
    }
  }
  if (line && lines.length < 2) lines.push(line);
  const longest = lines.reduce((m, l) => Math.max(m, ctx.measureText(l).width), 0);
  const bw = Math.min(maxBoxW, Math.max(120, longest + 44));
  const bh = lines.length > 1 ? 82 : 52;
  const rx = (canvas.width - bw) / 2;
  const ry = canvas.height - bh - 18;
  const rad = 14;

  ctx.fillStyle = 'rgba(248, 250, 252, 0.96)';
  ctx.beginPath();
  ctx.moveTo(rx + rad, ry);
  ctx.lineTo(rx + bw - rad, ry);
  ctx.quadraticCurveTo(rx + bw, ry, rx + bw, ry + rad);
  ctx.lineTo(rx + bw, ry + bh - rad);
  ctx.quadraticCurveTo(rx + bw, ry + bh, rx + bw - rad, ry + bh);
  ctx.lineTo(canvas.width / 2 + 10, ry + bh);
  ctx.lineTo(canvas.width / 2, ry + bh + 12);
  ctx.lineTo(canvas.width / 2 - 10, ry + bh);
  ctx.lineTo(rx + rad, ry + bh);
  ctx.quadraticCurveTo(rx, ry + bh, rx, ry + bh - rad);
  ctx.lineTo(rx, ry + rad);
  ctx.quadraticCurveTo(rx, ry, rx + rad, ry);
  ctx.closePath();
  ctx.fill();

  ctx.strokeStyle = 'rgba(15, 23, 32, 0.25)';
  ctx.lineWidth = 2;
  ctx.stroke();

  ctx.fillStyle = '#0f1720';
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  if (lines.length === 1) {
    ctx.fillText(lines[0], canvas.width / 2, ry + bh / 2 + 1, bw - 28);
  } else {
    ctx.fillText(lines[0], canvas.width / 2, ry + bh * 0.34, bw - 28);
    ctx.fillText(lines[1], canvas.width / 2, ry + bh * 0.7, bw - 28);
  }

  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.needsUpdate = true;
  return tex;
}

function makeSpeakingMicTexture(): THREE.CanvasTexture {
  const canvas = document.createElement('canvas');
  canvas.width = 96;
  canvas.height = 96;
  const ctx = canvas.getContext('2d')!;
  ctx.clearRect(0, 0, 96, 96);

  // Dark rounded pill badge with bright emerald outline
  ctx.fillStyle = 'rgba(12, 34, 27, 0.92)';
  ctx.beginPath();
  ctx.arc(48, 48, 36, 0, Math.PI * 2);
  ctx.fill();
  ctx.strokeStyle = '#34d399';
  ctx.lineWidth = 5;
  ctx.stroke();

  // Crisp microphone glyph
  ctx.fillStyle = '#34d399';
  ctx.beginPath();
  ctx.roundRect(38, 25, 20, 32, 10);
  ctx.fill();

  ctx.strokeStyle = '#34d399';
  ctx.lineWidth = 5;
  ctx.lineCap = 'round';
  ctx.beginPath();
  ctx.arc(48, 48, 17, 0.15 * Math.PI, 0.85 * Math.PI);
  ctx.stroke();

  ctx.beginPath();
  ctx.moveTo(48, 65);
  ctx.lineTo(48, 73);
  ctx.moveTo(37, 73);
  ctx.lineTo(59, 73);
  ctx.stroke();

  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.needsUpdate = true;
  return tex;
}

function buildSculptedTorsoGeometry(isFemale: boolean): THREE.LatheGeometry {
  // Smooth anatomical profile from lower hips (y = 0) to neck base (y = 0.62)
  const pts: THREE.Vector2[] = isFemale
    ? [
        new THREE.Vector2(0.08, 0.0),
        new THREE.Vector2(0.145, 0.05),
        new THREE.Vector2(0.165, 0.12), // hips
        new THREE.Vector2(0.125, 0.25), // slender waist
        new THREE.Vector2(0.142, 0.39), // chest
        new THREE.Vector2(0.155, 0.51), // shoulders
        new THREE.Vector2(0.115, 0.58),
        new THREE.Vector2(0.058, 0.61),
      ]
    : [
        new THREE.Vector2(0.09, 0.0),
        new THREE.Vector2(0.148, 0.05),
        new THREE.Vector2(0.152, 0.13), // hips
        new THREE.Vector2(0.146, 0.27), // waist
        new THREE.Vector2(0.175, 0.44), // broad chest
        new THREE.Vector2(0.192, 0.52), // broad shoulders
        new THREE.Vector2(0.132, 0.59),
        new THREE.Vector2(0.068, 0.62),
      ];
  const geo = new THREE.LatheGeometry(pts, 18);
  // Gently flatten Z axis so torso is realistically elliptical, not a round barrel
  geo.scale(1.06, 1.0, 0.68);
  geo.computeVertexNormals();
  return geo;
}

/**
 * Sculpted semi-realistic anatomical 3D humanoid rig (NO Minecraft boxes).
 * Articulated shoulders, elbows, hips, knees, sculpted face & hair styles.
 */
export function createCharacterRig(
  appearance: PlayerAppearance,
  shadowTexture: THREE.Texture,
  castShadow = true,
  options?: { isNpc?: boolean; showLabel?: boolean }
): CharacterRig {
  const isNpc = options?.isNpc ?? false;
  const showLabel = options?.showLabel ?? true;

  const root = new THREE.Group();
  const bodyGroup = new THREE.Group();
  root.add(bodyGroup);

  const skinMat = new THREE.MeshPhysicalMaterial({
    color: appearance.skinColor,
    roughness: 0.56,
    metalness: 0.02,
    sheen: 0.35,
    sheenRoughness: 0.65,
    sheenColor: new THREE.Color('#f4c2a1'),
    clearcoat: 0.06,
    clearcoatRoughness: 0.72,
  });
  const shirtMat = new THREE.MeshPhysicalMaterial({
    color: appearance.shirtColor,
    roughness: 0.88,
    metalness: 0.0,
    sheen: 0.45,
    sheenRoughness: 0.85,
  });
  const pantsMat = new THREE.MeshPhysicalMaterial({
    color: appearance.pantsColor,
    roughness: 0.90,
    metalness: 0.0,
    sheen: 0.35,
    sheenRoughness: 0.9,
  });
  const hairMat = new THREE.MeshPhysicalMaterial({
    color: appearance.hairColor,
    roughness: 0.42,
    metalness: 0.14,
    sheen: 0.6,
    sheenRoughness: 0.4,
    sheenColor: new THREE.Color('#3b322e'),
  });
  const shoeMat = new THREE.MeshPhysicalMaterial({
    color: appearance.shoeColor,
    roughness: 0.46,
    metalness: 0.06,
    clearcoat: 0.25,
    clearcoatRoughness: 0.5,
  });
  const soleMat = new THREE.MeshStandardMaterial({
    color: '#e5e7eb',
    roughness: 0.72,
  });
  const scleraMat = new THREE.MeshStandardMaterial({ color: '#f8fafc', roughness: 0.28 });
  const irisMat = new THREE.MeshStandardMaterial({ color: '#1c1917', roughness: 0.2 });
  const lipMat = new THREE.MeshStandardMaterial({ color: '#c47b6e', roughness: 0.62 });
  const collarMat = new THREE.MeshStandardMaterial({ color: '#e2e8f0', roughness: 0.8 });

  const enableShadow = <T extends THREE.Mesh>(m: T): T => {
    m.castShadow = castShadow;
    m.receiveShadow = true;
    return m;
  };

  // Contact shadow pinned under feet
  const shadowPlane = new THREE.Mesh(
    new THREE.PlaneGeometry(1.05, 1.05),
    new THREE.MeshBasicMaterial({
      map: shadowTexture,
      transparent: true,
      depthWrite: false,
      opacity: 0.5,
    })
  );
  shadowPlane.rotation.x = -Math.PI / 2;
  shadowPlane.position.y = 0.02;
  root.add(shadowPlane);

  // Floating Name Sprite
  let labelTex = makeNameTagTexture(appearance.displayName, isNpc);
  const nameSprite = new THREE.Sprite(
    new THREE.SpriteMaterial({
      map: labelTex,
      transparent: true,
      depthTest: false,
      depthWrite: false,
    })
  );
  nameSprite.scale.set(1.55, 0.34, 1);
  nameSprite.position.set(0, 2.08, 0);
  nameSprite.renderOrder = 20;
  nameSprite.visible = showLabel;
  root.add(nameSprite);

  // Sculpted Torso (changes smoothly when switching Nam/Nữ!)
  let isFemale = appearance.gender === 'female';
  const torsoMesh = enableShadow(
    new THREE.Mesh(buildSculptedTorsoGeometry(isFemale), shirtMat)
  );
  torsoMesh.position.y = 0.85;
  bodyGroup.add(torsoMesh);

  // Subtle belt / waist seam + brushed metal buckle
  const belt = new THREE.Mesh(
    new THREE.TorusGeometry(0.145, 0.016, 8, 18),
    new THREE.MeshStandardMaterial({ color: '#2b211a', roughness: 0.52, metalness: 0.25 })
  );
  belt.rotation.x = Math.PI / 2;
  belt.scale.set(1.04, 0.72, 1);
  belt.position.y = 0.89;
  const buckle = new THREE.Mesh(
    new THREE.BoxGeometry(0.048, 0.032, 0.018),
    new THREE.MeshStandardMaterial({ color: '#cbd5e1', metalness: 0.92, roughness: 0.22 })
  );
  buckle.position.set(0, 0.89, 0.112);
  bodyGroup.add(belt, buckle);

  // Collar detail
  const collar = new THREE.Mesh(
    new THREE.TorusGeometry(0.072, 0.016, 8, 14),
    collarMat
  );
  collar.rotation.x = Math.PI / 2 + 0.14;
  collar.position.set(0, 1.44, 0.008);
  bodyGroup.add(collar);

  // Pelvis / shorts cap connecting torso smoothly to hips
  const pelvis = enableShadow(new THREE.Mesh(new THREE.SphereGeometry(0.155, 14, 10), pantsMat));
  pelvis.scale.set(1.08, 0.68, 0.72);
  pelvis.position.y = 0.87;
  bodyGroup.add(pelvis);

  // Two-segment articulated legs (hip -> thigh -> knee -> shin -> sculpted sneaker)
  const makeLeg = (xSign: number) => {
    const hip = new THREE.Group();
    hip.position.set(xSign * (isFemale ? 0.088 : 0.098), 0.84, 0);

    const thigh = enableShadow(
      new THREE.Mesh(new THREE.CapsuleGeometry(0.068, 0.29, 8, 12), pantsMat)
    );
    thigh.position.y = -0.19;
    hip.add(thigh);

    const knee = new THREE.Group();
    knee.position.set(0, -0.39, 0);
    hip.add(knee);

    const shin = enableShadow(
      new THREE.Mesh(new THREE.CapsuleGeometry(0.056, 0.28, 8, 12), pantsMat)
    );
    shin.position.y = -0.19;
    knee.add(shin);

    // Sculpted rounded shoe/sneaker
    const shoeUpper = enableShadow(
      new THREE.Mesh(new THREE.SphereGeometry(0.072, 12, 10), shoeMat)
    );
    shoeUpper.scale.set(0.88, 0.58, 1.72);
    shoeUpper.position.set(0, -0.40, 0.042);
    knee.add(shoeUpper);

    const shoeSole = new THREE.Mesh(new THREE.BoxGeometry(0.115, 0.028, 0.23), soleMat);
    shoeSole.position.set(0, -0.436, 0.042);
    knee.add(shoeSole);

    return { hip, knee };
  };

  const leftLeg = makeLeg(-1);
  const rightLeg = makeLeg(1);
  bodyGroup.add(leftLeg.hip, rightLeg.hip);

  // Two-segment articulated arms (shoulder -> upper arm -> elbow -> forearm -> sculpted hand)
  const makeArm = (xSign: number) => {
    const shoulder = new THREE.Group();
    shoulder.position.set(xSign * (isFemale ? 0.185 : 0.215), 1.37, 0);

    const deltoid = enableShadow(new THREE.Mesh(new THREE.SphereGeometry(0.062, 10, 10), shirtMat));
    shoulder.add(deltoid);

    const upperArm = enableShadow(
      new THREE.Mesh(new THREE.CapsuleGeometry(0.048, 0.2, 6, 10), shirtMat)
    );
    upperArm.position.y = -0.13;
    shoulder.add(upperArm);

    const elbow = new THREE.Group();
    elbow.position.set(0, -0.26, 0);
    shoulder.add(elbow);

    const forearm = enableShadow(
      new THREE.Mesh(new THREE.CapsuleGeometry(0.04, 0.2, 6, 10), skinMat)
    );
    forearm.position.y = -0.12;
    elbow.add(forearm);

    const hand = new THREE.Mesh(new THREE.SphereGeometry(0.042, 10, 8), skinMat);
    hand.scale.set(0.85, 1.15, 0.72);
    hand.position.y = -0.255;
    elbow.add(hand);

    return { shoulder, elbow };
  };

  const leftArm = makeArm(-1);
  const rightArm = makeArm(1);
  bodyGroup.add(leftArm.shoulder, rightArm.shoulder);

  // Sculpted Neck & Head
  const neck = enableShadow(new THREE.Mesh(new THREE.CylinderGeometry(0.048, 0.058, 0.12, 12), skinMat));
  neck.position.set(0, 1.49, 0.005);
  bodyGroup.add(neck);

  const headGroup = new THREE.Group();
  headGroup.position.set(0, 1.65, 0.01);
  bodyGroup.add(headGroup);

  // Cranium + tapered jaw
  const cranium = enableShadow(new THREE.Mesh(new THREE.SphereGeometry(0.128, 18, 16), skinMat));
  cranium.scale.set(0.95, 1.1, 1.0);
  headGroup.add(cranium);

  const jaw = new THREE.Mesh(new THREE.SphereGeometry(0.095, 14, 10), skinMat);
  jaw.scale.set(0.9, 0.78, 0.92);
  jaw.position.set(0, -0.058, 0.022);
  headGroup.add(jaw);

  // Ears
  const leftEar = new THREE.Mesh(new THREE.SphereGeometry(0.025, 8, 8), skinMat);
  leftEar.scale.set(0.55, 1.15, 0.8);
  leftEar.position.set(-0.118, -0.005, -0.005);
  const rightEar = leftEar.clone();
  rightEar.position.x = 0.118;
  headGroup.add(leftEar, rightEar);

  // Eyes (sclera + iris) facing +Z
  [-0.043, 0.043].forEach((ex) => {
    const sclera = new THREE.Mesh(new THREE.SphereGeometry(0.018, 10, 8), scleraMat);
    sclera.scale.set(1.1, 0.72, 0.55);
    sclera.position.set(ex, 0.012, 0.112);
    const iris = new THREE.Mesh(new THREE.SphereGeometry(0.010, 8, 8), irisMat);
    iris.position.set(ex, 0.012, 0.12);
    const brow = new THREE.Mesh(new THREE.BoxGeometry(0.036, 0.008, 0.012), hairMat);
    brow.position.set(ex, 0.04, 0.115);
    brow.rotation.z = ex < 0 ? 0.07 : -0.07;
    headGroup.add(sclera, iris, brow);
  });

  // Sculpted nose bridge & soft lips
  const nose = new THREE.Mesh(new THREE.ConeGeometry(0.014, 0.04, 8), skinMat);
  nose.rotation.x = Math.PI * 0.42;
  nose.position.set(0, -0.015, 0.128);
  const lips = new THREE.Mesh(new THREE.SphereGeometry(0.02, 8, 6), lipMat);
  lips.scale.set(1.4, 0.35, 0.5);
  lips.position.set(0, -0.062, 0.105);
  headGroup.add(nose, lips);

  // Hair Style Builder (5 distinct natural styles!)
  const hairGroup = new THREE.Group();
  headGroup.add(hairGroup);

  const rebuildHair = (style: HairStyle) => {
    while (hairGroup.children.length > 0) {
      const child = hairGroup.children[0];
      hairGroup.remove(child);
    }

    // Crown cap
    const cap = enableShadow(
      new THREE.Mesh(
        new THREE.SphereGeometry(0.136, 16, 12, 0, Math.PI * 2, 0, Math.PI * 0.58),
        hairMat
      )
    );
    cap.scale.set(0.96, 1.08, 1.02);
    cap.position.set(0, 0.012, -0.005);
    hairGroup.add(cap);

    // Back nape cover
    const back = new THREE.Mesh(new THREE.SphereGeometry(0.125, 14, 10), hairMat);
    back.scale.set(0.94, 0.9, 0.62);
    back.position.set(0, -0.012, -0.07);
    hairGroup.add(back);

    if (style === 'parted' || style === 'short') {
      const bangL = new THREE.Mesh(new THREE.CapsuleGeometry(0.032, 0.07, 6, 8), hairMat);
      bangL.rotation.z = Math.PI / 2 - 0.25;
      bangL.position.set(style === 'parted' ? -0.045 : -0.02, 0.088, 0.095);
      hairGroup.add(bangL);
      if (style === 'parted') {
        const bangR = new THREE.Mesh(new THREE.CapsuleGeometry(0.028, 0.055, 6, 8), hairMat);
        bangR.rotation.z = -Math.PI / 2 + 0.3;
        bangR.position.set(0.048, 0.086, 0.095);
        hairGroup.add(bangR);
      }
    } else if (style === 'long') {
      const drapeL = enableShadow(new THREE.Mesh(new THREE.CapsuleGeometry(0.042, 0.24, 6, 10), hairMat));
      drapeL.position.set(-0.095, -0.1, -0.05);
      const drapeR = drapeL.clone();
      drapeR.position.x = 0.095;
      const drapeBack = enableShadow(new THREE.Mesh(new THREE.BoxGeometry(0.21, 0.29, 0.065), hairMat));
      drapeBack.position.set(0, -0.12, -0.115);
      hairGroup.add(drapeL, drapeR, drapeBack);
    } else if (style === 'ponytail') {
      const tie = new THREE.Mesh(
        new THREE.TorusGeometry(0.032, 0.01, 6, 10),
        new THREE.MeshStandardMaterial({ color: '#e5a93c', roughness: 0.4 })
      );
      tie.position.set(0, 0.04, -0.135);
      const tail = enableShadow(new THREE.Mesh(new THREE.CapsuleGeometry(0.038, 0.2, 8, 10), hairMat));
      tail.position.set(0, -0.075, -0.165);
      tail.rotation.x = 0.25;
      hairGroup.add(tie, tail);
    } else if (style === 'bun') {
      const bun = enableShadow(new THREE.Mesh(new THREE.SphereGeometry(0.062, 12, 10), hairMat));
      bun.position.set(0, 0.135, -0.088);
      hairGroup.add(bun);
    }
  };
  rebuildHair(appearance.hairStyle);

  // Equipable Vietnamese Helmet
  const helmetMesh = new THREE.Group();
  const shell = enableShadow(
    new THREE.Mesh(
      new THREE.SphereGeometry(0.165, 16, 12, 0, Math.PI * 2, 0, Math.PI * 0.6),
      new THREE.MeshPhysicalMaterial({
        color: '#e5a93c',
        roughness: 0.2,
        metalness: 0.15,
        clearcoat: 0.9,
      })
    )
  );
  shell.position.y = 0.025;
  const visor = new THREE.Mesh(
    new THREE.CylinderGeometry(0.168, 0.16, 0.075, 14, 1, true, -0.75, 1.5),
    new THREE.MeshStandardMaterial({
      color: '#1e293b',
      roughness: 0.12,
      transparent: true,
      opacity: 0.65,
      side: THREE.DoubleSide,
    })
  );
  visor.position.set(0, 0.015, 0.015);
  helmetMesh.add(shell, visor);
  helmetMesh.visible = false;
  headGroup.add(helmetMesh);

  // Equipable Iced Coffee Cup in right hand
  const coffeeCupMesh = new THREE.Group();
  const cupBody = new THREE.Mesh(
    new THREE.CylinderGeometry(0.044, 0.032, 0.12, 12),
    new THREE.MeshStandardMaterial({ color: '#a06a43', roughness: 0.42 })
  );
  const cupLid = new THREE.Mesh(
    new THREE.CylinderGeometry(0.047, 0.047, 0.016, 12),
    new THREE.MeshStandardMaterial({ color: '#f8fafc', roughness: 0.5 })
  );
  cupLid.position.y = 0.065;
  const straw = new THREE.Mesh(
    new THREE.CylinderGeometry(0.005, 0.005, 0.09, 6),
    new THREE.MeshStandardMaterial({ color: '#10b981', roughness: 0.4 })
  );
  straw.position.set(0.008, 0.1, 0);
  coffeeCupMesh.add(cupBody, cupLid, straw);
  coffeeCupMesh.position.set(0, -0.27, 0.06);
  coffeeCupMesh.rotation.x = Math.PI * 0.22;
  coffeeCupMesh.visible = false;
  rightArm.elbow.add(coffeeCupMesh);

  // Equipable Umbrella in right hand
  const umbrellaMesh = new THREE.Group();
  const shaft = new THREE.Mesh(
    new THREE.CylinderGeometry(0.011, 0.011, 1.0, 8),
    new THREE.MeshStandardMaterial({ color: '#1f2937', metalness: 0.72, roughness: 0.28 })
  );
  shaft.position.y = 0.48;
  const canopy = enableShadow(
    new THREE.Mesh(
      new THREE.ConeGeometry(0.68, 0.24, 12, 1, true),
      new THREE.MeshStandardMaterial({ color: '#0284c7', roughness: 0.52, side: THREE.DoubleSide })
    )
  );
  canopy.position.y = 0.96;
  umbrellaMesh.add(shaft, canopy);
  umbrellaMesh.position.set(0.02, -0.25, 0.04);
  umbrellaMesh.rotation.x = -0.15;
  umbrellaMesh.visible = false;
  rightArm.elbow.add(umbrellaMesh);

  let stridePhase = 0;
  let activeEmote: PlayerEmote | null = null;
  let emoteTimer = 0;
  let isSpeaking = false;
  let chatTimer = 0;
  let chatTex: THREE.CanvasTexture | null = null;
  let mixamoWrapper: THREE.Group | null = null;
  let mixamoController: MixamoAnimationController | null = null;
  let mixamoRuntime: MixamoRuntimeAnimator | null = null;
  let riderIK: MixamoRiderIK | null = null;
  let currentModelId: string | null = null;
  let localActions: MixamoActionKey[] = [];
  let lastPoseAction: MixamoActionKey = 'idle';
  let poseElapsed = 0;
  let currentAnimState: MixamoActionKey = 'idle';
  let manualActionTimer = 0;
  let manualActionKey: MixamoActionKey | null = null;
  const chatMat = new THREE.SpriteMaterial({ transparent: true, depthTest: false });
  const chatSprite = new THREE.Sprite(chatMat);
  chatSprite.position.set(0, 2.58, 0);
  chatSprite.scale.set(2.3, 0.58, 1);
  chatSprite.visible = false;
  root.add(chatSprite);

  const micTex = makeSpeakingMicTexture();
  const micMat = new THREE.SpriteMaterial({ map: micTex, transparent: true, depthTest: false });
  const micSprite = new THREE.Sprite(micMat);
  micSprite.position.set(0.86, 2.12, 0);
  micSprite.scale.set(0.32, 0.32, 1);
  micSprite.visible = false;
  root.add(micSprite);

  const setSpeaking = (speaking: boolean) => {
    isSpeaking = speaking;
    micSprite.visible = speaking;
  };

  const clearChatBubble = () => {
    chatSprite.visible = false;
    chatTimer = 0;
    if (chatTex) {
      chatTex.dispose();
      chatTex = null;
      chatMat.map = null;
    }
  };

  const showChatBubble = (text: string, durationSec = 5.5) => {
    clearChatBubble();
    chatTex = makeChatBubbleTexture(text);
    chatMat.map = chatTex;
    chatMat.needsUpdate = true;
    chatSprite.visible = true;
    chatTimer = durationSec;
  };

  const setEmote = (emote: PlayerEmote | null) => {
    activeEmote = emote;
    emoteTimer = emote ? 2.6 : 0;
  };

  const setLod = (level: 'near' | 'mid' | 'far') => {
    const far = level === 'far';
    const mid = level === 'mid';
    nose.visible = level === 'near';
    lips.visible = level === 'near';
    nameSprite.visible = showLabel && !far;
    shadowPlane.visible = !far;
    if (mixamoWrapper) {
      mixamoWrapper.traverse((child) => {
        if (child instanceof THREE.Mesh) {
          child.castShadow = castShadow && !far && !mid;
        }
      });
    }
    if (far) {
      micSprite.visible = false;
      clearChatBubble();
    } else {
      micSprite.visible = isSpeaking;
    }
  };

  const setLabel = (label: string, npcFlag: boolean) => {
    labelTex.dispose();
    labelTex = makeNameTagTexture(label, npcFlag);
    (nameSprite.material as THREE.SpriteMaterial).map = labelTex;
    nameSprite.material.needsUpdate = true;
  };

  const updateAppearance = (next: PlayerAppearance) => {
    const nextFemale = next.gender === 'female';
    if (nextFemale !== isFemale) {
      isFemale = nextFemale;
      torsoMesh.geometry.dispose();
      torsoMesh.geometry = buildSculptedTorsoGeometry(isFemale);
      leftHipXUpdate(isFemale);
      leftShoulderXUpdate(isFemale);
    }
    skinMat.color.set(next.skinColor);
    shirtMat.color.set(next.shirtColor);
    pantsMat.color.set(next.pantsColor);
    shoeMat.color.set(next.shoeColor);
    hairMat.color.set(next.hairColor);
    rebuildHair(next.hairStyle);
    setLabel(next.displayName, isNpc);
  };

  const leftHipXUpdate = (female: boolean) => {
    leftLeg.hip.position.x = -(female ? 0.088 : 0.098);
    rightLeg.hip.position.x = female ? 0.088 : 0.098;
  };
  const leftShoulderXUpdate = (female: boolean) => {
    leftArm.shoulder.position.x = -(female ? 0.185 : 0.215);
    rightArm.shoulder.position.x = female ? 0.185 : 0.215;
  };

  const updateEquipped = (equipped: EquippedGear) => {
    helmetMesh.visible = equipped.head === 'non-bao-hiem';
    coffeeCupMesh.visible =
      equipped.hand === 'cf-sua-da' ||
      equipped.hand === 'cf-den-da' ||
      equipped.hand === 'bac-xiu' ||
      equipped.hand === 'tra-dao';
    umbrellaMesh.visible = equipped.hand === 'o-gap';
  };

  const resetRiderLabels = () => {
    nameSprite.position.y = 2.08;
    chatSprite.position.y = 2.58;
    micSprite.position.y = 2.12;
  };
  const clearMixamoModel = () => {
    riderIK?.restore();
    riderIK = null;
    resetRiderLabels();
    if (mixamoRuntime) {
      mixamoRuntime.dispose();
      mixamoRuntime = null;
    }
    if (mixamoController) {
      mixamoController.dispose();
      mixamoController = null;
    }
    if (mixamoWrapper) {
      root.remove(mixamoWrapper);
      mixamoWrapper = null;
    }
    currentModelId = null;
    localActions = [];
    manualActionKey = null;
    manualActionTimer = 0;
    root.userData.hasMixamo = false;
    root.userData.mixamoModelId = null;
    root.userData.mixamoClipCount = 0;
    root.userData.vloLocalActionCount = 0;
    bodyGroup.visible = true;
  };

  const attachMixamoBundle: CharacterRig['attachMixamoBundle'] = (
    modelRoot,
    embeddedClips,
    boundClips = {},
    opts
  ) => {
    clearMixamoModel();
    modelRoot.updateMatrixWorld(true);
    const box = new THREE.Box3().setFromObject(modelRoot);
    const size = new THREE.Vector3();
    const center = new THREE.Vector3();
    box.getSize(size);
    box.getCenter(center);

    const targetHeight = opts?.heightMeters ?? (isFemale ? 1.66 : 1.74);
    const safeHeight = Number.isFinite(size.y) && size.y > 0.01 ? size.y : 1.74;
    const baseScale = targetHeight / safeHeight;
    const s = baseScale * (opts?.scale ?? 1);

    const wrapper = new THREE.Group();
    // Attach the SkeletonUtils-cloned modelRoot directly to preserve SkinnedMesh bone bindings
    modelRoot.scale.setScalar(s);
    // Align feet flush with local y=0 (prevents floating or sinking into sidewalks/roads)
    const minY = Number.isFinite(box.min.y) ? box.min.y : 0;
    const cx = Number.isFinite(center.x) ? center.x : 0;
    const cz = Number.isFinite(center.z) ? center.z : 0;
    modelRoot.position.set(-cx * s, -minY * s + (opts?.offsetY ?? 0), -cz * s);
    modelRoot.rotation.y = opts?.rotationY ?? 0;
    const modelId = opts?.modelId ?? 'mixamo-character';
    modelRoot.traverse((child) => {
      if (child instanceof THREE.Mesh) {
        child.castShadow = castShadow;
        child.receiveShadow = true;
        child.userData.isCustomGltf = true;
        child.userData.assetId = modelId;
      }
    });
    wrapper.add(modelRoot);
    root.add(wrapper);
    mixamoWrapper = wrapper;
    riderIK = new MixamoRiderIK(root, wrapper, modelRoot);
    bodyGroup.visible = false;
    currentModelId = modelId;

    const runtime = new MixamoRuntimeAnimator(modelRoot, embeddedClips, opts?.cacheKey ?? modelId);
    let boundCount = embeddedClips.length;
    for (const [k, clip] of Object.entries(boundClips) as Array<[MixamoActionKey, THREE.AnimationClip | undefined]>) {
      if (clip && runtime.bindActionClip(k, clip, true, opts?.boundClipUrls?.[k])) {
        boundCount += 1;
      }
    }
    // Authored fallback gestures are separate from uploaded assets. Real clips always win.
    if (!isNpc) localActions = bindLocalFallbacks(runtime, modelRoot, boundClips.idle, opts?.boundClipUrls?.idle);
    mixamoRuntime = runtime;
    root.userData.hasMixamo = true;
    root.userData.mixamoModelId = modelId;
    root.userData.mixamoClipCount = Math.max(boundCount, runtime.getAvailableActions().length - localActions.length);
    root.userData.vloLocalActionCount = localActions.length;
    runtime.play('idle', 0.14, 1);
    if (opts?.phaseSeed !== undefined) runtime.randomizePhase(opts.phaseSeed);
    currentAnimState = 'idle';
  };

  const attachMixamoModel = (
    modelRoot: THREE.Group,
    clips: THREE.AnimationClip[],
    opts?: { scale?: number; rotationY?: number; offsetY?: number }
  ) => {
    clearMixamoModel();
    const box = new THREE.Box3().setFromObject(modelRoot);
    const size = new THREE.Vector3();
    const center = new THREE.Vector3();
    box.getSize(size);
    box.getCenter(center);

    const targetHeight = isFemale ? 1.66 : 1.74;
    const baseScale = targetHeight / Math.max(0.01, size.y);
    const s = baseScale * (opts?.scale ?? 1);

    const wrapper = new THREE.Group();
    const clone = modelRoot.clone(true);
    clone.scale.setScalar(s);
    clone.position.set(-center.x * s, -box.min.y * s + (opts?.offsetY ?? 0), -center.z * s);
    clone.rotation.y = opts?.rotationY ?? 0;
    clone.traverse((child) => {
      if (child instanceof THREE.Mesh) {
        child.userData.isCustomGltf = true;
        child.userData.assetId = 'mixamo-character';
      }
    });
    wrapper.add(clone);
    root.add(wrapper);
    mixamoWrapper = wrapper;
    bodyGroup.visible = false;
    currentModelId = 'legacy-mixamo';
    root.userData.hasMixamo = true;
    root.userData.mixamoModelId = currentModelId;
    root.userData.mixamoClipCount = clips.length;

    if (clips.length > 0) {
      mixamoController = new MixamoAnimationController(clone, clips);
      mixamoController.playState('idle', 0.15);
    }
  };

  const cancelMixamoAction = () => { manualActionKey = null; manualActionTimer = 0; };
  const getAvailableMixamoActions = () => mixamoRuntime?.getAvailableActions() ?? (mixamoController ? [] : [...BUILTIN_ACTIONS]);
  const getLocalActions = () => mixamoRuntime ? [...localActions] : mixamoController ? [] : [...BUILTIN_ACTIONS];
  const triggerMixamoAction = (action: MixamoActionKey, fadeSec = 0.18): boolean => {
    if (mixamoRuntime ? !mixamoRuntime.hasAction(action) : mixamoController || !BUILTIN_ACTIONS.includes(action)) return false;
    if (action === 'idle') cancelMixamoAction();
    else {
      manualActionKey = action;
      manualActionTimer = MIXAMO_ACTION_MAP[action].loop ? 6 : Math.max(0.2, mixamoRuntime?.getActionDuration(action) ?? motionDuration(action));
    }
    currentAnimState = action;
    lastPoseAction = 'idle'; poseElapsed = 0;
    return mixamoRuntime ? mixamoRuntime.play(action, fadeSec, 1, true) : true;
  };

  const getModelId = () => currentModelId;
  const getAnimState = () => currentAnimState;
  const hasMixamo = () => Boolean(mixamoRuntime || mixamoController);

  const animate: CharacterRig['animate'] = ({
    dt,
    time,
    speed,
    maxSpeed,
    isGrounded,
    verticalVel,
    isSprinting = false,
    pose = 'locomotion',
    riderLean = 0,
    forcedAnimState = null,
  }) => {
    const k = 1 - Math.exp(-12 * dt);
    riderIK?.restore();
    const riding = pose === 'ride_moto' || pose === 'ride_bike';
    root.rotation.z = riding ? riderLean : 0;
    if (!riding) resetRiderLabels();

    if (chatTimer > 0) {
      chatTimer -= dt;
      if (chatTimer <= 0) clearChatBubble();
    }
    if (emoteTimer > 0) {
      emoteTimer -= dt;
      if (emoteTimer <= 0 || speed > 0.65 || !isGrounded || pose !== 'locomotion') activeEmote = null;
    }
    if (manualActionTimer > 0) {
      manualActionTimer -= dt;
      if (manualActionTimer <= 0 || speed > 0.45) {
        manualActionKey = null;
        manualActionTimer = 0;
      }
    }
    if (isSpeaking && micSprite.visible) {
      const s = 0.31 + Math.sin(time * 9.5) * 0.035;
      micSprite.scale.set(s, s, 1);
    }

    // Compute canonical catalog-based Mixamo state (also synced over Multiplayer)
    let desired: MixamoActionKey = 'idle';
    let timeScale = 1;
    if (riding) {
      desired = 'ride';
    } else if (forcedAnimState && !(activeEmote && isGrounded && speed < 0.65 && pose === 'locomotion')) {
      desired = forcedAnimState;
      if (desired === 'walk') timeScale = THREE.MathUtils.clamp(Math.max(speed, 1.3) / 1.55, 0.78, 1.55);
      else if (desired === 'run' || desired === 'sprint') timeScale = THREE.MathUtils.clamp(Math.max(speed, 4.2) / 4.6, 0.85, 1.45);
    } else if (pose === 'sit') {
      desired = 'sit';
    } else if (!isGrounded) {
      desired = 'jump';
    } else if (activeEmote === 'wave' || activeEmote === 'greet') {
      desired = activeEmote === 'greet' && mixamoRuntime?.hasAction('greet') ? 'greet' : 'wave';
    } else if (activeEmote === 'handshake' || activeEmote === 'hug') {
      desired = activeEmote;
    } else if (manualActionKey && speed < 0.35) {
      desired = manualActionKey;
    } else if (isSpeaking && speed < 0.25) {
      desired = 'talk';
    } else if (isSprinting && speed > 5.2) {
      desired = speed > Math.max(6.4, maxSpeed * 0.88) ? 'sprint' : 'run';
      timeScale = THREE.MathUtils.clamp(speed / 5.4, 0.88, 1.4);
    } else if (speed > 5.6) {
      desired = 'run';
      timeScale = THREE.MathUtils.clamp(speed / 5.2, 0.88, 1.38);
    } else if (speed > 0.14) {
      desired = 'walk';
      // Sync stride speed naturally to world speed (keeps Mixamo foot-slide minimal)
      timeScale = THREE.MathUtils.clamp(speed / 2.25, 0.72, 1.65);
    }
    currentAnimState = desired;
    root.userData.animState = desired;

    // Drive new catalog-based MixamoRuntimeAnimator with smooth crossfade + In-Place foot-slide mitigation
    if (mixamoRuntime && mixamoWrapper) {
      const fadeSec =
        desired === 'idle' ? 0.26 : desired === 'run' || desired === 'sprint' ? 0.22 : 0.24;
      mixamoRuntime.play(desired, fadeSec, timeScale);
      mixamoRuntime.update(dt);
      if (riderIK && (pose === 'ride_moto' || pose === 'ride_bike')) {
        const labelY = riderIK.apply(pose);
        if (labelY !== null) {
          nameSprite.position.y = labelY;
          chatSprite.position.y = labelY + 0.5;
          micSprite.position.y = labelY + 0.04;
        }
      }
      return;
    }

    // Backward compatibility with legacy AssetManagerMixamoController
    if (mixamoController && mixamoWrapper) {
      let legacy: MixamoAnimState = 'idle';
      if (desired === 'sit' || desired === 'ride' || desired === 'drive') legacy = 'sit';
      else if (desired === 'jump') legacy = 'jump';
      else if (desired === 'wave' || desired === 'handshake') legacy = 'wave';
      else if (desired === 'talk') legacy = 'talk';
      else if (desired === 'sprint') legacy = 'sprint';
      else if (desired === 'run') legacy = 'run';
      else if (desired === 'walk') legacy = 'walk';
      mixamoController.playState(legacy, 0.2);
      mixamoController.update(dt);
      return;
    }

    if (pose !== 'locomotion' || !isGrounded) {
      for (const group of [leftArm.shoulder, rightArm.shoulder, leftLeg.hip, rightLeg.hip, bodyGroup, headGroup]) {
        group.rotation.y = THREE.MathUtils.lerp(group.rotation.y, 0, k);
        group.rotation.z = THREE.MathUtils.lerp(group.rotation.z, 0, k);
      }
    }
    if (pose === 'sit' || (desired === 'sit' && speed < 0.35)) {
      bodyGroup.position.y = THREE.MathUtils.lerp(bodyGroup.position.y, -0.34, k);
      bodyGroup.rotation.x = THREE.MathUtils.lerp(bodyGroup.rotation.x, -0.04, k);
      leftLeg.hip.rotation.x = THREE.MathUtils.lerp(leftLeg.hip.rotation.x, -1.48, k);
      rightLeg.hip.rotation.x = THREE.MathUtils.lerp(rightLeg.hip.rotation.x, -1.48, k);
      leftLeg.knee.rotation.x = THREE.MathUtils.lerp(leftLeg.knee.rotation.x, 1.48, k);
      rightLeg.knee.rotation.x = THREE.MathUtils.lerp(rightLeg.knee.rotation.x, 1.48, k);
      leftArm.shoulder.rotation.x = THREE.MathUtils.lerp(leftArm.shoulder.rotation.x, -0.35, k);
      rightArm.shoulder.rotation.x = THREE.MathUtils.lerp(rightArm.shoulder.rotation.x, -0.35, k);
      leftArm.elbow.rotation.x = THREE.MathUtils.lerp(leftArm.elbow.rotation.x, -0.82, k);
      rightArm.elbow.rotation.x = THREE.MathUtils.lerp(rightArm.elbow.rotation.x, -0.82, k);
      return;
    }

    if (pose === 'ride_moto' || pose === 'ride_bike') {
      const lean = pose === 'ride_bike' ? 0.28 : 0.12;
      bodyGroup.position.y = THREE.MathUtils.lerp(bodyGroup.position.y, -0.08, k);
      bodyGroup.rotation.x = THREE.MathUtils.lerp(bodyGroup.rotation.x, lean, k);
      leftLeg.hip.rotation.x = THREE.MathUtils.lerp(leftLeg.hip.rotation.x, -0.85, k);
      rightLeg.hip.rotation.x = THREE.MathUtils.lerp(rightLeg.hip.rotation.x, -0.85, k);
      leftLeg.knee.rotation.x = THREE.MathUtils.lerp(leftLeg.knee.rotation.x, 1.02, k);
      rightLeg.knee.rotation.x = THREE.MathUtils.lerp(rightLeg.knee.rotation.x, 1.02, k);
      leftArm.shoulder.rotation.x = THREE.MathUtils.lerp(leftArm.shoulder.rotation.x, -0.82, k);
      rightArm.shoulder.rotation.x = THREE.MathUtils.lerp(rightArm.shoulder.rotation.x, -0.82, k);
      leftArm.elbow.rotation.x = THREE.MathUtils.lerp(leftArm.elbow.rotation.x, -0.32, k);
      rightArm.elbow.rotation.x = THREE.MathUtils.lerp(rightArm.elbow.rotation.x, -0.32, k);
      return;
    }

    if (!isGrounded) {
      const tLeg = THREE.MathUtils.clamp(-verticalVel * 0.06, -0.35, 0.35);
      bodyGroup.position.y = THREE.MathUtils.lerp(bodyGroup.position.y, 0.04, k);
      bodyGroup.rotation.x = THREE.MathUtils.lerp(bodyGroup.rotation.x, 0.08, k);
      leftLeg.hip.rotation.x = THREE.MathUtils.lerp(leftLeg.hip.rotation.x, -0.45 + tLeg, k);
      rightLeg.hip.rotation.x = THREE.MathUtils.lerp(rightLeg.hip.rotation.x, 0.25 - tLeg, k);
      leftLeg.knee.rotation.x = THREE.MathUtils.lerp(leftLeg.knee.rotation.x, 0.65, k);
      rightLeg.knee.rotation.x = THREE.MathUtils.lerp(rightLeg.knee.rotation.x, 0.45, k);
      leftArm.shoulder.rotation.x = THREE.MathUtils.lerp(leftArm.shoulder.rotation.x, -0.58, k);
      rightArm.shoulder.rotation.x = THREE.MathUtils.lerp(rightArm.shoulder.rotation.x, -0.45, k);
      leftArm.elbow.rotation.x = THREE.MathUtils.lerp(leftArm.elbow.rotation.x, -0.4, k);
      rightArm.elbow.rotation.x = THREE.MathUtils.lerp(rightArm.elbow.rotation.x, -0.4, k);
      return;
    }

    const ratio = Math.min(1, speed / Math.max(0.1, maxSpeed));
    if (ratio > 0.04) {
      const freq = 6.2 + ratio * 6.8;
      stridePhase += dt * freq;
      const swing = Math.sin(stridePhase) * (0.28 + ratio * 0.48);
      const bob = Math.abs(Math.cos(stridePhase)) * (0.025 + ratio * 0.042);

      leftLeg.hip.rotation.x = swing;
      rightLeg.hip.rotation.x = -swing;
      leftLeg.knee.rotation.x = Math.max(0, -swing * 0.85) + (ratio > 0.6 ? 0.22 : 0.06);
      rightLeg.knee.rotation.x = Math.max(0, swing * 0.85) + (ratio > 0.6 ? 0.22 : 0.06);

      leftArm.shoulder.rotation.x = -swing * 0.78;
      leftArm.elbow.rotation.x = -0.18 - Math.max(0, swing) * 0.45;

      if (umbrellaMesh.visible) {
        rightArm.shoulder.rotation.x = -0.68 + swing * 0.06;
        rightArm.elbow.rotation.x = -0.52;
      } else if (coffeeCupMesh.visible) {
        rightArm.shoulder.rotation.x = -0.42 + swing * 0.1;
        rightArm.elbow.rotation.x = -0.78;
      } else {
        rightArm.shoulder.rotation.x = swing * 0.78;
        rightArm.elbow.rotation.x = -0.18 - Math.max(0, -swing) * 0.45;
      }

      bodyGroup.position.y = THREE.MathUtils.lerp(bodyGroup.position.y, bob, k);
      bodyGroup.rotation.x = THREE.MathUtils.lerp(bodyGroup.rotation.x, ratio * 0.12, k);
    } else {
      const breath = Math.sin(time * 2.1) * 0.012;
      bodyGroup.position.y = THREE.MathUtils.lerp(bodyGroup.position.y, breath, k);
      bodyGroup.rotation.x = THREE.MathUtils.lerp(bodyGroup.rotation.x, 0, k);
      leftLeg.hip.rotation.x = THREE.MathUtils.lerp(leftLeg.hip.rotation.x, 0, k);
      rightLeg.hip.rotation.x = THREE.MathUtils.lerp(rightLeg.hip.rotation.x, 0, k);
      leftLeg.knee.rotation.x = THREE.MathUtils.lerp(leftLeg.knee.rotation.x, 0.04, k);
      rightLeg.knee.rotation.x = THREE.MathUtils.lerp(rightLeg.knee.rotation.x, 0.04, k);
      leftArm.shoulder.rotation.x = THREE.MathUtils.lerp(leftArm.shoulder.rotation.x, Math.sin(time * 1.4) * 0.03, k);
      leftArm.elbow.rotation.x = THREE.MathUtils.lerp(leftArm.elbow.rotation.x, -0.12, k);
      rightArm.shoulder.rotation.x = THREE.MathUtils.lerp(
        rightArm.shoulder.rotation.x,
        umbrellaMesh.visible ? -0.68 : coffeeCupMesh.visible ? -0.42 : -Math.sin(time * 1.4) * 0.03,
        k
      );
      rightArm.elbow.rotation.x = THREE.MathUtils.lerp(
        rightArm.elbow.rotation.x,
        umbrellaMesh.visible ? -0.55 : coffeeCupMesh.visible ? -0.82 : -0.12,
        k
      );
    }

    // Procedural gestures on the built-in avatar, including network-synced actions.
    if (desired !== lastPoseAction) { lastPoseAction = desired; poseElapsed = 0; }
    else poseElapsed += dt;
    const length = motionDuration(desired);
    const phase = MIXAMO_ACTION_MAP[desired].loop ? (poseElapsed % length) / length : Math.min(1, poseElapsed / length);
    const gesture = sampleAvatarPose(desired, phase);
    const joints = [
      ['leftarm', leftArm.shoulder], ['rightarm', rightArm.shoulder],
      ['leftforearm', leftArm.elbow], ['rightforearm', rightArm.elbow],
      ['leftupleg', leftLeg.hip], ['rightupleg', rightLeg.hip],
      ['leftleg', leftLeg.knee], ['rightleg', rightLeg.knee],
      ['spine', bodyGroup], ['head', headGroup],
    ] as const;
    for (const [name, joint] of joints) {
      const angle = gesture[name];
      if (angle && speed < 0.45) {
        joint.rotation.x = THREE.MathUtils.lerp(joint.rotation.x, angle[0], k);
      } else if (name === 'head') joint.rotation.x = THREE.MathUtils.lerp(joint.rotation.x, 0, k);
      joint.rotation.y = THREE.MathUtils.lerp(joint.rotation.y, angle && speed < 0.45 ? angle[1] : 0, k);
      joint.rotation.z = THREE.MathUtils.lerp(joint.rotation.z, angle && speed < 0.45 ? angle[2] : 0, k);
    }

  };

  return {
    root,
    bodyGroup,
    headGroup,
    leftShoulder: leftArm.shoulder,
    leftElbow: leftArm.elbow,
    rightShoulder: rightArm.shoulder,
    rightElbow: rightArm.elbow,
    leftHip: leftLeg.hip,
    leftKnee: leftLeg.knee,
    rightHip: rightLeg.hip,
    rightKnee: rightLeg.knee,
    helmetMesh,
    coffeeCupMesh,
    umbrellaMesh,
    shadowPlane,
    nameSprite,
    updateAppearance,
    updateEquipped,
    setLabel,
    setEmote,
    setSpeaking,
    showChatBubble,
    clearChatBubble,
    setLod,
    attachMixamoModel,
    attachMixamoBundle,
    triggerMixamoAction,
    getAvailableMixamoActions,
    getLocalActions,
    cancelMixamoAction,
    getModelId,
    getAnimState,
    hasMixamo,
    clearMixamoModel,
    animate,
  };
}
