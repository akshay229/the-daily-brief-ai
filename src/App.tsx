import { useEffect, useMemo, useRef, useState } from 'react';
import type { User } from 'firebase/auth';
import { ArchiveView } from './components/ArchiveView';
import { BriefingSection } from './components/BriefingSection';
import { EditionSkeleton } from './components/EditionSkeleton';
import { ErrorBoundary } from './components/ErrorBoundary';
import { Footer } from './components/Footer';
import { GenerateEditionModal } from './components/GenerateEditionModal';
import { KnowledgeSection } from './components/KnowledgeSection';
import { Masthead } from './components/Masthead';
import { QuizSection } from './components/QuizSection';
import { SourceModal } from './components/SourceModal';
import { TopBar } from './components/TopBar';
import { SAMPLE_EDITIONS } from './data/editions';
import {
  isAdminUser,
  signInAdminWithGoogle,
  signOutAdmin,
  subscribeToAuth,
  testConnection,
} from './lib/firebase';
import type {
  AppView,
  Edition,
  NewsStory,
  SavedQuizResult,
  SavedStoryRef,
  ThemeMode,
} from './types/edition';
import {
  formatIssueNumberDisplay,
  getSequentialIssueNumberMap,
} from './utils/editions';
import { sortPublishedEditionsDesc } from './utils/sharedEditionSchema';
import {
  deletePublishedEdition,
  loadPublishedEditions,
} from './utils/sharedEditions';
import {
  loadQuizResults,
  loadReadEditions,
  loadSavedStories,
  loadStoredTheme,
  resetAllLocalData,
  saveQuizResult,
  saveTheme,
  toggleEditionRead,
  toggleSavedStory,
} from './utils/storage';

