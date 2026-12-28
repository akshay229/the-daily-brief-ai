import { useEffect, useRef, useState } from 'react';
import { ArchiveView } from './components/ArchiveView';
import { BriefingSection } from './components/BriefingSection';
import { EditionSkeleton } from './components/EditionSkeleton';
import { ErrorBoundary } from './components/ErrorBoundary';
import { FeedbackSection } from './components/FeedbackSection';
import { Footer } from './components/Footer';
import { KnowledgeSection } from './components/KnowledgeSection';
import { Masthead } from './components/Masthead';
import { QuizSection } from './components/QuizSection';
import { SourceModal } from './components/SourceModal';
import { TopBar } from './components/TopBar';
import { SAMPLE_EDITIONS } from './data/editions';
import type {
  AppView,
  FeedbackEntry,
  NewsStory,
  SavedQuizResult,
  SavedStoryRef,
  ThemeMode,
} from './types/edition';
import {
  clearFeedbackEntries,
  loadFeedbackEntries,
  loadQuizResults,
  loadReadEditions,
  loadSavedStories,
  loadStoredTheme,
  resetAllLocalData,
  saveFeedbackEntry,
  saveQuizResult,
  saveTheme,
  toggleEditionRead,
  toggleSavedStory,
} from './utils/storage';

