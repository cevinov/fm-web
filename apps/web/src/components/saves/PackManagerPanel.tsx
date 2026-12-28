import { useEffect, useState, type ChangeEvent, type DragEvent } from 'react';
import {
  AlertCircle,
  CheckCircle2,
  CloudDownload,
  Database,
  Eye,
  FileUp,
  KeyRound,
  Link2,
  Trash2,
} from 'lucide-react';
import {
  apiClient,
  ApiError,
  type KaggleSettingsStatus,
  type PackMeta,
  type PackPreviewResponse,
  type PackUploadResponse,
} from '../../api/client.js';
import { useGameStore } from '../../store/gameStore.js';

interface PackManagerPanelProps {
  packs: PackMeta[];
  selectedPackId: string | null;
  onSelectPackForNewCareer: (packId: string) => void;
  onPackDeleted?: (packId: string) => void;
}

type ImportMode = 'upload' | 'kaggle' | 'url';

const KAGGLE_PRESETS = [
  {
    id: 'fc27',
    label: 'EA SPORTS FC 27',
    slug: 'mikedpad/ea-sports-fc27-player-ratings',
    name: 'EA SPORTS FC 27',
    seasonYear: '2026',
    note: '60-col EA ratings (Men’s Football auto-filtered)',
  },
  {
    id: 'fc26-rovnez',
    label: 'FC 26 (SoFIFA)',
    slug: 'rovnez/fc-26-fifa-26-player-data',
    name: 'Real World 25/26 (FC 26)',
    seasonYear: '2025',
    note: '18K+ players, 110+ SoFIFA columns',
  },
  {
    id: 'fc26-szelee',
    label: 'EAFC26 Men',
    slug: 'szelee/eafc26-player-database',
    name: 'Real World 25/26 (EAFC26)',
    seasonYear: '2025',
    note: 'Clean men’s CSV split',
  },
] as const;

/**
 * Real-world database pack manager supporting manual CSV/JSON upload,
 * 1-click official Kaggle API dataset sync, direct HTTPS CSV/ZIP URL import,
 * row warning inspection, and pack deletion.
 */
