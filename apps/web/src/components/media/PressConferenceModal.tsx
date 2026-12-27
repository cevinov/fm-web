import { useCallback, useEffect, useState } from 'react';
import type { PressOptionTone } from '@fm-web/engine';
import {
  CheckCircle2,
  Mic,
  Send,
  UserCheck,
  X,
} from 'lucide-react';
import {
  apiClient,
  type EnrichedPressConference,
  type PressActionResponse,
} from '../../api/client.js';
import { useGameStore } from '../../store/gameStore.js';

export interface PressConferenceModalProps {
  conferenceId?: string | null;
  onClose: () => void;
  onCompleted?: (res: PressActionResponse) => void;
}

const PRESS_TONE_CLASSES: Record<PressOptionTone, string> = {
  POSITIVE: 'border-emerald-500/45 bg-emerald-500/15 text-emerald-300',
  NEUTRAL: 'border-slate-500/45 bg-slate-500/15 text-slate-300',
  ASSERTIVE: 'border-sky-500/45 bg-sky-500/15 text-sky-300',
  DEFENSIVE: 'border-amber-500/45 bg-amber-500/15 text-amber-300',
  PROVOCATIVE: 'border-rose-500/45 bg-rose-500/15 text-rose-300',
};

function formatSigned(val: number): string {
  return val > 0 ? `+${val}` : String(val);
}

/**
 * Interactive 3-question pre-/post-match press conference modal with tone pills,
 * answer selection, instant impact feedback, and Assistant Manager delegation.
 */
