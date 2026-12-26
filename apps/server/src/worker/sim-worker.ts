import fs from 'node:fs';
import { fileURLToPath } from 'node:url';
import { Worker, isMainThread, parentPort, workerData } from 'node:worker_threads';
import {
  advanceOneDay,
  createRng,
  rolloverSeason,
  type DayTickStopReason,
  type Fixture,
  type InboxMessage,
  type SeasonRolloverResult,
  type WorldSnapshot,
} from '@fm-web/engine';

export interface AdvanceBurstInput {
  world: WorldSnapshot;
  userClubId: string;
  maxDays?: number;
}

export interface AdvanceBurstResult {
  world: WorldSnapshot;
  daysAdvanced: number;
  resolvedFixtures: Fixture[];
  newInboxItems: InboxMessage[];
  stopReason: DayTickStopReason;
}

type WorkerTaskRequest =
  | { kind: 'advance'; input: AdvanceBurstInput }
  | { kind: 'rollover'; world: WorldSnapshot };

type WorkerTaskResponse<T> =
  | { ok: true; result: T }
  | { ok: false; error: string };

function hashSeedAndKey(seed: number, key: string): number {
  let h = (2166136261 ^ (seed >>> 0)) >>> 0;
  for (let i = 0; i < key.length; i++) {
    h ^= key.charCodeAt(i);
    h = Math.imul(h, 16777619) >>> 0;
  }
  return h === 0 ? 1 : h;
}

/**
 * Pure burst executor advancing up to `maxDays` (default 7) one day at a time
 * until hitting `USER_MATCH`, `MANDATORY_INBOX`, `DEADLINE_DAY`, `SACKED`, or `SEASON_COMPLETE`.
 */
export function executeAdvanceBurst(input: AdvanceBurstInput): AdvanceBurstResult {
  const maxDays = Math.max(1, Math.min(7, input.maxDays ?? 7));
  let currentWorld = input.world;
  const resolvedFixtures: Fixture[] = [];
  const newInboxItems: InboxMessage[] = [];
  let daysAdvanced = 0;
  let stopReason: DayTickStopReason = 'NONE';

  for (let step = 0; step < maxDays; step++) {
    const prevDate = currentWorld.currentDate;
    const daySeed = hashSeedAndKey(currentWorld.seed, `${currentWorld.currentDate}:${step}`);
    const dayRng = createRng(daySeed);
    const tick = advanceOneDay(currentWorld, input.userClubId, dayRng);

    currentWorld = tick.world;
    if (tick.world.currentDate !== prevDate) {
      daysAdvanced += 1;
    }
    resolvedFixtures.push(...tick.resolvedFixtures);
    newInboxItems.push(...tick.newInboxItems);
    stopReason = tick.stopReason;

    if (
      stopReason === 'USER_MATCH' ||
      stopReason === 'MANDATORY_INBOX' ||
      stopReason === 'DEADLINE_DAY' ||
      stopReason === 'SACKED' ||
      stopReason === 'SEASON_COMPLETE'
    ) {
      break;
    }
  }

  return {
    world: currentWorld,
    daysAdvanced,
    resolvedFixtures,
    newInboxItems,
    stopReason,
  };
}

/**
 * Executes end-of-season promotion/relegation and schedules the next season.
 */
export function executeSeasonRollover(world: WorldSnapshot): SeasonRolloverResult {
  const rolloverSeed = hashSeedAndKey(world.seed, `rollover:${world.seasonYear}`);
  return rolloverSeason(world, createRng(rolloverSeed));
}

if (!isMainThread && parentPort) {
  try {
    const req = workerData as WorkerTaskRequest;
    const result =
      req.kind === 'advance'
        ? executeAdvanceBurst(req.input)
        : executeSeasonRollover(req.world);
    parentPort.postMessage({ ok: true, result } satisfies WorkerTaskResponse<unknown>);
  } catch (err) {
    const message = err instanceof Error ? err.message : String(err);
    parentPort.postMessage({ ok: false, error: message } satisfies WorkerTaskResponse<unknown>);
  }
}

function canUseCompiledWorker(): URL | null {
  if (import.meta.url.endsWith('.ts') || process.env.VITEST) {
    return null;
  }
  const workerUrl = new URL('./sim-worker.js', import.meta.url);
  if (!fs.existsSync(fileURLToPath(workerUrl))) {
    return null;
  }
  return workerUrl;
}

function dispatchWorkerTask<T>(request: WorkerTaskRequest, fallback: () => T): Promise<T> {
  const workerUrl = canUseCompiledWorker();
  if (!workerUrl) {
    return Promise.resolve().then(fallback);
  }

  return new Promise<T>((resolve, reject) => {
    const worker = new Worker(workerUrl, { workerData: request });
    let settled = false;

    const finishResolve = (val: T): void => {
      if (settled) return;
      settled = true;
      resolve(val);
    };

    const finishReject = (err: Error): void => {
      if (settled) return;
      settled = true;
      reject(err);
    };

    worker.once('message', (msg: WorkerTaskResponse<T>) => {
      if (msg.ok) {
        finishResolve(msg.result);
      } else {
        finishReject(new Error(msg.error));
      }
    });

    worker.once('error', (err) => {
      finishReject(err instanceof Error ? err : new Error(String(err)));
    });

    worker.once('exit', (code) => {
      if (!settled && code !== 0) {
        finishReject(new Error(`Simulation worker exited unexpectedly with code ${code}`));
      }
    });
  });
}

/**
 * Runs an `advanceOneDay` burst off the Fastify event loop when compiled to JS,
 * falling back cleanly to microtask execution under Vitest / TS sources.
 */
export function runAdvanceBurst(input: AdvanceBurstInput): Promise<AdvanceBurstResult> {
  return dispatchWorkerTask({ kind: 'advance', input }, () => executeAdvanceBurst(input));
}

/**
 * Runs season rollover off the Fastify event loop when compiled to JS,
 * falling back cleanly under Vitest / TS sources.
 */
export function runSeasonRollover(world: WorldSnapshot): Promise<SeasonRolloverResult> {
  return dispatchWorkerTask({ kind: 'rollover', world }, () => executeSeasonRollover(world));
}
