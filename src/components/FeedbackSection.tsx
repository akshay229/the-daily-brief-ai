import { useState, type FormEvent } from 'react';
import { CheckCircle2, Trash2 } from 'lucide-react';
import {
  FEEDBACK_MORE_LESS_OPTIONS,
  FEEDBACK_NEW_TOPICS_OPTIONS,
} from '../data/editions';
import type { FeedbackEntry } from '../types/edition';
import { formatSavedTimestamp } from '../utils/editions';

interface FeedbackSectionProps {
  editionId: string;
  editionDateLabel: string;
  savedEntries: FeedbackEntry[];
  onSubmitFeedback: (entry: FeedbackEntry) => { ok: boolean; error?: string };
  onClearFeedback: () => void;
}

export function FeedbackSection({
  editionId,
  editionDateLabel,
  savedEntries,
  onSubmitFeedback,
  onClearFeedback,
}: FeedbackSectionProps) {
  const [moreOf, setMoreOf] = useState<string[]>([]);
  const [lessOf, setLessOf] = useState<string[]>([]);
  const [newTopics, setNewTopics] = useState<string[]>([]);
  const [customNote, setCustomNote] = useState('');
  const [errorMessage, setErrorMessage] = useState('');
  const [successMessage, setSuccessMessage] = useState('');
  const [showSaved, setShowSaved] = useState(false);

  const toggleSelection = (
    list: string[],
    setList: (next: string[]) => void,
    value: string
  ) => {
    setErrorMessage('');
    setSuccessMessage('');
    if (list.includes(value)) {
      setList(list.filter((item) => item !== value));
    } else {
      setList([...list, value]);
    }
  };

  const handleSubmit = (event: FormEvent) => {
    event.preventDefault();
    setErrorMessage('');
    setSuccessMessage('');

    const hasSelection =
      moreOf.length > 0 ||
      lessOf.length > 0 ||
      newTopics.length > 0 ||
      customNote.trim().length > 0;

    if (!hasSelection) {
      setErrorMessage(
        'Please select at least one category or add a short topic note before submitting.'
      );
      return;
    }

    const entry: FeedbackEntry = {
      id: `fb-${Date.now()}`,
      editionId,
      editionDateLabel,
      submittedAt: new Date().toISOString(),
      moreOf,
      lessOf,
      newTopics,
      customNote: customNote.trim(),
    };

    const result = onSubmitFeedback(entry);
    if (!result.ok) {
      setErrorMessage(result.error ?? 'Could not store feedback locally.');
      return;
    }

    setMoreOf([]);
    setLessOf([]);
    setNewTopics([]);
    setCustomNote('');
    setSuccessMessage(
      'Feedback saved locally in your browser. Because this is a preview version, saved responses are stored for testing only and do not yet influence future editions.'
    );
  };

  return (
    <section
      id="feedback"
      aria-labelledby="feedback-heading"
      className="py-12 sm:py-16 scroll-mt-16 no-print"
    >
      <div className="max-w-3xl">
        <div className="flex flex-wrap items-baseline justify-between gap-2 pb-6 border-b border-[#E2E0D8] dark:border-[#262A30]">
          <div>
            <p className="text-xs font-semibold tracking-[0.06em] text-[#1B365D] dark:text-[#8EB2E6]">
              06. Daily Feedback
            </p>
            <h2
              id="feedback-heading"
              className="mt-1 font-serif text-2xl sm:text-3xl font-semibold text-[#141413] dark:text-[#F5F3EE]"
            >
              Reader Notes for This Edition
            </h2>
          </div>

          {savedEntries.length > 0 && (
            <button
              type="button"
              onClick={() => setShowSaved((prev) => !prev)}
              className="text-xs font-medium text-[#1B365D] dark:text-[#8EB2E6] hover:underline underline-offset-4 cursor-pointer tabular-nums"
            >
              {showSaved
                ? 'Hide saved responses'
                : `View saved (${savedEntries.length})`}
            </button>
          )}
        </div>

        <p className="mt-4 text-sm leading-relaxed text-[#52514C] dark:text-[#AEACA4]">
          Share what resonated in this sample edition. For this initial version, responses are
          saved locally in your browser and do not affect future editions yet.
        </p>

        <form onSubmit={handleSubmit} className="mt-8 space-y-8" noValidate>
          {/* Question 1 */}
          <fieldset>
            <legend className="font-serif text-lg font-medium text-[#141413] dark:text-[#F5F3EE]">
              What would you like to see more of?
            </legend>
            <div className="mt-3 flex flex-wrap gap-2">
              {FEEDBACK_MORE_LESS_OPTIONS.map((option) => {
                const active = moreOf.includes(option);
                return (
                  <button
                    key={`more-${option}`}
                    type="button"
                    aria-pressed={active}
                    onClick={() => toggleSelection(moreOf, setMoreOf, option)}
                    className={`px-3.5 py-2 text-xs sm:text-[13px] font-medium border rounded-sm transition-colors cursor-pointer min-h-[38px] ${
                      active
                        ? 'bg-[#1B365D] dark:bg-[#8EB2E6] text-[#FAFAF7] dark:text-[#111214] border-[#1B365D] dark:border-[#8EB2E6]'
                        : 'bg-transparent text-[#2F2E2B] dark:text-[#CFCBC2] border-[#D4D1C7] dark:border-[#323741] hover:border-[#1B365D] dark:hover:border-[#8EB2E6]'
                    }`}
                  >
                    {option}
                  </button>
                );
              })}
            </div>
          </fieldset>

          {/* Question 2 */}
          <fieldset>
            <legend className="font-serif text-lg font-medium text-[#141413] dark:text-[#F5F3EE]">
              What would you like to see less of?
            </legend>
            <div className="mt-3 flex flex-wrap gap-2">
              {FEEDBACK_MORE_LESS_OPTIONS.map((option) => {
                const active = lessOf.includes(option);
                return (
                  <button
                    key={`less-${option}`}
                    type="button"
                    aria-pressed={active}
                    onClick={() => toggleSelection(lessOf, setLessOf, option)}
                    className={`px-3.5 py-2 text-xs sm:text-[13px] font-medium border rounded-sm transition-colors cursor-pointer min-h-[38px] ${
                      active
                        ? 'bg-[#141413] dark:bg-[#EAE8E3] text-[#FAFAF7] dark:text-[#111214] border-[#141413] dark:border-[#EAE8E3]'
                        : 'bg-transparent text-[#2F2E2B] dark:text-[#CFCBC2] border-[#D4D1C7] dark:border-[#323741] hover:border-[#141413] dark:hover:border-[#EAE8E3]'
                    }`}
                  >
                    {option}
                  </button>
                );
              })}
            </div>
          </fieldset>

          {/* Question 3 */}
          <fieldset>
            <legend className="font-serif text-lg font-medium text-[#141413] dark:text-[#F5F3EE]">
              What new topics would you like to learn about?
            </legend>
            <div className="mt-3 flex flex-wrap gap-2">
              {FEEDBACK_NEW_TOPICS_OPTIONS.map((topic) => {
                const active = newTopics.includes(topic);
                return (
                  <button
                    key={`topic-${topic}`}
                    type="button"
                    aria-pressed={active}
                    onClick={() => toggleSelection(newTopics, setNewTopics, topic)}
                    className={`px-3.5 py-2 text-xs sm:text-[13px] font-medium border rounded-sm transition-colors cursor-pointer min-h-[38px] ${
                      active
                        ? 'bg-[#1B365D] dark:bg-[#8EB2E6] text-[#FAFAF7] dark:text-[#111214] border-[#1B365D] dark:border-[#8EB2E6]'
                        : 'bg-transparent text-[#2F2E2B] dark:text-[#CFCBC2] border-[#D4D1C7] dark:border-[#323741] hover:border-[#1B365D] dark:hover:border-[#8EB2E6]'
                    }`}
                  >
                    {topic}
                  </button>
                );
              })}
            </div>

            <div className="mt-4">
              <label
                htmlFor="feedback-note"
                className="block text-xs font-medium text-[#52514C] dark:text-[#AEACA4]"
              >
                Optional suggestion or topic note
              </label>
              <textarea
                id="feedback-note"
                rows={3}
                value={customNote}
                onChange={(e) => {
                  setCustomNote(e.target.value);
                  setErrorMessage('');
                  setSuccessMessage('');
                }}
                maxLength={500}
                placeholder="For example: explain how central banks adjust interest rates, or cover historic maps."
                className="mt-2 w-full px-3.5 py-2.5 text-sm bg-[#FFFFFF] dark:bg-[#16191D] text-[#141413] dark:text-[#F1EFEA] placeholder:text-[#8A8880] dark:placeholder:text-[#6F6D66] border border-[#D4D1C7] dark:border-[#323741] rounded-sm focus:border-[#1B365D] dark:focus:border-[#8EB2E6] focus:outline-none transition-colors resize-y"
              />
            </div>
          </fieldset>

          {errorMessage && (
            <p
              role="alert"
              className="text-sm font-medium text-[#991B1B] dark:text-[#FCA5A5]"
            >
              {errorMessage}
            </p>
          )}

          {successMessage && (
            <div
              role="status"
              aria-live="polite"
              className="p-4 bg-[#ECF5EE] dark:bg-[#132219] border border-[#B7D7BF] dark:border-[#2C593B] text-sm text-[#14532D] dark:text-[#BBF7D0] flex items-start gap-3"
            >
              <CheckCircle2 className="w-4 h-4 mt-0.5 shrink-0" aria-hidden="true" />
              <p className="leading-relaxed">{successMessage}</p>
            </div>
          )}

          <div className="flex flex-wrap items-center gap-4">
            <button
              type="submit"
              className="px-6 py-2.5 text-sm font-medium text-[#FAFAF7] dark:text-[#111214] bg-[#141413] dark:bg-[#EAE8E3] rounded-sm hover:opacity-90 transition-opacity cursor-pointer min-h-[44px]"
            >
              Save feedback locally
            </button>
            <span className="text-xs text-[#63615B] dark:text-[#9E9C94]">
              Stored only on this device. No external servers are used.
            </span>
          </div>
        </form>

        {/* Expandable list of locally saved feedback */}
        {showSaved && savedEntries.length > 0 && (
          <div className="mt-10 pt-6 border-t border-[#E2E0D8] dark:border-[#262A30]">
            <div className="flex items-center justify-between gap-4 mb-4">
              <h3 className="font-serif text-lg font-medium text-[#141413] dark:text-[#F5F3EE]">
                Saved local entries
              </h3>
              <button
                type="button"
                onClick={() => {
                  onClearFeedback();
                  setShowSaved(false);
                }}
                className="inline-flex items-center gap-1.5 text-xs font-medium text-[#7F1D1D] dark:text-[#FCA5A5] hover:underline underline-offset-4 cursor-pointer"
              >
                <Trash2 className="w-3.5 h-3.5" aria-hidden="true" />
                <span>Clear saved notes</span>
              </button>
            </div>

            <ul className="divide-y divide-[#ECEAE2] dark:divide-[#20242A]">
              {savedEntries.map((entry) => (
                <li key={entry.id} className="py-4 text-sm space-y-1.5">
                  <p className="text-xs text-[#63615B] dark:text-[#9E9C94] tabular-nums">
                    {entry.editionDateLabel} · Saved{' '}
                    {formatSavedTimestamp(entry.submittedAt)}
                  </p>
                  {entry.moreOf.length > 0 && (
                    <p className="text-[#2F2E2B] dark:text-[#D5D3CC]">
                      <span className="font-semibold">More of:</span> {entry.moreOf.join(', ')}
                    </p>
                  )}
                  {entry.lessOf.length > 0 && (
                    <p className="text-[#2F2E2B] dark:text-[#D5D3CC]">
                      <span className="font-semibold">Less of:</span> {entry.lessOf.join(', ')}
                    </p>
                  )}
                  {entry.newTopics.length > 0 && (
                    <p className="text-[#2F2E2B] dark:text-[#D5D3CC]">
                      <span className="font-semibold">New topics:</span>{' '}
                      {entry.newTopics.join(', ')}
                    </p>
                  )}
                  {entry.customNote && (
                    <p className="font-serif italic text-[#45443F] dark:text-[#C5C3BC] break-words">
                      “{entry.customNote}”
                    </p>
                  )}
                </li>
              ))}
            </ul>
          </div>
        )}
      </div>
    </section>
  );
}