export default function App() {
  const [theme, setTheme] = useState<ThemeMode>(() => loadStoredTheme());
  const [activeView, setActiveView] = useState<AppView>('edition');
  const [activeEditionId, setActiveEditionId] = useState<string>(SAMPLE_EDITIONS[0].id);
  const [isLoadingEdition, setIsLoadingEdition] = useState(false);
  const [readingProgress, setReadingProgress] = useState(0);
  const [inspectingStory, setInspectingStory] = useState<NewsStory | null>(null);
  const [notice, setNotice] = useState<string>('');

  const [readEditionIds, setReadEditionIds] = useState<string[]>(() => loadReadEditions());
  const [savedStories, setSavedStories] = useState<SavedStoryRef[]>(() => loadSavedStories());
  const [quizResults, setQuizResults] = useState<Record<string, SavedQuizResult>>(() =>
    loadQuizResults()
  );
  const [feedbackEntries, setFeedbackEntries] = useState<FeedbackEntry[]>(
    () => loadFeedbackEntries().data
  );

  const loadTimerRef = useRef<number | null>(null);
  const noticeTimerRef = useRef<number | null>(null);
  const [pendingScrollSection, setPendingScrollSection] = useState<string | null>(null);

  const activeEdition =
    SAMPLE_EDITIONS.find((e) => e.id === activeEditionId) ?? SAMPLE_EDITIONS[0];

  // Sync Tailwind v4 `.dark` class on <html>
  useEffect(() => {
    const root = document.documentElement;
    if (theme === 'dark') {
      root.classList.add('dark');
    } else {
      root.classList.remove('dark');
    }
    saveTheme(theme);
  }, [theme]);

  // Track subtle reading progress bar
  useEffect(() => {
    if (activeView !== 'edition') {
      setReadingProgress(0);
      return;
    }

    const updateProgress = () => {
      const scrollable = document.documentElement.scrollHeight - window.innerHeight;
      if (scrollable <= 0) {
        setReadingProgress(0);
        return;
      }
      setReadingProgress(Math.min(1, Math.max(0, window.scrollY / scrollable)));
    };

    updateProgress();
    window.addEventListener('scroll', updateProgress, { passive: true });
    window.addEventListener('resize', updateProgress);
    return () => {
      window.removeEventListener('scroll', updateProgress);
      window.removeEventListener('resize', updateProgress);
    };
  }, [activeView, activeEditionId, isLoadingEdition]);

  // Clear transient timers on unmount
  useEffect(() => {
    return () => {
      if (loadTimerRef.current !== null) {
        window.clearTimeout(loadTimerRef.current);
      }
      if (noticeTimerRef.current !== null) {
        window.clearTimeout(noticeTimerRef.current);
      }
    };
  }, []);

  // Reliable section scrolling once the edition view finishes mounting/loading
  useEffect(() => {
    if (!pendingScrollSection || activeView !== 'edition' || isLoadingEdition) {
      return;
    }
    const el = document.getElementById(pendingScrollSection);
    if (el) {
      el.scrollIntoView({ behavior: 'smooth' });
      setPendingScrollSection(null);
    }
  }, [pendingScrollSection, activeView, isLoadingEdition, activeEditionId]);

  const showNotice = (message: string) => {
    if (noticeTimerRef.current !== null) {
      window.clearTimeout(noticeTimerRef.current);
    }
    setNotice(message);
    noticeTimerRef.current = window.setTimeout(() => {
      setNotice((current) => (current === message ? '' : current));
      noticeTimerRef.current = null;
    }, 3200);
  };

  const handleToggleTheme = () => {
    setTheme((prev) => (prev === 'dark' ? 'light' : 'dark'));
  };

  const switchEdition = (editionId: string) => {
    if (loadTimerRef.current !== null) {
      window.clearTimeout(loadTimerRef.current);
    }
    setPendingScrollSection(null);
    setActiveView('edition');
    window.scrollTo({ top: 0, behavior: 'smooth' });

    if (editionId === activeEditionId && activeView === 'edition') {
      return;
    }

    setIsLoadingEdition(true);
    loadTimerRef.current = window.setTimeout(() => {
      setActiveEditionId(editionId);
      setIsLoadingEdition(false);
    }, 220);
  };

  const handleNavigateSection = (sectionId: string) => {
    if (activeView !== 'edition' || isLoadingEdition) {
      setActiveView('edition');
      setPendingScrollSection(sectionId);
      return;
    }
    const el = document.getElementById(sectionId);
    el?.scrollIntoView({ behavior: 'smooth' });
  };

  const handleToggleReadEdition = () => {
    const currentlyRead = readEditionIds.includes(activeEdition.id);
    const next = toggleEditionRead(activeEdition.id, !currentlyRead);
    setReadEditionIds(next);
    showNotice(!currentlyRead ? 'Edition marked as read.' : 'Edition marked as unread.');
  };

  const handleToggleSaveStory = (story: NewsStory) => {
    const alreadySaved = savedStories.some((s) => s.storyId === story.id);
    const next = toggleSavedStory({
      storyId: story.id,
      editionId: activeEdition.id,
      headline: story.headline,
      category: story.category,
      editionDateLabel: activeEdition.dateLabel,
      savedAt: new Date().toISOString(),
    });
    setSavedStories(next);
    showNotice(alreadySaved ? 'Removed from saved stories.' : 'Story saved locally.');
  };

  const handleRemoveSavedStory = (storyId: string) => {
    const existing = savedStories.find((s) => s.storyId === storyId);
    if (!existing) return;
    setSavedStories(toggleSavedStory(existing));
    showNotice('Removed from saved stories.');
  };

  const handleSaveQuizResult = (result: SavedQuizResult) => {
    const next = saveQuizResult(result);
    setQuizResults(next);
  };

  const handleSubmitFeedback = (entry: FeedbackEntry) => {
    const res = saveFeedbackEntry(entry);
    if (res.ok) {
      setFeedbackEntries(res.data);
    }
    return { ok: res.ok, error: res.error };
  };

  const handleClearFeedback = () => {
    const res = clearFeedbackEntries();
    if (res.ok) {
      setFeedbackEntries([]);
      showNotice('Saved local feedback cleared.');
    }
  };

  const handleResetLocalData = () => {
    if (resetAllLocalData()) {
      setReadEditionIds([]);
      setSavedStories([]);
      setQuizResults({});
      setFeedbackEntries([]);
      showNotice('All local reading history, scores, and feedback cleared.');
    }
  };

  return (
    <ErrorBoundary>
      <div className="min-h-screen flex flex-col bg-[#FAFAF7] dark:bg-[#111214] text-[#141413] dark:text-[#EAE8E3] transition-colors duration-200">
        <a
          href="#main-content"
          className="sr-only focus:not-sr-only focus:fixed focus:top-2 focus:left-2 focus:z-50 focus:px-4 focus:py-2 focus:bg-[#141413] focus:text-[#FAFAF7] focus:text-xs"
        >
          Skip to main content
        </a>

        <TopBar
          theme={theme}
          onToggleTheme={handleToggleTheme}
          activeView={activeView}
          onNavigateSection={handleNavigateSection}
          onOpenArchive={() => {
            setActiveView('archive');
            window.scrollTo({ top: 0, behavior: 'smooth' });
          }}
          onOpenLatest={() => switchEdition(SAMPLE_EDITIONS[0].id)}
          readingProgress={readingProgress}
        />

        <main id="main-content" className="flex-1 w-full max-w-6xl mx-auto px-5 sm:px-8">
          {activeView === 'archive' ? (
            <ArchiveView
              editions={SAMPLE_EDITIONS}
              activeEditionId={activeEdition.id}
              readEditionIds={readEditionIds}
              savedStories={savedStories}
              quizResults={quizResults}
              onSelectEdition={switchEdition}
              onRemoveSavedStory={handleRemoveSavedStory}
            />
          ) : isLoadingEdition ? (
            <EditionSkeleton />
          ) : (
            <>
              <Masthead
                edition={activeEdition}
                isRead={readEditionIds.includes(activeEdition.id)}
                onToggleRead={handleToggleReadEdition}
                onReturnToCurrent={() => switchEdition(SAMPLE_EDITIONS[0].id)}
                onOpenArchive={() => {
                  setActiveView('archive');
                  window.scrollTo({ top: 0, behavior: 'smooth' });
                }}
              />

              <BriefingSection
                stories={activeEdition.stories}
                savedStories={savedStories}
                onToggleSaveStory={handleToggleSaveStory}
                onInspectSource={(story) => setInspectingStory(story)}
              />

              <KnowledgeSection
                learningTopic={activeEdition.learningTopic}
                wordOfTheDay={activeEdition.wordOfTheDay}
                didYouKnow={activeEdition.didYouKnow}
              />

              <QuizSection
                editionId={activeEdition.id}
                questions={activeEdition.quiz}
                savedResult={quizResults[activeEdition.id]}
                onSaveResult={handleSaveQuizResult}
              />

              <FeedbackSection
                editionId={activeEdition.id}
                editionDateLabel={activeEdition.dateLabel}
                savedEntries={feedbackEntries}
                onSubmitFeedback={handleSubmitFeedback}
                onClearFeedback={handleClearFeedback}
              />
            </>
          )}
        </main>

        <Footer
          onOpenLatest={() => switchEdition(SAMPLE_EDITIONS[0].id)}
          onOpenArchive={() => {
            setActiveView('archive');
            window.scrollTo({ top: 0, behavior: 'smooth' });
          }}
          onResetLocalData={handleResetLocalData}
        />

        <SourceModal story={inspectingStory} onClose={() => setInspectingStory(null)} />

        {/* Quiet accessible status confirmation toast */}
        {notice && (
          <div
            role="status"
            aria-live="polite"
            className="fixed bottom-5 left-1/2 -translate-x-1/2 z-50 px-4 py-2.5 text-xs font-medium bg-[#141413] dark:bg-[#EAE8E3] text-[#FAFAF7] dark:text-[#111214] shadow-lg rounded-sm max-w-[calc(100vw-2rem)] text-center no-print"
          >
            {notice}
          </div>
        )}
      </div>
    </ErrorBoundary>
  );
}
