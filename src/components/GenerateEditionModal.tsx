import { useEffect, useRef, useState } from 'react';
import { AlertCircle, Loader2, RefreshCw, X } from 'lucide-react';
import type { GenerationApiResponse, RssSourceInfo } from '../types/edition';
import { REPETITION_WINDOWS_DAYS } from '../utils/history';
import {
  loadContentHistory,
  loadSelectedSourceIds,
  resolveEffectiveSelectedSourceIds,
  saveSelectedSourceIds,
} from '../utils/storage';

interface GenerateEditionModalProps {
  open: boolean;
  onClose: () => void;
  onEditionGenerated: (payload: GenerationApiResponse) => void;
}

export function GenerateEditionModal({
  open,
  onClose,
  onEditionGenerated,
}: GenerateEditionModalProps) {
  const closeButtonRef = useRef<HTMLButtonElement>(null);
  const onCloseRef = useRef(onClose);
  onCloseRef.current = onClose;

  const [sources, setSources] = useState<RssSourceInfo[]>([]);
  const [selectedIds, setSelectedIds] = useState<string[]>([]);
  const [adminKey, setAdminKey] = useState<string>('');
  const [loadingSources, setLoadingSources] = useState(false);
  const [generating, setGenerating] = useState(false);
  const [error, setError] = useState('');
  const [sourceDiagnostics, setSourceDiagnostics] = useState<
    Array<{ name: string; succeeded: boolean; itemCount: number; error?: string }>
  >([]);

  // Load configured sources and restore persisted feed selection ONLY when opening the modal
  useEffect(() => {
    if (!open) return;

    const previouslyFocused =
      document.activeElement instanceof HTMLElement ? document.activeElement : null;
    const previousOverflow = document.body.style.overflow;
    document.body.style.overflow = 'hidden';
    closeButtonRef.current?.focus();

    let cancelled = false;
    setLoadingSources(true);
    setError('');
    setSourceDiagnostics([]);

    fetch('/api/sources')
      .then(async (res) => {
        if (!res.ok) {
          throw new Error('Could not load configured news sources from the server.');
        }
        return (await res.json()) as {
          sources: RssSourceInfo[];
        };
      })
      .then((data) => {
        if (cancelled) return;
        const enabledIds = data.sources.filter((s) => s.enabled).map((s) => s.id);
        const savedIds = loadSelectedSourceIds();
        const effectiveIds = resolveEffectiveSelectedSourceIds(enabledIds, savedIds);
        setSources(data.sources);
        setSelectedIds(effectiveIds);
      })
      .catch((err) => {
        if (cancelled) return;
        setError(
          err instanceof Error
            ? err.message
            : 'Unable to reach the local news collection server.'
        );
      })
      .finally(() => {
        if (!cancelled) setLoadingSources(false);
      });

    return () => {
      cancelled = true;
      document.body.style.overflow = previousOverflow;
      previouslyFocused?.focus();
    };
  }, [open]);

  // Separate Escape handler so `generating` state transitions never re-fetch or reset selections
  useEffect(() => {
    if (!open) return;
    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape' && !generating) {
        onCloseRef.current();
      }
    };
    document.addEventListener('keydown', handleKeyDown);
    return () => {
      document.removeEventListener('keydown', handleKeyDown);
    };
  }, [open, generating]);

  if (!open) return null;

  const enabledSourceIdSet = new Set(sources.filter((s) => s.enabled).map((s) => s.id));
  const effectiveSelectedIds = Array.from(
    new Set(selectedIds.filter((id) => enabledSourceIdSet.has(id)))
  );

  const toggleSource = (id: string) => {
    if (generating || !enabledSourceIdSet.has(id)) return;
    setError('');
    setSelectedIds((prev) => {
      const base = prev.filter((item) => enabledSourceIdSet.has(item));
      const next = base.includes(id)
        ? base.filter((item) => item !== id)
        : [...base, id];
      saveSelectedSourceIds(next);
      return next;
    });
  };

  const handleGenerate = async () => {
    const idsToFetch = [...effectiveSelectedIds];
    if (idsToFetch.length === 0) {
      setError('Select at least one enabled public RSS source first.');
      return;
    }

    const trimmedAdminKey = adminKey.trim();
    if (!trimmedAdminKey) {
      setError('Enter the administrator access key to generate an edition.');
      return;
    }

    // Ensure the latest explicit selection is persisted before starting generation
    saveSelectedSourceIds(idsToFetch);
    setGenerating(true);
    setError('');
    setSourceDiagnostics([]);

    try {
      const contentHistory = loadContentHistory();
      const response = await fetch('/api/editions/generate', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${trimmedAdminKey}`,
        },
        body: JSON.stringify({ sourceIds: idsToFetch, contentHistory }),
      });

      const data = (await response.json()) as Partial<GenerationApiResponse> & {
        error?: string;
        diagnostics?: Array<{
          name: string;
          succeeded: boolean;
          itemCount: number;
          error?: string;
        }>;
      };

      if (!response.ok) {
        if (Array.isArray(data.diagnostics)) {
          setSourceDiagnostics(data.diagnostics);
        }
        throw new Error(
          data.error ??
            'Could not generate a verified edition right now. No fictional stories were created.'
        );
      }

      if (!data.edition || !data.generatedAt) {
        throw new Error('The server returned an incomplete edition payload.');
      }

      onEditionGenerated(data as GenerationApiResponse);
      onClose();
    } catch (err) {
      setError(
        err instanceof Error
          ? err.message
          : 'An unexpected error occurred while generating the edition.'
      );
    } finally {
      setGenerating(false);
    }
  };

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-labelledby="generate-modal-title"
      className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-black/50 backdrop-blur-[2px]"
      onClick={(e) => {
        if (e.target === e.currentTarget && !generating) onClose();
      }}
    >
      <div className="w-full max-w-2xl max-h-[90vh] overflow-y-auto bg-[#FAFAF7] dark:bg-[#171A1F] border border-[#D4D1C7] dark:border-[#2E333C] p-6 sm:p-8 shadow-xl">
        <div className="flex items-start justify-between gap-4 pb-4 border-b border-[#E2E0D8] dark:border-[#262A30]">
          <div>
            <p className="text-xs font-semibold tracking-[0.06em] text-[#1B365D] dark:text-[#8EB2E6]">
              Manual Development Action
            </p>
            <h2
              id="generate-modal-title"
              className="mt-1 font-serif text-2xl font-semibold text-[#141413] dark:text-[#F5F3EE]"
            >
              Generate New Edition
            </h2>
          </div>

          <button
            ref={closeButtonRef}
            type="button"
            disabled={generating}
            onClick={onClose}
            aria-label="Close generator dialog"
            className="p-1.5 text-[#52514C] dark:text-[#B4B2AA] hover:text-[#141413] dark:hover:text-[#F5F3EE] disabled:opacity-40 transition-colors cursor-pointer"
          >
            <X className="w-5 h-5" aria-hidden="true" />
          </button>
        </div>

        <p className="mt-4 text-sm leading-relaxed text-[#45443F] dark:text-[#C5C3BC]">
          Fetches headlines, publication dates, original URLs, and brief excerpts from the selected
          public AI and technology RSS feeds on the server, filters out unrelated general news,
          and synthesizes three grounded briefings, one AI/tech/critical-thinking lesson, a
          vocabulary word, one fact, and a three-question quiz. Existing sample editions are kept
          as a fallback preview.
        </p>

        <div className="mt-6">
          <div className="flex items-center justify-between gap-2 pb-2 border-b border-[#ECEAE2] dark:border-[#242830]">
            <h3 className="text-xs font-semibold tracking-[0.04em] text-[#52514C] dark:text-[#AEACA4]">
              Configured public RSS feeds
            </h3>
            <span className="text-xs text-[#63615B] dark:text-[#9E9C94] tabular-nums">
              {effectiveSelectedIds.length} selected
            </span>
          </div>

          {loadingSources ? (
            <div className="py-6 flex items-center gap-2 text-sm text-[#52514C] dark:text-[#AEACA4]">
              <Loader2 className="w-4 h-4 animate-spin" aria-hidden="true" />
              <span>Loading configured sources...</span>
            </div>
          ) : sources.length === 0 ? (
            <p className="py-6 text-sm text-[#52514C] dark:text-[#AEACA4]">
              No public RSS sources are currently available from the server configuration.
            </p>
          ) : (
            <ul className="divide-y divide-[#ECEAE2] dark:divide-[#242830]">
              {sources.map((src) => {
                const checked = effectiveSelectedIds.includes(src.id);
                return (
                  <li key={src.id} className="py-3.5">
                    <label
                      className={`flex items-start gap-3 ${
                        src.enabled ? 'cursor-pointer' : 'opacity-50 cursor-not-allowed'
                      }`}
                    >
                      <input
                        type="checkbox"
                        checked={checked}
                        disabled={!src.enabled || generating}
                        onChange={() => toggleSource(src.id)}
                        className="mt-1 accent-[#1B365D] dark:accent-[#8EB2E6] shrink-0"
                      />
                      <div className="min-w-0">
                        <p className="text-sm font-medium text-[#141413] dark:text-[#F1EFEA]">
                          {src.name}{' '}
                          <span className="font-normal text-xs text-[#63615B] dark:text-[#9E9C94]">
                            · {src.category}
                          </span>
                        </p>
                        <p className="mt-0.5 text-xs leading-relaxed text-[#52514C] dark:text-[#AEACA4]">
                          {src.licenseNote}
                        </p>
                      </div>
                    </label>
                  </li>
                );
              })}
            </ul>
          )}
        </div>

        <p className="mt-4 pt-4 border-t border-[#ECEAE2] dark:border-[#242830] text-xs leading-relaxed text-[#63615B] dark:text-[#9E9C94]">
          <strong>Important:</strong> No full articles are scraped, no automatic daily schedule is
          enabled, and every generated source URL is validated against the retrieved RSS items.
          Cross-edition freshness checks avoid repeating stories ({REPETITION_WINDOWS_DAYS.stories}
          d), learning topics ({REPETITION_WINDOWS_DAYS.learningTopics}d), and vocabulary, facts,
          or quiz questions ({REPETITION_WINDOWS_DAYS.vocabularyWords}d). Standard API rate limits
          apply. Generated editions are saved locally in this browser.
        </p>

        <div className="mt-5 pt-4 border-t border-[#ECEAE2] dark:border-[#242830]">
          <label
            htmlFor="admin-access-key-input"
            className="block text-xs font-semibold tracking-[0.04em] text-[#52514C] dark:text-[#AEACA4]"
          >
            Administrator access key
          </label>
          <input
            id="admin-access-key-input"
            type="password"
            value={adminKey}
            disabled={generating}
            autoComplete="off"
            onChange={(e) => {
              setAdminKey(e.target.value);
              if (error) setError('');
            }}
            placeholder="Required to authorize generation"
            className="mt-2 w-full px-3 py-2 text-sm bg-white dark:bg-[#111214] text-[#141413] dark:text-[#F1EFEA] border border-[#C8C5BA] dark:border-[#363B45] rounded-sm focus:outline-none focus:border-[#1B365D] dark:focus:border-[#8EB2E6]"
          />
          <p className="mt-1.5 text-xs text-[#63615B] dark:text-[#9E9C94]">
            Verified against the server environment and kept in memory for this session only.
          </p>
        </div>

        {error && (
          <div
            role="alert"
            className="mt-5 p-4 bg-[#FDF2F2] dark:bg-[#271516] border border-[#E5B8B8] dark:border-[#6B2F31] text-sm text-[#7F1D1D] dark:text-[#FECACA] space-y-2"
          >
            <div className="flex items-start gap-2.5">
              <AlertCircle className="w-4 h-4 mt-0.5 shrink-0" aria-hidden="true" />
              <p className="leading-relaxed">{error}</p>
            </div>
            {sourceDiagnostics.length > 0 && (
              <ul className="pl-6 list-disc text-xs space-y-0.5">
                {sourceDiagnostics.map((d) => (
                  <li key={d.name}>
                    {d.name}:{' '}
                    {d.succeeded
                      ? `${d.itemCount} item(s) collected`
                      : d.error ?? 'Unavailable'}
                  </li>
                ))}
              </ul>
            )}
          </div>
        )}

        <div className="mt-6 flex flex-wrap items-center justify-end gap-3">
          <button
            type="button"
            disabled={generating}
            onClick={onClose}
            className="px-4 py-2 text-xs font-medium text-[#141413] dark:text-[#EAE8E3] border border-[#C8C5BA] dark:border-[#363B45] rounded-sm hover:bg-[#F0EEE8] dark:hover:bg-[#22262E] disabled:opacity-50 transition-colors cursor-pointer min-h-[40px]"
          >
            Cancel
          </button>

          <button
            type="button"
            disabled={
              generating ||
              loadingSources ||
              effectiveSelectedIds.length === 0 ||
              adminKey.trim().length === 0
            }
            onClick={handleGenerate}
            className="inline-flex items-center gap-2 px-5 py-2 text-xs font-medium text-[#FAFAF7] dark:text-[#111214] bg-[#1B365D] dark:bg-[#8EB2E6] rounded-sm hover:opacity-90 disabled:opacity-50 disabled:cursor-not-allowed transition-opacity cursor-pointer min-h-[40px]"
          >
            {generating ? (
              <>
                <Loader2 className="w-3.5 h-3.5 animate-spin" aria-hidden="true" />
                <span>Collecting feeds &amp; generating...</span>
              </>
            ) : (
              <>
                <RefreshCw className="w-3.5 h-3.5" aria-hidden="true" />
                <span>Generate New Edition</span>
              </>
            )}
          </button>
        </div>
      </div>
    </div>
  );
}
