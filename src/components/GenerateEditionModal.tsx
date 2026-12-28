import { useEffect, useRef, useState } from 'react';
import { AlertCircle, Loader2, RefreshCw, X } from 'lucide-react';
import type { GenerationApiResponse, RssSourceInfo } from '../types/edition';
import { REPETITION_WINDOWS_DAYS } from '../utils/history';
import { loadContentHistory } from '../utils/storage';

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
  const [sources, setSources] = useState<RssSourceInfo[]>([]);
  const [selectedIds, setSelectedIds] = useState<string[]>([]);
  const [geminiConfigured, setGeminiConfigured] = useState<boolean>(true);
  const [loadingSources, setLoadingSources] = useState(false);
  const [generating, setGenerating] = useState(false);
  const [error, setError] = useState('');
  const [sourceDiagnostics, setSourceDiagnostics] = useState<
    Array<{ name: string; succeeded: boolean; itemCount: number; error?: string }>
  >([]);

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
          geminiConfigured: boolean;
        };
      })
      .then((data) => {
        if (cancelled) return;
        setSources(data.sources);
        setSelectedIds(data.sources.filter((s) => s.enabled).map((s) => s.id));
        setGeminiConfigured(Boolean(data.geminiConfigured));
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

    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape' && !generating) {
        onClose();
      }
    };
    document.addEventListener('keydown', handleKeyDown);

    return () => {
      cancelled = true;
      document.removeEventListener('keydown', handleKeyDown);
      document.body.style.overflow = previousOverflow;
      previouslyFocused?.focus();
    };
  }, [open, generating, onClose]);

  if (!open) return null;

  const toggleSource = (id: string) => {
    setError('');
    setSelectedIds((prev) =>
      prev.includes(id) ? prev.filter((item) => item !== id) : [...prev, id]
    );
  };

  const handleGenerate = async () => {
    if (selectedIds.length === 0) {
      setError('Select at least one enabled public RSS source first.');
      return;
    }

    setGenerating(true);
    setError('');
    setSourceDiagnostics([]);

    try {
      const contentHistory = loadContentHistory();
      const response = await fetch('/api/editions/generate', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ sourceIds: selectedIds, contentHistory }),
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
          public RSS feeds on the server, then synthesizes three grounded briefings, one lesson, a
          vocabulary word, one fact, and a three-question quiz. Existing sample editions are never
          modified or deleted.
        </p>

        {!geminiConfigured && !loadingSources && (
          <div
            role="alert"
            className="mt-4 p-3.5 bg-[#FDF2F2] dark:bg-[#271516] border border-[#E5B8B8] dark:border-[#6B2F31] text-xs sm:text-sm text-[#7F1D1D] dark:text-[#FECACA] flex items-start gap-2.5"
          >
            <AlertCircle className="w-4 h-4 mt-0.5 shrink-0" aria-hidden="true" />
            <span>
              Server-side Gemini integration is not configured in this environment. Check{' '}
              <strong>Settings &gt; Secrets</strong> before generating a live edition.
            </span>
          </div>
        )}

        <div className="mt-6">
          <div className="flex items-center justify-between gap-2 pb-2 border-b border-[#ECEAE2] dark:border-[#242830]">
            <h3 className="text-xs font-semibold tracking-[0.04em] text-[#52514C] dark:text-[#AEACA4]">
              Configured public RSS feeds
            </h3>
            <span className="text-xs text-[#63615B] dark:text-[#9E9C94] tabular-nums">
              {selectedIds.length} selected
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
                const checked = selectedIds.includes(src.id);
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
            disabled={generating || loadingSources || selectedIds.length === 0 || !geminiConfigured}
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
