import { Bookmark, ExternalLink } from 'lucide-react';
import type { EditionType, NewsStory, SavedStoryRef } from '../types/edition';
import {
  formatPublicationTimestampUtc,
  isSafeExternalHttpUrl,
  isStoryOlderThan24h,
} from '../utils/editions';
import { EditorialImage } from './EditorialImage';

interface BriefingSectionProps {
  editionType: EditionType;
  editionGeneratedAt?: string;
  stories: NewsStory[];
  savedStories: SavedStoryRef[];
  onToggleSaveStory: (story: NewsStory) => void;
  onInspectSource: (story: NewsStory) => void;
}

function renderSourceControl(
  story: NewsStory,
  onInspectSource: (story: NewsStory) => void
) {
  if (story.source.isVerifiedExternal && isSafeExternalHttpUrl(story.source.url)) {
    return (
      <a
        href={story.source.url}
        target="_blank"
        rel="noopener noreferrer"
        className="inline-flex items-center gap-1.5 font-medium text-[#1B365D] dark:text-[#8EB2E6] hover:underline underline-offset-4 py-1"
      >
        <ExternalLink className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />
        <span>Read original at {story.source.publication}</span>
      </a>
    );
  }

  return (
    <button
      type="button"
      onClick={() => onInspectSource(story)}
      className="inline-flex items-center gap-1.5 font-medium text-[#1B365D] dark:text-[#8EB2E6] hover:underline underline-offset-4 cursor-pointer py-1"
    >
      <ExternalLink className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />
      <span>{story.source.publication}</span>
    </button>
  );
}

function hasDistinctOriginalHeadline(story: NewsStory): boolean {
  if (!story.originalHeadline) return false;
  return (
    story.originalHeadline.trim().toLowerCase() !== story.headline.trim().toLowerCase()
  );
}

