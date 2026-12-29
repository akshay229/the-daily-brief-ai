import { ArrowLeft, Check, Printer, RefreshCw } from 'lucide-react';
import type { Edition } from '../types/edition';
import { formatSavedTimestamp } from '../utils/editions';

interface MastheadProps {
  edition: Edition;
  isDefaultEdition?: boolean;
  hasGeneratedEditions?: boolean;
  isRead: boolean;
  onToggleRead: () => void;
  onReturnToCurrent: () => void;
  onOpenArchive: () => void;
  onOpenGenerator: () => void;
}

export function Masthead({
  edition,
  isDefaultEdition,
  hasGeneratedEditions = false,
  isRead,
  onToggleRead,
  onReturnToCurrent,
  onOpenArchive,
  onOpenGenerator,
}: MastheadProps) {
  const isGenerated = edition.editionType === 'generated';
  const showReturnLink = isDefaultEdition !== undefined ? !isDefaultEdition : !edition.isCurrent;

  return (
    <section
      aria-label="Edition masthead"
      className="pt-8 pb-6 sm:pt-12 sm:pb-8 border-b border-[#E2E0D8] dark:border-[#262A30]"
    >
      {/* Top editorial notice bar */}
      <div className="flex flex-wrap items-center justify-between gap-3 text-xs text-[#52514C] dark:text-[#AEACA4] pb-4 border-b border-[#E2E0D8] dark:border-[#262A30]">
        <div className="flex flex-wrap items-center gap-x-2.5 gap-y-1 tabular-nums">
          <span className="font-semibold text-[#1B365D] dark:text-[#8EB2E6]">
            {edition.sampleLabel}
          </span>
          <span aria-hidden="true">·</span>
          <span>Issue No. {edition.issueNumber}</span>
          <span aria-hidden="true">·</span>
          <span>
            {edition.dayOfWeek}, {edition.dateLabel}
          </span>
          <span aria-hidden="true">·</span>
          <span>{edition.totalReadMinutes} min daily edition</span>
        </div>

        <div className="flex flex-wrap items-center gap-x-4 gap-y-1 no-print">
          {showReturnLink && (
            <button
              type="button"
              onClick={onReturnToCurrent}
              className="inline-flex items-center gap-1.5 text-xs font-medium text-[#1B365D] dark:text-[#8EB2E6] hover:underline underline-offset-4 cursor-pointer whitespace-nowrap"
            >
              <ArrowLeft className="w-3.5 h-3.5" aria-hidden="true" />
              {hasGeneratedEditions ? 'Latest edition' : 'Latest sample edition'}
            </button>
          )}
          <button
            type="button"
            onClick={onOpenGenerator}
            className="inline-flex items-center gap-1.5 text-xs font-medium text-[#1B365D] dark:text-[#8EB2E6] hover:underline underline-offset-4 cursor-pointer whitespace-nowrap"
          >
            <RefreshCw className="w-3 h-3" aria-hidden="true" />
            Generate New Edition
          </button>
          <button
            type="button"
            onClick={onOpenArchive}
            className="text-xs font-medium text-[#52514C] dark:text-[#AEACA4] hover:text-[#141413] dark:hover:text-[#F1EFEA] hover:underline underline-offset-4 cursor-pointer whitespace-nowrap"
          >
            Reading history
          </button>
        </div>
      </div>

      {/* Centered broadsheet title block */}
      <div className="py-7 sm:py-9 text-center">
        <h1 className="font-serif text-[clamp(2.4rem,6vw,4.25rem)] font-semibold leading-[1.04] tracking-[-0.02em] text-[#141413] dark:text-[#F5F3EE]">
          The Daily Brief AI
        </h1>
        <p className="mt-3 text-sm sm:text-base text-[#52514C] dark:text-[#B4B2AA] max-w-xl mx-auto leading-relaxed">
          A calm ten-minute daily newspaper on AI and technology, built for genuine learning and
          independent thinking.
        </p>
      </div>

      <div className="masthead-rule text-[#141413] dark:text-[#D9D6CE]" aria-hidden="true" />

      {/* Quiet transparency notice & utility ribbon */}
      <div className="pt-4 flex flex-col sm:flex-row sm:items-center justify-between gap-3 text-xs text-[#52514C] dark:text-[#AEACA4]">
        {isGenerated ? (
          <p className="leading-relaxed">
            <strong className="font-semibold text-[#141413] dark:text-[#EAE8E3]">
              Transparency notice:
            </strong>{' '}
            {edition.status === 'published' && edition.publishedAt
              ? `Published ${formatSavedTimestamp(edition.publishedAt)}`
              : `Generated ${edition.generatedAt ? formatSavedTimestamp(edition.generatedAt) : 'recently'}`}{' '}
            from {edition.collectedCount ?? 'verified'} public AI &amp; technology RSS{' '}
            {typeof edition.eventsMergedCount === 'number' && edition.eventsMergedCount > 0
              ? `events (${edition.eventsMergedCount} overlapping report${
                  edition.eventsMergedCount === 1 ? '' : 's'
                } merged`
              : 'items'}
            {typeof edition.historySkippedCount === 'number' && edition.historySkippedCount > 0
              ? `${
                  typeof edition.eventsMergedCount === 'number' && edition.eventsMergedCount > 0
                    ? ', '
                    : ' ('
                }${edition.historySkippedCount} recent repeat${
                  edition.historySkippedCount === 1 ? '' : 's'
                } skipped)`
              : typeof edition.eventsMergedCount === 'number' && edition.eventsMergedCount > 0
              ? ')'
              : ''}
            . News reporting comes from each linked original publisher; AI-generated summaries,
            analysis, and educational content may contain errors—verify important details at the
            source.
          </p>
        ) : (
          <p className="leading-relaxed">
            <strong className="font-semibold text-[#141413] dark:text-[#EAE8E3]">
              Preview notice:
            </strong>{' '}
            All news items in this edition are fictional sample stories provided as a fallback
            preview—not live current events.
          </p>
        )}

        <div className="flex items-center gap-4 shrink-0 no-print">
          <button
            type="button"
            onClick={onToggleRead}
            className={`inline-flex items-center gap-1.5 text-xs font-medium transition-colors cursor-pointer whitespace-nowrap py-1 ${
              isRead
                ? 'text-[#14532D] dark:text-[#86EFAC]'
                : 'text-[#52514C] dark:text-[#B4B2AA] hover:text-[#141413] dark:hover:text-[#F1EFEA]'
            }`}
          >
            <Check className="w-3.5 h-3.5" aria-hidden="true" />
            <span>{isRead ? 'Marked as read' : 'Mark edition read'}</span>
          </button>

          <span aria-hidden="true" className="text-[#D4D1C7] dark:text-[#343942]">
            |
          </span>

          <button
            type="button"
            onClick={() => {
              if (typeof window !== 'undefined' && typeof window.print === 'function') {
                window.print();
              }
            }}
            className="inline-flex items-center gap-1.5 text-xs font-medium text-[#52514C] dark:text-[#B4B2AA] hover:text-[#141413] dark:hover:text-[#F1EFEA] transition-colors cursor-pointer whitespace-nowrap py-1"
          >
            <Printer className="w-3.5 h-3.5" aria-hidden="true" />
            <span>Print</span>
          </button>
        </div>
      </div>
    </section>
  );
}
