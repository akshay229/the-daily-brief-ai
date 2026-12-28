import { useEffect, useState } from 'react';
import { Menu, Moon, Sun, X } from 'lucide-react';
import type { AppView, ThemeMode } from '../types/edition';

interface TopBarProps {
  theme: ThemeMode;
  onToggleTheme: () => void;
  activeView: AppView;
  onNavigateSection: (sectionId: string) => void;
  onOpenArchive: () => void;
  onOpenLatest: () => void;
  readingProgress: number;
}

export function TopBar({
  theme,
  onToggleTheme,
  activeView,
  onNavigateSection,
  onOpenArchive,
  onOpenLatest,
  readingProgress,
}: TopBarProps) {
  const [mobileMenuOpen, setMobileMenuOpen] = useState(false);

  useEffect(() => {
    if (!mobileMenuOpen) return;
    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') {
        setMobileMenuOpen(false);
      }
    };
    document.addEventListener('keydown', handleKeyDown);
    return () => document.removeEventListener('keydown', handleKeyDown);
  }, [mobileMenuOpen]);

  const handleLink = (action: () => void) => {
    setMobileMenuOpen(false);
    action();
  };

  return (
    <header className="sticky top-0 z-40 bg-[#FAFAF7]/95 dark:bg-[#111214]/95 backdrop-blur-sm border-b border-[#E2E0D8] dark:border-[#262A30]">
      <div className="max-w-6xl mx-auto px-4 sm:px-8 h-14 flex items-center justify-between gap-3 md:gap-8">
        {/* Zone 1: Single-line wordmark */}
        <button
          type="button"
          onClick={() => handleLink(onOpenLatest)}
          className="font-serif text-[17px] sm:text-xl font-semibold tracking-tight text-[#141413] dark:text-[#F1EFEA] whitespace-nowrap shrink-0 cursor-pointer hover:text-[#1B365D] dark:hover:text-[#8EB2E6] transition-colors"
        >
          The Daily Brief AI
        </button>

        {/* Zone 2: Concise single-line nav links (desktop) */}
        <nav
          aria-label="Primary navigation"
          className="hidden md:flex items-center gap-7 text-sm font-medium text-[#52514C] dark:text-[#B4B2AA]"
        >
          <button
            type="button"
            onClick={() => handleLink(() => onNavigateSection('briefing'))}
            className="whitespace-nowrap shrink-0 cursor-pointer hover:text-[#141413] dark:hover:text-[#F1EFEA] hover:underline underline-offset-4 decoration-[#1B365D] dark:decoration-[#8EB2E6] transition-colors"
          >
            Briefing
          </button>
          <button
            type="button"
            onClick={() => handleLink(() => onNavigateSection('learn'))}
            className="whitespace-nowrap shrink-0 cursor-pointer hover:text-[#141413] dark:hover:text-[#F1EFEA] hover:underline underline-offset-4 decoration-[#1B365D] dark:decoration-[#8EB2E6] transition-colors"
          >
            Learn
          </button>
          <button
            type="button"
            onClick={() => handleLink(() => onNavigateSection('quiz'))}
            className="whitespace-nowrap shrink-0 cursor-pointer hover:text-[#141413] dark:hover:text-[#F1EFEA] hover:underline underline-offset-4 decoration-[#1B365D] dark:decoration-[#8EB2E6] transition-colors"
          >
            Quiz
          </button>
          <button
            type="button"
            onClick={() => handleLink(onOpenArchive)}
            aria-current={activeView === 'archive' ? 'page' : undefined}
            className={`whitespace-nowrap shrink-0 cursor-pointer transition-colors hover:underline underline-offset-4 decoration-[#1B365D] dark:decoration-[#8EB2E6] ${
              activeView === 'archive'
                ? 'text-[#1B365D] dark:text-[#8EB2E6] underline'
                : 'hover:text-[#141413] dark:hover:text-[#F1EFEA]'
            }`}
          >
            Archive
          </button>
        </nav>

        {/* Zone 3: Single primary action (theme toggle) + mobile menu toggle */}
        <div className="flex items-center gap-2 shrink-0">
          <button
            type="button"
            onClick={onToggleTheme}
            aria-label={theme === 'dark' ? 'Switch to light mode' : 'Switch to dark mode'}
            className="inline-flex items-center gap-1.5 sm:gap-2 px-2.5 sm:px-3 py-1.5 text-xs font-medium text-[#141413] dark:text-[#EAE8E3] border border-[#D4D1C7] dark:border-[#323741] rounded-sm hover:bg-[#F0EEE8] dark:hover:bg-[#1C2026] transition-colors whitespace-nowrap shrink-0 cursor-pointer min-h-[36px]"
          >
            {theme === 'dark' ? (
              <>
                <Sun className="w-3.5 h-3.5" aria-hidden="true" />
                <span>Light</span>
              </>
            ) : (
              <>
                <Moon className="w-3.5 h-3.5" aria-hidden="true" />
                <span>Dark</span>
              </>
            )}
          </button>

          <button
            type="button"
            onClick={() => setMobileMenuOpen((prev) => !prev)}
            aria-expanded={mobileMenuOpen}
            aria-controls="mobile-nav-drawer"
            aria-label={mobileMenuOpen ? 'Close navigation menu' : 'Open navigation menu'}
            className="md:hidden inline-flex items-center justify-center w-9 h-9 text-[#141413] dark:text-[#EAE8E3] border border-[#D4D1C7] dark:border-[#323741] rounded-sm hover:bg-[#F0EEE8] dark:hover:bg-[#1C2026] transition-colors cursor-pointer"
          >
            {mobileMenuOpen ? (
              <X className="w-4 h-4" aria-hidden="true" />
            ) : (
              <Menu className="w-4 h-4" aria-hidden="true" />
            )}
          </button>
        </div>
      </div>

      {/* Subtle reading progress hairline */}
      {activeView === 'edition' && (
        <div
          aria-hidden="true"
          className="h-[2px] w-full bg-transparent overflow-hidden"
        >
          <div
            className="h-full bg-[#1B365D] dark:bg-[#8EB2E6] origin-left transition-transform duration-150"
            style={{ transform: `scaleX(${readingProgress})` }}
          />
        </div>
      )}

      {/* Mobile navigation drawer */}
      {mobileMenuOpen && (
        <nav
          id="mobile-nav-drawer"
          aria-label="Mobile navigation"
          className="md:hidden border-t border-[#E2E0D8] dark:border-[#262A30] bg-[#FAFAF7] dark:bg-[#111214] px-5 py-3 flex flex-col divide-y divide-[#ECEAE2] dark:divide-[#20242A]"
        >
          <button
            type="button"
            onClick={() => handleLink(() => onNavigateSection('briefing'))}
            className="py-3 text-left text-sm font-medium text-[#141413] dark:text-[#EAE8E3] cursor-pointer"
          >
            Today’s Briefing
          </button>
          <button
            type="button"
            onClick={() => handleLink(() => onNavigateSection('learn'))}
            className="py-3 text-left text-sm font-medium text-[#141413] dark:text-[#EAE8E3] cursor-pointer"
          >
            Learn Something New
          </button>
          <button
            type="button"
            onClick={() => handleLink(() => onNavigateSection('quiz'))}
            className="py-3 text-left text-sm font-medium text-[#141413] dark:text-[#EAE8E3] cursor-pointer"
          >
            Test Yourself
          </button>
          <button
            type="button"
            onClick={() => handleLink(onOpenArchive)}
            className="py-3 text-left text-sm font-medium text-[#1B365D] dark:text-[#8EB2E6] cursor-pointer"
          >
            Previous Editions & Archive
          </button>
        </nav>
      )}
    </header>
  );
}
