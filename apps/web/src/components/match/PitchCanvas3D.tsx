import { useEffect, useMemo, useRef, useState } from 'react';
import * as THREE from 'three';
import {
  GOAL_HEIGHT,
  GOAL_WIDTH,
  PITCH_LENGTH,
  PITCH_WIDTH,
  type HighlightMode,
  type MatchEvent,
  type MatchPhase,
  type MatchTickFrame,
} from '@fm-web/engine';
import {
  interpolateMatchFrame,
  resolveTeamKitColors,
  type PitchClubVisual,
} from './PitchCanvas.js';
import { MATCH_3D_CAMERAS, type Match3DCameraMode } from './match3dTypes.js';

export { MATCH_3D_CAMERAS, type Match3DCameraMode };

export interface PitchCanvas3DProps {
  latestFrame: MatchTickFrame | null;
  homeClub: PitchClubVisual;
  awayClub: PitchClubVisual;
  events: MatchEvent[];
  isPlaying: boolean;
  speed: 1 | 2 | 4 | 8;
  highlightMode: HighlightMode;
  highlightActive?: boolean;
  phase: MatchPhase;
  cameraMode: Match3DCameraMode;
}

interface Vec3Tuple {
  x: number;
  y: number;
  z: number;
}

export interface CameraPose3D {
  position: Vec3Tuple;
  lookAt: Vec3Tuple;
}

interface FrameBufferState {
  prevFrame: MatchTickFrame | null;
  nextFrame: MatchTickFrame | null;
  receivedAtMs: number;
  durationMs: number;
}

interface PlayerMeshRig {
  group: THREE.Group;
  bodyGroup: THREE.Group;
  leftLeg: THREE.Mesh;
  rightLeg: THREE.Mesh;
  torso: THREE.Mesh;
  shorts: THREE.Mesh;
  trim: THREE.Mesh;
  ring: THREE.Mesh;
  labelSprite: THREE.Sprite;
  colorKey: string;
  shirtNumber: number;
}

const HALF_L = PITCH_LENGTH / 2;
const HALF_W = PITCH_WIDTH / 2;

function clamp(v: number, min: number, max: number): number {
  if (!Number.isFinite(v)) return min;
  return v < min ? min : v > max ? max : v;
}

/**
 * Converts engine pitch coordinates (`x` length, `y` width, `z` height in meters)
 * into centered Three.js world space (`X` length, `Y` up/height, `Z` width).
 */
export function toWorld3DCoords(x: number, y: number, z = 0): Vec3Tuple {
  return {
    x: x - HALF_L,
    y: Math.max(0, z),
    z: y - HALF_W,
  };
}

/**
 * Computes target camera position and look-at coordinates for each Stylized Broadcast 3D angle.
 */
export function computeMatch3DCameraPose(
  cameraMode: Match3DCameraMode,
  ballX: number,
  ballY: number,
  ballZ: number,
): CameraPose3D {
  const worldBall = toWorld3DCoords(ballX, ballY, ballZ);
  const bx = clamp(worldBall.x, -HALF_L + 4, HALF_L - 4);
  const bz = clamp(worldBall.z, -HALF_W + 4, HALF_W - 4);
  const by = clamp(worldBall.y, 0, 8);

  switch (cameraMode) {
    case 'tactical':
      return {
        position: { x: bx * 0.25, y: 52, z: 58 },
        lookAt: { x: bx * 0.22, y: 0, z: bz * 0.15 },
      };
    case 'behind_goal': {
      // Stand behind the end opposite the ball's current half for clean attacking sightlines
      const behindSign = bx >= 0 ? -1 : 1;
      return {
        position: {
          x: behindSign * (HALF_L + 16),
          y: 16,
          z: bz * 0.35,
        },
        lookAt: {
          x: bx * 0.45 - behindSign * 14,
          y: Math.max(0.5, by * 0.4),
          z: bz * 0.45,
        },
      };
    }
    case 'ball_cam':
      return {
        position: {
          x: clamp(bx - Math.sign(bx || 1) * 14, -HALF_L - 10, HALF_L + 10),
          y: 10.5 + by * 0.35,
          z: clamp(bz + 19, -HALF_W - 14, HALF_W + 24),
        },
        lookAt: {
          x: bx,
          y: Math.max(0.6, by * 0.6),
          z: bz,
        },
      };
    case 'broadcast':
    default:
      return {
        position: {
          x: bx * 0.62,
          y: 23.5,
          z: HALF_W + 24 + bz * 0.16,
        },
        lookAt: {
          x: bx * 0.72,
          y: Math.max(0.4, by * 0.35),
          z: bz * 0.42,
        },
      };
  }
}

