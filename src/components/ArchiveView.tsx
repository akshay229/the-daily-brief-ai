import { useState } from 'react';
import { ArrowRight, Bookmark, Check, Search, Trash2 } from 'lucide-react';
import type { Edition, SavedQuizResult, SavedStoryRef } from '../types/edition';
import {
  filterEditions,
  formatIssueNumberDisplay,
  type ArchiveFilterMode,
} from '../utils/editions';

interface ArchiveViewProps {
  editions: Edition[];
  activeEditionId: string;
  readEditionIds: string[];
  savedStories: SavedStoryRef[];
  quizResults: Record<string, SavedQuizResult>;
  issueNumberMap?: Map<string, string>;
  canDeleteGenerated?: boolean;
  onSelectEdition: (editionId: string) => void;
  onRemoveSavedStory: (storyId: string) => void;
  onDeleteGeneratedEdition: (editionId: string) => void;
}

export function ArchiveView({
  editions,
  activeEditionId,
  readEditionIds,
  savedStories,
  quizResults,
  issueNumberMap,
  canDeleteGenerated = false,
  onSelectEdition,
  onRemoveSavedStory,
  onDeleteGeneratedEdition,
}: ArchiveViewProps) {
  const [query, setQuery] = useState('');
  const [filterMode, setFilterMode] = useState<ArchiveFilterMode>('all');

  const filteredEditions = filterEditions(editions, readEditionIds, filterMode, query);

  return (
    <section aria-labelledby="archive-heading" className="py-10 sm:py-14">
      <div className="pb-6 border-b border-[#E2E0D8] dark:border-[#262A30]">
        <div>
          <p className="text-xs font-semibold tracking-[0.06em] text-[#1B365D] dark:text-[#8EB2E6]">
            Reading History
          </p>
          <h1
            id="archive-heading"
            className="mt-1 font-serif text-3xl sm:text-4xl font-semibold text-[#141413] dark:text-[#F5F3EE]"
          >
            Editions Archive
          </h1>
          <p className="mt-3 text-[15px] leading-relaxed text-[#52514C] dark:text-[#B4B2AA] max-w-2xl">
            {editions.some((e) => e.editionType === 'sample')
              ? 'Browse, search, filter, and reopen published editions from the shared archive. Sample preview issues are shown only until official editions are published.'
              : 'Browse, search, filter, and reopen past official published editions from the shared archive.'}
          </p>
        </div>
      </div>

      {/* Filter & Search Toolbar */}
      <div className="py-6 flex flex-col sm:flex-row sm:items-center justify-between gap-4 border-b border-[#E2E0D8] dark:border-[#262A30]">
        <div
          role="group"
          aria-label="Filter editions by reading status"
          className="inline-flex items-center gap-1 p-1 bg-[#EFEDE6] dark:bg-[#191C21] rounded-sm self-start"
        >
          {(
            [
              { id: 'all', label: 'All issues' },
              { id: 'unread', label: 'Unread' },
              { id: 'read', label: 'Read' },
            ] as const
          ).map((tab) => (
            <button
              key={tab.id}
              type="button"
              onClick={() => setFilterMode(tab.id)}
              aria-pressed={filterMode === tab.id}
              className={`px-3 py-1.5 text-xs font-medium rounded-sm transition-colors cursor-pointer whitespace-nowrap ${
                filterMode === tab.id
                  ? 'bg-[#FFFFFF] dark:bg-[#252A32] text-[#141413] dark:text-[#F5F3EE] shadow-xs'
                  : 'text-[#52514C] dark:text-[#AEACA4] hover:text-[#141413] dark:hover:text-[#F5F3EE]'
              }`}
            >
              {tab.label}
            </button>
          ))}
        </div>

        <div className="relative w-full sm:w-72">
          <Search
            className="w-4 h-4 text-[#73716A] dark:text-[#8E8C84] absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none"
            aria-hidden="true"
          />
          <input
            type="search"
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            placeholder="Search headlines, words, topics..."
            aria-label="Search editions"
            className="w-full pl-9 pr-3 py-2 text-sm bg-[#FFFFFF] dark:bg-[#16191D] text-[#141413] dark:text-[#F1EFEA] placeholder:text-[#8A8880] dark:placeholder:text-[#6F6D66] border border-[#D4D1C7] dark:border-[#323741] rounded-sm focus:border-[#1B365D] dark:focus:border-[#8EB2E6] focus:outline-none"
          />
        </div>
      </div>

      {/* Editions List */}
      {filteredEditions.length === 0 ? (
        <div className="py-16 text-center border-b border-[#E2E0D8] dark:border-[#262A30]">
          <p className="font-serif text-xl text-[#141413] dark:text-[#F5F3EE]">
            No matching editions found
          </p>
          <p className="mt-2 text-sm text-[#52514C] dark:text-[#AEACA4]">
            Try clearing your search term or switching back to all issues.
          </p>
          <button
            type="button"
            onClick={() => {
              setQuery('');
              setFilterMode('all');
            }}
            className="mt-5 px-4 py-2 text-xs font-medium text-[#141413] dark:text-[#EAE8E3] border border-[#C8C5BA] dark:border-[#363B45] rounded-sm hover:bg-[#F0EEE8] dark:hover:bg-[#1E2228] transition-colors cursor-pointer"
          >
            Reset filters
          </button>
        </div>
      ) : (
        <div className="divide-y divide-[#E2E0D8] dark:divide-[#262A30] border-b border-[#E2E0D8] dark:border-[#262A30]">
          {(() => {
            const latestGeneratedId = editions.find((e) => e.editionType === 'generated')?.id;
            return filteredEditions.map((edition) => {
            const isRead = readEditionIds.includes(edition.id);
            const isActive = activeEditionId === edition.id;
            const quizResult = quizResults[edition.id];
            const isGenerated = edition.editionType === 'generated';
            const isLatestGenerated = isGenerated && edition.id === latestGeneratedId;

            return (
              <article
                key={edition.id}
                className="py-8 grid grid-cols-1 md:grid-cols-12 gap-6 items-start"
              >
                <div className="md:col-span-3 space-y-1 text-xs text-[#52514C] dark:text-[#AEACA4] tabular-nums">
                  <p className="font-semibold text-[#1B365D] dark:text-[#8EB2E6]">
                    Issue No.{' '}
                    {issueNumberMap?.get(edition.id) ??
                      formatIssueNumberDisplay(edition.issueNumber)}
                    {isLatestGenerated
                      ? ' · Latest Edition'
                      : isGenerated
                      ? ' · Official Edition'
                      : edition.isCurrent
                      ? ' · Fictional Sample'
                      : ' · Previous Fictional Sample'}
                  </p>
                  <p className="text-sm font-medium text-[#141413] dark:text-[#EAE8E3]">
                    {edition.dateLabel}
                  </p>
                  <p>
                    {edition.dayOfWeek} · {edition.totalReadMinutes} min read
                  </p>
                  <div className="pt-2 flex flex-wrap items-center gap-x-3 gap-y-1">
                    {isRead && (
                      <span className="inline-flex items-center gap-1 text-[#14532D] dark:text-[#86EFAC] font-medium">
                        <Check className="w-3.5 h-3.5" aria-hidden="true" />
                        Read
                      </span>
                    )}
                    {quizResult && (
                      <span className="text-[#52514C] dark:text-[#B4B2AA]">
                        Quiz {quizResult.score}/{quizResult.total}
                      </span>
                    )}
                  </div>
                </div>

                <div className="md:col-span-7 space-y-3">
                  <p className="text-xs text-[#63615B] dark:text-[#9E9C94]">
                    {edition.sampleLabel}
                  </p>
                  <h2 className="font-serif text-2xl font-semibold leading-snug text-[#141413] dark:text-[#F5F3EE]">
                    {edition.stories[0]?.headline}
                  </h2>
                  <p className="text-sm text-[#45443F] dark:text-[#C5C3BC] leading-relaxed">
                    Also in this issue: {edition.learningTopic.title} · Word:{' '}
                    <span className="font-serif italic">{edition.wordOfTheDay.word}</span>
                  </p>
                </div>

                <div className="md:col-span-2 flex flex-row md:flex-col items-start md:items-end gap-2">
                  <button
                    type="button"
                    onClick={() => onSelectEdition(edition.id)}
                    className={`inline-flex items-center gap-2 px-4 py-2 text-xs font-medium rounded-sm transition-colors cursor-pointer whitespace-nowrap min-h-[40px] ${
                      isActive
                        ? 'text-[#1B365D] dark:text-[#8EB2E6] border border-[#1B365D] dark:border-[#8EB2E6]'
                        : 'text-[#FAFAF7] dark:text-[#111214] bg-[#141413] dark:bg-[#EAE8E3] hover:opacity-90'
                    }`}
                  >
                    <span>{isActive ? 'Open again' : 'Read edition'}</span>
                    <ArrowRight className="w-3.5 h-3.5" aria-hidden="true" />
                  </button>

                  {isGenerated && canDeleteGenerated && (
                    <button
                      type="button"
                      onClick={() => onDeleteGeneratedEdition(edition.id)}
                      className="inline-flex items-center gap-1 text-xs font-medium text-[#7F1D1D] dark:text-[#FCA5A5] hover:underline underline-offset-4 cursor-pointer py-1"
                    >
                      <Trash2 className="w-3.5 h-3.5" aria-hidden="true" />
                      <span>Remove</span>
                    </button>
                  )}
                </div>
              </article>
            );
            });
          })()}
        </div>
      )}

      {/* Saved Stories List */}
      <div className="mt-12">
        <div className="flex items-center gap-2 pb-4 border-b border-[#E2E0D8] dark:border-[#262A30]">
          <Bookmark className="w-4 h-4 text-[#1B365D] dark:text-[#8EB2E6]" aria-hidden="true" />
          <h2 className="font-serif text-xl font-semibold text-[#141413] dark:text-[#F5F3EE]">
            Saved Stories
          </h2>
          <span className="text-xs text-[#63615B] dark:text-[#9E9C94] tabular-nums">
            ({savedStories.length})
          </span>
        </div>

        {savedStories.length === 0 ? (
          <p className="mt-5 text-sm text-[#52514C] dark:text-[#AEACA4]">
            No stories saved yet. Use “Save story” on any briefing item to keep it here in your
            browser.
          </p>
        ) : (
          <ul className="divide-y divide-[#ECEAE2] dark:divide-[#20242A]">
            {savedStories.map((item) => (
              <li
                key={item.storyId}
                className="py-4 flex flex-col sm:flex-row sm:items-center justify-between gap-3"
              >
                <div>
                  <p className="text-xs text-[#63615B] dark:text-[#9E9C94]">
                    {item.category} · {item.editionDateLabel}
                  </p>
                  <button
                    type="button"
                    onClick={() => onSelectEdition(item.editionId)}
                    className="mt-0.5 text-left font-serif text-lg text-[#141413] dark:text-[#F5F3EE] hover:text-[#1B365D] dark:hover:text-[#8EB2E6] hover:underline underline-offset-4 cursor-pointer"
                  >
                    {item.headline}
                  </button>
                </div>

                <button
                  type="button"
                  onClick={() => onRemoveSavedStory(item.storyId)}
                  className="text-xs font-medium text-[#52514C] dark:text-[#AEACA4] hover:text-[#7F1D1D] dark:hover:text-[#FCA5A5] cursor-pointer self-start sm:self-center whitespace-nowrap"
                >
                  Remove
                </button>
              </li>
            ))}
          </ul>
        )}
      </div>
    </section>
  );
}