export default function App() {
  const [theme, setTheme] = useState<ThemeMode>(() => loadStoredTheme());
  const [activeView, setActiveView] = useState<AppView>('edition');
  const [publishedEditions, setPublishedEditions] = useState<Edition[]>([]);
  const [loadingSharedEditions, setLoadingSharedEditions] = useState(true);
  const [sharedLoadError, setSharedLoadError] = useState('');
  const [authUser, setAuthUser] = useState<User | null>(null);
  const [activeEditionId, setActiveEditionId] = useState<string>(SAMPLE_EDITIONS[0].id);
  const [hasUserPickedEdition, setHasUserPickedEdition] = useState(false);
  const [isLoadingEdition, setIsLoadingEdition] = useState(false);
  const [readingProgress, setReadingProgress] = useState(0);
  const [inspectingStory, setInspectingStory] = useState<NewsStory | null>(null);
  const [generatorOpen, setGeneratorOpen] = useState(false);
  const [notice, setNotice] = useState<string>('');

  // Personal reader state stays strictly browser-local (no reader accounts required)
  const [readEditionIds, setReadEditionIds] = useState<string[]>(() => loadReadEditions());
  const [savedStories, setSavedStories] = useState<SavedStoryRef[]>(() => loadSavedStories());
  const [quizResults, setQuizResults] = useState<Record<string, SavedQuizResult>>(() =>
    loadQuizResults()
  );

  const loadTimerRef = useRef<number | null>(null);
  const noticeTimerRef = useRef<number | null>(null);
  const [pendingScrollSection, setPendingScrollSection] = useState<string | null>(null);

  const hasOfficialEditions = publishedEditions.length > 0;

  // Hide fictional sample editions from public homepage and archive once official editions exist
  const visibleEditions = useMemo(
    () => (hasOfficialEditions ? publishedEditions : SAMPLE_EDITIONS),
    [hasOfficialEditions, publishedEditions]
  );

  const issueNumberMap = useMemo(
    () => getSequentialIssueNumberMap(publishedEditions),
    [publishedEditions]
  );

  const defaultEditionId = visibleEditions[0]?.id ?? SAMPLE_EDITIONS[0].id;

  const activeEdition =
    visibleEditions.find((e) => e.id === activeEditionId) ??
    visibleEditions[0] ??
    SAMPLE_EDITIONS[0];

  const activeDisplayIssueNumber =
    issueNumberMap.get(activeEdition.id) ?? formatIssueNumberDisplay(activeEdition.issueNumber);

  const isAdmin = isAdminUser(authUser);

  // Subscribe to Firebase auth state solely to enable admin publishing/delete controls
  useEffect(() => {
    const unsubscribe = subscribeToAuth((user) => {
      setAuthUser(user);
    });
    return () => unsubscribe();
  }, []);

  // Load official published editions from shared Cloud Firestore on mount
  useEffect(() => {
    let cancelled = false;
    void testConnection();
    loadPublishedEditions().then((result) => {
      if (cancelled) return;
      if (result.ok) {
        setPublishedEditions(result.editions);
        setSharedLoadError('');
        if (result.editions.length > 0) {
          setActiveEditionId((prev) =>
            hasUserPickedEdition ? prev : result.editions[0].id
          );
        }
      } else {
        setSharedLoadError(result.error ?? '');
      }
      setLoadingSharedEditions(false);
    });
    return () => {
      cancelled = true;
    };
    // Intentionally run once on mount; user navigation after load takes precedence
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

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
  }, [activeView, activeEditionId, isLoadingEdition, loadingSharedEditions]);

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
    if (!pendingScrollSection || activeView !== 'edition' || isLoadingEdition || loadingSharedEditions) {
      return;
    }
    const el = document.getElementById(pendingScrollSection);
    if (el) {
      el.scrollIntoView({ behavior: 'smooth' });
      setPendingScrollSection(null);
    }
  }, [pendingScrollSection, activeView, isLoadingEdition, loadingSharedEditions, activeEditionId]);

  const showNotice = (message: string) => {
    if (noticeTimerRef.current !== null) {
      window.clearTimeout(noticeTimerRef.current);
    }
    setNotice(message);
    noticeTimerRef.current = window.setTimeout(() => {
      setNotice((current) => (current === message ? '' : current));
      noticeTimerRef.current = null;
    }, 3800);
  };

  const handleToggleTheme = () => {
    setTheme((prev) => (prev === 'dark' ? 'light' : 'dark'));
  };

  const switchEdition = (editionId: string) => {
    if (loadTimerRef.current !== null) {
      window.clearTimeout(loadTimerRef.current);
    }
    setHasUserPickedEdition(true);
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
    if (activeView !== 'edition' || isLoadingEdition || loadingSharedEditions) {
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

  const handleEditionPublished = (edition: Edition) => {
    setPublishedEditions((prev) =>
      sortPublishedEditionsDesc([edition, ...prev.filter((e) => e.id !== edition.id)])
    );
    setSharedLoadError('');
    setHasUserPickedEdition(true);
    setActiveEditionId(edition.id);
    setActiveView('edition');
    window.scrollTo({ top: 0, behavior: 'smooth' });
    const seqNum =
      issueNumberMap.get(edition.id) ?? formatIssueNumberDisplay(edition.issueNumber);
    showNotice(`Published Issue No. ${seqNum} to the shared newspaper archive.`);
  };

  const handleDeletePublishedEdition = async (editionId: string) => {
    try {
      await deletePublishedEdition(editionId, authUser);
      setPublishedEditions((prev) => {
        const next = prev.filter((e) => e.id !== editionId);
        if (activeEditionId === editionId) {
          setActiveEditionId(next[0]?.id ?? SAMPLE_EDITIONS[0].id);
        }
        return next;
      });
      showNotice('Published edition removed from the shared archive. Sample editions are preserved.');
    } catch (err) {
      showNotice(
        err instanceof Error ? err.message : 'Could not remove the published edition.'
      );
    }
  };

  const handleResetLocalData = () => {
    if (resetAllLocalData()) {
      setReadEditionIds([]);
      setSavedStories([]);
      setQuizResults({});
      setHasUserPickedEdition(false);
      setActiveEditionId(publishedEditions[0]?.id ?? SAMPLE_EDITIONS[0].id);
      showNotice('Local reading history, quiz scores, and bookmarks cleared. Published editions remain intact.');
    }
  };

  const handleAdminSignIn = async () => {
    try {
      await signInAdminWithGoogle();
      showNotice('Signed in as administrator.');
    } catch (err) {
      showNotice(
        err instanceof Error ? err.message : 'Could not complete administrator sign-in.'
      );
    }
  };

  const handleAdminSignOut = async () => {
    try {
      setGeneratorOpen(false);
      await signOutAdmin();
      showNotice('Signed out of administrator session.');
    } catch (err) {
      showNotice(err instanceof Error ? err.message : 'Could not sign out.');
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
          onOpenLatest={() => switchEdition(defaultEditionId)}
          readingProgress={readingProgress}
        />

        <main id="main-content" className="flex-1 w-full max-w-6xl mx-auto px-5 sm:px-8">
          {sharedLoadError && activeView === 'edition' && (
            <div
              role="status"
              className="mt-4 px-4 py-2.5 text-xs bg-[#FDF6E9] dark:bg-[#2A2215] border border-[#E5C98B] dark:border-[#6B5325] text-[#7C4D0C] dark:text-[#FDE68A]"
            >
              {sharedLoadError}
            </div>
          )}

          {activeView === 'archive' ? (
            <ArchiveView
              editions={visibleEditions}
              activeEditionId={activeEdition.id}
              readEditionIds={readEditionIds}
              savedStories={savedStories}
              quizResults={quizResults}
              issueNumberMap={issueNumberMap}
              canDeleteGenerated={isAdmin}
              onSelectEdition={switchEdition}
              onRemoveSavedStory={handleRemoveSavedStory}
              onDeleteGeneratedEdition={handleDeletePublishedEdition}
            />
          ) : loadingSharedEditions || isLoadingEdition ? (
            <EditionSkeleton />
          ) : (
            <>
              <Masthead
                edition={activeEdition}
                displayIssueNumber={activeDisplayIssueNumber}
                isDefaultEdition={activeEdition.id === defaultEditionId}
                hasGeneratedEditions={hasOfficialEditions}
                canGenerate={isAdmin}
                isRead={readEditionIds.includes(activeEdition.id)}
                onToggleRead={handleToggleReadEdition}
                onReturnToCurrent={() => switchEdition(defaultEditionId)}
                onOpenArchive={() => {
                  setActiveView('archive');
                  window.scrollTo({ top: 0, behavior: 'smooth' });
                }}
                onOpenGenerator={() => {
                  if (isAdmin) setGeneratorOpen(true);
                }}
              />

              <BriefingSection
                editionType={activeEdition.editionType}
                editionGeneratedAt={activeEdition.generatedAt}
                stories={activeEdition.stories}
                savedStories={savedStories}
                onToggleSaveStory={handleToggleSaveStory}
                onInspectSource={(story) => setInspectingStory(story)}
              />

              <KnowledgeSection
                editionType={activeEdition.editionType}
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
            </>
          )}
        </main>

        <Footer
          hasOfficialEditions={hasOfficialEditions}
          isAdmin={isAdmin}
          onOpenLatest={() => switchEdition(defaultEditionId)}
          onOpenArchive={() => {
            setActiveView('archive');
            window.scrollTo({ top: 0, behavior: 'smooth' });
          }}
          onResetLocalData={handleResetLocalData}
          onAdminSignIn={handleAdminSignIn}
          onAdminSignOut={handleAdminSignOut}
        />

        <SourceModal story={inspectingStory} onClose={() => setInspectingStory(null)} />

        {isAdmin && (
          <GenerateEditionModal
            open={generatorOpen}
            sharedEditions={publishedEditions}
            authUser={authUser}
            onClose={() => setGeneratorOpen(false)}
            onEditionPublished={handleEditionPublished}
          />
        )}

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
