import { useEffect, useMemo, useRef, useState } from 'react';
import { Application, Container, Graphics, Text } from 'pixi.js';
import {
  GOAL_WIDTH,
  PITCH_LENGTH,
  PITCH_WIDTH,
  type HighlightMode,
  type MatchEvent,
  type MatchPhase,
  type MatchPlayerFrame,
  type MatchTickFrame,
} from '@fm-web/engine';

const GOAL_Y_MIN = PITCH_WIDTH / 2 - GOAL_WIDTH / 2;
const GOAL_Y_MAX = PITCH_WIDTH / 2 + GOAL_WIDTH / 2;

export interface PitchClubVisual {
  name: string;
  shortName: string;
  primaryColor: string;
  secondaryColor: string;
}

export interface PitchCanvasProps {
  latestFrame: MatchTickFrame | null;
  homeClub: PitchClubVisual;
  awayClub: PitchClubVisual;
  events: MatchEvent[];
  isPlaying: boolean;
  speed: 1 | 2 | 4 | 8;
  highlightMode: HighlightMode;
  highlightActive?: boolean;
  phase: MatchPhase;
}

interface KitPalette {
  fill: number;
  border: number;
  text: number;
}

interface FrameBufferState {
  prevFrame: MatchTickFrame | null;
  nextFrame: MatchTickFrame | null;
  receivedAtMs: number;
  durationMs: number;
  lastArrivalMs: number;
}

interface PlayerNode {
  container: Container;
  shadow: Graphics;
  halo: Graphics;
  body: Graphics;
  staminaArc: Graphics;
  shirtText: Text;
  cardBadge: Graphics;
  lastYellowCards: number;
  lastConditionBucket: number;
  lastColorKey: string;
  lastShirtNumber: number;
  lastScale: number;
}

interface IncidentVisual {
  title: string;
  subtitle: string;
  accentColor: number;
  startedAtMs: number;
  durationMs: number;
}

interface OffsideVisual {
  x: number;
  y: number;
  startedAtMs: number;
  durationMs: number;
}

interface BallTrailPoint {
  x: number;
  y: number;
  z: number;
  isShot: boolean;
}

interface PitchMetrics {
  width: number;
  height: number;
  scale: number;
  offsetX: number;
  offsetY: number;
  pitchPxW: number;
  pitchPxH: number;
}

const MARGIN_X_METERS = 5.5;
const MARGIN_Y_METERS = 4.5;
const VIEW_METERS_W = PITCH_LENGTH + MARGIN_X_METERS * 2;
const VIEW_METERS_H = PITCH_WIDTH + MARGIN_Y_METERS * 2;

function clamp(value: number, min: number, max: number): number {
  if (!Number.isFinite(value)) return min;
  return value < min ? min : value > max ? max : value;
}

function lerp(a: number, b: number, t: number): number {
  return a + (b - a) * t;
}

export function parseHexColor(hex: string, fallback = 0x1d4ed8): number {
  const cleaned = hex.trim().replace('#', '');
  if (!/^[0-9a-fA-F]{6}$/.test(cleaned)) return fallback;
  return Number.parseInt(cleaned, 16);
}

function colorLuminance(colorNum: number): number {
  const r = (colorNum >> 16) & 0xff;
  const g = (colorNum >> 8) & 0xff;
  const b = colorNum & 0xff;
  return (0.299 * r + 0.587 * g + 0.114 * b) / 255;
}

function colorDistance(a: number, b: number): number {
  const dr = ((a >> 16) & 0xff) - ((b >> 16) & 0xff);
  const dg = ((a >> 8) & 0xff) - ((b >> 8) & 0xff);
  const db = (a & 0xff) - (b & 0xff);
  return Math.sqrt(dr * dr + dg * dg + db * db);
}

/**
 * Resolves home & away kit palettes with automatic kit-clash prevention
 * so both teams remain cleanly distinguishable on the 2D pitch.
 */
export function resolveTeamKitColors(
  homeClub: PitchClubVisual,
  awayClub: PitchClubVisual,
): { home: KitPalette; away: KitPalette } {
  const homeFill = parseHexColor(homeClub.primaryColor, 0x034694);
  const homeBorder = parseHexColor(homeClub.secondaryColor, 0xffffff);

  let awayFill = parseHexColor(awayClub.primaryColor, 0xdc2626);
  let awayBorder = parseHexColor(awayClub.secondaryColor, 0xffffff);

  if (colorDistance(homeFill, awayFill) < 95) {
    if (colorDistance(homeFill, awayBorder) >= 95) {
      const prevFill = awayFill;
      awayFill = awayBorder;
      awayBorder = prevFill;
    } else {
      awayFill = colorLuminance(homeFill) > 0.5 ? 0x1e293b : 0xf8fafc;
      awayBorder = colorLuminance(awayFill) > 0.5 ? 0x0f172a : 0xf59e0b;
    }
  }

  return {
    home: {
      fill: homeFill,
      border: homeBorder,
      text: colorLuminance(homeFill) > 0.62 ? 0x090c12 : 0xf8fafc,
    },
    away: {
      fill: awayFill,
      border: awayBorder,
      text: colorLuminance(awayFill) > 0.62 ? 0x090c12 : 0xf8fafc,
    },
  };
}

/**
 * Linearly interpolates player and ball coordinates between two 10Hz match frames
 * for smooth 60fps PixiJS rendering.
 */
