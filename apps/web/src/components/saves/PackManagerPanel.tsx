import { useState, type ChangeEvent, type DragEvent } from 'react';
import { AlertCircle, CheckCircle2, Database, FileUp, Trash2 } from 'lucide-react';
import { ApiError, type PackMeta, type PackUploadResponse } from '../../api/client.js';
import { useGameStore } from '../../store/gameStore.js';

interface PackManagerPanelProps {
  packs: PackMeta[];
  selectedPackId: string | null;
  onSelectPackForNewCareer: (packId: string) => void;
  onPackDeleted?: (packId: string) => void;
}

/**
 * Real-world database pack manager supporting multipart EA FC CSV and fm-pack-v1 JSON
 * uploads, row warning inspection, and pack deletion.
 */
export function PackManagerPanel({
  packs,
  selectedPackId,
  onSelectPackForNewCareer,
  onPackDeleted,
}: PackManagerPanelProps) {
  const uploadPack = useGameStore((s) => s.uploadPack);
  const deletePack = useGameStore((s) => s.deletePack);

  const [selectedFile, setSelectedFile] = useState<File | null>(null);
  const [packName, setPackName] = useState('');
  const [seasonYear, setSeasonYear] = useState('2025');
  const [isDragging, setIsDragging] = useState(false);
  const [uploading, setUploading] = useState(false);
  const [uploadResult, setUploadResult] = useState<PackUploadResponse | null>(null);
  const [uploadError, setUploadError] = useState<{
    message: string;
    details?: string[];
  } | null>(null);

  const handleFilePicked = (file: File | null) => {
    setSelectedFile(file);
    setUploadError(null);
    if (file && !packName.trim()) {
      const stripped = file.name.replace(/\.(csv|json)$/i, '');
      setPackName(stripped);
    }
  };

  const onInputChange = (e: ChangeEvent<HTMLInputElement>) => {
    handleFilePicked(e.target.files?.[0] ?? null);
  };

  const onDrop = (e: DragEvent<HTMLDivElement>) => {
    e.preventDefault();
    setIsDragging(false);
    handleFilePicked(e.dataTransfer.files?.[0] ?? null);
  };

  const handleUpload = async () => {
    if (!selectedFile) {
      setUploadError({ message: 'Select a .csv or .json pack file before importing.' });
      return;
    }

    setUploading(true);
    setUploadError(null);
    try {
      const formData = new FormData();
      formData.append('file', selectedFile);
      if (packName.trim()) {
        formData.append('name', packName.trim());
      }
      if (seasonYear.trim()) {
        formData.append('seasonYear', seasonYear.trim());
      }
      const res = await uploadPack(formData);
      setUploadResult(res);
      setSelectedFile(null);
      setPackName('');
      onSelectPackForNewCareer(res.packId);
    } catch (err) {
      if (err instanceof ApiError) {
        setUploadError({
          message: err.message,
          details: err.errors ?? err.warnings,
        });
      } else {
        setUploadError({
          message: err instanceof Error ? err.message : 'Pack upload failed.',
        });
      }
    } finally {
      setUploading(false);
    }
  };

  const handleDeletePack = async (packId: string) => {
    const deleted = await deletePack(packId);
    if (deleted) {
      if (uploadResult?.packId === packId) {
        setUploadResult(null);
      }
      onPackDeleted?.(packId);
    }
  };

  return (
    <section className="fm-panel rounded-lg p-4 space-y-4">
      <div className="flex items-center justify-between gap-2">
        <div className="flex items-center gap-2">
          <Database className="h-4 w-4 text-sky-400" />
          <h2 className="text-sm font-bold uppercase tracking-wider text-white">
            Database Pack Manager
          </h2>
        </div>
        <span className="text-[11px] text-slate-400">EA FC CSV · fm-pack-v1 JSON</span>
      </div>

      <div
        onDragOver={(e) => {
          e.preventDefault();
          setIsDragging(true);
        }}
        onDragLeave={() => setIsDragging(false)}
        onDrop={onDrop}
        className={`rounded-md border border-dashed p-4 transition-colors ${
          isDragging
            ? 'border-emerald-400 bg-emerald-500/10'
            : 'border-[#32425e] bg-[#0b0f17]'
        }`}
      >
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
          <div className="flex items-start gap-3">
            <FileUp className="h-5 w-5 text-emerald-400 shrink-0 mt-0.5" />
            <div>
              <label
                htmlFor="fm-pack-file-input"
                className="text-xs font-semibold text-slate-200 cursor-pointer hover:text-emerald-300"
              >
                Upload pack file (.csv or .json)
              </label>
              <div className="text-[11px] text-slate-400">
                {selectedFile
                  ? `Selected: ${selectedFile.name}`
                  : 'Drop an EA FC / SoFIFA CSV or fm-pack-v1 JSON file here, or choose from disk.'}
              </div>
            </div>
          </div>
          <input
            id="fm-pack-file-input"
            aria-label="Upload pack file"
            type="file"
            accept=".csv,.json,text/csv,application/json"
            onChange={onInputChange}
            className="text-xs text-slate-300 file:mr-3 file:rounded file:border file:border-[#32425e] file:bg-[#171e2c] file:px-2.5 file:py-1 file:text-xs file:font-semibold file:text-slate-200 hover:file:bg-[#1f293d]"
          />
        </div>

        <div className="mt-3 grid grid-cols-1 sm:grid-cols-3 gap-2">
          <input
            type="text"
            value={packName}
            onChange={(e) => setPackName(e.target.value)}
            placeholder="Pack display name (optional)"
            aria-label="Pack name"
            className="rounded border border-[#293750] bg-[#111621] px-2.5 py-1.5 text-xs text-white placeholder-slate-500 focus:border-emerald-500 focus:outline-none"
          />
          <input
            type="number"
            min={1990}
            max={2100}
            value={seasonYear}
            onChange={(e) => setSeasonYear(e.target.value)}
            aria-label="Pack season year"
            className="fm-tabular rounded border border-[#293750] bg-[#111621] px-2.5 py-1.5 text-xs text-white focus:border-emerald-500 focus:outline-none"
          />
          <button
            type="button"
            onClick={() => void handleUpload()}
            disabled={uploading}
            className="inline-flex items-center justify-center gap-1.5 rounded bg-emerald-600 px-3 py-1.5 text-xs font-bold text-white hover:bg-emerald-500 disabled:opacity-50"
          >
            <FileUp className="h-3.5 w-3.5" />
            <span>{uploading ? 'Importing...' : 'Import Pack'}</span>
          </button>
        </div>
      </div>

      {uploadError ? (
        <div
          role="alert"
          className="rounded-md border border-rose-500/40 bg-rose-950/35 p-3 text-xs text-rose-200 space-y-1"
        >
          <div className="flex items-center gap-1.5 font-semibold">
            <AlertCircle className="h-4 w-4 text-rose-400 shrink-0" />
            <span>{uploadError.message}</span>
          </div>
          {uploadError.details && uploadError.details.length > 0 ? (
            <ul className="list-disc pl-5 text-[11px] text-rose-300 space-y-0.5">
              {uploadError.details.slice(0, 6).map((item, idx) => (
                <li key={idx}>{item}</li>
              ))}
            </ul>
          ) : null}
        </div>
      ) : null}

      {uploadResult ? (
        <div className="rounded-md border border-emerald-500/35 bg-emerald-950/25 p-3 text-xs space-y-2">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="flex items-center gap-1.5 font-semibold text-emerald-300">
              <CheckCircle2 className="h-4 w-4" />
              <span>Imported {uploadResult.pack.name}</span>
            </div>
            <div className="fm-tabular flex items-center gap-3 text-[11px] text-slate-300">
              <span>{uploadResult.stats.clubsParsed} clubs</span>
              <span>{uploadResult.stats.playersParsed} players</span>
              <span>{uploadResult.stats.rowsSkipped} skipped</span>
            </div>
          </div>
          {uploadResult.warnings.length > 0 ? (
            <div className="rounded border border-amber-500/30 bg-amber-950/25 p-2 space-y-1">
              <div className="text-[11px] font-semibold text-amber-300">
                Import Warnings ({uploadResult.warnings.length})
              </div>
              <ul className="max-h-28 overflow-y-auto list-disc pl-4 text-[11px] text-amber-200/90 space-y-0.5">
                {uploadResult.warnings.map((w, idx) => (
                  <li key={idx}>{w}</li>
                ))}
              </ul>
            </div>
          ) : null}
        </div>
      ) : null}

      {packs.length === 0 ? (
        <div className="text-xs text-slate-500">
          No custom database packs uploaded yet. Starter World is always available below.
        </div>
      ) : (
        <div className="space-y-1.5">
          <div className="text-[11px] font-semibold uppercase tracking-wider text-slate-400">
            Installed Packs ({packs.length})
          </div>
          <ul className="divide-y divide-[#1e283b] rounded border border-[#243045] bg-[#0b0f17]">
            {packs.map((pack) => {
              const isSelected = selectedPackId === pack.id;
              const handleDeletePack = async (packId: string) => {
    const deleted = await deletePack(packId);
    if (deleted) {
      if (uploadResult?.packId === packId) {
        setUploadResult(null);
      }
      onPackDeleted?.(packId);
    }
  };

  return (
                <li
                  key={pack.id}
                  className="flex flex-wrap items-center justify-between gap-2 px-3 py-2 text-xs"
                >
                  <div className="min-w-0 flex-1">
                    <div className="flex items-center gap-2">
                      <span className="truncate font-semibold text-white">{pack.name}</span>
                      <span className="rounded bg-[#1a2436] px-1.5 py-0.5 text-[10px] font-mono text-sky-300">
                        {pack.format}
                      </span>
                      <span className="fm-tabular text-[11px] text-slate-400">
                        Season {pack.seasonYear}
                      </span>
                    </div>
                    <div className="fm-tabular text-[11px] text-slate-400 mt-0.5">
                      {pack.clubCount} clubs · {pack.playerCount} players
                      {pack.warningsCount > 0 ? (
                        <span className="ml-2 text-amber-300">
                          · {pack.warningsCount} warning{pack.warningsCount === 1 ? '' : 's'}
                        </span>
                      ) : null}
                    </div>
                  </div>
                  <div className="flex items-center gap-1.5">
                    <button
                      type="button"
                      onClick={() => onSelectPackForNewCareer(pack.id)}
                      className={`rounded px-2.5 py-1 text-[11px] font-semibold border transition-colors ${
                        isSelected
                          ? 'border-emerald-500/60 bg-emerald-500/20 text-emerald-200'
                          : 'border-[#2d3c56] bg-[#151c28] text-slate-200 hover:bg-[#1c2638]'
                      }`}
                    >
                      {isSelected ? 'Selected' : 'Use in New Career'}
                    </button>
                    <button
                      type="button"
                      onClick={() => void handleDeletePack(pack.id)}
                      aria-label={`Delete pack ${pack.name}`}
                      className="rounded p-1.5 text-slate-400 hover:bg-rose-950/35 hover:text-rose-300"
                    >
                      <Trash2 className="h-3.5 w-3.5" />
                    </button>
                  </div>
                </li>
              );
            })}
          </ul>
        </div>
      )}
    </section>
  );
}