function createPitchTexture(): THREE.CanvasTexture | null {
  if (typeof document === 'undefined') return null;
  const w = 1024;
  const h = 682;
  const canvas = document.createElement('canvas');
  canvas.width = w;
  canvas.height = h;
  const ctx = canvas.getContext('2d');
  if (!ctx) return null;

  // Mowed turf stripes
  const stripes = 18;
  const sw = w / stripes;
  for (let i = 0; i < stripes; i++) {
    ctx.fillStyle = i % 2 === 0 ? '#1f7a3c' : '#1b6d35';
    ctx.fillRect(i * sw, 0, sw + 1, h);
  }

  // Subtle darker outer apron
  const padX = (w / (PITCH_LENGTH + 8)) * 4;
  const padY = (h / (PITCH_WIDTH + 8)) * 4;
  ctx.fillStyle = '#155429';
  ctx.fillRect(0, 0, w, padY);
  ctx.fillRect(0, h - padY, w, padY);
  ctx.fillRect(0, 0, padX, h);
  ctx.fillRect(w - padX, 0, padX, h);

  const innerW = w - padX * 2;
  const innerH = h - padY * 2;
  const mx = (m: number) => padX + (m / PITCH_LENGTH) * innerW;
  const my = (m: number) => padY + (m / PITCH_WIDTH) * innerH;
  const sx = innerW / PITCH_LENGTH;

  ctx.strokeStyle = 'rgba(255, 255, 255, 0.92)';
  ctx.lineWidth = 3;
  ctx.strokeRect(padX, padY, innerW, innerH);

  // Halfway line & center circle
  ctx.beginPath();
  ctx.moveTo(w / 2, padY);
  ctx.lineTo(w / 2, h - padY);
  ctx.stroke();

  ctx.beginPath();
  ctx.arc(w / 2, h / 2, 9.15 * sx, 0, Math.PI * 2);
  ctx.stroke();

  ctx.fillStyle = '#ffffff';
  ctx.beginPath();
  ctx.arc(w / 2, h / 2, 3.5, 0, Math.PI * 2);
  ctx.fill();

  // Penalty boxes & 6-yard boxes
  const boxW = 16.5 * sx;
  const boxH = (40.32 / PITCH_WIDTH) * innerH;
  const sixW = 5.5 * sx;
  const sixH = (18.32 / PITCH_WIDTH) * innerH;

  // Left
  ctx.strokeRect(padX, h / 2 - boxH / 2, boxW, boxH);
  ctx.strokeRect(padX, h / 2 - sixH / 2, sixW, sixH);
  ctx.beginPath();
  ctx.arc(mx(11), my(PITCH_WIDTH / 2), 3, 0, Math.PI * 2);
  ctx.fill();

  // Right
  ctx.strokeRect(w - padX - boxW, h / 2 - boxH / 2, boxW, boxH);
  ctx.strokeRect(w - padX - sixW, h / 2 - sixH / 2, sixW, sixH);
  ctx.beginPath();
  ctx.arc(mx(PITCH_LENGTH - 11), my(PITCH_WIDTH / 2), 3, 0, Math.PI * 2);
  ctx.fill();

  // Penalty arcs
  ctx.beginPath();
  ctx.arc(mx(11), my(PITCH_WIDTH / 2), 9.15 * sx, -0.64, 0.64);
  ctx.stroke();
  ctx.beginPath();
  ctx.arc(mx(PITCH_LENGTH - 11), my(PITCH_WIDTH / 2), 9.15 * sx, Math.PI - 0.64, Math.PI + 0.64);
  ctx.stroke();

  const texture = new THREE.CanvasTexture(canvas);
  texture.colorSpace = THREE.SRGBColorSpace;
  texture.anisotropy = 4;
  return texture;
}

