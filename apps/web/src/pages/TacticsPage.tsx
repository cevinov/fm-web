import { useEffect, useMemo, useRef, useState } from 'react';
import {
  DEFAULT_TEAM_INSTRUCTIONS,
  FORMATION_PRESETS,
  ROLE_DEFINITIONS,
  computeRoleSuitability,
  createDefaultTactic,
  type Club,
  type Duty,
  type FormationId,
  type Mentality,
  type Player,
  type PlayerRoleId,
  type Tactic,
  type TacticSlot,
  type TeamInstructions,
} from '@fm-web/engine';
import {
  AlertTriangle,
  ArrowLeftRight,
  Check,
  Save,
  Shield,
  Sliders,
  Sparkles,
  Users,
  Wand2,
  X,
} from 'lucide-react';
import { useGameStore } from '../store/gameStore.js';
import {
  MENTALITY_LABELS,
  MENTALITY_ORDER,
  getConditionBadgeClass,
  getPositionBadgeClass,
  getPositionFamiliarityStyle,
  isPlayerUnavailable,
} from '../utils/playerStyles.js';

export interface TacticsPageProps {
  squad?: Player[];
  initialTactic?: Tactic | null;
  club?: Club | null;
  onSaveTactic?: (tactic: Tactic) => void | Promise<void>;
  isSaving?: boolean;
}

type InstructionTab = 'possession' | 'transition' | 'out_of_possession';

type SwapSelection =
  | { pool: 'pitch'; slotIndex: number }
  | { pool: 'bench'; benchIndex: number }
  | { pool: 'reserve'; playerId: string };

const FORMATION_IDS: readonly FormationId[] = [
  '4-3-3',
  '4-2-3-1',
  '4-4-2',
  '3-5-2',
  '3-4-2-1',
  '5-3-2',
];

const DUTY_LABELS: Record<Duty, string> = {
  DEFEND: 'Defend',
  SUPPORT: 'Support',
  ATTACK: 'Attack',
};

const DUTY_BADGE_CLASS: Record<Duty, string> = {
  DEFEND: 'bg-sky-500/25 text-sky-200 border-sky-400/45',
  SUPPORT: 'bg-emerald-500/25 text-emerald-200 border-emerald-400/45',
  ATTACK: 'bg-rose-500/25 text-rose-200 border-rose-400/45',
};

const MENTALITY_BAR_COLOR: Record<Mentality, string> = {
  VERY_DEFENSIVE: 'bg-blue-700',
  DEFENSIVE: 'bg-sky-600',
  CAUTIOUS: 'bg-teal-600',
  BALANCED: 'bg-emerald-600',
  POSITIVE: 'bg-lime-600',
  ATTACKING: 'bg-amber-500',
  VERY_ATTACKING: 'bg-rose-600',
};

function normalizeTacticDraft(tactic: Tactic | null, squad: Player[], clubId: string): Tactic | null {
  if (!tactic && squad.length === 0) return null;
  const fallback = squad.length > 0 ? createDefaultTactic(clubId, squad, tactic?.formation ?? '4-2-3-1') : null;
  if (!tactic) return fallback;

  const preset = FORMATION_PRESETS[tactic.formation] ?? FORMATION_PRESETS['4-2-3-1'];
  if (!tactic.slots || tactic.slots.length !== 11) {
    if (!fallback) return tactic;
    return {
      ...tactic,
      instructions: { ...DEFAULT_TEAM_INSTRUCTIONS, ...tactic.instructions },
      slots: fallback.slots,
      benchIds: fallback.benchIds,
    };
  }

  // Ensure slotIndex values are strictly unique 0..10 aligned with formation preset
  const seenIndices = new Set<number>();
  const hasDuplicateIndices = tactic.slots.some((s) => {
    if (seenIndices.has(s.slotIndex) || s.slotIndex < 0 || s.slotIndex > 10) return true;
    seenIndices.add(s.slotIndex);
    return false;
  });

  const normalizedSlots: TacticSlot[] = hasDuplicateIndices
    ? preset.map((def, idx) => {
        const src = tactic.slots[idx];
        return {
          slotIndex: def.slotIndex,
          position: src?.position ?? def.position,
          role: src?.role ?? def.defaultRole,
          duty: src?.duty ?? def.defaultDuty,
          playerId: src?.playerId ?? fallback?.slots[idx]?.playerId ?? '',
          x: def.x,
          y: def.y,
          instructions: src?.instructions,
        };
      })
    : [...tactic.slots].sort((a, b) => a.slotIndex - b.slotIndex);

  const starterSet = new Set(normalizedSlots.map((s) => s.playerId));
  const cleanBench: string[] = [];
  const seenBench = new Set<string>();
  for (const id of tactic.benchIds ?? []) {
    if (!id || starterSet.has(id) || seenBench.has(id)) continue;
    cleanBench.push(id);
    seenBench.add(id);
    if (cleanBench.length >= 9) break;
  }

  return {
    ...tactic,
    instructions: { ...DEFAULT_TEAM_INSTRUCTIONS, ...tactic.instructions },
    slots: normalizedSlots,
    benchIds: cleanBench,
  };
}

/**
 * Remaps existing starting XI players cleanly onto a new formation preset while
 * maintaining unique `slotIndex` (0..10), unique player assignments, and valid roles/duties.
 */
function remapFormationSlots(
  current: Tactic,
  newFormation: FormationId,
  squad: Player[],
): Tactic {
  const preset = FORMATION_PRESETS[newFormation];
  const playerMap = new Map(squad.map((p) => [p.id, p]));
  const currentStarters = current.slots
    .map((s) => playerMap.get(s.playerId))
    .filter((p): p is Player => Boolean(p));

  const assigned = new Set<string>();
  const slotPlayerIds = new Array<string>(11).fill('');

  // Pass 1: Place best-fit players from current XI into matching positions (GK first)
  const orderedSlotIndices = [
    ...preset.filter((s) => s.position === 'GK').map((s) => s.slotIndex),
    ...preset.filter((s) => s.position !== 'GK').map((s) => s.slotIndex),
  ];

  for (const slotIdx of orderedSlotIndices) {
    const slotDef = preset[slotIdx];
    const pool = currentStarters.filter((p) => !assigned.has(p.id));
    if (pool.length === 0) continue;

    let bestPlayer = pool[0];
    let bestScore = -Infinity;
    for (const candidate of pool) {
      const fam = candidate.positions[slotDef.position] ?? 1;
      const gkPenalty =
        slotDef.position === 'GK'
          ? candidate.primaryPosition === 'GK'
            ? 200
            : -500
          : candidate.primaryPosition === 'GK'
            ? -500
            : 0;
      const suit = computeRoleSuitability(candidate, slotDef.defaultRole);
      const score = gkPenalty + fam * 10 + suit * 2;
      if (score > bestScore) {
        bestScore = score;
        bestPlayer = candidate;
      }
    }
    slotPlayerIds[slotIdx] = bestPlayer.id;
    assigned.add(bestPlayer.id);
  }

  // Pass 2: Fill any missing slots from remaining squad
  for (let i = 0; i < 11; i++) {
    if (slotPlayerIds[i]) continue;
    const candidate = squad.find((p) => !assigned.has(p.id));
    if (candidate) {
      slotPlayerIds[i] = candidate.id;
      assigned.add(candidate.id);
    }
  }

  const slots: TacticSlot[] = preset.map((def, idx) => ({
    slotIndex: def.slotIndex,
    position: def.position,
    role: def.defaultRole,
    duty: def.defaultDuty,
    playerId: slotPlayerIds[idx],
    x: def.x,
    y: def.y,
  }));

  const benchIds = current.benchIds.filter((id) => !assigned.has(id)).slice(0, 9);
  const oldDefaultName = `Default ${current.formation}`;
  const name =
    current.name === oldDefaultName || !current.name.trim()
      ? `Default ${newFormation}`
      : current.name;

  return {
    ...current,
    name,
    formation: newFormation,
    slots,
    benchIds,
  };
}

