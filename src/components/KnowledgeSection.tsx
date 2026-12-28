import { useEffect, useState } from 'react';
import { Volume2 } from 'lucide-react';
import type { DidYouKnowFact, EditionType, LearningTopic, WordOfTheDay } from '../types/edition';
import { EditorialImage } from './EditorialImage';

interface KnowledgeSectionProps {
  editionType?: EditionType;
  learningTopic: LearningTopic;
  wordOfTheDay: WordOfTheDay;
  didYouKnow: DidYouKnowFact;
}

export function KnowledgeSection({
  editionType = 'sample',
  learningTopic,
  wordOfTheDay,
  didYouKnow,
}: KnowledgeSectionProps) {
  const isGenerated = editionType === 'generated';
  const [speechState, setSpeechState] = useState<'idle' | 'speaking' | 'unsupported'>('idle');

  useEffect(() => {
    setSpeechState('idle');
    return () => {
      if (typeof window !== 'undefined' && 'speechSynthesis' in window) {
        window.speechSynthesis.cancel();
      }
    };
  }, [wordOfTheDay.word]);

  const handlePronounce = () => {
    if (typeof window === 'undefined' || !('speechSynthesis' in window)) {
      setSpeechState('unsupported');
      return;
    }

    try {
      if (speechState === 'speaking') {
        window.speechSynthesis.cancel();
        setSpeechState('idle');
        return;
      }

      window.speechSynthesis.cancel();
      const utterance = new SpeechSynthesisUtterance(wordOfTheDay.word);
      utterance.rate = 0.85;
      utterance.onstart = () => setSpeechState('speaking');
      utterance.onend = () => setSpeechState('idle');
      utterance.onerror = () => setSpeechState('unsupported');
      window.speechSynthesis.speak(utterance);
    } catch {
      setSpeechState('unsupported');
    }
  };

  return (
    <section
      id="learn"
      aria-labelledby="learn-heading"
      className="py-12 sm:py-16 border-b border-[#E2E0D8] dark:border-[#262A30] scroll-mt-16"
    >
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-12 lg:gap-0">
        {/* Main Column (7 cols): Learn Something New */}
        <article className="lg:col-span-7 lg:pr-12 lg:border-r border-[#E2E0D8] dark:border-[#262A30]">
          <div className="flex flex-wrap items-center gap-2 text-xs text-[#52514C] dark:text-[#AEACA4] tabular-nums">
            <span className="font-semibold tracking-[0.06em] text-[#1B365D] dark:text-[#8EB2E6]">
              02. Learn Something New
            </span>
            <span aria-hidden="true">·</span>
            <span>{learningTopic.category}</span>
            <span aria-hidden="true">·</span>
            <span>{learningTopic.readingTimeMinutes} min read</span>
            {isGenerated && (
              <>
                <span aria-hidden="true">·</span>
                <span>Educational explanation (AI-written)</span>
              </>
            )}
          </div>

          <h2
            id="learn-heading"
            className="mt-2 font-serif text-3xl sm:text-[2.25rem] font-semibold leading-[1.15] tracking-[-0.015em] text-[#141413] dark:text-[#F5F3EE]"
          >
            {learningTopic.title}
          </h2>

          <p className="mt-3 font-serif italic text-base sm:text-lg text-[#52514C] dark:text-[#B4B2AA] leading-relaxed">
            {learningTopic.subtitle}
          </p>

          {learningTopic.imageUrl && (
            <figure className="mt-6">
              <EditorialImage
                src={learningTopic.imageUrl}
                alt={learningTopic.imageAlt ?? learningTopic.title}
                aspectClassName="aspect-[16/9]"
              />
              {learningTopic.figureCaption && (
                <figcaption className="mt-2 text-xs font-serif italic text-[#63615B] dark:text-[#9E9C94]">
                  {learningTopic.figureCaption}
                </figcaption>
              )}
            </figure>
          )}

          <div className="mt-7 space-y-6 max-w-prose">
            <div>
              <h3 className="font-sans text-xs font-semibold tracking-[0.06em] text-[#52514C] dark:text-[#AEACA4] mb-2">
                Simple explanation
              </h3>
              <p className="editorial-dropcap text-[15.5px] leading-[1.78] text-[#22211E] dark:text-[#DBD9D2]">
                {learningTopic.explanation}
              </p>
            </div>

            <div className="pt-5 border-t border-[#ECEAE2] dark:border-[#20242A]">
              <h3 className="font-sans text-xs font-semibold tracking-[0.06em] text-[#52514C] dark:text-[#AEACA4] mb-2">
                Real-world example
              </h3>
              <p className="text-[15.5px] leading-[1.75] text-[#2F2E2B] dark:text-[#D5D3CC]">
                {learningTopic.realWorldExample}
              </p>
            </div>

            <div className="p-5 sm:p-6 bg-[#F3F2EC] dark:bg-[#171A1F] border border-[#E2E0D8] dark:border-[#2A2E35]">
              <h3 className="font-sans text-xs font-semibold tracking-[0.06em] text-[#1B365D] dark:text-[#8EB2E6] mb-2">
                Key takeaway
              </h3>
              <p className="font-serif text-lg leading-[1.55] text-[#141413] dark:text-[#F5F3EE]">
                {learningTopic.keyTakeaway}
              </p>
            </div>
          </div>
        </article>

        {/* Margin Column (5 cols): Word of the Day + Did You Know */}
        <div className="lg:col-span-5 lg:pl-12 flex flex-col gap-10">
          {/* 03. Word of the Day */}
          <article
            id="word"
            aria-labelledby="word-heading"
            className="pb-10 border-b border-[#E2E0D8] dark:border-[#262A30]"
          >
            <p className="text-xs font-semibold tracking-[0.06em] text-[#1B365D] dark:text-[#8EB2E6]">
              03. Word of the Day
              {isGenerated && (
                <span className="font-normal text-[#63615B] dark:text-[#9E9C94]">
                  {' '}
                  · AI-written
                </span>
              )}
            </p>

            <div className="mt-4 flex flex-wrap items-baseline justify-between gap-3">
              <h2
                id="word-heading"
                className="font-serif text-3xl sm:text-4xl font-semibold text-[#141413] dark:text-[#F5F3EE] break-words"
              >
                {wordOfTheDay.word}
              </h2>
              <button
                type="button"
                onClick={handlePronounce}
                aria-pressed={speechState === 'speaking'}
                aria-label={
                  speechState === 'speaking'
                    ? `Stop pronouncing ${wordOfTheDay.word}`
                    : `Pronounce ${wordOfTheDay.word}`
                }
                className="inline-flex items-center gap-1.5 text-xs font-medium text-[#1B365D] dark:text-[#8EB2E6] border border-[#D4D1C7] dark:border-[#323741] px-2.5 py-1.5 rounded-sm hover:bg-[#F0EEE8] dark:hover:bg-[#1C2026] transition-colors cursor-pointer whitespace-nowrap shrink-0 no-print"
              >
                <Volume2 className="w-3.5 h-3.5" aria-hidden="true" />
                <span>{speechState === 'speaking' ? 'Stop' : 'Listen'}</span>
              </button>
            </div>

            <div className="mt-2 flex flex-wrap items-center gap-2 text-sm text-[#52514C] dark:text-[#AEACA4]">
              <span className="font-mono text-xs sm:text-[13px] text-[#3E3D39] dark:text-[#C5C3BC]">
                {wordOfTheDay.pronunciation}
              </span>
              <span aria-hidden="true">·</span>
              <span className="italic font-serif">{wordOfTheDay.partOfSpeech}</span>
            </div>

            {speechState === 'unsupported' && (
              <p className="mt-2 text-xs text-[#6E6C65] dark:text-[#9E9C94]">
                Audio pronunciation is unavailable in this browser. Use the phonetic guide above.
              </p>
            )}

            <p className="mt-5 text-[15px] leading-[1.7] text-[#1F1E1C] dark:text-[#DDDAD3]">
              {wordOfTheDay.meaning}
            </p>

            <blockquote className="mt-5 py-4 border-y border-[#ECEAE2] dark:border-[#22262D]">
              <p className="font-serif italic text-[15.5px] leading-[1.65] text-[#2F2E2B] dark:text-[#CFCDC5]">
                “{wordOfTheDay.exampleSentence}”
              </p>
            </blockquote>

            <p className="mt-3 text-xs text-[#63615B] dark:text-[#9E9C94]">
              {wordOfTheDay.etymology}
            </p>
          </article>

          {/* 04. Did You Know? */}
          <article id="fact" aria-labelledby="fact-heading">
            <p className="text-xs font-semibold tracking-[0.06em] text-[#1B365D] dark:text-[#8EB2E6]">
              04. Did You Know?
              {isGenerated && (
                <span className="font-normal text-[#63615B] dark:text-[#9E9C94]">
                  {' '}
                  · AI-written
                </span>
              )}
            </p>

            <h2
              id="fact-heading"
              className="mt-2 font-serif text-2xl font-semibold leading-[1.25] text-[#141413] dark:text-[#F5F3EE]"
            >
              {didYouKnow.title}
            </h2>

            <p className="mt-4 font-serif text-[17px] leading-[1.6] text-[#1F1E1C] dark:text-[#E5E3DC]">
              {didYouKnow.fact}
            </p>

            <p className="mt-3 text-[15px] leading-[1.72] text-[#45443F] dark:text-[#C2C0B8]">
              {didYouKnow.explanation}
            </p>
          </article>
        </div>
      </div>
    </section>
  );
}