export function interpolateMatchFrame(
  prevFrame: MatchTickFrame | null,
  nextFrame: MatchTickFrame,
  alpha: number,
  allowTurboGlide = false,
): {
  ball: { x: number; y: number; z: number; vx: number; vy: number; ownerPlayerId: string | null };
  players: MatchPlayerFrame[];
} {
  const t = clamp(alpha, 0, 1);
  const tickDelta = prevFrame ? Math.abs(nextFrame.tick - prevFrame.tick) : Infinity;
  const maxTickDelta = allowTurboGlide ? 80 : 3;
  const ballJump = prevFrame
    ? Math.hypot(nextFrame.ball.x - prevFrame.ball.x, nextFrame.ball.y - prevFrame.ball.y)
    : Infinity;
  if (
    !prevFrame ||
    prevFrame.tick === nextFrame.tick ||
    tickDelta > maxTickDelta ||
    (allowTurboGlide && ballJump > 34)
  ) {
    return {
      ball: {
        x: nextFrame.ball.x,
        y: nextFrame.ball.y,
        z: nextFrame.ball.z,
        vx: nextFrame.ball.vx,
        vy: nextFrame.ball.vy,
        ownerPlayerId: nextFrame.ball.ownerPlayerId,
      },
      players: nextFrame.players,
    };
  }

  const prevById = new Map<string, MatchPlayerFrame>();
  for (let i = 0; i < prevFrame.players.length; i++) {
    const p = prevFrame.players[i];
    prevById.set(p.playerId, p);
  }

  const players: MatchPlayerFrame[] = new Array(nextFrame.players.length);
  for (let i = 0; i < nextFrame.players.length; i++) {
    const nextP = nextFrame.players[i];
    const prevP = prevById.get(nextP.playerId);
    if (!prevP || (allowTurboGlide && Math.hypot(nextP.x - prevP.x, nextP.y - prevP.y) > 20)) {
      players[i] = nextP;
    } else {
      players[i] = {
        ...nextP,
        x: lerp(prevP.x, nextP.x, t),
        y: lerp(prevP.y, nextP.y, t),
      };
    }
  }

  return {
    ball: {
      x: lerp(prevFrame.ball.x, nextFrame.ball.x, t),
      y: lerp(prevFrame.ball.y, nextFrame.ball.y, t),
      z: lerp(prevFrame.ball.z, nextFrame.ball.z, t),
      vx: nextFrame.ball.vx,
      vy: nextFrame.ball.vy,
      ownerPlayerId: nextFrame.ball.ownerPlayerId,
    },
    players,
  };
}

export function computePitchMetrics(width: number, height: number): PitchMetrics {
  const w = Math.max(320, width);
  const h = Math.max(200, height);
  const scale = Math.min(w / VIEW_METERS_W, h / VIEW_METERS_H);
  const pitchPxW = PITCH_LENGTH * scale;
  const pitchPxH = PITCH_WIDTH * scale;
  const offsetX = (w - pitchPxW) / 2;
  const offsetY = (h - pitchPxH) / 2;
  return { width: w, height: h, scale, offsetX, offsetY, pitchPxW, pitchPxH };
}