export function BriefingSection({
  editionType,
  editionGeneratedAt,
  stories,
  savedStories,
  onToggleSaveStory,
  onInspectSource,
}: BriefingSectionProps) {
  const lead = stories.find((s) => s.rank === 'lead') ?? stories[0];
  const secondary = stories.filter((s) => s.id !== lead.id);
  const isGenerated = editionType === 'generated';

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
          {isGenerated
            ? `${stories.length} stories · AI-generated analysis identified`
            : `${stories.length} fictional sample stories`}
        </p>
      </div>

      {/* Tier 1: Lead Story */}
      {lead && isGenerated ? (
        <article className="pt-8 pb-10 border-b border-[#E2E0D8] dark:border-[#262A30]">
          <div className="flex flex-wrap items-center gap-x-2.5 gap-y-1 text-xs text-[#52514C] dark:text-[#AEACA4] tabular-nums">
            <span className="font-mono text-[11px] font-medium text-[#73716A] dark:text-[#8E8C84]">
              01
            </span>
            <span className="font-semibold text-[#1B365D] dark:text-[#8EB2E6]">
              {lead.category}
            </span>
            <span aria-hidden="true">·</span>
            <span className="font-medium text-[#141413] dark:text-[#EAE8E3]">
              {lead.source.publication}
            </span>
            <span aria-hidden="true">·</span>
            <span>Published {formatPublicationTimestampUtc(lead.source.publishedAt)}</span>
            {isStoryOlderThan24h(lead.source.publishedAt, editionGeneratedAt) && (
              <>
                <span aria-hidden="true">·</span>
                <span className="font-semibold text-[#7C4D0C] dark:text-[#FDE68A]">
                  Older story (24–48h fallback)
                </span>
              </>
            )}
            <span aria-hidden="true">·</span>
            <span>{lead.readingTimeMinutes} min read</span>
          </div>

          <h3 className="mt-3 max-w-4xl font-serif text-2xl sm:text-[2.35rem] font-semibold leading-[1.13] tracking-[-0.02em] text-[#141413] dark:text-[#F5F3EE] text-balance">
            {lead.headline}
          </h3>

          {hasDistinctOriginalHeadline(lead) && (
            <p className="mt-2.5 text-xs text-[#63615B] dark:text-[#9E9C94] max-w-3xl leading-relaxed">
              Original RSS headline:{' '}
              <span className="font-serif italic text-[#45443F] dark:text-[#C5C3BC]">
                “{lead.originalHeadline}”
              </span>
            </p>
          )}

          <div className="mt-7 pt-6 border-t border-[#ECEAE2] dark:border-[#22262D] grid grid-cols-1 lg:grid-cols-12 gap-8 lg:gap-10 items-start">
            <div className="lg:col-span-7 flex flex-col justify-between h-full">
              <div className="max-w-prose">
                <p className="text-[11px] font-semibold uppercase tracking-[0.08em] text-[#52514C] dark:text-[#AEACA4]">
                  What the source reported
                </p>
                <p className="mt-1 text-xs text-[#6E6C65] dark:text-[#9A9890]">
                  Reported by {lead.source.publication} ·{' '}
                  {formatPublicationTimestampUtc(lead.source.publishedAt)}
                </p>
                <p className="mt-3.5 text-base sm:text-[17px] leading-[1.74] text-[#22211E] dark:text-[#DDDAD3]">
                  {lead.summary}
                </p>
              </div>

              <div className="mt-7 pt-4 border-t border-[#ECEAE2] dark:border-[#20242A] flex flex-wrap items-center justify-between gap-3 text-xs no-print">
                {renderSourceControl(lead, onInspectSource)}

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

            <aside
              aria-label="AI-generated analysis"
              className="lg:col-span-5 bg-[#F3F2EC] dark:bg-[#171A1F] border border-[#E2E0D8] dark:border-[#2A2E35] p-5 sm:p-6 space-y-5"
            >
              <div className="pb-3 border-b border-[#E2E0D8] dark:border-[#2A2E35]">
                <p className="text-[11px] font-semibold uppercase tracking-[0.08em] text-[#1B365D] dark:text-[#8EB2E6]">
                  AI-generated analysis
                </p>
                <p className="mt-1 text-xs text-[#63615B] dark:text-[#9E9C94]">
                  Interpretive context—not reported by {lead.source.publication}.
                </p>
              </div>

              <div>
                <p className="text-xs font-semibold text-[#141413] dark:text-[#F1EFEA] tracking-[0.02em]">
                  Why does it matter?
                </p>
                <p className="mt-1.5 text-sm leading-[1.68] text-[#3E3D39] dark:text-[#CCCAC2]">
                  {lead.whyItMatters}
                </p>
              </div>

              {lead.whatCanWeLearn && (
                <div className="pt-4 border-t border-[#E2E0D8] dark:border-[#2A2E35]">
                  <p className="text-xs font-semibold text-[#141413] dark:text-[#F1EFEA] tracking-[0.02em]">
                    What can we learn from it?
                  </p>
                  <p className="mt-1.5 text-sm leading-[1.68] text-[#3E3D39] dark:text-[#CCCAC2]">
                    {lead.whatCanWeLearn}
                  </p>
                </div>
              )}
            </aside>
          </div>
        </article>
      ) : lead ? (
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

                <div className="mt-6 pt-4 border-t border-[#E2E0D8] dark:border-[#262A30] space-y-4">
                  <div>
                    <p className="text-xs font-semibold text-[#1B365D] dark:text-[#8EB2E6] tracking-[0.03em]">
                      Why it matters
                    </p>
                    <p className="mt-1.5 text-sm leading-[1.68] text-[#45443F] dark:text-[#C5C3BC]">
                      {lead.whyItMatters}
                    </p>
                  </div>
                </div>
              </div>

              <div className="mt-6 pt-4 border-t border-[#ECEAE2] dark:border-[#20242A] flex flex-wrap items-center justify-between gap-3 text-xs no-print">
                {renderSourceControl(lead, onInspectSource)}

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
      ) : null}

      {/* Tier 2: Secondary Stories (2-column hairline-divided grid) */}
      <div className="pt-8 grid grid-cols-1 md:grid-cols-2 gap-10 md:gap-0 md:divide-x divide-[#E2E0D8] dark:divide-[#262A30]">
        {secondary.map((story, idx) => (
          <article
            key={story.id}
            className={`flex flex-col h-full ${
              idx === 0
                ? 'md:pr-10'
                : 'md:pl-10 pt-8 md:pt-0 border-t md:border-t-0 border-[#E2E0D8] dark:border-[#262A30]'
            }`}
          >
            {isGenerated ? (
              <>
                <div className="flex flex-wrap items-center gap-x-2 gap-y-1 text-xs text-[#52514C] dark:text-[#AEACA4] tabular-nums">
                  <span className="font-mono text-[11px] font-medium text-[#73716A] dark:text-[#8E8C84]">
                    {String(idx + 2).padStart(2, '0')}
                  </span>
                  <span className="font-semibold text-[#1B365D] dark:text-[#8EB2E6]">
                    {story.category}
                  </span>
                  <span aria-hidden="true">·</span>
                  <span className="font-medium text-[#141413] dark:text-[#EAE8E3]">
                    {story.source.publication}
                  </span>
                  <span aria-hidden="true">·</span>
                  <span>Published {formatPublicationTimestampUtc(story.source.publishedAt)}</span>
                  {isStoryOlderThan24h(story.source.publishedAt, editionGeneratedAt) && (
                    <>
                      <span aria-hidden="true">·</span>
                      <span className="font-semibold text-[#7C4D0C] dark:text-[#FDE68A]">
                        Older story (24–48h fallback)
                      </span>
                    </>
                  )}
                  <span aria-hidden="true">·</span>
                  <span>{story.readingTimeMinutes} min read</span>
                </div>

                <h3 className="mt-3 font-serif text-xl sm:text-[1.6rem] font-semibold leading-[1.2] tracking-[-0.012em] text-[#141413] dark:text-[#F5F3EE] text-balance">
                  {story.headline}
                </h3>

                {hasDistinctOriginalHeadline(story) && (
                  <p className="mt-2 text-xs text-[#63615B] dark:text-[#9E9C94] leading-relaxed">
                    Original RSS headline:{' '}
                    <span className="font-serif italic text-[#45443F] dark:text-[#C5C3BC]">
                      “{story.originalHeadline}”
                    </span>
                  </p>
                )}

                <div className="mt-5 pt-4 border-t border-[#ECEAE2] dark:border-[#22262D]">
                  <p className="text-[11px] font-semibold uppercase tracking-[0.08em] text-[#52514C] dark:text-[#AEACA4]">
                    What the source reported
                  </p>
                  <p className="mt-2 text-[15px] leading-[1.7] text-[#22211E] dark:text-[#DDDAD3]">
                    {story.summary}
                  </p>
                </div>

                <div className="mt-5 flex-1 bg-[#F3F2EC] dark:bg-[#171A1F] border border-[#E2E0D8] dark:border-[#2A2E35] p-4 sm:p-5 space-y-4">
                  <p className="text-[11px] font-semibold uppercase tracking-[0.08em] text-[#1B365D] dark:text-[#8EB2E6]">
                    AI-generated analysis
                  </p>

                  <div>
                    <p className="text-xs font-semibold text-[#141413] dark:text-[#F1EFEA]">
                      Why does it matter?
                    </p>
                    <p className="mt-1 text-sm leading-[1.66] text-[#3E3D39] dark:text-[#CCCAC2]">
                      {story.whyItMatters}
                    </p>
                  </div>

                  {story.whatCanWeLearn && (
                    <div className="pt-3 border-t border-[#E2E0D8] dark:border-[#2A2E35]">
                      <p className="text-xs font-semibold text-[#141413] dark:text-[#F1EFEA]">
                        What can we learn from it?
                      </p>
                      <p className="mt-1 text-sm leading-[1.66] text-[#3E3D39] dark:text-[#CCCAC2]">
                        {story.whatCanWeLearn}
                      </p>
                    </div>
                  )}
                </div>
              </>
            ) : (
              <>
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

                <div className="mt-5 pt-4 border-t border-[#E2E0D8] dark:border-[#262A30] flex-1 space-y-4">
                  <div>
                    <p className="text-xs font-semibold text-[#1B365D] dark:text-[#8EB2E6] tracking-[0.03em]">
                      Why it matters
                    </p>
                    <p className="mt-1.5 text-sm leading-[1.66] text-[#45443F] dark:text-[#C5C3BC]">
                      {story.whyItMatters}
                    </p>
                  </div>
                </div>
              </>
            )}

            <div className="mt-6 pt-3.5 border-t border-[#ECEAE2] dark:border-[#20242A] flex flex-wrap items-center justify-between gap-3 text-xs no-print">
              {renderSourceControl(story, onInspectSource)}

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