export function PackManagerPanel({
  packs,
  selectedPackId,
  onSelectPackForNewCareer,
  onPackDeleted,
}: PackManagerPanelProps) {
  const uploadPack = useGameStore((s) => s.uploadPack);
  const syncKagglePack = useGameStore((s) => s.syncKagglePack);
  const syncUrlPack = useGameStore((s) => s.syncUrlPack);
  const deletePack = useGameStore((s) => s.deletePack);

  const [mode, setMode] = useState<ImportMode>('upload');

  // Upload File state
  const [selectedFile, setSelectedFile] = useState<File | null>(null);
  const [packName, setPackName] = useState('');
  const [seasonYear, setSeasonYear] = useState('2026');
  const [isDragging, setIsDragging] = useState(false);

  // Kaggle Auto-Sync state
  const [kaggleStatus, setKaggleStatus] = useState<KaggleSettingsStatus>({
    configured: false,
    source: 'none',
    username: null,
  });
  const [kaggleUsername, setKaggleUsername] = useState('');
  const [kaggleKey, setKaggleKey] = useState('');
  const [kaggleJsonInput, setKaggleJsonInput] = useState('');
  const [useJsonPaste, setUseJsonPaste] = useState(false);
  const [showCredsForm, setShowCredsForm] = useState(false);
  const [savingCreds, setSavingCreds] = useState(false);
  const [datasetSlug, setDatasetSlug] = useState<string>(KAGGLE_PRESETS[0].slug);
  const [kagglePackName, setKagglePackName] = useState<string>(KAGGLE_PRESETS[0].name);
  const [kaggleSeasonYear, setKaggleSeasonYear] = useState<string>(KAGGLE_PRESETS[0].seasonYear);
  const [kaggleCsvFile, setKaggleCsvFile] = useState('');

  // Direct URL state
  const [remoteUrl, setRemoteUrl] = useState('');
  const [urlPackName, setUrlPackName] = useState('');
  const [urlSeasonYear, setUrlSeasonYear] = useState('2026');
  const [urlCsvFile, setUrlCsvFile] = useState('');

  // Shared import feedback state
  const [importing, setImporting] = useState(false);
  const [importStatusText, setImportStatusText] = useState('Importing...');
  const [previewing, setPreviewing] = useState(false);
  const [previewResult, setPreviewResult] = useState<PackPreviewResponse | null>(null);
  const [uploadResult, setUploadResult] = useState<PackUploadResponse | null>(null);
  const [uploadError, setUploadError] = useState<{
    message: string;
    details?: string[];
  } | null>(null);

  useEffect(() => {
    let cancelled = false;
    const loadKaggle = async () => {
      try {
        const st = await apiClient.getKaggleStatus();
        if (!cancelled && st) {
          setKaggleStatus(st);
          if (st.username) {
            setKaggleUsername(st.username);
          }
        }
      } catch {
        // Ignore in unauthenticated/offline tests
      }
    };
    void loadKaggle();
    return () => {
      cancelled = true;
    };
  }, []);

  const handleFilePicked = (file: File | null) => {
    setSelectedFile(file);
    setUploadError(null);
    setPreviewResult(null);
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

  const reportError = (err: unknown, fallback: string) => {
    if (err instanceof ApiError) {
      setUploadError({
        message: err.message,
        details: err.errors ?? err.warnings,
      });
    } else {
      setUploadError({
        message: err instanceof Error ? err.message : fallback,
      });
    }
  };

  const handlePreview = async () => {
    if (!selectedFile) {
      setUploadError({ message: 'Select a .csv or .json pack file before previewing.' });
      return;
    }

    setPreviewing(true);
    setUploadError(null);
    try {
      const parsedSeason = seasonYear.trim() ? Number.parseInt(seasonYear.trim(), 10) : undefined;
      const res = await apiClient.previewPack(selectedFile, {
        name: packName.trim() || undefined,
        seasonYear:
          parsedSeason !== undefined && Number.isFinite(parsedSeason) ? parsedSeason : undefined,
      });
      setPreviewResult(res);
    } catch (err) {
      setPreviewResult(null);
      reportError(err, 'Pack preview failed.');
    } finally {
      setPreviewing(false);
    }
  };

  const handleUpload = async () => {
    if (!selectedFile) {
      setUploadError({ message: 'Select a .csv or .json pack file before importing.' });
      return;
    }

    setImporting(true);
    setImportStatusText('Importing...');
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
      setPreviewResult(null);
      setSelectedFile(null);
      setPackName('');
      onSelectPackForNewCareer(res.packId);
    } catch (err) {
      reportError(err, 'Pack upload failed.');
    } finally {
      setImporting(false);
    }
  };

  const handleSaveKaggleCreds = async () => {
    setSavingCreds(true);
    setUploadError(null);
    try {
      const payload = useJsonPaste
        ? { kaggleJson: kaggleJsonInput.trim() }
        : { username: kaggleUsername.trim(), key: kaggleKey.trim() };
      const st = await apiClient.saveKaggleCredentials(payload);
      setKaggleStatus(st);
      setKaggleUsername(st.username ?? '');
      setKaggleKey('');
      setKaggleJsonInput('');
      setShowCredsForm(false);
    } catch (err) {
      reportError(err, 'Failed to save Kaggle credentials.');
    } finally {
      setSavingCreds(false);
    }
  };

  const handleClearKaggleCreds = async () => {
    setSavingCreds(true);
    setUploadError(null);
    try {
      const st = await apiClient.deleteKaggleCredentials();
      setKaggleStatus(st);
      setKaggleUsername(st.username ?? '');
      setKaggleKey('');
    } catch (err) {
      reportError(err, 'Failed to clear Kaggle credentials.');
    } finally {
      setSavingCreds(false);
    }
  };

  const handleSyncKaggle = async () => {
    if (!datasetSlug.trim()) {
      setUploadError({ message: 'Enter a Kaggle dataset slug (e.g. mikedpad/ea-sports-fc27-player-ratings).' });
      return;
    }
    setImporting(true);
    setImportStatusText('Downloading & importing from Kaggle...');
    setUploadError(null);
    try {
      const parsedSeason = Number.parseInt(kaggleSeasonYear, 10);
      const res = await syncKagglePack({
        datasetSlug: datasetSlug.trim(),
        name: kagglePackName.trim() || undefined,
        seasonYear: Number.isFinite(parsedSeason) ? parsedSeason : 2026,
        csvFileName: kaggleCsvFile.trim() || undefined,
      });
      setUploadResult(res);
      onSelectPackForNewCareer(res.packId);
    } catch (err) {
      reportError(err, 'Kaggle sync failed.');
    } finally {
      setImporting(false);
    }
  };

  const handleSyncUrl = async () => {
    if (!remoteUrl.trim()) {
      setUploadError({ message: 'Enter an HTTPS URL pointing to a .csv, .zip, or .json pack.' });
      return;
    }
    setImporting(true);
    setImportStatusText('Fetching & importing from URL...');
    setUploadError(null);
    try {
      const parsedSeason = Number.parseInt(urlSeasonYear, 10);
      const res = await syncUrlPack({
        url: remoteUrl.trim(),
        name: urlPackName.trim() || undefined,
        seasonYear: Number.isFinite(parsedSeason) ? parsedSeason : 2026,
        csvFileName: urlCsvFile.trim() || undefined,
      });
      setUploadResult(res);
      setRemoteUrl('');
      setUrlPackName('');
      onSelectPackForNewCareer(res.packId);
    } catch (err) {
      reportError(err, 'URL import failed.');
    } finally {
      setImporting(false);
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
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex items-center gap-2">
          <Database className="h-4 w-4 text-sky-400" />
          <h2 className="text-sm font-bold uppercase tracking-wider text-white">
            Database Pack Manager
          </h2>
        </div>
        <div className="inline-flex rounded-md border border-[#293750] bg-[#0b0f17] p-0.5 text-[11px]">
          <button
            type="button"
            onClick={() => {
              setMode('upload');
              setUploadError(null);
            }}
            className={`inline-flex items-center gap-1 rounded px-2 py-1 font-semibold transition-colors ${
              mode === 'upload'
                ? 'bg-[#1a2436] text-white'
                : 'text-slate-400 hover:text-slate-200'
            }`}
          >
            <FileUp className="h-3 w-3" />
            <span>Upload File</span>
          </button>
          <button
            type="button"
            onClick={() => {
              setMode('kaggle');
              setUploadError(null);
            }}
            className={`inline-flex items-center gap-1 rounded px-2 py-1 font-semibold transition-colors ${
              mode === 'kaggle'
                ? 'bg-[#1a2436] text-emerald-300'
                : 'text-slate-400 hover:text-slate-200'
            }`}
          >
            <CloudDownload className="h-3 w-3" />
            <span>Kaggle Auto-Sync</span>
          </button>
          <button
            type="button"
            onClick={() => {
              setMode('url');
              setUploadError(null);
            }}
            className={`inline-flex items-center gap-1 rounded px-2 py-1 font-semibold transition-colors ${
              mode === 'url'
                ? 'bg-[#1a2436] text-sky-300'
                : 'text-slate-400 hover:text-slate-200'
            }`}
          >
            <Link2 className="h-3 w-3" />
            <span>Direct URL</span>
          </button>
        </div>
      </div>

      {mode === 'upload' ? (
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

          <div className="mt-3 grid grid-cols-1 sm:grid-cols-4 gap-2">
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
              onClick={() => void handlePreview()}
              disabled={!selectedFile || previewing || importing}
              className="inline-flex items-center justify-center gap-1.5 rounded border border-sky-500/45 bg-sky-950/50 px-3 py-1.5 text-xs font-bold text-sky-200 hover:bg-sky-900/50 disabled:opacity-50"
            >
              <Eye className="h-3.5 w-3.5" />
              <span>{previewing ? 'Previewing...' : 'Preview Pack'}</span>
            </button>
            <button
              type="button"
              onClick={() => void handleUpload()}
              disabled={importing || previewing}
              className="inline-flex items-center justify-center gap-1.5 rounded bg-emerald-600 px-3 py-1.5 text-xs font-bold text-white hover:bg-emerald-500 disabled:opacity-50"
            >
              <FileUp className="h-3.5 w-3.5" />
              <span>{importing ? importStatusText : 'Import Pack'}</span>
            </button>
          </div>

          {previewResult ? (
            <div
              data-testid="pack-preview-card"
              className={`mt-3 rounded-md border p-3 text-xs space-y-2.5 ${
                previewResult.valid
                  ? 'border-emerald-500/40 bg-emerald-950/20'
                  : 'border-rose-500/45 bg-rose-950/25'
              }`}
            >
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div className="flex items-center gap-2">
                  <span
                    className={`rounded border px-2 py-0.5 text-[10px] font-bold uppercase ${
                      previewResult.valid
                        ? 'border-emerald-500/50 bg-emerald-500/20 text-emerald-200'
                        : 'border-rose-500/50 bg-rose-500/20 text-rose-200'
                    }`}
                  >
                    {previewResult.valid ? 'Valid Pack' : 'Invalid Pack'}
                  </span>
                  <span className="text-slate-300 font-semibold">Pre-Import Validation</span>
                </div>
                <div className="fm-tabular flex flex-wrap items-center gap-3 text-[11px] text-slate-200">
                  <span>
                    <strong className="text-white">{previewResult.clubCount}</strong> clubs
                  </span>
                  <span>
                    <strong className="text-white">{previewResult.playerCount}</strong> players
                  </span>
                  {previewResult.nations.length > 0 ? (
                    <span className="text-slate-300">
                      Nations: <strong className="text-white">{previewResult.nations.join(', ')}</strong>
                    </span>
                  ) : null}
                </div>
              </div>

              {previewResult.sampleClubs.length > 0 ? (
                <div className="space-y-1">
                  <div className="text-[10px] font-bold uppercase tracking-wider text-slate-400">
                    Sample Clubs
                  </div>
                  <div className="flex flex-wrap gap-1.5">
                    {previewResult.sampleClubs.map((club, idx) => (
                      <span
                        key={`${club.slotKey ?? club.name}-${idx}`}
                        className="fm-tabular inline-flex items-center gap-1 rounded border border-white/10 bg-[#161b22] px-2 py-0.5 text-[11px] text-slate-200"
                      >
                        <span className="font-semibold text-white">{club.name}</span>
                        <span className="text-slate-400">({club.playerCount})</span>
                      </span>
                    ))}
                  </div>
                </div>
              ) : null}

              {previewResult.warnings.length > 0 ? (
                <div className="rounded border border-amber-500/35 bg-amber-950/30 p-2 space-y-1">
                  <div className="text-[11px] font-semibold text-amber-300">
                    Warnings ({previewResult.warnings.length})
                  </div>
                  <ul className="max-h-24 overflow-y-auto list-disc pl-4 text-[11px] text-amber-200/90 space-y-0.5">
                    {previewResult.warnings.map((w, idx) => (
                      <li key={idx}>{w}</li>
                    ))}
                  </ul>
                </div>
              ) : null}

              {previewResult.errors.length > 0 ? (
                <div className="rounded border border-rose-500/40 bg-rose-950/35 p-2 space-y-1">
                  <div className="text-[11px] font-semibold text-rose-300">
                    Errors ({previewResult.errors.length})
                  </div>
                  <ul className="max-h-24 overflow-y-auto list-disc pl-4 text-[11px] text-rose-200 space-y-0.5">
                    {previewResult.errors.map((errMsg, idx) => (
                      <li key={idx}>{errMsg}</li>
                    ))}
                  </ul>
                </div>
              ) : null}
            </div>
          ) : null}
        </div>
      ) : null}

      {mode === 'kaggle' ? (
        <div className="rounded-md border border-[#2a3850] bg-[#0b0f17] p-4 space-y-3">
          {/* Kaggle Credentials Bar */}
          <div className="rounded border border-[#233046] bg-[#111723] p-3 space-y-2">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="flex items-center gap-2 text-xs">
                <KeyRound className="h-3.5 w-3.5 text-emerald-400" />
                {kaggleStatus.configured ? (
                  <span className="text-emerald-300">
                    Connected as <strong className="text-white">{kaggleStatus.username}</strong>{' '}
                    <span className="text-slate-400">({kaggleStatus.source})</span>
                  </span>
                ) : (
                  <span className="text-amber-300">
                    Kaggle API token not configured (get free key at kaggle.com/settings)
                  </span>
                )}
              </div>
              <div className="flex items-center gap-1.5">
                {kaggleStatus.configured ? (
                  <>
                    <button
                      type="button"
                      onClick={() => setShowCredsForm((v) => !v)}
                      className="rounded border border-[#2d3c56] bg-[#151c28] px-2 py-0.5 text-[11px] text-slate-300 hover:text-white"
                    >
                      {showCredsForm ? 'Cancel' : 'Update Key'}
                    </button>
                    {kaggleStatus.source === 'db' ? (
                      <button
                        type="button"
                        onClick={() => void handleClearKaggleCreds()}
                        disabled={savingCreds}
                        className="rounded border border-rose-500/40 bg-rose-950/30 px-2 py-0.5 text-[11px] text-rose-200 hover:bg-rose-950/50"
                      >
                        Remove
                      </button>
                    ) : null}
                  </>
                ) : null}
              </div>
            </div>

            {!kaggleStatus.configured || showCredsForm ? (
              <div className="space-y-2 pt-1 border-t border-[#1e283b]">
                <div className="flex items-center justify-between text-[11px] text-slate-400">
                  <span>Enter credentials from your kaggle.json (never sent back to browser)</span>
                  <button
                    type="button"
                    onClick={() => setUseJsonPaste((v) => !v)}
                    className="text-sky-300 hover:text-sky-200 underline"
                  >
                    {useJsonPaste ? 'Use username + key fields' : 'Paste raw kaggle.json'}
                  </button>
                </div>

                {useJsonPaste ? (
                  <div className="flex flex-col sm:flex-row gap-2">
                    <input
                      type="text"
                      value={kaggleJsonInput}
                      onChange={(e) => setKaggleJsonInput(e.target.value)}
                      placeholder='{"username":"yourname","key":"your_api_key"}'
                      aria-label="Kaggle JSON"
                      autoComplete="off"
                      spellCheck={false}
                      className="flex-1 rounded border border-[#293750] bg-[#0b0f17] px-2.5 py-1.5 text-xs font-mono text-white placeholder-slate-500 focus:border-emerald-500 focus:outline-none"
                    />
                    <button
                      type="button"
                      onClick={() => void handleSaveKaggleCreds()}
                      disabled={savingCreds || !kaggleJsonInput.trim()}
                      className="rounded bg-sky-600 px-3 py-1.5 text-xs font-bold text-white hover:bg-sky-500 disabled:opacity-50"
                    >
                      {savingCreds ? 'Saving...' : 'Save Kaggle Key'}
                    </button>
                  </div>
                ) : (
                  <div className="grid grid-cols-1 sm:grid-cols-3 gap-2">
                    <input
                      type="text"
                      value={kaggleUsername}
                      onChange={(e) => setKaggleUsername(e.target.value)}
                      placeholder="Kaggle username"
                      aria-label="Kaggle username"
                      className="rounded border border-[#293750] bg-[#0b0f17] px-2.5 py-1.5 text-xs text-white placeholder-slate-500 focus:border-emerald-500 focus:outline-none"
                    />
                    <input
                      type="password"
                      value={kaggleKey}
                      onChange={(e) => setKaggleKey(e.target.value)}
                      placeholder="Kaggle API key"
                      aria-label="Kaggle API key"
                      className="rounded border border-[#293750] bg-[#0b0f17] px-2.5 py-1.5 text-xs text-white placeholder-slate-500 focus:border-emerald-500 focus:outline-none"
                    />
                    <button
                      type="button"
                      onClick={() => void handleSaveKaggleCreds()}
                      disabled={savingCreds || !kaggleUsername.trim() || !kaggleKey.trim()}
                      className="rounded bg-sky-600 px-3 py-1.5 text-xs font-bold text-white hover:bg-sky-500 disabled:opacity-50"
                    >
                      {savingCreds ? 'Saving...' : 'Save Kaggle Key'}
                    </button>
                  </div>
                )}
              </div>
            ) : null}
          </div>

          {/* 1-Click Presets */}
          <div className="space-y-1.5">
            <div className="text-[11px] font-semibold uppercase tracking-wider text-slate-400">
              1-Click Real-World Presets
            </div>
            <div className="grid grid-cols-1 sm:grid-cols-3 gap-2">
              {KAGGLE_PRESETS.map((preset) => {
                const active = datasetSlug === preset.slug;
                return (
                  <button
                    key={preset.id}
                    type="button"
                    onClick={() => {
                      setDatasetSlug(preset.slug);
                      setKagglePackName(preset.name);
                      setKaggleSeasonYear(preset.seasonYear);
                      setKaggleCsvFile('');
                    }}
                    className={`rounded border p-2 text-left transition-colors ${
                      active
                        ? 'border-emerald-500/60 bg-emerald-500/15 text-white'
                        : 'border-[#243045] bg-[#111723] text-slate-300 hover:border-[#344666]'
                    }`}
                  >
                    <div className="text-xs font-bold">{preset.label}</div>
                    <div className="text-[10px] text-slate-400 mt-0.5">{preset.note}</div>
                  </button>
                );
              })}
            </div>
          </div>

          {/* Dataset slug + options */}
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
            <input
              type="text"
              value={datasetSlug}
              onChange={(e) => setDatasetSlug(e.target.value)}
              placeholder="owner/dataset-slug"
              aria-label="Kaggle dataset slug"
              className="rounded border border-[#293750] bg-[#111621] px-2.5 py-1.5 text-xs font-mono text-white placeholder-slate-500 focus:border-emerald-500 focus:outline-none"
            />
            <input
              type="text"
              value={kagglePackName}
              onChange={(e) => setKagglePackName(e.target.value)}
              placeholder="Pack display name"
              aria-label="Kaggle pack name"
              className="rounded border border-[#293750] bg-[#111621] px-2.5 py-1.5 text-xs text-white placeholder-slate-500 focus:border-emerald-500 focus:outline-none"
            />
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-3 gap-2">
            <input
              type="number"
              min={2000}
              max={2100}
              value={kaggleSeasonYear}
              onChange={(e) => setKaggleSeasonYear(e.target.value)}
              aria-label="Kaggle season year"
              className="fm-tabular rounded border border-[#293750] bg-[#111621] px-2.5 py-1.5 text-xs text-white focus:border-emerald-500 focus:outline-none"
            />
            <input
              type="text"
              value={kaggleCsvFile}
              onChange={(e) => setKaggleCsvFile(e.target.value)}
              placeholder="Specific CSV inside ZIP (optional)"
              aria-label="Kaggle CSV filename"
              className="rounded border border-[#293750] bg-[#111621] px-2.5 py-1.5 text-xs text-white placeholder-slate-500 focus:border-emerald-500 focus:outline-none"
            />
            <button
              type="button"
              onClick={() => void handleSyncKaggle()}
              disabled={importing || !kaggleStatus.configured}
              className="inline-flex items-center justify-center gap-1.5 rounded bg-emerald-600 px-3 py-1.5 text-xs font-bold text-white hover:bg-emerald-500 disabled:opacity-50"
            >
              <CloudDownload className="h-3.5 w-3.5" />
              <span>{importing ? importStatusText : 'Pull & Import from Kaggle'}</span>
            </button>
          </div>
        </div>
      ) : null}

      {mode === 'url' ? (
        <div className="rounded-md border border-[#2a3850] bg-[#0b0f17] p-4 space-y-2.5">
          <div className="text-[11px] text-slate-400">
            Paste any direct <code>https://</code> link to a <code>.csv</code>, <code>.zip</code>,
            or <code>.json</code> pack file. FM-Web downloads, unzips, and imports it on the server.
          </div>
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
            <input
              type="url"
              value={remoteUrl}
              onChange={(e) => setRemoteUrl(e.target.value)}
              placeholder="https://example.com/eafc27-players.csv"
              aria-label="Direct pack URL"
              className="rounded border border-[#293750] bg-[#111621] px-2.5 py-1.5 text-xs font-mono text-white placeholder-slate-500 focus:border-emerald-500 focus:outline-none"
            />
            <input
              type="text"
              value={urlPackName}
              onChange={(e) => setUrlPackName(e.target.value)}
              placeholder="Pack display name (optional)"
              aria-label="URL pack name"
              className="rounded border border-[#293750] bg-[#111621] px-2.5 py-1.5 text-xs text-white placeholder-slate-500 focus:border-emerald-500 focus:outline-none"
            />
          </div>
          <div className="grid grid-cols-1 sm:grid-cols-3 gap-2">
            <input
              type="number"
              min={2000}
              max={2100}
              value={urlSeasonYear}
              onChange={(e) => setUrlSeasonYear(e.target.value)}
              aria-label="URL season year"
              className="fm-tabular rounded border border-[#293750] bg-[#111621] px-2.5 py-1.5 text-xs text-white focus:border-emerald-500 focus:outline-none"
            />
            <input
              type="text"
              value={urlCsvFile}
              onChange={(e) => setUrlCsvFile(e.target.value)}
              placeholder="CSV name if ZIP (optional)"
              aria-label="URL CSV filename"
              className="rounded border border-[#293750] bg-[#111621] px-2.5 py-1.5 text-xs text-white placeholder-slate-500 focus:border-emerald-500 focus:outline-none"
            />
            <button
              type="button"
              onClick={() => void handleSyncUrl()}
              disabled={importing || !remoteUrl.trim()}
              className="inline-flex items-center justify-center gap-1.5 rounded bg-sky-600 px-3 py-1.5 text-xs font-bold text-white hover:bg-sky-500 disabled:opacity-50"
            >
              <Link2 className="h-3.5 w-3.5" />
              <span>{importing ? importStatusText : 'Fetch & Import URL'}</span>
            </button>
          </div>
        </div>
      ) : null}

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
              <span>
                Imported {uploadResult.pack.name}
                {uploadResult.sourceFileName ? ` (${uploadResult.sourceFileName})` : ''}
              </span>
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
