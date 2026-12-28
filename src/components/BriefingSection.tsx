import { Bookmark, ExternalLink } from 'lucide-react';
import type { NewsStory, SavedStoryRef } from '../types/edition';
import { EditorialImage } from './EditorialImage';

interface BriefingSectionProps {
  stories: NewsStory[];
  savedStories: SavedStoryRef[];
  onToggleSaveStory: (story: NewsStory) => void;
  onInspectSource: (story: NewsStory) => void;
}

export function BriefingSection({
  stories,
  savedStories,
  onToggleSaveStory,
  onInspectSource,
}: BriefingSectionProps) {
  const lead = stories.find((s) => s.rank === 'lead') ?? stories[0];
  const secondary = stories.filter((s) => s.id !== lead.id);

  const isSaved = (storyId: string) => savedStories.some((s) => s.storyId === storyId);

  return (
    <section
      id="briefing"
      aria-labelledby="briefing-heading"
      className="py-10 sm:py-14 border-b border-[#E2E0D8] dark:border-[#262A30] scroll-mt-16"
    >
      {/* Section Header */}
      <div className="flex flex-wrap items-baseline justify-between gap-2 pb-6 border-b border-[#E2E0D8] dark:border-[#262A30]">
        <div>
          <p className="text-xs font-medium tracking-[0.06em] text-[#1B365D] dark:text-[#8EB2E6]">
            01. Morning Dispatch
          </p>
          <h2
            id="briefing-heading"
            className="mt-1 font-serif text-2xl sm:text-3xl font-semibold text-[#141413] dark:text-[#F5F3EE]"
          >
            Today’s Briefing
          </h2>
        </div>
        <p className="text-xs text-[#52514C] dark:text-[#AEACA4] tabular-nums">
          {stories.length} fictional sample stories
        </p>
      </div>

      {/* Tier 1: Lead Story (2-column asymmetric split) */}
      {lead && (
        <article className="pt-8 pb-10 border-b border-[#E2E0D8] dark:border-[#262A30]">
          <div className="grid grid-cols-1 lg:grid-cols-12 gap-8 lg:gap-10 items-stretch">
            <div className="lg:col-span-7 flex flex-col">
              <EditorialImage
                src={lead.imageUrl}
                alt={lead.imageAlt}
                motif={lead.accentMotif}
                label={lead.category}
                aspectClassName="aspect-[4/3] lg:aspect-[16/10]"
                className="w-full lg:flex-1"
              />
              {lead.figureCaption && (
                <p className="mt-2.5 text-xs font-serif italic text-[#63615B] dark:text-[#9E9C94]">
                  {lead.figureCaption}
                </p>
              )}
            </div>

            <div className="lg:col-span-5 flex flex-col justify-between">
              <div>
                <div className="flex flex-wrap items-center gap-2 text-xs text-[#52514C] dark:text-[#AEACA4] tabular-nums">
                  <span className="font-semibold text-[#1B365D] dark:text-[#8EB2E6]">
                    {lead.category}
                  </span>
                  <span aria-hidden="true">·</span>
                  <span>{lead.readingTimeMinutes} min read</span>
                  <span aria-hidden="true">·</span>
                  <span>Sample</span>
                </div>

                <h3 className="mt-3 font-serif text-2xl sm:text-[2.05rem] font-semibold leading-[1.16] tracking-[-0.015em] text-[#141413] dark:text-[#F5F3EE]">
                  {lead.headline}
                </h3>

                <p className="mt-4 text-[15px] sm:text-base leading-[1.7] text-[#2F2E2B] dark:text-[#D5D3CC]">
                  {lead.summary}
                </p>

                <div className="mt-6 pt-4 border-t border-[#E2E0D8] dark:border-[#262A30]">
                  <p className="text-xs font-semibold text-[#1B365D] dark:text-[#8EB2E6] tracking-[0.03em]">
                    Why it matters
                  </p>
                  <p className="mt-1.5 text-sm leading-[1.68] text-[#45443F] dark:text-[#C5C3BC]">
                    {lead.whyItMatters}
                  </p>
                </div>
              </div>

              <div className="mt-6 pt-4 border-t border-[#ECEAE2] dark:border-[#20242A] flex flex-wrap items-center justify-between gap-3 text-xs no-print">
                <button
                  type="button"
                  onClick={() => onInspectSource(lead)}
                  className="inline-flex items-center gap-1.5 font-medium text-[#1B365D] dark:text-[#8EB2E6] hover:underline underline-offset-4 cursor-pointer py-1"
                >
                  <ExternalLink className="w-3.5 h-3.5" aria-hidden="true" />
                  <span>{lead.source.publication}</span>
                </button>

                <button
                  type="button"
                  onClick={() => onToggleSaveStory(lead)}
                  aria-pressed={isSaved(lead.id)}
                  className={`inline-flex items-center gap-1.5 font-medium cursor-pointer py-1 transition-colors ${
                    isSaved(lead.id)
                      ? 'text-[#1B365D] dark:text-[#8EB2E6]'
                      : 'text-[#52514C] dark:text-[#AEACA4] hover:text-[#141413] dark:hover:text-[#F1EFEA]'
                  }`}
                >
                  <Bookmark
                    className={`w-3.5 h-3.5 ${isSaved(lead.id) ? 'fill-current' : ''}`}
                    aria-hidden="true"
                  />
                  <span>{isSaved(lead.id) ? 'Saved' : 'Save story'}</span>
                </button>
              </div>
            </div>
          </div>
        </article>
      )}

      {/* Tier 2: Secondary Stories (2-column hairline-divided grid) */}
      <div className="pt-8 grid grid-cols-1 md:grid-cols-2 gap-10 md:gap-0 md:divide-x divide-[#E2E0D8] dark:divide-[#262A30]">
        {secondary.map((story, idx) => (
          <article
            key={story.id}
            className={`flex flex-col h-full ${
              idx === 0 ? 'md:pr-10' : 'md:pl-10 pt-8 md:pt-0 border-t md:border-t-0 border-[#E2E0D8] dark:border-[#262A30]'
            }`}
          >
            <EditorialImage
              src={story.imageUrl}
              alt={story.imageAlt}
              motif={story.accentMotif}
              label={story.category}
              aspectClassName="aspect-[16/10]"
            />
            {story.figureCaption && (
              <p className="mt-2 text-xs font-serif italic text-[#63615B] dark:text-[#9E9C94]">
                {story.figureCaption}
              </p>
            )}

            <div className="mt-5 flex flex-wrap items-center gap-2 text-xs text-[#52514C] dark:text-[#AEACA4] tabular-nums">
              <span className="font-semibold text-[#1B365D] dark:text-[#8EB2E6]">
                {story.category}
              </span>
              <span aria-hidden="true">·</span>
              <span>{story.readingTimeMinutes} min read</span>
              <span aria-hidden="true">·</span>
              <span>Sample</span>
            </div>

            <h3 className="mt-2.5 font-serif text-xl sm:text-2xl font-semibold leading-[1.22] text-[#141413] dark:text-[#F5F3EE]">
              {story.headline}
            </h3>

            <p className="mt-3 text-[15px] leading-[1.68] text-[#2F2E2B] dark:text-[#D5D3CC]">
              {story.summary}
            </p>

            <div className="mt-5 pt-4 border-t border-[#E2E0D8] dark:border-[#262A30] flex-1">
              <p className="text-xs font-semibold text-[#1B365D] dark:text-[#8EB2E6] tracking-[0.03em]">
                Why it matters
              </p>
              <p className="mt-1.5 text-sm leading-[1.66] text-[#45443F] dark:text-[#C5C3BC]">
                {story.whyItMatters}
              </p>
            </div>

            <div className="mt-6 pt-3.5 border-t border-[#ECEAE2] dark:border-[#20242A] flex flex-wrap items-center justify-between gap-3 text-xs no-print">
              <button
                type="button"
                onClick={() => onInspectSource(story)}
                className="inline-flex items-center gap-1.5 font-medium text-[#1B365D] dark:text-[#8EB2E6] hover:underline underline-offset-4 cursor-pointer py-1"
              >
                <ExternalLink className="w-3.5 h-3.5" aria-hidden="true" />
                <span>{story.source.publication}</span>
              </button>

              <button
                type="button"
                onClick={() => onToggleSaveStory(story)}
                aria-pressed={isSaved(story.id)}
                className={`inline-flex items-center gap-1.5 font-medium cursor-pointer py-1 transition-colors ${
                  isSaved(story.id)
                    ? 'text-[#1B365D] dark:text-[#8EB2E6]'
                    : 'text-[#52514C] dark:text-[#AEACA4] hover:text-[#141413] dark:hover:text-[#F1EFEA]'
                }`}
              >
                <Bookmark
                  className={`w-3.5 h-3.5 ${isSaved(story.id) ? 'fill-current' : ''}`}
                  aria-hidden="true"
                />
                <span>{isSaved(story.id) ? 'Saved' : 'Save story'}</span>
              </button>
            </div>
          </article>
        ))}
      </div>
    </section>
  );
}