function executeSwapSelection(
  current: Tactic,
  source: SwapSelection,
  target: SwapSelection,
): Tactic {
  const slots = current.slots.map((s) => ({ ...s }));
  const benchIds = [...current.benchIds];

  const getPlayerAt = (sel: SwapSelection): string | null => {
    if (sel.pool === 'pitch') {
      return slots.find((s) => s.slotIndex === sel.slotIndex)?.playerId ?? null;
    }
    if (sel.pool === 'bench') {
      return benchIds[sel.benchIndex] ?? null;
    }
    return sel.playerId;
  };

  if (
    (source.pool === 'pitch' && target.pool === 'pitch' && source.slotIndex === target.slotIndex) ||
    (source.pool === 'bench' && target.pool === 'bench' && source.benchIndex === target.benchIndex) ||
    (source.pool === 'reserve' && target.pool === 'reserve' && source.playerId === target.playerId)
  ) {
    return current;
  }

  const srcId = getPlayerAt(source);
  const tgtId = getPlayerAt(target);

  if (!srcId && !tgtId) return current;

  // Adding a reserve player directly into an empty bench slot
  if (source.pool === 'reserve' && target.pool === 'bench' && !tgtId) {
    if (benchIds.length < 9 && !benchIds.includes(source.playerId)) {
      benchIds.push(source.playerId);
      return { ...current, benchIds };
    }
    return current;
  }
  if (target.pool === 'reserve' && source.pool === 'bench' && !srcId) {
    if (benchIds.length < 9 && !benchIds.includes(target.playerId)) {
      benchIds.push(target.playerId);
      return { ...current, benchIds };
    }
    return current;
  }

  // Disallow moving a starter onto an empty bench slot without a replacement
  if ((source.pool === 'pitch' && target.pool === 'bench' && !tgtId) ||
      (target.pool === 'pitch' && source.pool === 'bench' && !srcId)) {
    return current;
  }

  if (!srcId || !tgtId) {
    // Bench occupied <-> empty bench slot simply compacts/reorders
    if (source.pool === 'bench' && target.pool === 'bench') {
      const movingId = srcId ?? tgtId;
      if (!movingId) return current;
      const filtered = benchIds.filter((id) => id !== movingId);
      filtered.push(movingId);
      return { ...current, benchIds: filtered };
    }
    return current;
  }

  const setPitchSlot = (slotIndex: number, playerId: string) => {
    const idx = slots.findIndex((s) => s.slotIndex === slotIndex);
    if (idx >= 0) slots[idx] = { ...slots[idx], playerId };
  };

  if (source.pool === 'pitch' && target.pool === 'pitch') {
    setPitchSlot(source.slotIndex, tgtId);
    setPitchSlot(target.slotIndex, srcId);
  } else if (source.pool === 'pitch' && target.pool === 'bench') {
    setPitchSlot(source.slotIndex, tgtId);
    benchIds[target.benchIndex] = srcId;
  } else if (source.pool === 'bench' && target.pool === 'pitch') {
    benchIds[source.benchIndex] = tgtId;
    setPitchSlot(target.slotIndex, srcId);
  } else if (source.pool === 'pitch' && target.pool === 'reserve') {
    setPitchSlot(source.slotIndex, tgtId);
  } else if (source.pool === 'reserve' && target.pool === 'pitch') {
    setPitchSlot(target.slotIndex, srcId);
  } else if (source.pool === 'bench' && target.pool === 'bench') {
    benchIds[source.benchIndex] = tgtId;
    benchIds[target.benchIndex] = srcId;
  } else if (source.pool === 'bench' && target.pool === 'reserve') {
    benchIds[source.benchIndex] = tgtId;
  } else if (source.pool === 'reserve' && target.pool === 'bench') {
    benchIds[target.benchIndex] = srcId;
  }

  return { ...current, slots, benchIds };
}

/**
 * Interactive Football Manager tactics board featuring a 2D pitch diagram,
 * formation presets, click-to-swap & drag-and-drop lineup/bench/reserves assignment,
 * per-slot Role & Duty tuning, 7-level Mentality, full 14-field Team Instructions,
 * unavailable starter warnings, and persistent save integration.
 */
