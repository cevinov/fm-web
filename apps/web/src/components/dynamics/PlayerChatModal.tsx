import { useCallback, useEffect, useState } from 'react';
import type {
  PlayerChatOptionTone,
  PlayerChatTopic,
} from '@fm-web/engine';
import {
  CheckCircle2,
  Clock,
  MessageSquare,
  Send,
  X,
} from 'lucide-react';
import {
  apiClient,
  type PlayerChatOptionsResponse,
  type PlayerChatResponse,
} from '../../api/client.js';
import { useGameStore } from '../../store/gameStore.js';

export interface PlayerChatModalProps {
  playerId: string;
  playerName: string;
  initialTopic?: PlayerChatTopic;
  onClose: () => void;
  onCompleted?: (res: PlayerChatResponse) => void;
}

const CHAT_TOPICS: ReadonlyArray<{ id: PlayerChatTopic; label: string }> = [
  { id: 'MORALE_BOOST', label: 'Morale Boost' },
  { id: 'PLAYING_TIME', label: 'Playing Time' },
  { id: 'NEW_CONTRACT', label: 'New Contract' },
  { id: 'PRAISE_FORM', label: 'Praise Form' },
  { id: 'CRITICISE_FORM', label: 'Criticise Form' },
  { id: 'REQUEST_TRANSFER', label: 'Transfer Request' },
  { id: 'FUTURE_PROMISE', label: 'Future Promise' },
];

const TONE_BADGE_CLASSES: Record<PlayerChatOptionTone, string> = {
  SUPPORTIVE: 'border-emerald-500/45 bg-emerald-500/15 text-emerald-300',
  PROMISING: 'border-sky-500/45 bg-sky-500/15 text-sky-300',
  FIRM: 'border-amber-500/45 bg-amber-500/15 text-amber-300',
  DISMISSIVE: 'border-rose-500/45 bg-rose-500/15 text-rose-300',
};

function formatDeltaRange([min, max]: [number, number]): string {
  const fmt = (n: number) => (n > 0 ? `+${n}` : String(n));
  if (min === max) return fmt(min);
  return `${fmt(min)} to ${fmt(max)}`;
}

/**
 * Shared 1-on-1 Player Chat modal used by both DynamicsPage and PlayerProfilePage.
 * Supports topic switching, per-topic cooldown readout, response option selection,
 * and displays player reaction + morale/happiness/atmosphere impact after submission.
 */
