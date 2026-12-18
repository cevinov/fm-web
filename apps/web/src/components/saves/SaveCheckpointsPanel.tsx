import { useCallback, useEffect, useState, type FormEvent } from 'react';
import { BookmarkPlus, History, RotateCcw, Trash2 } from 'lucide-react';
import { apiClient, type CheckpointMeta } from '../../api/client.js';
import { useGameStore } from '../../store/gameStore.js';
import { formatBytes, formatTimestamp } from '../../utils/format.js';

interface SaveCheckpointsPanelProps {
  saveId: string;
  saveDate: string;
}

/** Displays and manages manual checkpoints and rolling autosaves for a single career save. */
export function SaveCheckpointsPanel({ saveId, saveDate }: SaveCheckpointsPanelProps) {
  const restoreCheckpointAndRefresh = useGameStore((s) => s.restoreCheckpointAndRefresh);

  const [checkpoints, setCheckpoints] = useState<CheckpointMeta[]>([]);
  const [loading, setLoading] = useState(true);
  const [label, setLabel] = useState('');
  const [creating, setCreating] = useState(false);
  const [restoringId, setRestoringId] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  const loadCheckpoints = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const res = await apiClient.listCheckpoints(saveId);
      setCheckpoints(res.checkpoints);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to load checkpoints.');
    } finally {
      setLoading(false);
    }
  }, [saveId]);

  useEffect(() => {
    void loadCheckpoints();
  }, [loadCheckpoints]);

  const handleCreate = async (e?: FormEvent) => {
    e?.preventDefault();
    setCreating(true);
    setError(null);
    try {
      const trimmed = label.trim();
      await apiClient.createCheckpoint(saveId, {
        label: trimmed || `Checkpoint (${saveDate})`,
        kind: 'manual',
      });
      setLabel('');
      await loadCheckpoints();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to create checkpoint.');
    } finally {
      setCreating(false);
    }
  };

  const handleRestore = async (cpId: string) => {
    setRestoringId(cpId);
    setError(null);
    try {
      await restoreCheckpointAndRefresh(saveId, cpId);
      await loadCheckpoints();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to restore checkpoint.');
    } finally {
      setRestoringId(null);
    }
  };

  const handleDelete = async (cpId: string) => {
    setError(null);
    try {
      await apiClient.deleteCheckpoint(saveId, cpId);
      setCheckpoints((prev) => prev.filter((c) => c.id !== cpId));
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to delete checkpoint.');
    }
  };

  return (
    <div className="mt-3 rounded-md border border-[#25324a] bg-[#0b0f17] p-3 space-y-3">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex items-center gap-2 text-xs font-semibold text-slate-200">
          <History className="h-3.5 w-3.5 text-amber-400" />
          <span>Checkpoints & Rolling Autosaves</span>
        </div>
        <form onSubmit={(e) => void handleCreate(e)} className="flex items-center gap-2">
          <input
            type="text"
            value={label}
            onChange={(e) => setLabel(e.target.value)}
            placeholder={`Checkpoint (${saveDate})`}
            aria-label="Checkpoint label"
            className="rounded border border-[#2b3952] bg-[#111621] px-2.5 py-1 text-xs text-white placeholder-slate-500 focus:border-emerald-500 focus:outline-none"
          />
          <button
            type="submit"
            disabled={creating}
            className="inline-flex items-center gap-1 rounded bg-emerald-600/90 px-2.5 py-1 text-xs font-semibold text-white hover:bg-emerald-500 disabled:opacity-50"
          >
            <BookmarkPlus className="h-3.5 w-3.5" />
            <span>{creating ? 'Saving...' : 'Create Checkpoint'}</span>
          </button>
        </form>
      </div>

      {error ? <div className="text-xs text-rose-300">{error}</div> : null}

      {loading ? (
        <div className="text-xs text-slate-400">Loading checkpoints...</div>
      ) : checkpoints.length === 0 ? (
        <div className="text-xs text-slate-500">
          No checkpoints recorded yet. Create one manually or advance weeks for automatic backups.
        </div>
      ) : (
        <ul className="divide-y divide-[#1b2434]">
          {checkpoints.map((cp) => (
            <li
              key={cp.id}
              className="flex flex-wrap items-center justify-between gap-2 py-2 text-xs"
            >
              <div className="flex items-center gap-2 min-w-0">
                <span
                  className={`rounded px-1.5 py-0.5 text-[10px] font-bold uppercase ${
                    cp.kind === 'autosave'
                      ? 'bg-sky-500/15 text-sky-300 border border-sky-500/30'
                      : 'bg-amber-500/15 text-amber-300 border border-amber-500/30'
                  }`}
                >
                  {cp.kind}
                </span>
                <span className="truncate font-medium text-slate-200">{cp.label}</span>
                <span className="fm-tabular text-[11px] text-slate-500">
                  {formatTimestamp(cp.createdAt)} · {formatBytes(cp.sizeBytes)}
                </span>
              </div>
              <div className="flex items-center gap-1.5">
                <button
                  type="button"
                  onClick={() => void handleRestore(cp.id)}
                  disabled={restoringId === cp.id}
                  className="inline-flex items-center gap-1 rounded border border-[#2d3c56] bg-[#151c28] px-2 py-1 text-[11px] font-semibold text-emerald-300 hover:bg-[#1c2638] disabled:opacity-50"
                >
                  <RotateCcw className="h-3 w-3" />
                  <span>{restoringId === cp.id ? 'Restoring...' : 'Restore'}</span>
                </button>
                <button
                  type="button"
                  onClick={() => void handleDelete(cp.id)}
                  aria-label={`Delete checkpoint ${cp.label}`}
                  className="rounded border border-transparent p-1 text-slate-400 hover:border-rose-500/30 hover:bg-rose-950/30 hover:text-rose-300"
                >
                  <Trash2 className="h-3.5 w-3.5" />
                </button>
              </div>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}