function createShirtSprite(number: number, textColor: string, bgColor: string): THREE.Sprite {
  const canvas = document.createElement('canvas');
  canvas.width = 64;
  canvas.height = 64;
  const ctx = canvas.getContext('2d');
  if (ctx) {
    ctx.fillStyle = bgColor;
    ctx.beginPath();
    ctx.arc(32, 32, 24, 0, Math.PI * 2);
    ctx.fill();
    ctx.strokeStyle = 'rgba(255,255,255,0.65)';
    ctx.lineWidth = 3;
    ctx.stroke();
    ctx.fillStyle = textColor;
    ctx.font = 'bold 28px ui-sans-serif, system-ui, sans-serif';
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillText(String(number), 32, 33);
  }
  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  const mat = new THREE.SpriteMaterial({ map: tex, transparent: true, depthTest: false });
  const sprite = new THREE.Sprite(mat);
  sprite.scale.set(1.25, 1.25, 1);
  sprite.position.set(0, 3.05, 0);
  sprite.renderOrder = 10;
  return sprite;
}

function buildGoalMesh(sideSign: -1 | 1): { group: THREE.Group; net: THREE.Mesh } {
  const g = new THREE.Group();
  const postMat = new THREE.MeshStandardMaterial({ color: 0xf8fafc, roughness: 0.3, metalness: 0.25 });
  const netMat = new THREE.MeshBasicMaterial({
    color: 0xe2e8f0,
    wireframe: true,
    transparent: true,
    opacity: 0.32,
  });

  const postGeo = new THREE.CylinderGeometry(0.11, 0.11, GOAL_HEIGHT, 8);
  const leftPost = new THREE.Mesh(postGeo, postMat);
  leftPost.position.set(0, GOAL_HEIGHT / 2, -GOAL_WIDTH / 2);
  const rightPost = new THREE.Mesh(postGeo, postMat);
  rightPost.position.set(0, GOAL_HEIGHT / 2, GOAL_WIDTH / 2);

  const crossbarGeo = new THREE.CylinderGeometry(0.11, 0.11, GOAL_WIDTH + 0.2, 8);
  crossbarGeo.rotateX(Math.PI / 2);
  const crossbar = new THREE.Mesh(crossbarGeo, postMat);
  crossbar.position.set(0, GOAL_HEIGHT, 0);

  const depth = 2.4;
  const netBox = new THREE.Mesh(new THREE.BoxGeometry(depth, GOAL_HEIGHT, GOAL_WIDTH), netMat);
  netBox.position.set(sideSign * (depth / 2), GOAL_HEIGHT / 2, 0);

  g.add(leftPost, rightPost, crossbar, netBox);
  g.position.set(sideSign * HALF_L, 0, 0);
  return { group: g, net: netBox };
}

