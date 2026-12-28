import { useEffect, useRef } from 'react';
import { X } from 'lucide-react';
import type { NewsStory } from '../types/edition';

interface SourceModalProps {
  story: NewsStory | null;
  onClose: () => void;
}

export function SourceModal({ story, onClose }: SourceModalProps) {
  const closeButtonRef = useRef<HTMLButtonElement>(null);

  useEffect(() => {
    if (!story) return;
    const previouslyFocused =
      document.activeElement instanceof HTMLElement ? document.activeElement : null;
    const previousOverflow = document.body.style.overflow;
    document.body.style.overflow = 'hidden';
    closeButtonRef.current?.focus();

    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') {
        onClose();
      }
    };

    document.addEventListener('keydown', handleKeyDown);
    return () => {
      document.removeEventListener('keydown', handleKeyDown);
      document.body.style.overflow = previousOverflow;
      previouslyFocused?.focus();
    };
  }, [story, onClose]);

  if (!story) return null;

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-labelledby="source-modal-title"
      className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-black/50 backdrop-blur-[2px]"
      onClick={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
    >
      <div className="w-full max-w-lg bg-[#FAFAF7] dark:bg-[#171A1F] border border-[#D4D1C7] dark:border-[#2E333C] p-6 sm:p-8 shadow-xl">
        <div className="flex items-start justify-between gap-4 pb-4 border-b border-[#E2E0D8] dark:border-[#262A30]">
          <div>
            <p className="text-xs font-semibold tracking-[0.06em] text-[#1B365D] dark:text-[#8EB2E6]">
              Source Placeholder
            </p>
            <h2
              id="source-modal-title"
              className="mt-1 font-serif text-xl font-semibold text-[#141413] dark:text-[#F5F3EE]"
            >
              {story.source.publication}
            </h2>
          </div>

          <button
            ref={closeButtonRef}
            type="button"
            onClick={onClose}
            aria-label="Close source details"
            className="p-1.5 text-[#52514C] dark:text-[#B4B2AA] hover:text-[#141413] dark:hover:text-[#F5F3EE] transition-colors cursor-pointer"
          >
            <X className="w-5 h-5" aria-hidden="true" />
          </button>
        </div>

        <dl className="mt-5 space-y-4 text-sm">
          <div>
            <dt className="text-xs font-medium text-[#63615B] dark:text-[#9E9C94]">
              Story headline
            </dt>
            <dd className="mt-1 font-serif text-base text-[#141413] dark:text-[#EAE8E3]">
              {story.headline}
            </dd>
          </div>

          <div className="flex flex-wrap gap-x-8 gap-y-2 pt-3 border-t border-[#ECEAE2] dark:border-[#242830]">
            <div>
              <dt className="text-xs font-medium text-[#63615B] dark:text-[#9E9C94]">
                Placeholder reference
              </dt>
              <dd className="mt-0.5 font-mono text-xs text-[#141413] dark:text-[#EAE8E3] tabular-nums">
                {story.source.referenceCode}
              </dd>
            </div>
            <div>
              <dt className="text-xs font-medium text-[#63615B] dark:text-[#9E9C94]">
                External link
              </dt>
              <dd className="mt-0.5 text-xs text-[#52514C] dark:text-[#B4B2AA]">
                Not connected in sample preview
              </dd>
            </div>
          </div>

          <div className="pt-3 border-t border-[#ECEAE2] dark:border-[#242830]">
            <dt className="text-xs font-medium text-[#63615B] dark:text-[#9E9C94]">
              Editorial note
            </dt>
            <dd className="mt-1 leading-relaxed text-[#2F2E2B] dark:text-[#D0CEC7]">
              {story.source.note}
            </dd>
          </div>
        </dl>

        <div className="mt-7 flex justify-end">
          <button
            type="button"
            onClick={onClose}
            className="px-4 py-2 text-xs font-medium text-[#FAFAF7] dark:text-[#111214] bg-[#141413] dark:bg-[#EAE8E3] rounded-sm hover:opacity-90 transition-opacity cursor-pointer"
          >
            Close note
          </button>
        </div>
      </div>
    </div>
  );
}