export function PlayerChatModal({
  playerId,
  playerName,
  initialTopic = 'MORALE_BOOST',
  onClose,
  onCompleted,
}: PlayerChatModalProps) {
  const activeSaveId = useGameStore((s) => s.activeSaveId);
  const refreshDashboard = useGameStore((s) => s.refreshDashboard);

  const [topic, setTopic] = useState<PlayerChatTopic>(initialTopic);
  const [optionsData, setOptionsData] = useState<PlayerChatOptionsResponse | null>(null);
  const [selectedOptionId, setSelectedOptionId] = useState<string | null>(null);
  const [loading, setLoading] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [result, setResult] = useState<PlayerChatResponse | null>(null);

  const loadOptions = useCallback(
    async (targetTopic: PlayerChatTopic) => {
      if (!activeSaveId) return;
      setLoading(true);
      setError(null);
      setResult(null);
      try {
        const res = await apiClient.getPlayerChatOptions(activeSaveId, playerId, targetTopic);
        setOptionsData(res);
        setSelectedOptionId(res.options[0]?.id ?? null);
      } catch (err) {
        setError(err instanceof Error ? err.message : 'Failed to load conversation options.');
      } finally {
        setLoading(false);
      }
    },
    [activeSaveId, playerId],
  );

  useEffect(() => {
    void loadOptions(topic);
  }, [topic, loadOptions]);

  const handleSubmit = async () => {
    if (!activeSaveId || !selectedOptionId || !optionsData?.canChat) return;
    setSubmitting(true);
    setError(null);
    try {
      const res = await apiClient.conductPlayerChat(activeSaveId, playerId, {
        topic,
        optionId: selectedOptionId,
      });
      setResult(res);
      onCompleted?.(res);
      void refreshDashboard(activeSaveId);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Conversation could not be completed.');
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/75 backdrop-blur-xs p-4">
      <div
        role="dialog"
        aria-modal="true"
        aria-label={`1-on-1 Chat with ${playerName}`}
        className="w-full max-w-2xl max-h-[90vh] overflow-y-auto rounded-xl border border-[#243045] bg-[#0c121e] shadow-2xl"
      >
        {/* Header */}
        <div className="flex items-center justify-between gap-3 border-b border-[#243045] bg-[#131b2b] px-5 py-3.5">
          <div className="flex items-center gap-2.5 min-w-0">
            <MessageSquare className="h-4 w-4 text-emerald-400 shrink-0" />
            <div className="min-w-0">
              <h2 className="truncate text-sm font-bold uppercase tracking-wider text-white">
                1-on-1 Chat · {playerName}
              </h2>
              <p className="text-[11px] text-slate-400">
                Choose a topic and approach to shape morale, promises, and locker-room support.
              </p>
            </div>
          </div>
          <button
            type="button"
            aria-label="Close chat modal"
            onClick={onClose}
            className="rounded-md p-1.5 text-slate-400 hover:bg-[#1f293d] hover:text-white transition-colors"
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        <div className="p-5 space-y-4 text-xs">
          {/* Topic Selector */}
          <div className="space-y-1.5">
            <div className="text-[10px] font-bold uppercase tracking-wider text-slate-400">
              Conversation Topic
            </div>
            <div className="flex flex-wrap gap-1.5">
              {CHAT_TOPICS.map((t) => {
                const active = topic === t.id;
                return (
                  <button
                    key={t.id}
                    type="button"
                    onClick={() => setTopic(t.id)}
                    className={`rounded-md border px-2.5 py-1 text-[11px] font-semibold transition-colors ${
                      active
                        ? 'border-emerald-500/50 bg-emerald-600 text-white'
                        : 'border-[#243045] bg-[#131b2b] text-slate-300 hover:border-[#364866] hover:text-white'
                    }`}
                  >
                    {t.label}
                  </button>
                );
              })}
            </div>
          </div>

          {error ? (
            <div className="rounded-md border border-rose-500/45 bg-rose-950/50 px-3 py-2 text-rose-200">
              {error}
            </div>
          ) : null}

          {loading ? (
            <div className="rounded-lg border border-[#243045] bg-[#131b2b] p-6 text-center text-slate-400">
              Preparing dialogue options...
            </div>
          ) : result ? (
            <div
              data-testid="player-chat-result"
              className="space-y-4 rounded-lg border border-emerald-500/40 bg-[#131b2b] p-4"
            >
              <div className="flex items-center gap-2 text-emerald-300 font-bold uppercase tracking-wide">
                <CheckCircle2 className="h-4 w-4 shrink-0" />
                <span>Player Response</span>
              </div>
              <p className="rounded-md border border-[#243045] bg-[#0c121e] p-3 text-sm leading-relaxed text-slate-100">
                &ldquo;{result.reactionText}&rdquo;
              </p>

              <div className="grid grid-cols-3 gap-2.5">
                <div className="rounded border border-[#243045] bg-[#0c121e] p-2.5 text-center">
                  <div className="text-[10px] uppercase text-slate-400">Morale</div>
                  <div
                    className={`fm-tabular mt-0.5 text-sm font-bold ${
                      result.moraleDelta > 0
                        ? 'text-emerald-300'
                        : result.moraleDelta < 0
                          ? 'text-rose-300'
                          : 'text-slate-300'
                    }`}
                  >
                    {result.moraleDelta > 0 ? `+${result.moraleDelta}` : result.moraleDelta}
                  </div>
                </div>
                <div className="rounded border border-[#243045] bg-[#0c121e] p-2.5 text-center">
                  <div className="text-[10px] uppercase text-slate-400">Happiness</div>
                  <div
                    className={`fm-tabular mt-0.5 text-sm font-bold ${
                      result.happinessDelta > 0
                        ? 'text-emerald-300'
                        : result.happinessDelta < 0
                          ? 'text-rose-300'
                          : 'text-slate-300'
                    }`}
                  >
                    {result.happinessDelta > 0
                      ? `+${result.happinessDelta}`
                      : result.happinessDelta}
                  </div>
                </div>
                <div className="rounded border border-[#243045] bg-[#0c121e] p-2.5 text-center">
                  <div className="text-[10px] uppercase text-slate-400">Atmosphere</div>
                  <div
                    className={`fm-tabular mt-0.5 text-sm font-bold ${
                      result.atmosphereDelta > 0
                        ? 'text-emerald-300'
                        : result.atmosphereDelta < 0
                          ? 'text-rose-300'
                          : 'text-slate-300'
                    }`}
                  >
                    {result.atmosphereDelta > 0
                      ? `+${result.atmosphereDelta}`
                      : result.atmosphereDelta}
                  </div>
                </div>
              </div>

              {result.promiseCreated ? (
                <div className="rounded border border-sky-500/40 bg-sky-950/30 px-3 py-2 text-sky-200">
                  Promise Logged: <strong>{result.promiseCreated.description}</strong> (due{' '}
                  <span className="fm-tabular">{result.promiseCreated.targetDate}</span>)
                </div>
              ) : null}

              {result.transferListed ? (
                <div className="rounded border border-amber-500/40 bg-amber-950/30 px-3 py-2 text-amber-200">
                  {playerName} has been placed on the Transfer List.
                </div>
              ) : null}

              <div className="flex justify-end gap-2 pt-2 border-t border-[#243045]">
                <button
                  type="button"
                  onClick={onClose}
                  className="rounded-md bg-emerald-600 px-4 py-1.5 text-xs font-bold text-white hover:bg-emerald-500 transition-colors"
                >
                  Done
                </button>
              </div>
            </div>
          ) : optionsData ? (
            <div className="space-y-3">
              {!optionsData.canChat && optionsData.cooldownRemainingDays > 0 ? (
                <div
                  data-testid="chat-cooldown-banner"
                  className="flex items-center gap-2 rounded-md border border-amber-500/45 bg-amber-950/40 px-3 py-2 text-amber-200"
                >
                  <Clock className="h-4 w-4 shrink-0 text-amber-400" />
                  <span>
                    You spoke about this topic recently. Cooldown:{' '}
                    <strong className="fm-tabular">
                      {optionsData.cooldownRemainingDays} day
                      {optionsData.cooldownRemainingDays === 1 ? '' : 's'}
                    </strong>{' '}
                    remaining. Try another topic or wait.
                  </span>
                </div>
              ) : null}

              <div className="space-y-2">
                {optionsData.options.map((opt) => {
                  const selected = selectedOptionId === opt.id;
                  return (
                    <button
                      key={opt.id}
                      type="button"
                      disabled={!optionsData.canChat}
                      onClick={() => setSelectedOptionId(opt.id)}
                      className={`w-full rounded-lg border p-3 text-left transition-colors disabled:opacity-55 ${
                        selected
                          ? 'border-emerald-500/65 bg-emerald-950/25'
                          : 'border-[#243045] bg-[#131b2b] hover:border-[#364866]'
                      }`}
                    >
                      <div className="flex flex-wrap items-center justify-between gap-2">
                        <span className="font-bold text-white">{opt.label}</span>
                        <div className="flex items-center gap-1.5">
                          <span
                            className={`rounded border px-1.5 py-0.5 text-[10px] font-bold uppercase ${TONE_BADGE_CLASSES[opt.tone]}`}
                          >
                            {opt.tone}
                          </span>
                          <span className="fm-tabular rounded border border-[#243045] bg-[#0c121e] px-1.5 py-0.5 text-[10px] font-semibold text-slate-300">
                            Morale {formatDeltaRange(opt.expectedMoraleDeltaRange)}
                          </span>
                        </div>
                      </div>
                      <p className="mt-1 text-[11px] text-slate-300">{opt.description}</p>
                      {opt.createsPromiseType ? (
                        <div className="mt-1.5 inline-flex items-center gap-1 rounded border border-sky-500/40 bg-sky-500/10 px-2 py-0.5 text-[10px] font-semibold text-sky-300">
                          Creates {opt.createsPromiseType.replace(/_/g, ' ')} promise
                          {opt.promiseDays ? ` (${opt.promiseDays}d)` : ''}
                        </div>
                      ) : null}
                    </button>
                  );
                })}
              </div>

              <div className="flex items-center justify-end gap-2 border-t border-[#243045] pt-3">
                <button
                  type="button"
                  onClick={onClose}
                  className="rounded-md border border-[#243045] bg-[#131b2b] px-3.5 py-1.5 text-xs font-semibold text-slate-300 hover:bg-[#1b2436]"
                >
                  Cancel
                </button>
                <button
                  type="button"
                  disabled={!optionsData.canChat || !selectedOptionId || submitting}
                  onClick={() => void handleSubmit()}
                  className="inline-flex items-center gap-1.5 rounded-md bg-emerald-600 px-4 py-1.5 text-xs font-bold text-white hover:bg-emerald-500 disabled:opacity-50 transition-colors"
                >
                  <Send className="h-3.5 w-3.5" />
                  <span>{submitting ? 'Speaking...' : 'Say It'}</span>
                </button>
              </div>
            </div>
          ) : null}
        </div>
      </div>
    </div>
  );
}
export default PlayerChatModal;