function buildStadiumEnvironment(
  scene: THREE.Scene,
  homeColorHex: number,
): { leftNet: THREE.Mesh; rightNet: THREE.Mesh } {
  // Base dark ground plane outside stadium
  const ground = new THREE.Mesh(
    new THREE.PlaneGeometry(340, 260),
    new THREE.MeshStandardMaterial({ color: 0x0e1622, roughness: 1 }),
  );
  ground.rotation.x = -Math.PI / 2;
  ground.position.y = -0.06;
  scene.add(ground);

  // Turf with pitch markings
  const pitchTex = createPitchTexture();
  const pitchMat = pitchTex
    ? new THREE.MeshStandardMaterial({ map: pitchTex, roughness: 0.92, metalness: 0.0 })
    : new THREE.MeshStandardMaterial({ color: 0x1c7238, roughness: 0.92 });
  const pitch = new THREE.Mesh(new THREE.PlaneGeometry(PITCH_LENGTH + 8, PITCH_WIDTH + 8), pitchMat);
  pitch.rotation.x = -Math.PI / 2;
  pitch.receiveShadow = true;
  scene.add(pitch);

  // Perimeter LED boards
  const boardMat = new THREE.MeshStandardMaterial({ color: 0x111a2b, emissive: homeColorHex, emissiveIntensity: 0.18 });
  const northBoard = new THREE.Mesh(new THREE.BoxGeometry(PITCH_LENGTH + 8, 1.0, 0.35), boardMat);
  northBoard.position.set(0, 0.5, -(HALF_W + 4.2));
  const southBoard = northBoard.clone();
  southBoard.position.z = HALF_W + 4.2;
  const westBoard = new THREE.Mesh(new THREE.BoxGeometry(0.35, 1.0, PITCH_WIDTH + 8), boardMat);
  westBoard.position.set(-(HALF_L + 4.2), 0.5, 0);
  const eastBoard = westBoard.clone();
  eastBoard.position.x = HALF_L + 4.2;
  scene.add(northBoard, southBoard, westBoard, eastBoard);

  // Goals & nets
  const leftGoal = buildGoalMesh(-1);
  const rightGoal = buildGoalMesh(1);
  scene.add(leftGoal.group, rightGoal.group);

  // Stylized low-poly tiered stands
  const standConcrete = new THREE.MeshStandardMaterial({ color: 0x202b3d, roughness: 0.9 });
  const standLower = new THREE.MeshStandardMaterial({ color: 0x2c3b54, roughness: 0.85 });
  const standAccent = new THREE.MeshStandardMaterial({ color: homeColorHex, roughness: 0.75 });

  const addStand = (w: number, h: number, d: number, x: number, y: number, z: number, mat: THREE.Material) => {
    const m = new THREE.Mesh(new THREE.BoxGeometry(w, h, d), mat);
    m.position.set(x, y, z);
    m.receiveShadow = true;
    scene.add(m);
  };

  // North & South stands
  addStand(PITCH_LENGTH + 26, 4.5, 9, 0, 2.25, -(HALF_W + 10.5), standLower);
  addStand(PITCH_LENGTH + 30, 8.5, 7, 0, 6.2, -(HALF_W + 17.5), standConcrete);
  addStand(PITCH_LENGTH + 30, 1.1, 7.4, 0, 10.8, -(HALF_W + 17.5), standAccent);

  addStand(PITCH_LENGTH + 26, 4.2, 8.5, 0, 2.1, HALF_W + 10.5, standLower);
  // Keep south upper tier lower so Broadcast camera has unobstructed view
  addStand(PITCH_LENGTH + 28, 3.0, 5.5, 0, 4.5, HALF_W + 16.5, standConcrete);

  // East & West stands
  addStand(9, 4.5, PITCH_WIDTH + 14, -(HALF_L + 10.5), 2.25, 0, standLower);
  addStand(7, 8.0, PITCH_WIDTH + 18, -(HALF_L + 17.5), 6.0, 0, standConcrete);
  addStand(7.4, 1.0, PITCH_WIDTH + 18, -(HALF_L + 17.5), 10.3, 0, standAccent);

  addStand(9, 4.5, PITCH_WIDTH + 14, HALF_L + 10.5, 2.25, 0, standLower);
  addStand(7, 8.0, PITCH_WIDTH + 18, HALF_L + 17.5, 6.0, 0, standConcrete);
  addStand(7.4, 1.0, PITCH_WIDTH + 18, HALF_L + 17.5, 10.3, 0, standAccent);

  // 4 corner floodlight towers
  const poleMat = new THREE.MeshStandardMaterial({ color: 0x475569, metalness: 0.5, roughness: 0.45 });
  const lampMat = new THREE.MeshBasicMaterial({ color: 0xfff8e1 });
  const corners = [
    [-HALF_L - 14, -HALF_W - 14],
    [HALF_L + 14, -HALF_W - 14],
    [-HALF_L - 14, HALF_W + 14],
    [HALF_L + 14, HALF_W + 14],
  ];
  for (const [cx, cz] of corners) {
    const pole = new THREE.Mesh(new THREE.CylinderGeometry(0.45, 0.7, 30, 8), poleMat);
    pole.position.set(cx, 15, cz);
    const head = new THREE.Mesh(new THREE.BoxGeometry(5.2, 2.2, 1.2), lampMat);
    head.position.set(cx, 30, cz);
    head.lookAt(0, 0, 0);
    scene.add(pole, head);
  }
  return { leftNet: leftGoal.net, rightNet: rightGoal.net };
}