export function drawStaticPitch(
  pitchGfx: Graphics,
  netLeftGfx: Graphics,
  netRightGfx: Graphics,
  metrics: PitchMetrics,
): void {
  const { scale, offsetX, offsetY, pitchPxW, pitchPxH } = metrics;
  const mx = (xMeters: number) => offsetX + xMeters * scale;
  const my = (yMeters: number) => offsetY + yMeters * scale;

  pitchGfx.clear();

  // Stadium turf surround apron
  const apronPad = 4.2 * scale;
  pitchGfx
    .roundRect(
      offsetX - apronPad,
      offsetY - apronPad * 0.85,
      pitchPxW + apronPad * 2,
      pitchPxH + apronPad * 1.7,
      10,
    )
    .fill({ color: 0x0b1f16 })
    .stroke({ width: 2, color: 0x1c3a2b, alpha: 0.9 });

  // Alternating mowed grass bands (12 stripes across 105m)
  const stripeCount = 12;
  const stripeW = pitchPxW / stripeCount;
  for (let i = 0; i < stripeCount; i++) {
    pitchGfx
      .rect(offsetX + i * stripeW, offsetY, stripeW + 0.5, pitchPxH)
      .fill({ color: i % 2 === 0 ? 0x175a34 : 0x1c683d });
  }

  // Subtle turf border shadow
  pitchGfx.rect(offsetX, offsetY, pitchPxW, pitchPxH).stroke({
    width: Math.max(1.5, scale * 0.16),
    color: 0xffffff,
    alpha: 0.9,
  });

  const lineStyle = {
    width: Math.max(1.3, scale * 0.13),
    color: 0xf8fafc,
    alpha: 0.88,
  };

  // Halfway line & center circle
  pitchGfx
    .beginPath()
    .moveTo(mx(52.5), my(0))
    .lineTo(mx(52.5), my(68))
    .stroke(lineStyle);
  pitchGfx
    .circle(mx(52.5), my(34), 9.15 * scale)
    .stroke(lineStyle);
  pitchGfx
    .circle(mx(52.5), my(34), Math.max(2.2, 0.35 * scale))
    .fill({ color: 0xf8fafc, alpha: 0.92 });

  // Penalty areas (16.5m x 40.32m)
  const penTopY = my(34 - 20.16);
  const penH = 40.32 * scale;
  const penW = 16.5 * scale;
  pitchGfx.rect(mx(0), penTopY, penW, penH).stroke(lineStyle);
  pitchGfx.rect(mx(105 - 16.5), penTopY, penW, penH).stroke(lineStyle);

  // 6-yard boxes (5.5m x 18.32m)
  const sixTopY = my(34 - 9.16);
  const sixH = 18.32 * scale;
  const sixW = 5.5 * scale;
  pitchGfx.rect(mx(0), sixTopY, sixW, sixH).stroke(lineStyle);
  pitchGfx.rect(mx(105 - 5.5), sixTopY, sixW, sixH).stroke(lineStyle);

  // Penalty spots
  const spotR = Math.max(2, 0.32 * scale);
  pitchGfx.circle(mx(11), my(34), spotR).fill({ color: 0xf8fafc, alpha: 0.92 });
  pitchGfx.circle(mx(94), my(34), spotR).fill({ color: 0xf8fafc, alpha: 0.92 });

  // Penalty D arcs (9.15m from penalty spot outside the 16.5m box)
  const arcHalfAngle = Math.acos((16.5 - 11) / 9.15);
  pitchGfx
    .beginPath()
    .arc(mx(11), my(34), 9.15 * scale, -arcHalfAngle, arcHalfAngle)
    .stroke(lineStyle);
  pitchGfx
    .beginPath()
    .arc(mx(94), my(34), 9.15 * scale, Math.PI - arcHalfAngle, Math.PI + arcHalfAngle)
    .stroke(lineStyle);

  // Corner arcs
  const cornerR = 1.3 * scale;
  pitchGfx.beginPath().arc(mx(0), my(0), cornerR, 0, Math.PI / 2).stroke(lineStyle);
  pitchGfx.beginPath().arc(mx(105), my(0), cornerR, Math.PI / 2, Math.PI).stroke(lineStyle);
  pitchGfx.beginPath().arc(mx(105), my(68), cornerR, Math.PI, (Math.PI * 3) / 2).stroke(lineStyle);
  pitchGfx.beginPath().arc(mx(0), my(68), cornerR, (Math.PI * 3) / 2, Math.PI * 2).stroke(lineStyle);

  // Draw goal nets around local pivot at goal line so ripple scales cleanly from goal line!
  const goalH = (GOAL_Y_MAX - GOAL_Y_MIN) * scale;
  const goalDepth = 2.4 * scale;
  const goalTopY = my(GOAL_Y_MIN);

  netLeftGfx.clear();
  netLeftGfx.position.set(mx(0), goalTopY + goalH / 2);
  netLeftGfx
    .rect(-goalDepth, -goalH / 2, goalDepth, goalH)
    .fill({ color: 0xffffff, alpha: 0.14 })
    .stroke({ width: Math.max(1.5, scale * 0.18), color: 0xf8fafc, alpha: 0.95 });
  for (let i = 1; i <= 4; i++) {
    const ny = -goalH / 2 + (goalH * i) / 5;
    netLeftGfx
      .beginPath()
      .moveTo(-goalDepth, ny)
      .lineTo(0, ny)
      .stroke({ width: 0.8, color: 0xe2e8f0, alpha: 0.35 });
  }

  netRightGfx.clear();
  netRightGfx.position.set(mx(105), goalTopY + goalH / 2);
  netRightGfx
    .rect(0, -goalH / 2, goalDepth, goalH)
    .fill({ color: 0xffffff, alpha: 0.14 })
    .stroke({ width: Math.max(1.5, scale * 0.18), color: 0xf8fafc, alpha: 0.95 });
  for (let i = 1; i <= 4; i++) {
    const ny = -goalH / 2 + (goalH * i) / 5;
    netRightGfx
      .beginPath()
      .moveTo(0, ny)
      .lineTo(goalDepth, ny)
      .stroke({ width: 0.8, color: 0xe2e8f0, alpha: 0.35 });
  }
}

function getBannerConfigForEvent(
  ev: MatchEvent,
  homeClub: PitchClubVisual,
  awayClub: PitchClubVisual,
): IncidentVisual | null {
  const club =
    ev.side === 'home' ? homeClub : ev.side === 'away' ? awayClub : null;
  const sideColor = club ? parseHexColor(club.primaryColor, 0x10b981) : 0x38bdf8;
  const clubLabel = club ? club.shortName : '';

  switch (ev.type) {
    case 'GOAL':
      return {
        title: `GOAL! ${clubLabel}`.trim(),
        subtitle: ev.text,
        accentColor: 0x10b981,
        startedAtMs: performance.now(),
        durationMs: 2600,
      };
    case 'OWN_GOAL':
      return {
        title: `OWN GOAL! ${clubLabel}`.trim(),
        subtitle: ev.text,
        accentColor: 0xf59e0b,
        startedAtMs: performance.now(),
        durationMs: 2500,
      };
    case 'RED_CARD':
      return {
        title: `RED CARD · ${clubLabel}`.trim(),
        subtitle: ev.text,
        accentColor: 0xef4444,
        startedAtMs: performance.now(),
        durationMs: 2500,
      };
    case 'YELLOW_CARD':
      return {
        title: `YELLOW CARD · ${clubLabel}`.trim(),
        subtitle: ev.text,
        accentColor: 0xeab308,
        startedAtMs: performance.now(),
        durationMs: 2000,
      };
    case 'OFFSIDE':
      return {
        title: 'OFFSIDE',
        subtitle: ev.text,
        accentColor: 0x38bdf8,
        startedAtMs: performance.now(),
        durationMs: 1700,
      };
    case 'WOODWORK':
      return {
        title: 'OFF THE WOODWORK!',
        subtitle: ev.text,
        accentColor: 0xf97316,
        startedAtMs: performance.now(),
        durationMs: 2000,
      };
    case 'SAVE':
      return {
        title: 'BIG SAVE!',
        subtitle: ev.text,
        accentColor: sideColor,
        startedAtMs: performance.now(),
        durationMs: 1800,
      };
    case 'PENALTY_AWARDED':
      return {
        title: `PENALTY! ${clubLabel}`.trim(),
        subtitle: ev.text,
        accentColor: 0xf59e0b,
        startedAtMs: performance.now(),
        durationMs: 2400,
      };
    default:
      return null;
  }
}

