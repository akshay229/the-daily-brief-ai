import { useEffect, useState } from 'react';
import { CheckCircle2, RotateCcw, XCircle } from 'lucide-react';
import type { QuizQuestion, SavedQuizResult } from '../types/edition';
import { calculateQuizScore } from '../utils/editions';

interface QuizSectionProps {
  editionId: string;
  questions: QuizQuestion[];
  savedResult?: SavedQuizResult;
  onSaveResult: (result: SavedQuizResult) => void;
}

export function QuizSection({
  editionId,
  questions,
  savedResult,
  onSaveResult,
}: QuizSectionProps) {
  const [selected, setSelected] = useState<Record<string, number>>(
    savedResult?.selectedAnswers ?? {}
  );
  const [submitted, setSubmitted] = useState<boolean>(Boolean(savedResult));
  const [validationError, setValidationError] = useState<string>('');

  useEffect(() => {
    setSelected(savedResult?.selectedAnswers ?? {});
    setSubmitted(Boolean(savedResult));
    setValidationError('');
  }, [editionId, savedResult]);

  const { score, answeredCount, allAnswered } = calculateQuizScore(questions, selected);

  const handleSelect = (questionId: string, optionIndex: number) => {
    if (submitted) return;
    setValidationError('');
    setSelected((prev) => ({ ...prev, [questionId]: optionIndex }));
  };

  const handleSubmit = () => {
    if (!allAnswered) {
      setValidationError(
        `Please answer all ${questions.length} questions before checking your score.`
      );
      return;
    }
    setSubmitted(true);
    setValidationError('');
    onSaveResult({
      editionId,
      score,
      total: questions.length,
      selectedAnswers: selected,
      completedAt: new Date().toISOString(),
    });
  };

  const handleRetake = () => {
    setSelected({});
    setSubmitted(false);
    setValidationError('');
  };

  const scoreVerdict =
    score === questions.length
      ? 'Full marks — sharp reading today.'
      : score >= 2
      ? 'Solid recall. Review the explanation below for the one you missed.'
      : 'Good warm-up. Read through the explanations below to lock in the ideas.';

  return (
    <section
      id="quiz"
      aria-labelledby="quiz-heading"
      className="py-12 sm:py-16 border-b border-[#E2E0D8] dark:border-[#262A30] scroll-mt-16"
    >
      <div className="max-w-3xl">
        <div className="flex flex-wrap items-baseline justify-between gap-2 pb-6 border-b border-[#E2E0D8] dark:border-[#262A30]">
          <div>
            <p className="text-xs font-semibold tracking-[0.06em] text-[#1B365D] dark:text-[#8EB2E6]">
              05. Test Yourself
            </p>
            <h2
              id="quiz-heading"
              className="mt-1 font-serif text-2xl sm:text-3xl font-semibold text-[#141413] dark:text-[#F5F3EE]"
            >
              Three-Question Recall Quiz
            </h2>
          </div>
          <p className="text-xs text-[#52514C] dark:text-[#AEACA4] tabular-nums">
            {submitted
              ? `Score: ${score} / ${questions.length}`
              : `${answeredCount} of ${questions.length} answered`}
          </p>
        </div>

        <p className="mt-5 text-[15px] leading-relaxed text-[#45443F] dark:text-[#C5C3BC]">
          Pause for a moment to retrieve what you just read. Active recall strengthens memory far
          more effectively than passive skimming.
        </p>

        {/* Score summary banner after submission */}
        {submitted && (
          <div
            role="status"
            aria-live="polite"
            className="mt-6 p-5 bg-[#F3F2EC] dark:bg-[#171A1F] border border-[#D4D1C7] dark:border-[#2E333C] flex flex-col sm:flex-row sm:items-center justify-between gap-4"
          >
            <div>
              <p className="font-serif text-2xl font-semibold text-[#141413] dark:text-[#F5F3EE] tabular-nums">
                {score} / {questions.length} correct
              </p>
              <p className="mt-1 text-sm text-[#45443F] dark:text-[#C5C3BC]">{scoreVerdict}</p>
            </div>

            <button
              type="button"
              onClick={handleRetake}
              className="inline-flex items-center justify-center gap-2 px-4 py-2 text-xs font-medium text-[#141413] dark:text-[#EAE8E3] border border-[#C8C5BA] dark:border-[#363B45] rounded-sm hover:bg-[#EAE8E0] dark:hover:bg-[#22262E] transition-colors cursor-pointer whitespace-nowrap shrink-0 no-print"
            >
              <RotateCcw className="w-3.5 h-3.5" aria-hidden="true" />
              <span>Retake quiz</span>
            </button>
          </div>
        )}

        {/* Questions */}
        <ol className="mt-8 space-y-9">
          {questions.map((question, qIndex) => {
            const chosenIndex = selected[question.id];
            const isCorrect = chosenIndex === question.correctIndex;

            return (
              <li
                key={question.id}
                className="pb-9 border-b border-[#ECEAE2] dark:border-[#20242A] last:border-b-0 last:pb-0"
              >
                <div className="flex flex-wrap items-center gap-2 text-xs text-[#63615B] dark:text-[#9E9C94] tabular-nums">
                  <span className="font-semibold text-[#1B365D] dark:text-[#8EB2E6]">
                    Question {qIndex + 1}
                  </span>
                  <span aria-hidden="true">·</span>
                  <span>{question.sourceSection}</span>
                </div>

                <h3 className="mt-2 font-serif text-lg sm:text-xl font-medium leading-[1.35] text-[#141413] dark:text-[#F5F3EE]">
                  {question.prompt}
                </h3>

                <div
                  role="radiogroup"
                  aria-label={`Options for question ${qIndex + 1}`}
                  className="mt-4 space-y-2.5"
                >
                  {question.options.map((option, oIndex) => {
                    const isSelected = chosenIndex === oIndex;
                    const isRightOption = question.correctIndex === oIndex;

                    let stateClass =
                      'border-[#DDDAD0] dark:border-[#2C313A] bg-[#FFFFFF] dark:bg-[#16191D] text-[#1F1E1C] dark:text-[#DCDAD3] hover:border-[#1B365D] dark:hover:border-[#8EB2E6]';

                    if (submitted) {
                      if (isRightOption) {
                        stateClass =
                          'border-[#14532D] dark:border-[#4ADE80]/70 bg-[#ECF5EE] dark:bg-[#132219] text-[#14532D] dark:text-[#BBF7D0]';
                      } else if (isSelected && !isRightOption) {
                        stateClass =
                          'border-[#991B1B] dark:border-[#F87171]/70 bg-[#FDF2F2] dark:bg-[#271516] text-[#7F1D1D] dark:text-[#FECACA]';
                      } else {
                        stateClass =
                          'border-[#E7E5DC] dark:border-[#22262D] bg-transparent text-[#6E6C65] dark:text-[#8D8B83]';
                      }
                    } else if (isSelected) {
                      stateClass =
                        'border-[#1B365D] dark:border-[#8EB2E6] bg-[#EEF2F7] dark:bg-[#1A2433] text-[#141413] dark:text-[#F5F3EE]';
                    }

                    return (
                      <button
                        key={oIndex}
                        type="button"
                        role="radio"
                        aria-checked={isSelected}
                        disabled={submitted}
                        onClick={() => handleSelect(question.id, oIndex)}
                        className={`w-full text-left px-4 py-3 border transition-colors flex items-start justify-between gap-3 min-h-[46px] ${
                          submitted ? 'cursor-default' : 'cursor-pointer'
                        } ${stateClass}`}
                      >
                        <span className="flex items-start gap-3 text-sm sm:text-[15px] leading-snug">
                          <span className="font-mono text-xs pt-0.5 tabular-nums opacity-75 shrink-0">
                            {String.fromCharCode(65 + oIndex)}.
                          </span>
                          <span>{option}</span>
                        </span>

                        {submitted && isRightOption && (
                          <span className="inline-flex items-center gap-1 text-xs font-semibold shrink-0">
                            <CheckCircle2 className="w-4 h-4" aria-hidden="true" />
                            <span>Correct</span>
                          </span>
                        )}

                        {submitted && isSelected && !isRightOption && (
                          <span className="inline-flex items-center gap-1 text-xs font-semibold shrink-0">
                            <XCircle className="w-4 h-4" aria-hidden="true" />
                            <span>Your pick</span>
                          </span>
                        )}
                      </button>
                    );
                  })}
                </div>

                {submitted && (
                  <div className="mt-4 pt-3 border-t border-[#ECEAE2] dark:border-[#242830] text-sm leading-relaxed text-[#3B3A36] dark:text-[#CAC8C0]">
                    <span className="font-semibold text-[#141413] dark:text-[#F5F3EE]">
                      {isCorrect ? 'Correct answer note: ' : 'Explanation: '}
                    </span>
                    {question.explanation}
                  </div>
                )}
              </li>
            );
          })}
        </ol>

        {validationError && (
          <p
            role="alert"
            className="mt-6 text-sm font-medium text-[#991B1B] dark:text-[#FCA5A5]"
          >
            {validationError}
          </p>
        )}

        {!submitted && (
          <div className="mt-8 flex flex-wrap items-center gap-4 no-print">
            <button
              type="button"
              onClick={handleSubmit}
              className="px-6 py-2.5 text-sm font-medium text-[#FAFAF7] dark:text-[#111214] bg-[#1B365D] dark:bg-[#8EB2E6] rounded-sm hover:opacity-90 transition-opacity cursor-pointer min-h-[44px]"
            >
              Check answers
            </button>
            <span className="text-xs text-[#63615B] dark:text-[#9E9C94]">
              Results are saved locally in this browser.
            </span>
          </div>
        )}
      </div>
    </section>
  );
}