function createPlayerRig(fillHex: number, trimHex: number, textHex: number, shirtNumber: number): PlayerMeshRig {
  const group = new THREE.Group();
  const bodyGroup = new THREE.Group();

  const skinMat = new THREE.MeshStandardMaterial({ color: 0xf1c27d, roughness: 0.65 });
  const jerseyMat = new THREE.MeshStandardMaterial({ color: fillHex, roughness: 0.55 });
  const trimMat = new THREE.MeshStandardMaterial({ color: trimHex, roughness: 0.5 });
  const shortsMat = new THREE.MeshStandardMaterial({ color: trimHex, roughness: 0.65 });
  const bootMat = new THREE.MeshStandardMaterial({ color: 0x0f172a, roughness: 0.8 });

  const leftLeg = new THREE.Mesh(new THREE.BoxGeometry(0.32, 0.82, 0.34), bootMat);
  leftLeg.position.set(-0.2, 0.42, 0);
  leftLeg.castShadow = true;

  const rightLeg = new THREE.Mesh(new THREE.BoxGeometry(0.32, 0.82, 0.34), bootMat);
  rightLeg.position.set(0.2, 0.42, 0);
  rightLeg.castShadow = true;

  const shorts = new THREE.Mesh(new THREE.BoxGeometry(0.84, 0.42, 0.54), shortsMat);
  shorts.position.set(0, 0.92, 0);
  shorts.castShadow = true;

  const torso = new THREE.Mesh(new THREE.BoxGeometry(0.92, 0.86, 0.58), jerseyMat);
  torso.position.set(0, 1.54, 0);
  torso.castShadow = true;

  const trim = new THREE.Mesh(new THREE.BoxGeometry(0.94, 0.14, 0.6), trimMat);
  trim.position.set(0, 1.88, 0);

  const head = new THREE.Mesh(new THREE.SphereGeometry(0.33, 10, 10), skinMat);
  head.position.set(0, 2.25, 0);
  head.castShadow = true;

  bodyGroup.add(leftLeg, rightLeg, shorts, torso, trim, head);

  // Glowing ground ring shown when player owns the ball
  const ring = new THREE.Mesh(
    new THREE.RingGeometry(0.85, 1.25, 24),
    new THREE.MeshBasicMaterial({ color: 0x34d399, side: THREE.DoubleSide, transparent: true, opacity: 0.9 }),
  );
  ring.rotation.x = -Math.PI / 2;
  ring.position.y = 0.04;
  ring.visible = false;

  const labelHex = `#${textHex.toString(16).padStart(6, '0')}`;
  const bgHex = `#${fillHex.toString(16).padStart(6, '0')}`;
  const labelSprite = createShirtSprite(shirtNumber, labelHex, bgHex);

  group.add(bodyGroup, ring, labelSprite);
  return {
    group,
    bodyGroup,
    leftLeg,
    rightLeg,
    torso,
    shorts,
    trim,
    ring,
    labelSprite,
    colorKey: `${fillHex}-${trimHex}`,
    shirtNumber,
  };
}

/**
 * Stylized Broadcast 3D pitch renderer powered by Three.js.
 * Consumes the exact same 10Hz `MatchTickFrame` stream as the 2D PixiJS renderer
 * (including real 3D ball `z` elevation, shadows, camera angles, and velocity stride animation).
 */