/**
 * Broadcast-grade PixiJS v8 2D Live Match Renderer.
 * Renders a 105m x 68m mowed pitch, smooth 60fps interpolated 22-player tokens,
 * height-scaled ball + curved trails, subtle ball-tracking camera, goal net ripple,
 * offside line overlay, and on-pitch incident flashes.
 */
export function PitchCanvas({
  latestFrame,
  homeClub,
  awayClub,
  events,
  isPlaying,
  speed,
  highlightMode,
  highlightActive = false,
  phase,
}: PitchCanvasProps) {
  const containerRef = useRef<HTMLDivElement | null>(null);
  const [rendererFallback, setRendererFallback] = useState(false);

  const kits = useMemo(() => resolveTeamKitColors(homeClub, awayClub), [homeClub, awayClub]);

  const frameBufferRef = useRef<FrameBufferState>({
    prevFrame: latestFrame,
    nextFrame: latestFrame,
    receivedAtMs: typeof performance !== 'undefined' ? performance.now() : 0,
    durationMs: 100,
    lastArrivalMs: typeof performance !== 'undefined' ? performance.now() : 0,
  });

  const liveStateRef = useRef({
    kits,
    homeClub,
    awayClub,
    isPlaying,
    speed,
    highlightMode,
    highlightActive,
    phase,
  });
  liveStateRef.current = {
    kits,
    homeClub,
    awayClub,
    isPlaying,
    speed,
    highlightMode,
    highlightActive,
    phase,
  };

  const activeIncidentRef = useRef<IncidentVisual | null>(null);
  const offsideRef = useRef<OffsideVisual | null>(null);
  const netRippleRef = useRef<{ side: 'left' | 'right'; startedAtMs: number } | null>(null);
  const featuredPlayerRef = useRef<{ playerId: string; untilMs: number } | null>(null);
  const seenEventIdsRef = useRef<Set<string>>(new Set());
  const eventsPrimedRef = useRef(false);

  // Sync incoming frame into 2-frame interpolation ring buffer without re-initializing Pixi
  useEffect(() => {
    if (!latestFrame) return;
    const now = typeof performance !== 'undefined' ? performance.now() : Date.now();
    const buf = frameBufferRef.current;
    if (!buf.nextFrame) {
      buf.prevFrame = latestFrame;
      buf.nextFrame = latestFrame;
      buf.receivedAtMs = now;
      buf.lastArrivalMs = now;
      buf.durationMs = Math.max(16, 100 / speed);
      return;
    }

    if (latestFrame.tick === buf.nextFrame.tick && latestFrame.players.length === buf.nextFrame.players.length) {
      // Same tick (e.g. instant sub/tactic snapshot refresh) -> update smoothly
      buf.prevFrame = latestFrame;
      buf.nextFrame = latestFrame;
      buf.receivedAtMs = now;
      return;
    }

    const dtSinceLast = now - buf.lastArrivalMs;
    const expectedMs = Math.max(18, 100 / speed);
    const smoothedDuration =
      latestFrame.tick === buf.nextFrame.tick + 1 && dtSinceLast > 8 && dtSinceLast < 260
        ? clamp(buf.durationMs * 0.6 + dtSinceLast * 0.4, 18, 180)
        : expectedMs;

    const shouldSnap = Math.abs(latestFrame.tick - buf.nextFrame.tick) > 3;
    buf.prevFrame = shouldSnap ? latestFrame : buf.nextFrame;
    buf.nextFrame = latestFrame;
    buf.receivedAtMs = now;
    buf.lastArrivalMs = now;
    buf.durationMs = smoothedDuration;
  }, [latestFrame, speed]);

  // Detect newly arrived match events for banners, offside lines, and net ripples
  useEffect(() => {
    if (!eventsPrimedRef.current) {
      for (const ev of events) {
        seenEventIdsRef.current.add(ev.id);
      }
      eventsPrimedRef.current = true;
      return;
    }

    const now = typeof performance !== 'undefined' ? performance.now() : Date.now();
    for (const ev of events) {
      if (seenEventIdsRef.current.has(ev.id)) continue;
      seenEventIdsRef.current.add(ev.id);

      const banner = getBannerConfigForEvent(ev, homeClub, awayClub);
      if (banner) {
        activeIncidentRef.current = banner;
      }

      if (ev.playerId) {
        featuredPlayerRef.current = { playerId: ev.playerId, untilMs: now + 2200 };
      }

      if (ev.type === 'OFFSIDE' && ev.x !== undefined) {
        offsideRef.current = {
          x: ev.x,
          y: ev.y ?? PITCH_WIDTH / 2,
          startedAtMs: now,
          durationMs: 1850,
        };
      }

      if (ev.type === 'GOAL' || ev.type === 'OWN_GOAL') {
        const scoredOnSide = ev.side === 'home' ? 'right' : 'left';
        netRippleRef.current = { side: scoredOnSide, startedAtMs: now };
      }
    }
  }, [events, homeClub, awayClub]);

  useEffect(() => {
    const container = containerRef.current;
    if (!container) return;

    let cancelled = false;
    let destroyed = false;
    let resizeObserver: ResizeObserver | null = null;
    const app = new Application();

    const safeDestroy = () => {
      if (destroyed) return;
      destroyed = true;
      resizeObserver?.disconnect();
      resizeObserver = null;
      if (app.renderer) {
        app.destroy(true, {
          children: true,
          texture: true,
          textureSource: true,
          context: true,
        });
      }
    };

    const initPromise = (async () => {
      try {
        await app.init({
          antialias: true,
          resolution: typeof window !== 'undefined' ? window.devicePixelRatio || 1 : 1,
          autoDensity: true,
          backgroundAlpha: 0,
          resizeTo: container,
        });
      } catch {
        if (!cancelled) {
          setRendererFallback(true);
        }
        return;
      }

      if (cancelled || destroyed) {
        safeDestroy();
        return;
      }

      setRendererFallback(false);
      container.replaceChildren(app.canvas);
      app.canvas.style.display = 'block';
      app.canvas.style.width = '100%';
      app.canvas.style.height = '100%';

      const cameraContainer = new Container();
      const pitchGfx = new Graphics();
      const netLeftGfx = new Graphics();
      const netRightGfx = new Graphics();
      const offsideGfx = new Graphics();
      const trailGfx = new Graphics();
      const playersLayer = new Container();
      const nameplateLayer = new Container();
      const ballShadowGfx = new Graphics();
      const ballGfx = new Graphics();
      const overlayLayer = new Container();

      cameraContainer.addChild(
        pitchGfx,
        netLeftGfx,
        netRightGfx,
        offsideGfx,
        trailGfx,
        playersLayer,
        ballShadowGfx,
        ballGfx,
        nameplateLayer,
      );

      // Floating active ball-carrier / featured player nameplate
      const nameplatePill = new Container();
      nameplatePill.visible = false;
      const nameplateBg = new Graphics();
      const nameplateText = new Text({
        text: '',
        style: {
          fontFamily: 'Inter, system-ui, sans-serif',
          fontSize: 11,
          fontWeight: '700',
          fill: 0xf8fafc,
        },
      });
      nameplateText.anchor.set(0.5);
      nameplatePill.addChild(nameplateBg, nameplateText);
      nameplateLayer.addChild(nameplatePill);

      // Unscaled on-pitch broadcast incident banner
      const bannerContainer = new Container();
      bannerContainer.visible = false;
      const bannerBg = new Graphics();
      const bannerAccent = new Graphics();
      const bannerTitle = new Text({
        text: '',
        style: {
          fontFamily: 'Barlow Condensed, Inter, system-ui, sans-serif',
          fontSize: 18,
          fontWeight: '800',
          fill: 0xf8fafc,
          letterSpacing: 1,
        },
      });
      bannerTitle.anchor.set(0.5, 0.5);
      const bannerSub = new Text({
        text: '',
        style: {
          fontFamily: 'Inter, system-ui, sans-serif',
          fontSize: 11,
          fontWeight: '500',
          fill: 0xcbd5e1,
        },
      });
      bannerSub.anchor.set(0.5, 0.5);
      bannerContainer.addChild(bannerBg, bannerAccent, bannerTitle, bannerSub);
      overlayLayer.addChild(bannerContainer);

      app.stage.addChild(cameraContainer, overlayLayer);

      let metrics = computePitchMetrics(app.screen.width, app.screen.height);
      const redrawPitch = (w: number, h: number) => {
        if (cancelled || destroyed) return;
        metrics = computePitchMetrics(w, h);
        drawStaticPitch(pitchGfx, netLeftGfx, netRightGfx, metrics);
      };
      redrawPitch(app.screen.width, app.screen.height);

      app.renderer.on('resize', (w, h) => {
        redrawPitch(w, h);
      });

      if (typeof ResizeObserver !== 'undefined') {
        resizeObserver = new ResizeObserver(() => {
          if (!cancelled && !destroyed) {
            app.queueResize();
          }
        });
        resizeObserver.observe(container);
      }

      const playerNodes = new Map<string, PlayerNode>();
      const ballTrail: BallTrailPoint[] = [];
      let camZoom = 1;
      let camCenterX = PITCH_LENGTH / 2;
      let camCenterY = PITCH_WIDTH / 2;
      let lastNameplateLabel = '';
      let lastBannerKey = '';

      app.ticker.add((ticker) => {
        if (cancelled || destroyed) return;

        const now = typeof performance !== 'undefined' ? performance.now() : Date.now();
        const dtSec = clamp(ticker.deltaMS / 1000, 0.001, 0.08);
        const state = liveStateRef.current;
        const buf = frameBufferRef.current;

        if (!buf.nextFrame) {
          return;
        }

        const t = clamp((now - buf.receivedAtMs) / Math.max(16, buf.durationMs), 0, 1);
        const interp = interpolateMatchFrame(buf.prevFrame, buf.nextFrame, t, true);
        const { scale, offsetX, offsetY, width, height } = metrics;
        const mx = (xm: number) => offsetX + xm * scale;
        const my = (ym: number) => offsetY + ym * scale;

        // 1. Subtle dynamic ball-tracking camera (zooms gently into penalty-box chances)
        const inAttackingThird = interp.ball.x < 24 || interp.ball.x > 81;
        const inPenaltyZone = interp.ball.x < 18 || interp.ball.x > 87;
        const shouldZoom =
          state.isPlaying &&
          state.phase !== 'HALF_TIME' &&
          state.phase !== 'FULL_TIME' &&
          (inPenaltyZone || (state.highlightActive && inAttackingThird));
        const targetZoom = shouldZoom ? (inPenaltyZone ? 1.13 : 1.07) : 1.0;
        const targetCenterX = shouldZoom
          ? clamp(lerp(PITCH_LENGTH / 2, interp.ball.x, 0.55), 24, PITCH_LENGTH - 24)
          : PITCH_LENGTH / 2;
        const targetCenterY = shouldZoom
          ? clamp(lerp(PITCH_WIDTH / 2, interp.ball.y, 0.45), 20, PITCH_WIDTH - 20)
          : PITCH_WIDTH / 2;

        const camLerp = 1 - Math.exp(-3.8 * dtSec);
        camZoom = lerp(camZoom, targetZoom, camLerp);
        camCenterX = lerp(camCenterX, targetCenterX, camLerp);
        camCenterY = lerp(camCenterY, targetCenterY, camLerp);

        if (Math.abs(camZoom - 1) < 0.002) {
          cameraContainer.scale.set(1);
          cameraContainer.position.set(0, 0);
        } else {
          const pivotPxX = mx(camCenterX);
          const pivotPxY = my(camCenterY);
          cameraContainer.scale.set(camZoom);
          const rawPosX = width / 2 - pivotPxX * camZoom;
          const rawPosY = height / 2 - pivotPxY * camZoom;
          cameraContainer.position.set(
            clamp(rawPosX, width * (1 - camZoom), 0),
            clamp(rawPosY, height * (1 - camZoom), 0),
          );
        }

        // 2. Goal net ripple animation
        if (netRippleRef.current) {
          const elapsed = now - netRippleRef.current.startedAtMs;
          if (elapsed > 1100) {
            netLeftGfx.scale.set(1, 1);
            netRightGfx.scale.set(1, 1);
            netRippleRef.current = null;
          } else {
            const decay = 1 - elapsed / 1100;
            const wave = 1 + Math.sin(elapsed * 0.032) * 0.24 * decay;
            if (netRippleRef.current.side === 'left') {
              netLeftGfx.scale.set(wave, 1 + (wave - 1) * 0.2);
            } else {
              netRightGfx.scale.set(wave, 1 + (wave - 1) * 0.2);
            }
          }
        }

        // 3. Offside line overlay
        offsideGfx.clear();
        if (offsideRef.current) {
          const elapsed = now - offsideRef.current.startedAtMs;
          if (elapsed >= offsideRef.current.durationMs) {
            offsideRef.current = null;
          } else {
            const alpha = clamp(1 - elapsed / offsideRef.current.durationMs, 0, 1);
            const ox = mx(offsideRef.current.x);
            const oy = my(offsideRef.current.y);
            const dashStep = 6;
            for (let py = my(0); py < my(PITCH_WIDTH); py += dashStep * 2) {
              offsideGfx
                .beginPath()
                .moveTo(ox, py)
                .lineTo(ox, Math.min(my(PITCH_WIDTH), py + dashStep))
                .stroke({ width: 2, color: 0x38bdf8, alpha: alpha * 0.88 });
            }
            offsideGfx
              .circle(ox, oy, 1.3 * scale)
              .stroke({ width: 2, color: 0x38bdf8, alpha });
          }
        }

        // 4. Ball trail
        const ballSpeedSq = interp.ball.vx * interp.ball.vx + interp.ball.vy * interp.ball.vy;
        if (state.isPlaying && ballSpeedSq > 14) {
          const lastPt = ballTrail[ballTrail.length - 1];
          const jumpDist = lastPt
            ? Math.hypot(lastPt.x - interp.ball.x, lastPt.y - interp.ball.y)
            : 0;
          if (jumpDist > 12) {
            ballTrail.length = 0;
          }
          if (!lastPt || jumpDist > 0.35 || ballTrail.length === 0) {
            ballTrail.push({
              x: interp.ball.x,
              y: interp.ball.y,
              z: interp.ball.z,
              isShot: ballSpeedSq > 190,
            });
            if (ballTrail.length > 14) {
              ballTrail.shift();
            }
          }
        } else if (ballTrail.length > 0 && (!state.isPlaying || ballSpeedSq < 4)) {
          ballTrail.shift();
        }

        trailGfx.clear();
        for (let i = 1; i < ballTrail.length; i++) {
          const p0 = ballTrail[i - 1];
          const p1 = ballTrail[i];
          const ratio = i / ballTrail.length;
          trailGfx
            .beginPath()
            .moveTo(mx(p0.x), my(p0.y) - p0.z * scale * 0.35)
            .lineTo(mx(p1.x), my(p1.y) - p1.z * scale * 0.35)
            .stroke({
              width: Math.max(1.2, ratio * scale * 0.52),
              color: p1.isShot ? 0xfbbf24 : 0x6ee7b7,
              alpha: ratio * 0.55,
              cap: 'round',
            });
        }

        // 5. Update 22 players + active ball-carrier nameplate
        const activeIds = new Set<string>();
        const tokenRadius = clamp(scale * 1.45, 7, 15);
        let featuredPlayer: MatchPlayerFrame | null = null;
        const pulsePhase = 0.5 + 0.5 * Math.sin(now * 0.008);

        for (let i = 0; i < interp.players.length; i++) {
          const p = interp.players[i];
          activeIds.add(p.playerId);

          let node = playerNodes.get(p.playerId);
          const palette = p.clubSide === 'home' ? state.kits.home : state.kits.away;
          const colorKey = `${palette.fill}:${palette.border}:${palette.text}`;

          if (!node) {
            const c = new Container();
            const shadow = new Graphics();
            shadow
              .ellipse(0, tokenRadius * 0.65, tokenRadius * 0.85, tokenRadius * 0.42)
              .fill({ color: 0x000000, alpha: 0.35 });
            const halo = new Graphics();
            const body = new Graphics();
            const staminaArc = new Graphics();
            const shirtText = new Text({
              text: String(p.shirtNumber),
              style: {
                fontFamily: 'Inter, system-ui, sans-serif',
                fontSize: Math.max(9, Math.round(tokenRadius * 0.92)),
                fontWeight: '800',
                fill: palette.text,
              },
            });
            shirtText.anchor.set(0.5);
            const cardBadge = new Graphics();
            c.addChild(shadow, halo, body, staminaArc, shirtText, cardBadge);
            playersLayer.addChild(c);

            node = {
              container: c,
              shadow,
              halo,
              body,
              staminaArc,
              shirtText,
              cardBadge,
              lastYellowCards: -1,
              lastConditionBucket: -1,
              lastColorKey: '',
              lastShirtNumber: -1,
              lastScale: -1,
            };
            playerNodes.set(p.playerId, node);
          }

          node.container.visible = true;
          node.container.position.set(mx(p.x), my(p.y));

          // Redraw static token geometry only when kit/scale changes
          if (node.lastColorKey !== colorKey || Math.abs(node.lastScale - scale) > 0.08) {
            node.shadow.clear();
            node.shadow
              .ellipse(0, tokenRadius * 0.68, tokenRadius * 0.85, tokenRadius * 0.42)
              .fill({ color: 0x000000, alpha: 0.36 });

            node.body.clear();
            node.body
              .circle(0, 0, tokenRadius)
              .fill({ color: palette.fill })
              .stroke({ width: Math.max(1.8, tokenRadius * 0.2), color: palette.border });

            node.shirtText.style.fill = palette.text;
            node.shirtText.style.fontSize = Math.max(9, Math.round(tokenRadius * 0.92));
            node.lastColorKey = colorKey;
            node.lastScale = scale;
            node.lastConditionBucket = -1;
          }

          if (node.lastShirtNumber !== p.shirtNumber) {
            node.shirtText.text = String(p.shirtNumber);
            node.lastShirtNumber = p.shirtNumber;
          }

          if (node.lastYellowCards !== p.yellowCards) {
            node.cardBadge.clear();
            if (p.yellowCards > 0) {
              node.cardBadge
                .roundRect(tokenRadius * 0.55, -tokenRadius * 1.05, 5, 7, 1)
                .fill({ color: 0xfacc15 })
                .stroke({ width: 0.8, color: 0x0f172a });
            }
            node.lastYellowCards = p.yellowCards;
          }

          // Condition / stamina arc (redraw only when 4%-step bucket changes)
          const condBucket = Math.round(clamp(p.condition, 0, 100) / 4);
          if (node.lastConditionBucket !== condBucket) {
            node.staminaArc.clear();
            const frac = clamp(p.condition, 0, 100) / 100;
            if (frac > 0.02) {
              const condColor =
                p.condition >= 70 ? 0x34d399 : p.condition >= 50 ? 0xfbbf24 : 0xf43f5e;
              const startA = -Math.PI / 2;
              const endA = startA + Math.PI * 2 * frac;
              node.staminaArc
                .beginPath()
                .arc(0, 0, tokenRadius + 2.3, startA, endA)
                .stroke({ width: 1.8, color: condColor, alpha: 0.88, cap: 'round' });
            }
            node.lastConditionBucket = condBucket;
          }

          const isCarrier = p.hasBall || interp.ball.ownerPlayerId === p.playerId;
          if (isCarrier) {
            featuredPlayer = p;
            node.halo.visible = true;
            node.halo.clear();
            node.halo
              .circle(0, 0, tokenRadius + 4.5 + pulsePhase * 2)
              .stroke({ width: 2, color: 0xfbbf24, alpha: 0.55 + pulsePhase * 0.35 });
          } else {
            node.halo.visible = false;
          }
        }

        // Hide players no longer on pitch (subbed off / red-carded)
        for (const [playerId, node] of playerNodes) {
          if (!activeIds.has(playerId)) {
            node.container.visible = false;
          }
        }

        // If no current ball-carrier, show recently featured shooter/event player briefly
        if (!featuredPlayer && featuredPlayerRef.current && now < featuredPlayerRef.current.untilMs) {
          featuredPlayer =
            interp.players.find((pl) => pl.playerId === featuredPlayerRef.current?.playerId) ?? null;
        }

        // Floating nameplate pill under active ball-carrier / featured player
        if (featuredPlayer) {
          const shortName = featuredPlayer.name.split(' ').slice(-1)[0] || featuredPlayer.name;
          const labelStr = `#${featuredPlayer.shirtNumber} ${shortName}`;
          if (lastNameplateLabel !== labelStr) {
            nameplateText.text = labelStr;
            lastNameplateLabel = labelStr;
          }
          const pillW = Math.max(54, nameplateText.width + 14);
          const pillH = 18;
          nameplateBg.clear();
          nameplateBg
            .roundRect(-pillW / 2, -pillH / 2, pillW, pillH, 4)
            .fill({ color: 0x090c12, alpha: 0.86 })
            .stroke({ width: 1, color: 0xfbbf24, alpha: 0.75 });
          nameplatePill.position.set(
            mx(featuredPlayer.x),
            clamp(my(featuredPlayer.y) + tokenRadius + 14, 16, height - 14),
          );
          nameplatePill.visible = true;
        } else {
          nameplatePill.visible = false;
        }

        // 6. Ball + height-scaled shadow
        const bx = mx(interp.ball.x);
        const by = my(interp.ball.y);
        const zClamped = clamp(interp.ball.z, 0, 8);
        const ballBaseR = clamp(scale * 0.62, 3.8, 6.8);
        const ballAirScale = 1 + zClamped * 0.11;
        const ballVisY = by - zClamped * scale * 0.55;

        ballShadowGfx.clear();
        ballShadowGfx
          .ellipse(
            bx + zClamped * 1.4,
            by + ballBaseR * 0.55 + zClamped * 1.2,
            ballBaseR * (1 + zClamped * 0.12),
            ballBaseR * 0.55,
          )
          .fill({ color: 0x000000, alpha: clamp(0.45 - zClamped * 0.045, 0.16, 0.45) });

        ballGfx.clear();
        ballGfx
          .circle(bx, ballVisY, ballBaseR * ballAirScale)
          .fill({ color: 0xffffff })
          .stroke({ width: 1.4, color: 0x0f172a });
        ballGfx
          .circle(bx - ballBaseR * 0.25, ballVisY - ballBaseR * 0.2, ballBaseR * 0.34 * ballAirScale)
          .fill({ color: 0x1e293b });

        // 7. On-pitch incident flash banner
        if (activeIncidentRef.current) {
          const inc = activeIncidentRef.current;
          const elapsed = now - inc.startedAtMs;
          if (elapsed >= inc.durationMs) {
            bannerContainer.visible = false;
            activeIncidentRef.current = null;
          } else {
            const fadeOut = elapsed > inc.durationMs - 450 ? (inc.durationMs - elapsed) / 450 : 1;
            const fadeIn = Math.min(1, elapsed / 150);
            bannerContainer.alpha = clamp(Math.min(fadeIn, fadeOut), 0, 1);
            const bannerW = Math.min(width - 32, 360);
            const bannerH = 46;
            const key = `${inc.title}:${inc.subtitle}:${Math.round(bannerW)}`;
            if (lastBannerKey !== key) {
              bannerBg.clear();
              bannerBg
                .roundRect(-bannerW / 2, -bannerH / 2, bannerW, bannerH, 8)
                .fill({ color: 0x090c12, alpha: 0.92 })
                .stroke({ width: 1.5, color: inc.accentColor, alpha: 0.95 });
              bannerAccent.clear();
              bannerAccent
                .roundRect(-bannerW / 2, -bannerH / 2, 6, bannerH, 3)
                .fill({ color: inc.accentColor });
              bannerTitle.text = inc.title;
              bannerTitle.position.set(0, -8);
              bannerSub.text =
                inc.subtitle.length > 62 ? `${inc.subtitle.slice(0, 59)}...` : inc.subtitle;
              bannerSub.position.set(0, 11);
              lastBannerKey = key;
            }
            bannerContainer.position.set(width / 2, 34);
            bannerContainer.visible = true;
          }
        }
      });
    })();

    return () => {
      cancelled = true;
      void initPromise.then(() => {
        safeDestroy();
      });
    };
  }, []);

  return (
    <div className="relative w-full overflow-hidden rounded-lg border border-[#243045] bg-[#08130e] shadow-inner">
      <div
        ref={containerRef}
        data-testid="pitch-canvas-container"
        className="w-full aspect-[105/68] min-h-[240px] max-h-[540px]"
      />

      {/* Commentary Mode dim overlay */}
      {highlightMode === 'commentary' ? (
        <div className="pointer-events-none absolute inset-0 flex items-center justify-center bg-[#090c12]/65 backdrop-blur-[1px]">
          <div className="rounded-md border border-[#32425e] bg-[#0d131f]/95 px-4 py-2 text-center shadow-lg">
            <div className="text-xs font-bold uppercase tracking-wider text-amber-300">
              Commentary Only Mode
            </div>
            <div className="text-[11px] text-slate-300">
              Switch to Key, Extended, or Full Match to watch live 2D highlights
            </div>
          </div>
        </div>
      ) : null}

      {/* Headless / fallback DOM pitch summary when WebGL/Canvas is unavailable (e.g. jsdom) */}
      {rendererFallback ? (
        <div
          data-testid="pitch-fallback"
          className="pointer-events-none absolute inset-0 flex flex-col items-center justify-center gap-2 bg-gradient-to-b from-[#134628] to-[#0d331d] p-4 text-center"
        >
          <div className="text-xs font-bold uppercase tracking-wider text-emerald-200">
            2D Broadcast Pitch ({homeClub.shortName} vs {awayClub.shortName})
          </div>
          {latestFrame ? (
            <div className="fm-tabular text-[11px] text-slate-200">
              {latestFrame.players.length} players active · Ball ({latestFrame.ball.x.toFixed(1)}m,{' '}
              {latestFrame.ball.y.toFixed(1)}m)
            </div>
          ) : null}
        </div>
      ) : null}
    </div>
  );
}