export function TacticsPage({
  squad: propSquad,
  initialTactic: propInitialTactic,
  club: propClub,
  onSaveTactic,
  isSaving: propIsSaving,
}: TacticsPageProps = {}) {
  const isControlled =
    propSquad !== undefined || propInitialTactic !== undefined || onSaveTactic !== undefined;

  const activeSaveId = useGameStore((s) => s.activeSaveId);
  const storePlayers = useGameStore((s) => s.squadPlayers);
  const storeClub = useGameStore((s) => s.squadClub);
  const storeTactic = useGameStore((s) => s.squadTactic);
  const dashboard = useGameStore((s) => s.dashboard);
  const squadLoading = useGameStore((s) => s.squadLoading);
  const storeSaving = useGameStore((s) => s.tacticSaving);
  const loadSquad = useGameStore((s) => s.loadSquad);
  const storeSaveTactic = useGameStore((s) => s.saveTactic);

  useEffect(() => {
    if (!isControlled && activeSaveId) {
      void loadSquad();
    }
  }, [isControlled, activeSaveId, loadSquad]);

  const squad = propSquad ?? storePlayers;
  const club = propClub !== undefined ? propClub : (storeClub ?? dashboard?.club ?? null);
  const sourceTactic =
    propInitialTactic !== undefined
      ? propInitialTactic
      : (storeTactic ?? dashboard?.tactic ?? null);
  const isSaving = propIsSaving ?? storeSaving;

  const clubId = club?.id ?? sourceTactic?.clubId ?? squad[0]?.clubId ?? 'club-unknown';

  const [draft, setDraft] = useState<Tactic | null>(() =>
    normalizeTacticDraft(sourceTactic, squad, clubId),
  );
  const lastSourceRef = useRef<Tactic | null>(sourceTactic);
  const lastSquadLenRef = useRef<number>(squad.length);

  useEffect(() => {
    const sourceChanged = lastSourceRef.current !== sourceTactic;
    const squadJustLoaded = lastSquadLenRef.current === 0 && squad.length > 0;
    if (!draft || sourceChanged || squadJustLoaded) {
      const normalized = normalizeTacticDraft(sourceTactic, squad, clubId);
      if (normalized) {
        setDraft(normalized);
      }
      lastSourceRef.current = sourceTactic;
      lastSquadLenRef.current = squad.length;
    }
  }, [sourceTactic, squad, clubId, draft]);

  const [selectedSwap, setSelectedSwap] = useState<SwapSelection | null>(null);
  const [draggedSwap, setDraggedSwap] = useState<SwapSelection | null>(null);
  const [inspectedSlotIndex, setInspectedSlotIndex] = useState<number>(0);
  const [instructionTab, setInstructionTab] = useState<InstructionTab>('possession');
  const [savedFeedback, setSavedFeedback] = useState(false);
  const savedFeedbackTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  useEffect(() => {
    return () => {
      if (savedFeedbackTimerRef.current !== null) {
        clearTimeout(savedFeedbackTimerRef.current);
        savedFeedbackTimerRef.current = null;
      }
    };
  }, []);

  const playerMap = useMemo(() => new Map(squad.map((p) => [p.id, p])), [squad]);

  const pickedSet = useMemo(() => {
    const set = new Set<string>();
    if (!draft) return set;
    for (const s of draft.slots) set.add(s.playerId);
    for (const id of draft.benchIds) set.add(id);
    return set;
  }, [draft]);

  const reserves = useMemo(
    () => squad.filter((p) => !pickedSet.has(p.id)),
    [squad, pickedSet],
  );

  const unavailableStarters = useMemo(() => {
    if (!draft) return [];
    return draft.slots
      .map((slot) => ({ slot, player: playerMap.get(slot.playerId) }))
      .filter((entry): entry is { slot: TacticSlot; player: Player } =>
        Boolean(entry.player && isPlayerUnavailable(entry.player)),
      );
  }, [draft, playerMap]);

  const lineupAvgFamiliarity = useMemo(() => {
    if (!draft || draft.slots.length === 0) return 0;
    let sum = 0;
    let count = 0;
    for (const s of draft.slots) {
      const p = playerMap.get(s.playerId);
      if (p) {
        sum += p.positions[s.position] ?? 1;
        count++;
      }
    }
    return count > 0 ? Math.round((sum / count / 20) * 100) : 0;
  }, [draft, playerMap]);

  const isDirty = useMemo(() => {
    if (!draft || !sourceTactic) return false;
    return JSON.stringify(draft) !== JSON.stringify(normalizeTacticDraft(sourceTactic, squad, clubId));
  }, [draft, sourceTactic, squad, clubId]);

  if (!draft) {
    return (
      <div className="fm-panel rounded-lg p-8 text-center text-xs text-slate-400">
        {squadLoading ? 'Loading squad and tactical setup...' : 'No tactic available.'}
      </div>
    );
  }

  const presetSlots = FORMATION_PRESETS[draft.formation];
  const inspectedSlot =
    draft.slots.find((s) => s.slotIndex === inspectedSlotIndex) ?? draft.slots[0];
  const inspectedSlotDef =
    presetSlots.find((s) => s.slotIndex === inspectedSlot.slotIndex) ?? presetSlots[0];
  const inspectedPlayer = playerMap.get(inspectedSlot.playerId) ?? null;
  const inspectedRoleDef = ROLE_DEFINITIONS[inspectedSlot.role];

  const handleFormationChange = (nextFormation: FormationId) => {
    setSelectedSwap(null);
    setDraft((prev) => (prev ? remapFormationSlots(prev, nextFormation, squad) : prev));
  };

  const handleMentalityChange = (nextMentality: Mentality) => {
    setDraft((prev) => (prev ? { ...prev, mentality: nextMentality } : prev));
  };

  const handleUpdateInstruction = <K extends keyof TeamInstructions>(
    key: K,
    value: TeamInstructions[K],
  ) => {
    setDraft((prev) =>
      prev
        ? {
            ...prev,
            instructions: {
              ...prev.instructions,
              [key]: value,
            },
          }
        : prev,
    );
  };

  const handleUpdateSlotRole = (slotIndex: number, nextRole: PlayerRoleId) => {
    const allowedDuties = ROLE_DEFINITIONS[nextRole].availableDuties;
    setDraft((prev) => {
      if (!prev) return prev;
      return {
        ...prev,
        slots: prev.slots.map((s) => {
          if (s.slotIndex !== slotIndex) return s;
          const nextDuty = allowedDuties.includes(s.duty) ? s.duty : allowedDuties[0];
          return { ...s, role: nextRole, duty: nextDuty };
        }),
      };
    });
  };

  const handleUpdateSlotDuty = (slotIndex: number, nextDuty: Duty) => {
    setDraft((prev) => {
      if (!prev) return prev;
      return {
        ...prev,
        slots: prev.slots.map((s) => (s.slotIndex === slotIndex ? { ...s, duty: nextDuty } : s)),
      };
    });
  };

  const handleAutoPick = () => {
    if (squad.length === 0) return;
    setSelectedSwap(null);
    setDraft((prev) => {
      if (!prev) return prev;
      const optimal = createDefaultTactic(prev.clubId, squad, prev.formation);
      return {
        ...prev,
        slots: optimal.slots,
        benchIds: optimal.benchIds,
      };
    });
  };

  const handleSelectionClick = (target: SwapSelection) => {
    if (target.pool === 'pitch') {
      setInspectedSlotIndex(target.slotIndex);
    }
    if (!selectedSwap) {
      setSelectedSwap(target);
      return;
    }
    const next = executeSwapSelection(draft, selectedSwap, target);
    setDraft(next);
    setSelectedSwap(null);
  };

  const handleDropTarget = (target: SwapSelection) => {
    if (!draggedSwap) return;
    const next = executeSwapSelection(draft, draggedSwap, target);
    setDraft(next);
    setDraggedSwap(null);
    setSelectedSwap(null);
  };

  const handleRemoveFromBench = (benchIndex: number) => {
    setSelectedSwap(null);
    setDraft((prev) =>
      prev
        ? {
            ...prev,
            benchIds: prev.benchIds.filter((_, idx) => idx !== benchIndex),
          }
        : prev,
    );
  };

  const handleSave = async () => {
    const cleanSlots = [...draft.slots]
      .sort((a, b) => a.slotIndex - b.slotIndex)
      .map((s, idx) => ({
        ...s,
        slotIndex: idx,
      }));
    const payload: Tactic = {
      ...draft,
      name: (draft.name.trim() || `Default ${draft.formation}`).slice(0, 80),
      slots: cleanSlots,
      benchIds: draft.benchIds.slice(0, 9),
    };

    if (onSaveTactic) {
      await onSaveTactic(payload);
    } else {
      await storeSaveTactic(payload);
    }
    if (savedFeedbackTimerRef.current !== null) {
      clearTimeout(savedFeedbackTimerRef.current);
    }
    setSavedFeedback(true);
    savedFeedbackTimerRef.current = setTimeout(() => {
      savedFeedbackTimerRef.current = null;
      setSavedFeedback(false);
    }, 2200);
  };

  const isSelected = (candidate: SwapSelection): boolean => {
    if (!selectedSwap || selectedSwap.pool !== candidate.pool) return false;
    if (candidate.pool === 'pitch' && selectedSwap.pool === 'pitch') {
      return candidate.slotIndex === selectedSwap.slotIndex;
    }
    if (candidate.pool === 'bench' && selectedSwap.pool === 'bench') {
      return candidate.benchIndex === selectedSwap.benchIndex;
    }
    if (candidate.pool === 'reserve' && selectedSwap.pool === 'reserve') {
      return candidate.playerId === selectedSwap.playerId;
    }
    return false;
  };

  const selectedPlayerName = (() => {
    if (!selectedSwap) return null;
    if (selectedSwap.pool === 'pitch') {
      const slot = draft.slots.find((s) => s.slotIndex === selectedSwap.slotIndex);
      return slot ? (playerMap.get(slot.playerId)?.name ?? slot.position) : null;
    }
    if (selectedSwap.pool === 'bench') {
      const id = draft.benchIds[selectedSwap.benchIndex];
      return id ? (playerMap.get(id)?.name ?? id) : null;
    }
    return playerMap.get(selectedSwap.playerId)?.name ?? selectedSwap.playerId;
  })();

  const mentalityIdx = MENTALITY_ORDER.indexOf(draft.mentality);

  return (
    <div className="space-y-4">
      {/* Top Tactics Header Bar */}
      <section className="fm-panel rounded-lg p-4 space-y-3">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div className="flex flex-wrap items-center gap-2.5 min-w-0">
            <Shield className="h-4 w-4 text-sky-400 shrink-0" />
            <h1 className="text-sm font-bold uppercase tracking-wider text-white">
              Tactics Board {club ? `— ${club.name}` : ''}
            </h1>
            {isDirty ? (
              <span className="rounded border border-amber-500/45 bg-amber-500/15 px-2 py-0.5 text-[10px] font-bold uppercase text-amber-300">
                Unsaved Changes
              </span>
            ) : savedFeedback ? (
              <span className="inline-flex items-center gap-1 rounded border border-emerald-500/45 bg-emerald-500/15 px-2 py-0.5 text-[10px] font-bold uppercase text-emerald-300">
                <Check className="h-3 w-3" />
                Saved
              </span>
            ) : null}
          </div>

          <div className="flex flex-wrap items-center gap-2">
            <button
              type="button"
              onClick={handleAutoPick}
              className="inline-flex items-center gap-1.5 rounded-md border border-[#2d3d59] bg-[#141b29] px-3 py-1.5 text-xs font-semibold text-slate-200 hover:bg-[#1b2538] hover:text-white transition-colors"
            >
              <Wand2 className="h-3.5 w-3.5 text-sky-400" />
              <span>Auto-Pick Best Fit XI</span>
            </button>

            <button
              type="button"
              onClick={() => void handleSave()}
              disabled={isSaving}
              className="inline-flex items-center gap-1.5 rounded-md border border-emerald-400/50 bg-emerald-600 px-4 py-1.5 text-xs font-bold text-white shadow-sm hover:bg-emerald-500 disabled:opacity-50 transition-colors"
            >
              <Save className="h-3.5 w-3.5" />
              <span>{isSaving ? 'Saving...' : 'Save Tactics'}</span>
            </button>
          </div>
        </div>

        {/* Formation, Tactic Name, Mentality & Familiarity Bar */}
        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3 border-t border-[#1e2739] pt-3">
          <div>
            <label
              htmlFor="tactic-name"
              className="block text-[11px] font-semibold uppercase tracking-wide text-slate-400 mb-1"
            >
              Tactic Name
            </label>
            <input
              id="tactic-name"
              type="text"
              maxLength={80}
              value={draft.name}
              onChange={(e) => setDraft((prev) => (prev ? { ...prev, name: e.target.value } : prev))}
              className="w-full rounded-md border border-[#2b3952] bg-[#0b0f17] px-3 py-1.5 text-xs font-semibold text-white focus:border-emerald-500 focus:outline-none"
            />
          </div>

          <div>
            <label
              htmlFor="tactic-formation"
              className="block text-[11px] font-semibold uppercase tracking-wide text-slate-400 mb-1"
            >
              Formation
            </label>
            <select
              id="tactic-formation"
              value={draft.formation}
              onChange={(e) => handleFormationChange(e.target.value as FormationId)}
              className="w-full rounded-md border border-[#2b3952] bg-[#0b0f17] px-3 py-1.5 text-xs font-bold text-white focus:border-emerald-500 focus:outline-none"
            >
              {FORMATION_IDS.map((fId) => (
                <option key={fId} value={fId}>
                  {fId}
                </option>
              ))}
            </select>
          </div>

          <div>
            <label
              htmlFor="tactic-mentality"
              className="block text-[11px] font-semibold uppercase tracking-wide text-slate-400 mb-1"
            >
              Mentality
            </label>
            <select
              id="tactic-mentality"
              value={draft.mentality}
              onChange={(e) => handleMentalityChange(e.target.value as Mentality)}
              className="w-full rounded-md border border-[#2b3952] bg-[#0b0f17] px-3 py-1.5 text-xs font-bold text-white focus:border-emerald-500 focus:outline-none"
            >
              {MENTALITY_ORDER.map((m) => (
                <option key={m} value={m}>
                  {MENTALITY_LABELS[m]}
                </option>
              ))}
            </select>
            <div className="mt-1.5 flex items-center gap-1" aria-hidden="true">
              {MENTALITY_ORDER.map((m, idx) => (
                <button
                  key={m}
                  type="button"
                  tabIndex={-1}
                  title={MENTALITY_LABELS[m]}
                  onClick={() => handleMentalityChange(m)}
                  className={`h-1.5 flex-1 rounded-full transition-opacity ${
                    idx <= mentalityIdx ? MENTALITY_BAR_COLOR[m] : 'bg-[#1c2537]'
                  }`}
                />
              ))}
            </div>
          </div>

          {/* Tactical Familiarity Meter */}
          <div className="rounded-md border border-[#1f293c] bg-[#0c111b] px-3 py-2 flex flex-col justify-between">
            <div className="flex items-center justify-between text-[11px]">
              <span className="font-semibold uppercase tracking-wide text-slate-400">
                Familiarity
              </span>
              <span className="fm-tabular font-bold text-emerald-300">
                {Math.round(draft.familiarity)}%
              </span>
            </div>
            <div className="mt-1.5 h-2 w-full overflow-hidden rounded-full bg-[#1a2334]">
              <div
                className="h-full rounded-full bg-gradient-to-r from-amber-500 via-emerald-500 to-emerald-400 transition-all"
                style={{ width: `${Math.max(0, Math.min(100, draft.familiarity))}%` }}
              />
            </div>
            <div className="mt-1 flex items-center justify-between text-[10px] text-slate-500">
              <span>Lineup Fit</span>
              <span className="fm-tabular text-slate-300">{lineupAvgFamiliarity}%</span>
            </div>
          </div>
        </div>
      </section>

      {/* Unavailable Starter Warning */}
      {unavailableStarters.length > 0 ? (
        <div
          role="alert"
          className="flex flex-wrap items-center justify-between gap-3 rounded-lg border border-rose-500/50 bg-rose-950/50 px-4 py-3 text-xs text-rose-100"
        >
          <div className="flex items-start gap-2.5">
            <AlertTriangle className="h-4 w-4 text-rose-400 shrink-0 mt-0.5" />
            <div>
              <div className="font-bold text-rose-200">
                Unavailable Player Warning ({unavailableStarters.length} in Starting XI)
              </div>
              <div className="mt-0.5 text-rose-200/90">
                {unavailableStarters
                  .map(({ slot, player }) => {
                    const reason =
                      player.injuryDaysRemaining > 0
                        ? `Injured · ${player.injuryDaysRemaining}d`
                        : `Suspended · ${player.suspendedMatches}m`;
                    return `${player.name} (${slot.position} · ${reason})`;
                  })
                  .join(', ')}
              </div>
            </div>
          </div>
          <button
            type="button"
            onClick={handleAutoPick}
            className="rounded border border-rose-400/50 bg-rose-600/80 px-2.5 py-1 text-[11px] font-bold text-white hover:bg-rose-500"
          >
            Fix Lineup
          </button>
        </div>
      ) : null}

      {/* Armed Swap Hint Banner */}
      {selectedSwap ? (
        <div className="flex flex-wrap items-center justify-between gap-2 rounded-md border border-sky-500/45 bg-sky-950/40 px-3.5 py-2 text-xs text-sky-200">
          <div className="flex items-center gap-2">
            <ArrowLeftRight className="h-3.5 w-3.5 text-sky-400 shrink-0" />
            <span>
              Swap armed: <strong className="text-white">{selectedPlayerName}</strong> — click any
              pitch slot, bench slot, or reserve player to swap.
            </span>
          </div>
          <button
            type="button"
            onClick={() => setSelectedSwap(null)}
            className="rounded px-2 py-0.5 text-[11px] font-semibold text-sky-300 hover:bg-sky-500/20"
          >
            Cancel
          </button>
        </div>
      ) : null}

      {/* Main Workspace: 2D Pitch (left) + XI/Slot Role & Duty + Team Instructions + Bench/Reserves */}
      <div className="grid grid-cols-1 xl:grid-cols-12 gap-4 items-start">
        {/* 2D Formation Pitch */}
        <section className="xl:col-span-5 fm-panel rounded-lg p-4 space-y-3">
          <div className="flex items-center justify-between text-xs">
            <span className="font-bold uppercase tracking-wider text-white">
              2D Formation Pitch ({draft.formation})
            </span>
            <span className="text-[11px] text-slate-400">Click or drag players to swap</span>
          </div>

          <div
            data-testid="tactics-pitch"
            className="relative mx-auto w-full max-w-[460px] aspect-[3/4] rounded-lg border border-emerald-500/35 bg-gradient-to-b from-[#0b291d] via-[#0f3827] to-[#0b291d] overflow-hidden shadow-inner select-none"
          >
            {/* Pitch Stripes & Markings */}
            <div className="pointer-events-none absolute inset-0 opacity-20 bg-[repeating-linear-gradient(to_bottom,transparent,transparent_36px,rgba(255,255,255,0.06)_36px,rgba(255,255,255,0.06)_72px)]" />
            <div className="pointer-events-none absolute inset-3 rounded border border-white/25">
              <div className="absolute left-0 right-0 top-1/2 border-t border-white/25" />
              <div className="absolute left-1/2 top-1/2 h-20 w-20 -translate-x-1/2 -translate-y-1/2 rounded-full border border-white/25" />
              <div className="absolute left-1/2 top-1/2 h-1.5 w-1.5 -translate-x-1/2 -translate-y-1/2 rounded-full bg-white/40" />
              <div className="absolute left-[22%] right-[22%] top-0 h-14 border-b border-x border-white/25" />
              <div className="absolute left-[22%] right-[22%] bottom-0 h-14 border-t border-x border-white/25" />
            </div>

            {draft.slots.map((slot) => {
              const player = playerMap.get(slot.playerId);
              const roleDef = ROLE_DEFINITIONS[slot.role];
              const famScore = player ? (player.positions[slot.position] ?? 1) : 10;
              const famStyle = getPositionFamiliarityStyle(famScore);
              const unavailable = player ? isPlayerUnavailable(player) : false;
              const selectedForSwap = isSelected({ pool: 'pitch', slotIndex: slot.slotIndex });
              const isInspected = inspectedSlot.slotIndex === slot.slotIndex;

              return (
                <button
                  key={slot.slotIndex}
                  type="button"
                  draggable
                  data-testid={`pitch-slot-${slot.slotIndex}`}
                  data-player-id={slot.playerId}
                  onDragStart={() => setDraggedSwap({ pool: 'pitch', slotIndex: slot.slotIndex })}
                  onDragOver={(e) => e.preventDefault()}
                  onDrop={(e) => {
                    e.preventDefault();
                    handleDropTarget({ pool: 'pitch', slotIndex: slot.slotIndex });
                  }}
                  onClick={() => handleSelectionClick({ pool: 'pitch', slotIndex: slot.slotIndex })}
                  style={{
                    left: `${slot.y * 100}%`,
                    top: `${(1 - slot.x) * 100}%`,
                  }}
                  className={`absolute -translate-x-1/2 -translate-y-1/2 flex flex-col items-center group transition-transform ${
                    selectedForSwap ? 'z-30 scale-110' : isInspected ? 'z-20' : 'z-10'
                  }`}
                >
                  <div
                    className={`relative flex h-10 w-10 items-center justify-center rounded-full border-2 text-xs font-bold shadow-lg transition-all ${
                      selectedForSwap
                        ? 'border-sky-300 bg-sky-600 text-white ring-4 ring-sky-400/40'
                        : unavailable
                          ? 'border-rose-400 bg-rose-950 text-rose-100 ring-2 ring-rose-500/50'
                          : isInspected
                            ? 'border-amber-300 bg-[#182438] text-white ring-2 ring-amber-400/40'
                            : 'border-white/70 bg-[#121a28]/95 text-white group-hover:border-emerald-300'
                    }`}
                  >
                    <span className="fm-tabular">{player?.shirtNumber ?? slot.slotIndex + 1}</span>
                    <span
                      title={`Positional familiarity: ${famScore}/20 (${famStyle.label})`}
                      className="absolute -bottom-0.5 -right-0.5 h-3 w-3 rounded-full border border-[#0b291d]"
                      style={{ backgroundColor: famStyle.dotColor }}
                    />
                    {unavailable ? (
                      <span
                        title="Injured or suspended"
                        className="absolute -top-1 -right-1 flex h-4 w-4 items-center justify-center rounded-full bg-rose-500 text-[9px] font-black text-white"
                      >
                        !
                      </span>
                    ) : null}
                  </div>
                  <div className="mt-0.5 max-w-[92px] rounded bg-[#090c12]/90 px-1.5 py-0.5 text-center border border-white/10 shadow">
                    <div className="truncate text-[10px] font-bold text-white leading-tight">
                      {player?.shortName ?? slot.position}
                    </div>
                    <div className="fm-tabular text-[9px] text-slate-300 leading-tight">
                      {slot.position} · {roleDef.shortName}-{slot.duty[0]}
                    </div>
                  </div>
                </button>
              );
            })}
          </div>
        </section>

        {/* Middle Column: Selected Slot Role & Duty + Starting XI Quick List + Team Instructions */}
        <div className="xl:col-span-4 space-y-4">
          {/* Active Slot Role & Duty Inspector */}
          <section className="fm-panel rounded-lg p-4 space-y-3">
            <div className="flex items-center justify-between">
              <div className="flex items-center gap-2 text-xs font-bold uppercase tracking-wider text-white">
                <Sparkles className="h-4 w-4 text-amber-400" />
                <span>
                  Slot {inspectedSlot.slotIndex + 1}: {inspectedSlot.position}
                </span>
              </div>
              {inspectedPlayer ? (
                <span className="fm-tabular rounded border border-emerald-500/40 bg-emerald-500/15 px-2 py-0.5 text-[11px] font-bold text-emerald-300">
                  Suitability {computeRoleSuitability(inspectedPlayer, inspectedSlot.role).toFixed(1)}
                  /20
                </span>
              ) : null}
            </div>

            {inspectedPlayer ? (
              <div className="flex items-center justify-between rounded border border-[#1f293c] bg-[#0c111b] px-3 py-2 text-xs">
                <div className="min-w-0">
                  <div className="truncate font-bold text-white">{inspectedPlayer.name}</div>
                  <div className="text-[11px] text-slate-400">
                    Nat Pos: {inspectedPlayer.primaryPosition} · Slot Fit:{' '}
                    {inspectedPlayer.positions[inspectedSlot.position] ?? 1}/20
                  </div>
                </div>
                <span
                  className={`fm-tabular rounded border px-1.5 py-0.5 text-[11px] font-bold ${getConditionBadgeClass(inspectedPlayer.condition)}`}
                >
                  {Math.round(inspectedPlayer.condition)}%
                </span>
              </div>
            ) : null}

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
              <div>
                <label
                  htmlFor="tactic-slot-role"
                  className="block text-[11px] font-semibold uppercase tracking-wide text-slate-400 mb-1"
                >
                  Slot Role
                </label>
                <select
                  id="tactic-slot-role"
                  value={inspectedSlot.role}
                  onChange={(e) =>
                    handleUpdateSlotRole(inspectedSlot.slotIndex, e.target.value as PlayerRoleId)
                  }
                  className="w-full rounded-md border border-[#2b3952] bg-[#0b0f17] px-2.5 py-1.5 text-xs font-medium text-white focus:border-emerald-500 focus:outline-none"
                >
                  {inspectedSlotDef.allowedRoles.map((roleId) => {
                    const def = ROLE_DEFINITIONS[roleId];
                    const score = inspectedPlayer
                      ? computeRoleSuitability(inspectedPlayer, roleId).toFixed(1)
                      : '—';
                    return (
                      <option key={roleId} value={roleId}>
                        {def.name} ({score})
                      </option>
                    );
                  })}
                </select>
              </div>

              <div>
                <label
                  htmlFor="tactic-slot-duty"
                  className="block text-[11px] font-semibold uppercase tracking-wide text-slate-400 mb-1"
                >
                  Slot Duty
                </label>
                <select
                  id="tactic-slot-duty"
                  value={inspectedSlot.duty}
                  onChange={(e) =>
                    handleUpdateSlotDuty(inspectedSlot.slotIndex, e.target.value as Duty)
                  }
                  className="w-full rounded-md border border-[#2b3952] bg-[#0b0f17] px-2.5 py-1.5 text-xs font-medium text-white focus:border-emerald-500 focus:outline-none"
                >
                  {inspectedRoleDef.availableDuties.map((d) => (
                    <option key={d} value={d}>
                      {DUTY_LABELS[d]}
                    </option>
                  ))}
                </select>
              </div>
            </div>

            <p className="text-[11px] text-slate-400 leading-relaxed">
              {inspectedRoleDef.description}
            </p>
          </section>

          {/* Starting XI List for Quick Role Inspect */}
          <section className="fm-panel rounded-lg overflow-hidden">
            <div className="flex items-center justify-between border-b border-[#243045] bg-[#0d121c] px-3.5 py-2 text-xs font-bold uppercase tracking-wider text-white">
              <span>Starting XI (11)</span>
              <span className="text-[10px] font-normal text-slate-400">Select role or swap</span>
            </div>
            <div className="max-h-[260px] overflow-y-auto divide-y divide-[#1a2233]">
              {draft.slots.map((slot) => {
                const player = playerMap.get(slot.playerId);
                const roleDef = ROLE_DEFINITIONS[slot.role];
                const unavailable = player ? isPlayerUnavailable(player) : false;
                const isInspected = inspectedSlot.slotIndex === slot.slotIndex;
                return (
                  <div
                    key={slot.slotIndex}
                    className={`flex items-center justify-between gap-2 px-3 py-1.5 text-xs ${
                      isInspected ? 'bg-[#172133]' : 'hover:bg-[#141c2b]'
                    }`}
                  >
                    <button
                      type="button"
                      onClick={() =>
                        handleSelectionClick({ pool: 'pitch', slotIndex: slot.slotIndex })
                      }
                      className="flex flex-1 items-center gap-2 min-w-0 text-left"
                    >
                      <span
                        className={`rounded border px-1.5 py-0.5 text-[10px] font-bold shrink-0 ${getPositionBadgeClass(slot.position)}`}
                      >
                        {slot.position}
                      </span>
                      <span
                        className={`truncate font-medium ${
                          unavailable ? 'text-rose-300' : 'text-slate-100'
                        }`}
                      >
                        {player?.name ?? slot.playerId}
                      </span>
                    </button>
                    <div className="flex items-center gap-1.5 shrink-0">
                      <span
                        className={`rounded border px-1.5 py-0.5 text-[9px] font-bold ${DUTY_BADGE_CLASS[slot.duty]}`}
                      >
                        {roleDef.shortName}-{slot.duty[0]}
                      </span>
                      <button
                        type="button"
                        data-testid={`inspect-slot-${slot.slotIndex}`}
                        onClick={() => setInspectedSlotIndex(slot.slotIndex)}
                        className={`rounded border px-1.5 py-0.5 text-[10px] font-semibold ${
                          isInspected
                            ? 'border-amber-400/60 bg-amber-500/20 text-amber-200'
                            : 'border-[#29364f] bg-[#0c111b] text-slate-400 hover:text-white'
                        }`}
                      >
                        Role
                      </button>
                    </div>
                  </div>
                );
              })}
            </div>
          </section>

          {/* Team Instructions */}
          <section className="fm-panel rounded-lg overflow-hidden">
            <div className="flex items-center justify-between border-b border-[#243045] bg-[#0d121c] px-3.5 py-2.5">
              <div className="flex items-center gap-2 text-xs font-bold uppercase tracking-wider text-white">
                <Sliders className="h-3.5 w-3.5 text-emerald-400" />
                <span>Team Instructions</span>
              </div>
            </div>

            <div className="flex border-b border-[#1f293c] bg-[#0b0f17] text-[11px] font-semibold">
              <button
                type="button"
                onClick={() => setInstructionTab('possession')}
                className={`flex-1 px-2 py-2 transition-colors ${
                  instructionTab === 'possession'
                    ? 'border-b-2 border-emerald-400 bg-[#141c2b] text-white'
                    : 'text-slate-400 hover:text-slate-200'
                }`}
              >
                In Possession
              </button>
              <button
                type="button"
                onClick={() => setInstructionTab('transition')}
                className={`flex-1 px-2 py-2 transition-colors ${
                  instructionTab === 'transition'
                    ? 'border-b-2 border-emerald-400 bg-[#141c2b] text-white'
                    : 'text-slate-400 hover:text-slate-200'
                }`}
              >
                In Transition
              </button>
              <button
                type="button"
                onClick={() => setInstructionTab('out_of_possession')}
                className={`flex-1 px-2 py-2 transition-colors ${
                  instructionTab === 'out_of_possession'
                    ? 'border-b-2 border-emerald-400 bg-[#141c2b] text-white'
                    : 'text-slate-400 hover:text-slate-200'
                }`}
              >
                Out of Possession
              </button>
            </div>

            <div className="p-3.5 space-y-3 text-xs">
              {instructionTab === 'possession' ? (
                <>
                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
                    <div>
                      <label
                        htmlFor="ti-passing"
                        className="block text-[10px] font-semibold uppercase text-slate-400 mb-1"
                      >
                        Passing Directness
                      </label>
                      <select
                        id="ti-passing"
                        value={draft.instructions.passingDirectness}
                        onChange={(e) =>
                          handleUpdateInstruction(
                            'passingDirectness',
                            e.target.value as TeamInstructions['passingDirectness'],
                          )
                        }
                        className="w-full rounded border border-[#2b3952] bg-[#0b0f17] px-2.5 py-1.5 text-xs text-slate-100"
                      >
                        <option value="MUCH_SHORTER">Much Shorter</option>
                        <option value="SHORTER">Shorter</option>
                        <option value="STANDARD">Standard</option>
                        <option value="MORE_DIRECT">More Direct</option>
                        <option value="MUCH_MORE_DIRECT">Much More Direct</option>
                      </select>
                    </div>

                    <div>
                      <label
                        htmlFor="ti-tempo"
                        className="block text-[10px] font-semibold uppercase text-slate-400 mb-1"
                      >
                        Tempo
                      </label>
                      <select
                        id="ti-tempo"
                        value={draft.instructions.tempo}
                        onChange={(e) =>
                          handleUpdateInstruction(
                            'tempo',
                            e.target.value as TeamInstructions['tempo'],
                          )
                        }
                        className="w-full rounded border border-[#2b3952] bg-[#0b0f17] px-2.5 py-1.5 text-xs text-slate-100"
                      >
                        <option value="MUCH_LOWER">Much Lower</option>
                        <option value="LOWER">Lower</option>
                        <option value="STANDARD">Standard</option>
                        <option value="HIGHER">Higher</option>
                        <option value="MUCH_HIGHER">Much Higher</option>
                      </select>
                    </div>

                    <div>
                      <label
                        htmlFor="ti-width"
                        className="block text-[10px] font-semibold uppercase text-slate-400 mb-1"
                      >
                        Attacking Width
                      </label>
                      <select
                        id="ti-width"
                        value={draft.instructions.width}
                        onChange={(e) =>
                          handleUpdateInstruction(
                            'width',
                            e.target.value as TeamInstructions['width'],
                          )
                        }
                        className="w-full rounded border border-[#2b3952] bg-[#0b0f17] px-2.5 py-1.5 text-xs text-slate-100"
                      >
                        <option value="FAIRLY_NARROW">Fairly Narrow</option>
                        <option value="STANDARD">Standard</option>
                        <option value="FAIRLY_WIDE">Fairly Wide</option>
                        <option value="WIDE">Wide</option>
                      </select>
                    </div>

                    <div>
                      <label
                        htmlFor="ti-box"
                        className="block text-[10px] font-semibold uppercase text-slate-400 mb-1"
                      >
                        Box Approach
                      </label>
                      <select
                        id="ti-box"
                        value={draft.instructions.boxApproach}
                        onChange={(e) =>
                          handleUpdateInstruction(
                            'boxApproach',
                            e.target.value as TeamInstructions['boxApproach'],
                          )
                        }
                        className="w-full rounded border border-[#2b3952] bg-[#0b0f17] px-2.5 py-1.5 text-xs text-slate-100"
                      >
                        <option value="WORK_BALL_INTO_BOX">Work Ball Into Box</option>
                        <option value="STANDARD">Standard</option>
                        <option value="SHOOT_ON_SIGHT">Shoot On Sight</option>
                      </select>
                    </div>

                    <div className="sm:col-span-2">
                      <label
                        htmlFor="ti-focus"
                        className="block text-[10px] font-semibold uppercase text-slate-400 mb-1"
                      >
                        Focus Play
                      </label>
                      <select
                        id="ti-focus"
                        value={draft.instructions.focusPlay}
                        onChange={(e) =>
                          handleUpdateInstruction(
                            'focusPlay',
                            e.target.value as TeamInstructions['focusPlay'],
                          )
                        }
                        className="w-full rounded border border-[#2b3952] bg-[#0b0f17] px-2.5 py-1.5 text-xs text-slate-100"
                      >
                        <option value="BALANCED">Balanced</option>
                        <option value="LEFT">Focus Left Flank</option>
                        <option value="MIDDLE">Play Through Middle</option>
                        <option value="RIGHT">Focus Right Flank</option>
                        <option value="BOTH_FLANKS">Focus Both Flanks</option>
                      </select>
                    </div>
                  </div>

                  <label className="flex items-center gap-2 pt-1 text-xs text-slate-200 cursor-pointer select-none">
                    <input
                      type="checkbox"
                      checked={draft.instructions.playOutOfDefence}
                      onChange={(e) =>
                        handleUpdateInstruction('playOutOfDefence', e.target.checked)
                      }
                      className="h-3.5 w-3.5 accent-emerald-500"
                    />
                    <span>Play Out of Defence</span>
                  </label>
                </>
              ) : null}

              {instructionTab === 'transition' ? (
                <div className="space-y-2.5">
                  <div>
                    <label
                      htmlFor="ti-lost"
                      className="block text-[10px] font-semibold uppercase text-slate-400 mb-1"
                    >
                      When Possession Lost
                    </label>
                    <select
                      id="ti-lost"
                      value={draft.instructions.whenPossessionLost}
                      onChange={(e) =>
                        handleUpdateInstruction(
                          'whenPossessionLost',
                          e.target.value as TeamInstructions['whenPossessionLost'],
                        )
                      }
                      className="w-full rounded border border-[#2b3952] bg-[#0b0f17] px-2.5 py-1.5 text-xs text-slate-100"
                    >
                      <option value="COUNTER_PRESS">Counter-Press</option>
                      <option value="NEUTRAL">Neutral</option>
                      <option value="REGROUP">Regroup</option>
                    </select>
                  </div>

                  <div>
                    <label
                      htmlFor="ti-won"
                      className="block text-[10px] font-semibold uppercase text-slate-400 mb-1"
                    >
                      When Possession Won
                    </label>
                    <select
                      id="ti-won"
                      value={draft.instructions.whenPossessionWon}
                      onChange={(e) =>
                        handleUpdateInstruction(
                          'whenPossessionWon',
                          e.target.value as TeamInstructions['whenPossessionWon'],
                        )
                      }
                      className="w-full rounded border border-[#2b3952] bg-[#0b0f17] px-2.5 py-1.5 text-xs text-slate-100"
                    >
                      <option value="COUNTER">Counter-Attack</option>
                      <option value="NEUTRAL">Neutral</option>
                      <option value="HOLD_SHAPE">Hold Shape</option>
                    </select>
                  </div>

                  <div>
                    <label
                      htmlFor="ti-gk-dist"
                      className="block text-[10px] font-semibold uppercase text-slate-400 mb-1"
                    >
                      Goalkeeper Distribution
                    </label>
                    <select
                      id="ti-gk-dist"
                      value={draft.instructions.gkDistribution}
                      onChange={(e) =>
                        handleUpdateInstruction(
                          'gkDistribution',
                          e.target.value as TeamInstructions['gkDistribution'],
                        )
                      }
                      className="w-full rounded border border-[#2b3952] bg-[#0b0f17] px-2.5 py-1.5 text-xs text-slate-100"
                    >
                      <option value="BALANCED">Balanced</option>
                      <option value="SHORT_ROLL">Roll It Out Short</option>
                      <option value="DISTRIBUTE_QUICKLY">Distribute Quickly</option>
                      <option value="LONG_KICKS">Long Kicks</option>
                    </select>
                  </div>
                </div>
              ) : null}

              {instructionTab === 'out_of_possession' ? (
                <>
                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
                    <div>
                      <label
                        htmlFor="ti-def-line"
                        className="block text-[10px] font-semibold uppercase text-slate-400 mb-1"
                      >
                        Defensive Line
                      </label>
                      <select
                        id="ti-def-line"
                        value={draft.instructions.defensiveLine}
                        onChange={(e) =>
                          handleUpdateInstruction(
                            'defensiveLine',
                            e.target.value as TeamInstructions['defensiveLine'],
                          )
                        }
                        className="w-full rounded border border-[#2b3952] bg-[#0b0f17] px-2.5 py-1.5 text-xs text-slate-100"
                      >
                        <option value="MUCH_LOWER">Much Lower</option>
                        <option value="LOWER">Lower</option>
                        <option value="STANDARD">Standard</option>
                        <option value="HIGHER">Higher</option>
                        <option value="MUCH_HIGHER">Much Higher</option>
                      </select>
                    </div>

                    <div>
                      <label
                        htmlFor="ti-engagement"
                        className="block text-[10px] font-semibold uppercase text-slate-400 mb-1"
                      >
                        Line of Engagement
                      </label>
                      <select
                        id="ti-engagement"
                        value={draft.instructions.lineOfEngagement}
                        onChange={(e) =>
                          handleUpdateInstruction(
                            'lineOfEngagement',
                            e.target.value as TeamInstructions['lineOfEngagement'],
                          )
                        }
                        className="w-full rounded border border-[#2b3952] bg-[#0b0f17] px-2.5 py-1.5 text-xs text-slate-100"
                      >
                        <option value="LOWER">Low Block</option>
                        <option value="MID_BLOCK">Mid Block</option>
                        <option value="HIGH_PRESS">High Press</option>
                      </select>
                    </div>

                    <div>
                      <label
                        htmlFor="ti-pressing"
                        className="block text-[10px] font-semibold uppercase text-slate-400 mb-1"
                      >
                        Pressing Intensity
                      </label>
                      <select
                        id="ti-pressing"
                        value={draft.instructions.pressingIntensity}
                        onChange={(e) =>
                          handleUpdateInstruction(
                            'pressingIntensity',
                            e.target.value as TeamInstructions['pressingIntensity'],
                          )
                        }
                        className="w-full rounded border border-[#2b3952] bg-[#0b0f17] px-2.5 py-1.5 text-xs text-slate-100"
                      >
                        <option value="MUCH_LESS_OFTEN">Much Less Often</option>
                        <option value="LESS_OFTEN">Less Often</option>
                        <option value="STANDARD">Standard</option>
                        <option value="MORE_OFTEN">More Often</option>
                        <option value="MUCH_MORE_OFTEN">Much More Often</option>
                      </select>
                    </div>

                    <div>
                      <label
                        htmlFor="ti-tackling"
                        className="block text-[10px] font-semibold uppercase text-slate-400 mb-1"
                      >
                        Tackling Intensity
                      </label>
                      <select
                        id="ti-tackling"
                        value={draft.instructions.tacklingIntensity}
                        onChange={(e) =>
                          handleUpdateInstruction(
                            'tacklingIntensity',
                            e.target.value as TeamInstructions['tacklingIntensity'],
                          )
                        }
                        className="w-full rounded border border-[#2b3952] bg-[#0b0f17] px-2.5 py-1.5 text-xs text-slate-100"
                      >
                        <option value="STAY_ON_FEET">Stay On Feet</option>
                        <option value="STANDARD">Standard</option>
                        <option value="GET_STUCK_IN">Get Stuck In</option>
                      </select>
                    </div>
                  </div>

                  <label className="flex items-center gap-2 pt-1 text-xs text-slate-200 cursor-pointer select-none">
                    <input
                      type="checkbox"
                      checked={draft.instructions.preventShortGkDistribution}
                      onChange={(e) =>
                        handleUpdateInstruction('preventShortGkDistribution', e.target.checked)
                      }
                      className="h-3.5 w-3.5 accent-emerald-500"
                    />
                    <span>Prevent Short GK Distribution</span>
                  </label>
                </>
              ) : null}
            </div>
          </section>
        </div>

        {/* Right Column: Substitutes Bench (9) + Reserves Pool */}
        <div className="xl:col-span-3 space-y-4">
          {/* 9 Substitutes Bench */}
          <section className="fm-panel rounded-lg overflow-hidden">
            <div className="flex items-center justify-between border-b border-[#243045] bg-[#0d121c] px-3.5 py-2.5">
              <div className="flex items-center gap-2 text-xs font-bold uppercase tracking-wider text-white">
                <Users className="h-3.5 w-3.5 text-sky-400" />
                <span>Bench ({draft.benchIds.length}/9)</span>
              </div>
            </div>
            <div className="divide-y divide-[#1a2233]">
              {Array.from({ length: 9 }).map((_, idx) => {
                const benchPlayerId = draft.benchIds[idx];
                const player = benchPlayerId ? playerMap.get(benchPlayerId) : undefined;
                const unavailable = player ? isPlayerUnavailable(player) : false;
                const selected = isSelected({ pool: 'bench', benchIndex: idx });

                return (
                  <div
                    key={idx}
                    className={`flex items-center justify-between gap-2 px-3 py-2 text-xs transition-colors ${
                      selected
                        ? 'bg-sky-500/20'
                        : player
                          ? 'hover:bg-[#161f30]'
                          : 'bg-[#0c1018]'
                    }`}
                  >
                    <button
                      type="button"
                      draggable={Boolean(player)}
                      data-testid={`bench-slot-${idx}`}
                      data-player-id={benchPlayerId ?? ''}
                      onDragStart={() =>
                        player && setDraggedSwap({ pool: 'bench', benchIndex: idx })
                      }
                      onDragOver={(e) => e.preventDefault()}
                      onDrop={(e) => {
                        e.preventDefault();
                        handleDropTarget({ pool: 'bench', benchIndex: idx });
                      }}
                      onClick={() => handleSelectionClick({ pool: 'bench', benchIndex: idx })}
                      className="flex flex-1 items-center gap-2 min-w-0 text-left"
                    >
                      <span className="fm-tabular w-5 text-[10px] font-bold text-slate-500 shrink-0">
                        S{idx + 1}
                      </span>
                      {player ? (
                        <>
                          <span
                            className={`rounded border px-1 py-0.5 text-[9px] font-bold shrink-0 ${getPositionBadgeClass(player.primaryPosition)}`}
                          >
                            {player.primaryPosition}
                          </span>
                          <span
                            className={`truncate font-medium ${
                              unavailable ? 'text-rose-300' : 'text-slate-100'
                            }`}
                          >
                            {player.name}
                          </span>
                          {unavailable ? (
                            <span className="rounded bg-rose-500/25 px-1 text-[9px] font-bold text-rose-300">
                              {player.injuryDaysRemaining > 0 ? 'INJ' : 'SUSP'}
                            </span>
                          ) : null}
                        </>
                      ) : (
                        <span className="text-[11px] italic text-slate-500">
                          Empty bench slot
                        </span>
                      )}
                    </button>

                    {player ? (
                      <div className="flex items-center gap-1.5 shrink-0">
                        <span
                          className={`fm-tabular rounded border px-1 py-0.5 text-[10px] font-bold ${getConditionBadgeClass(player.condition)}`}
                        >
                          {Math.round(player.condition)}%
                        </span>
                        <button
                          type="button"
                          aria-label={`Remove ${player.name} from bench`}
                          onClick={() => handleRemoveFromBench(idx)}
                          className="rounded p-0.5 text-slate-500 hover:bg-[#232f45] hover:text-rose-300"
                        >
                          <X className="h-3.5 w-3.5" />
                        </button>
                      </div>
                    ) : null}
                  </div>
                );
              })}
            </div>
          </section>

          {/* Reserves */}
          <section className="fm-panel rounded-lg overflow-hidden">
            <div className="flex items-center justify-between border-b border-[#243045] bg-[#0d121c] px-3.5 py-2.5 text-xs font-bold uppercase tracking-wider text-white">
              <span>Reserves ({reserves.length})</span>
            </div>
            <div className="max-h-[340px] overflow-y-auto divide-y divide-[#1a2233]">
              {reserves.length === 0 ? (
                <div className="p-4 text-center text-xs text-slate-500">
                  All squad players are assigned to the XI or bench.
                </div>
              ) : (
                reserves.map((player) => {
                  const unavailable = isPlayerUnavailable(player);
                  const selected = isSelected({ pool: 'reserve', playerId: player.id });
                  return (
                    <button
                      key={player.id}
                      type="button"
                      draggable
                      data-testid={`reserve-player-${player.id}`}
                      onDragStart={() =>
                        setDraggedSwap({ pool: 'reserve', playerId: player.id })
                      }
                      onDragOver={(e) => e.preventDefault()}
                      onDrop={(e) => {
                        e.preventDefault();
                        handleDropTarget({ pool: 'reserve', playerId: player.id });
                      }}
                      onClick={() =>
                        handleSelectionClick({ pool: 'reserve', playerId: player.id })
                      }
                      className={`flex w-full items-center justify-between gap-2 px-3 py-2 text-left text-xs transition-colors ${
                        selected ? 'bg-sky-500/20' : 'hover:bg-[#161f30]'
                      }`}
                    >
                      <div className="flex items-center gap-2 min-w-0">
                        <span
                          className={`rounded border px-1 py-0.5 text-[9px] font-bold shrink-0 ${getPositionBadgeClass(player.primaryPosition)}`}
                        >
                          {player.primaryPosition}
                        </span>
                        <span
                          className={`truncate font-medium ${
                            unavailable ? 'text-rose-300' : 'text-slate-200'
                          }`}
                        >
                          {player.name}
                        </span>
                      </div>
                      <div className="flex items-center gap-1.5 shrink-0">
                        {unavailable ? (
                          <span className="rounded bg-rose-500/25 px-1 py-0.5 text-[9px] font-bold text-rose-300">
                            {player.injuryDaysRemaining > 0
                              ? `INJ ${player.injuryDaysRemaining}d`
                              : `SUSP ${player.suspendedMatches}m`}
                          </span>
                        ) : null}
                        <span
                          className={`fm-tabular rounded border px-1 py-0.5 text-[10px] font-bold ${getConditionBadgeClass(player.condition)}`}
                        >
                          {Math.round(player.condition)}%
                        </span>
                      </div>
                    </button>
                  );
                })
              )}
            </div>
          </section>
        </div>
      </div>
    </div>
  );
}