export function PitchCanvas3D({
  latestFrame,
  homeClub,
  awayClub,
  events,
  isPlaying,
  cameraMode,
}: PitchCanvas3DProps) {
  const containerRef = useRef<HTMLDivElement | null>(null);
  const [webglError, setWebglError] = useState<string | null>(null);

  const frameBufferRef = useRef<FrameBufferState>({
    prevFrame: null,
    nextFrame: null,
    receivedAtMs: performance.now(),
    durationMs: 110,
  });
  const cameraModeRef = useRef<Match3DCameraMode>(cameraMode);
  const isPlayingRef = useRef<boolean>(isPlaying);

  const kitPalette = useMemo(
    () => resolveTeamKitColors(homeClub, awayClub),
    [homeClub, awayClub],
  );
  const kitRef = useRef(kitPalette);

  useEffect(() => {
    cameraModeRef.current = cameraMode;
  }, [cameraMode]);

  useEffect(() => {
    isPlayingRef.current = isPlaying;
  }, [isPlaying]);

  useEffect(() => {
    kitRef.current = kitPalette;
  }, [kitPalette]);

  useEffect(() => {
    if (!latestFrame) return;
    const now = performance.now();
    const buf = frameBufferRef.current;
    const elapsed = clamp(now - buf.receivedAtMs, 40, 260);
    buf.prevFrame = buf.nextFrame;
    buf.nextFrame = latestFrame;
    buf.receivedAtMs = now;
    buf.durationMs = elapsed;
  }, [latestFrame]);

  // Brief celebratory goal flash badge + net ripple trigger for the latest goal/incident
  const goalFxRef = useRef<{ startedAtMs: number; scoringSide: 'home' | 'away' | null; lastEventId: string | null }>({
    startedAtMs: 0,
    scoringSide: null,
    lastEventId: null,
  });

  const latestGoalEvent = useMemo(() => {
    const last = events[events.length - 1];
    if (!last) return null;
    if (last.type === 'GOAL' || last.type === 'OWN_GOAL' || last.type === 'PENALTY_AWARDED' || last.type === 'RED_CARD') {
      return last;
    }
    return null;
  }, [events]);

  useEffect(() => {
    if (!latestGoalEvent) return;
    if (
      (latestGoalEvent.type === 'GOAL' || latestGoalEvent.type === 'OWN_GOAL') &&
      goalFxRef.current.lastEventId !== latestGoalEvent.id
    ) {
      goalFxRef.current = {
        startedAtMs: performance.now(),
        scoringSide: latestGoalEvent.side === 'away' ? 'away' : 'home',
        lastEventId: latestGoalEvent.id,
      };
    }
  }, [latestGoalEvent]);

  const ballOwner = useMemo(() => {
    if (!latestFrame?.ball.ownerPlayerId) return null;
    return latestFrame.players.find((p) => p.playerId === latestFrame.ball.ownerPlayerId) ?? null;
  }, [latestFrame]);

  useEffect(() => {
    const container = containerRef.current;
    if (!container) return;

    let renderer: THREE.WebGLRenderer;
    try {
      renderer = new THREE.WebGLRenderer({ antialias: true, powerPreference: 'high-performance' });
    } catch {
      try {
        renderer = new THREE.WebGLRenderer({ antialias: false });
      } catch {
        setWebglError('WebGL 3D view is unavailable in this browser. Switch back to 2D view.');
        return;
      }
    }

    setWebglError(null);
    renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 2));
    renderer.shadowMap.enabled = true;
    renderer.shadowMap.type = THREE.PCFShadowMap;
    renderer.setSize(container.clientWidth || 800, container.clientHeight || 480);
    renderer.domElement.style.width = '100%';
    renderer.domElement.style.height = '100%';
    renderer.domElement.style.display = 'block';
    container.innerHTML = '';
    container.appendChild(renderer.domElement);

    const handleContextLost = (e: Event) => {
      e.preventDefault();
      setWebglError('WebGL context was lost. Switch back to 2D view or reload.');
    };
    renderer.domElement.addEventListener('webglcontextlost', handleContextLost);

    const scene = new THREE.Scene();
    scene.background = new THREE.Color(0x0b1220);
    scene.fog = new THREE.Fog(0x0b1220, 125, 250);

    const camera = new THREE.PerspectiveCamera(
      42,
      (container.clientWidth || 800) / (container.clientHeight || 480),
      0.5,
      400,
    );
    camera.position.set(0, 24, HALF_W + 24);
    camera.lookAt(0, 0, 0);

    // Lighting
    const hemi = new THREE.HemisphereLight(0xcfe8ff, 0x1b4d2a, 0.95);
    scene.add(hemi);

    const sun = new THREE.DirectionalLight(0xfff5e0, 1.35);
    sun.position.set(35, 68, 42);
    sun.castShadow = true;
    sun.shadow.mapSize.set(1024, 1024);
    sun.shadow.camera.near = 10;
    sun.shadow.camera.far = 190;
    const d = 70;
    sun.shadow.camera.left = -d;
    sun.shadow.camera.right = d;
    sun.shadow.camera.top = d;
    sun.shadow.camera.bottom = -d;
    scene.add(sun);

    const { leftNet, rightNet } = buildStadiumEnvironment(scene, kitRef.current.home.fill);

    // Ball + grounded contact shadow
    const ballMesh = new THREE.Mesh(
      new THREE.SphereGeometry(0.32, 14, 14),
      new THREE.MeshStandardMaterial({ color: 0xffffff, roughness: 0.35, emissive: 0x334155, emissiveIntensity: 0.15 }),
    );
    ballMesh.castShadow = true;
    scene.add(ballMesh);

    const ballShadowMat = new THREE.MeshBasicMaterial({
      color: 0x000000,
      transparent: true,
      opacity: 0.42,
    });
    const ballShadow = new THREE.Mesh(new THREE.CircleGeometry(0.42, 16), ballShadowMat);
    ballShadow.rotation.x = -Math.PI / 2;
    ballShadow.position.y = 0.03;
    scene.add(ballShadow);

    const playerRigs = new Map<string, PlayerMeshRig>();
    const camPos = new THREE.Vector3(0, 24, HALF_W + 24);
    const camLook = new THREE.Vector3(0, 0, 0);

    const handleResize = () => {
      const w = container.clientWidth || 800;
      const h = container.clientHeight || 480;
      camera.aspect = w / h;
      camera.updateProjectionMatrix();
      renderer.setSize(w, h, false);
    };
    window.addEventListener('resize', handleResize);
    const resizeObserver =
      typeof ResizeObserver !== 'undefined' ? new ResizeObserver(handleResize) : null;
    resizeObserver?.observe(container);

    let rafId = 0;
    const animate = () => {
      rafId = window.requestAnimationFrame(animate);
      const now = performance.now();
      const buf = frameBufferRef.current;

      let ballX = HALF_L;
      let ballY = HALF_W;
      let ballZ = 0;

      if (buf.nextFrame) {
        const alpha = clamp((now - buf.receivedAtMs) / Math.max(35, buf.durationMs), 0, 1);
        const frame = interpolateMatchFrame(buf.prevFrame, buf.nextFrame, alpha, true);

        ballX = frame.ball.x;
        ballY = frame.ball.y;
        ballZ = frame.ball.z;

        const worldBall = toWorld3DCoords(ballX, ballY, ballZ);
        ballMesh.position.set(worldBall.x, worldBall.y + 0.32, worldBall.z);
        ballShadow.position.set(worldBall.x, 0.03, worldBall.z);
        const shadowScale = clamp(1 - worldBall.y * 0.06, 0.45, 1.0);
        ballShadow.scale.set(shadowScale, shadowScale, 1);
        ballShadowMat.opacity = clamp(0.44 - worldBall.y * 0.025, 0.14, 0.44);

        const activeIds = new Set<string>();
        const kits = kitRef.current;

        for (const p of frame.players) {
          activeIds.add(p.playerId);
          const kit = p.clubSide === 'home' ? kits.home : kits.away;
          let rig = playerRigs.get(p.playerId);
          if (!rig) {
            rig = createPlayerRig(kit.fill, kit.border, kit.text, p.shirtNumber);
            playerRigs.set(p.playerId, rig);
            scene.add(rig.group);
          }

          const wp = toWorld3DCoords(p.x, p.y, 0);
          rig.group.position.set(wp.x, 0, wp.z);
          rig.ring.visible = p.hasBall;

          const speedMag = Math.hypot(p.vx, p.vy);
          if (speedMag > 0.35) {
            const targetYaw = Math.atan2(p.vx, p.vy);
            rig.bodyGroup.rotation.y = targetYaw;
          } else {
            rig.bodyGroup.rotation.y = Math.atan2(worldBall.x - wp.x, worldBall.z - wp.z);
          }

          // Stride swing driven by velocity
          if ((isPlayingRef.current || speedMag > 0.45) && speedMag > 0.4) {
            const phaseAng = now * 0.015 * Math.min(2.2, 0.7 + speedMag * 0.18);
            const swing = Math.sin(phaseAng) * Math.min(0.65, speedMag * 0.08);
            rig.leftLeg.rotation.x = swing;
            rig.rightLeg.rotation.x = -swing;
            rig.bodyGroup.position.y = Math.abs(Math.cos(phaseAng)) * 0.09;
          } else {
            rig.leftLeg.rotation.x = 0;
            rig.rightLeg.rotation.x = 0;
            rig.bodyGroup.position.y = 0;
          }
        }

        // Remove substituted-off player meshes
        for (const [id, rig] of playerRigs.entries()) {
          if (!activeIds.has(id)) {
            scene.remove(rig.group);
            playerRigs.delete(id);
          }
        }
      }

      // Subtle goal-net ripple & brief celebration camera zoom for 1.8s after a goal
      const goalAge = now - goalFxRef.current.startedAtMs;
      const inGoalFx = goalFxRef.current.scoringSide !== null && goalAge >= 0 && goalAge < 1800;
      const ripple = inGoalFx ? 1 + Math.sin(goalAge * 0.032) * 0.16 * (1 - goalAge / 1800) : 1;
      rightNet.scale.set(goalFxRef.current.scoringSide === 'home' ? ripple : 1, 1, 1);
      leftNet.scale.set(goalFxRef.current.scoringSide === 'away' ? ripple : 1, 1, 1);

      const targetPose = computeMatch3DCameraPose(cameraModeRef.current, ballX, ballY, ballZ);
      const zoomFactor = inGoalFx ? 0.84 : 1;
      camPos.lerp(
        new THREE.Vector3(
          targetPose.position.x * zoomFactor + targetPose.lookAt.x * (1 - zoomFactor),
          targetPose.position.y * (inGoalFx ? 0.88 : 1),
          targetPose.position.z * zoomFactor + targetPose.lookAt.z * (1 - zoomFactor),
        ),
        0.08,
      );
      camLook.lerp(new THREE.Vector3(targetPose.lookAt.x, targetPose.lookAt.y, targetPose.lookAt.z), 0.12);
      camera.position.copy(camPos);
      camera.lookAt(camLook);

      renderer.render(scene, camera);
    };
    animate();

    return () => {
      window.cancelAnimationFrame(rafId);
      window.removeEventListener('resize', handleResize);
      resizeObserver?.disconnect();
      renderer.domElement.removeEventListener('webglcontextlost', handleContextLost);
      renderer.dispose();
    };
  }, []);

  if (webglError) {
    return (
      <div
        data-testid="pitch-3d-fallback"
        className="flex aspect-[16/10] w-full items-center justify-center rounded-lg border border-[#243045] bg-[#0c121e] p-6 text-center text-xs text-slate-300"
      >
        {webglError}
      </div>
    );
  }

  return (
    <div className="relative aspect-[16/10] w-full overflow-hidden rounded-lg border border-[#243045] bg-[#0b1220]">
      <div ref={containerRef} data-testid="pitch-canvas-3d" className="h-full w-full" />
      <div className="pointer-events-none absolute left-3 top-3 rounded bg-black/55 px-2 py-0.5 text-[10px] font-bold uppercase tracking-wider text-emerald-300 border border-emerald-500/30">
        3D Broadcast · {MATCH_3D_CAMERAS.find((c) => c.id === cameraMode)?.label ?? cameraMode}
      </div>
      {latestGoalEvent ? (
        <div className="pointer-events-none absolute right-3 top-3 rounded bg-amber-500/90 px-2.5 py-1 text-[11px] font-extrabold uppercase tracking-wider text-slate-950 shadow">
          {latestGoalEvent.type.replace(/_/g, ' ')}!
        </div>
      ) : null}
      {ballOwner ? (
        <div
          data-testid="pitch-3d-ball-owner"
          className="pointer-events-none absolute bottom-3 left-3 flex items-center gap-1.5 rounded border border-white/15 bg-black/65 px-2.5 py-1 text-[11px] font-semibold text-slate-100 shadow"
        >
          <span
            className="inline-block h-2 w-2 rounded-full"
            style={{
              backgroundColor:
                ballOwner.clubSide === 'home' ? homeClub.primaryColor : awayClub.primaryColor,
            }}
          />
          <span className="fm-tabular text-emerald-300">#{ballOwner.shirtNumber}</span>
          <span>{ballOwner.name}</span>
          <span className="text-[10px] uppercase text-slate-400">
            ({ballOwner.clubSide === 'home' ? homeClub.shortName : awayClub.shortName})
          </span>
        </div>
      ) : null}
    </div>
  );
}