export function PressConferenceModal({
  conferenceId,
  onClose,
  onCompleted,
}: PressConferenceModalProps) {
  const activeSaveId = useGameStore((s) => s.activeSaveId);
  const refreshDashboard = useGameStore((s) => s.refreshDashboard);
  const loadInbox = useGameStore((s) => s.loadInbox);

  const [conference, setConference] = useState<EnrichedPressConference | null>(null);
  const [answers, setAnswers] = useState<Record<string, string>>({});
  const [loading, setLoading] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [result, setResult] = useState<PressActionResponse | null>(null);

  const loadConference = useCallback(async () => {
    if (!activeSaveId) return;
    setLoading(true);
    setError(null);
    setResult(null);
    try {
      const data = await apiClient.getMediaConferences(activeSaveId);
      const picked =
        (conferenceId ? data.conferences.find((c) => c.id === conferenceId) : undefined) ??
        data.conferences.find((c) => c.status === 'PENDING') ??
        data.conferences[0] ??
        null;
      setConference(picked);
      setAnswers(picked?.answers ? { ...picked.answers } : {});
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to load press conference.');
    } finally {
      setLoading(false);
    }
  }, [activeSaveId, conferenceId]);

  useEffect(() => {
    void loadConference();
  }, [loadConference]);

  const handleSelectAnswer = (questionId: string, optionId: string) => {
    if (conference?.status !== 'PENDING') return;
    setAnswers((prev) => ({ ...prev, [questionId]: optionId }));
  };

  const handleSubmit = async () => {
    if (!activeSaveId || !conference || conference.status !== 'PENDING') return;
    setSubmitting(true);
    setError(null);
    try {
      const res = await apiClient.answerPressConference(activeSaveId, conference.id, answers);
      setResult(res);
      setConference({ ...conference, ...res.conference });
      onCompleted?.(res);
      void Promise.all([refreshDashboard(activeSaveId), loadInbox()]);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to submit press conference answers.');
    } finally {
      setSubmitting(false);
    }
  };

  const handleDelegate = async () => {
    if (!activeSaveId || !conference || conference.status !== 'PENDING') return;
    setSubmitting(true);
    setError(null);
    try {
      const res = await apiClient.delegatePressConference(activeSaveId, conference.id);
      setResult(res);
      setConference({ ...conference, ...res.conference });
      onCompleted?.(res);
      void Promise.all([refreshDashboard(activeSaveId), loadInbox()]);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to delegate press conference.');
    } finally {
      setSubmitting(false);
    }
  };

  const totalQuestions = conference?.questions.length ?? 0;
  const answeredCount = conference
    ? conference.questions.filter((q) => Boolean(answers[q.id])).length
    : 0;
  const isPending = conference?.status === 'PENDING';

  const fixtureSubtitle = conference
    ? `${conference.kind === 'PRE_MATCH' ? 'Pre-Match' : 'Post-Match'}${
        conference.opponentName
          ? ` · ${conference.isHome ? 'vs' : '@'} ${conference.opponentName}`
          : ''
      }${
        conference.homeGoals !== null && conference.awayGoals !== null
          ? ` (${conference.homeGoals}-${conference.awayGoals})`
          : ''
      }`
    : 'Media Briefing';

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/75 backdrop-blur-xs p-4">
      <div
        role="dialog"
        aria-modal="true"
        aria-label="Press Conference"
        className="w-full max-w-3xl max-h-[90vh] overflow-y-auto rounded-xl border border-[#243045] bg-[#0c121e] shadow-2xl"
      >
        {/* Header */}
        <div className="flex items-center justify-between gap-3 border-b border-[#243045] bg-[#131b2b] px-5 py-3.5">
          <div className="flex items-center gap-2.5 min-w-0">
            <Mic className="h-4 w-4 text-sky-400 shrink-0" />
            <div className="min-w-0">
              <h2 className="truncate text-sm font-bold uppercase tracking-wider text-white">
                Press Conference
              </h2>
              <p className="text-[11px] text-slate-400">{fixtureSubtitle}</p>
            </div>
          </div>
          <div className="flex items-center gap-2">
            {conference ? (
              <span
                className={`rounded border px-2 py-0.5 text-[10px] font-bold uppercase ${
                  conference.status === 'PENDING'
                    ? 'border-amber-500/45 bg-amber-500/15 text-amber-300'
                    : conference.status === 'DELEGATED'
                      ? 'border-sky-500/45 bg-sky-500/15 text-sky-300'
                      : 'border-emerald-500/45 bg-emerald-500/15 text-emerald-300'
                }`}
              >
                {conference.status}
              </span>
            ) : null}
            <button
              type="button"
              aria-label="Close press conference modal"
              onClick={onClose}
              className="rounded-md p-1.5 text-slate-400 hover:bg-[#1f293d] hover:text-white transition-colors"
            >
              <X className="h-4 w-4" />
            </button>
          </div>
        </div>

        <div className="p-5 space-y-4 text-xs">
          {error ? (
            <div className="rounded-md border border-rose-500/45 bg-rose-950/50 px-3 py-2 text-rose-200">
              {error}
            </div>
          ) : null}

          {loading ? (
            <div className="rounded-lg border border-[#243045] bg-[#131b2b] p-8 text-center text-slate-400">
              Loading press room questions...
            </div>
          ) : !conference ? (
            <div className="rounded-lg border border-[#243045] bg-[#131b2b] p-8 text-center space-y-3">
              <p className="text-slate-300">No press conferences are currently scheduled.</p>
              <button
                type="button"
                onClick={onClose}
                className="rounded-md border border-[#243045] bg-[#0c121e] px-4 py-1.5 text-xs font-semibold text-slate-200 hover:bg-[#1a2436]"
              >
                Close
              </button>
            </div>
          ) : result ? (
            <div
              data-testid="press-conference-result"
              className="space-y-4 rounded-lg border border-emerald-500/40 bg-[#131b2b] p-4"
            >
              <div className="flex items-center gap-2 text-emerald-300 font-bold uppercase tracking-wide">
                <CheckCircle2 className="h-4 w-4 shrink-0" />
                <span>
                  {result.conference.delegated
                    ? 'Handled by Assistant Manager'
                    : 'Press Conference Completed'}
                </span>
              </div>
              <p className="rounded-md border border-[#243045] bg-[#0c121e] p-3 text-sm leading-relaxed text-slate-100">
                {result.conference.summary ?? 'The media briefing has concluded.'}
              </p>

              <div className="grid grid-cols-2 sm:grid-cols-4 gap-2.5">
                {[
                  { label: 'Morale', value: result.moraleDelta },
                  { label: 'Atmosphere', value: result.atmosphereDelta },
                  { label: 'Media Heat', value: result.mediaHeatDelta },
                  { label: 'Board Confidence', value: result.boardConfidenceDelta },
                ].map((stat) => (
                  <div
                    key={stat.label}
                    className="rounded border border-[#243045] bg-[#0c121e] p-2.5 text-center"
                  >
                    <div className="text-[10px] uppercase text-slate-400">{stat.label}</div>
                    <div
                      className={`fm-tabular mt-0.5 text-sm font-bold ${
                        stat.value > 0
                          ? stat.label === 'Media Heat'
                            ? 'text-amber-300'
                            : 'text-emerald-300'
                          : stat.value < 0
                            ? stat.label === 'Media Heat'
                              ? 'text-emerald-300'
                              : 'text-rose-300'
                            : 'text-slate-300'
                      }`}
                    >
                      {formatSigned(stat.value)}
                    </div>
                  </div>
                ))}
              </div>

              <div className="flex justify-end pt-2 border-t border-[#243045]">
                <button
                  type="button"
                  onClick={onClose}
                  className="rounded-md bg-emerald-600 px-4 py-1.5 text-xs font-bold text-white hover:bg-emerald-500 transition-colors"
                >
                  Done
                </button>
              </div>
            </div>
          ) : (
            <div className="space-y-4">
              {!isPending && conference.summary ? (
                <div className="rounded-md border border-[#243045] bg-[#131b2b] px-3.5 py-2.5 text-slate-200">
                  <div className="text-[10px] font-bold uppercase tracking-wider text-slate-400 mb-1">
                    Briefing Summary
                  </div>
                  <p>{conference.summary}</p>
                </div>
              ) : null}

              {conference.questions.map((q, qIdx) => {
                const selectedOptId = answers[q.id];
                return (
                  <section
                    key={q.id}
                    className="rounded-lg border border-[#243045] bg-[#131b2b] p-4 space-y-2.5"
                  >
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <span className="rounded border border-sky-500/35 bg-sky-500/10 px-1.5 py-0.5 text-[10px] font-bold uppercase text-sky-300">
                        Q{qIdx + 1} · {q.category.replace(/_/g, ' ')}
                      </span>
                    </div>
                    <p className="text-sm font-semibold text-white">{q.prompt}</p>

                    <div className="space-y-1.5">
                      {q.options.map((opt) => {
                        const isSelected = selectedOptId === opt.id;
                        return (
                          <button
                            key={opt.id}
                            type="button"
                            disabled={!isPending}
                            onClick={() => handleSelectAnswer(q.id, opt.id)}
                            className={`w-full rounded-md border px-3 py-2 text-left transition-colors ${
                              isSelected
                                ? 'border-emerald-500/70 bg-emerald-950/30 text-white'
                                : 'border-[#243045] bg-[#0c121e] text-slate-300 hover:border-[#364866] hover:text-white'
                            } disabled:cursor-default`}
                          >
                            <div className="flex flex-wrap items-center justify-between gap-2">
                              <span className="font-medium">{opt.label}</span>
                              <span
                                className={`rounded border px-1.5 py-0.5 text-[10px] font-bold uppercase ${PRESS_TONE_CLASSES[opt.tone]}`}
                              >
                                {opt.tone}
                              </span>
                            </div>
                          </button>
                        );
                      })}
                    </div>
                  </section>
                );
              })}

              <div className="flex flex-wrap items-center justify-between gap-2 border-t border-[#243045] pt-3">
                {isPending ? (
                  <>
                    <button
                      type="button"
                      disabled={submitting}
                      onClick={() => void handleDelegate()}
                      className="inline-flex items-center gap-1.5 rounded-md border border-sky-500/45 bg-sky-500/15 px-3.5 py-1.5 text-xs font-semibold text-sky-200 hover:bg-sky-500/25 disabled:opacity-50 transition-colors"
                    >
                      <UserCheck className="h-3.5 w-3.5" />
                      <span>Send Assistant Manager</span>
                    </button>

                    <div className="flex items-center gap-2">
                      <span className="fm-tabular text-[11px] text-slate-400">
                        {answeredCount}/{totalQuestions} answered
                      </span>
                      <button
                        type="button"
                        onClick={onClose}
                        className="rounded-md border border-[#243045] bg-[#131b2b] px-3 py-1.5 text-xs font-semibold text-slate-300 hover:bg-[#1a2436]"
                      >
                        Later
                      </button>
                      <button
                        type="button"
                        disabled={submitting || answeredCount < totalQuestions}
                        onClick={() => void handleSubmit()}
                        className="inline-flex items-center gap-1.5 rounded-md bg-emerald-600 px-4 py-1.5 text-xs font-bold text-white hover:bg-emerald-500 disabled:opacity-50 transition-colors"
                      >
                        <Send className="h-3.5 w-3.5" />
                        <span>{submitting ? 'Submitting...' : 'Submit Answers'}</span>
                      </button>
                    </div>
                  </>
                ) : (
                  <div className="ml-auto">
                    <button
                      type="button"
                      onClick={onClose}
                      className="rounded-md border border-[#243045] bg-[#131b2b] px-4 py-1.5 text-xs font-semibold text-slate-200 hover:bg-[#1a2436]"
                    >
                      Close
                    </button>
                  </div>
                )}
              </div>
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
export default PressConferenceModal;