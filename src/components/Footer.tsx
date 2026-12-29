interface FooterProps {
  onOpenLatest: () => void;
  onOpenArchive: () => void;
  onResetLocalData: () => void;
}

export function Footer({ onOpenLatest, onOpenArchive, onResetLocalData }: FooterProps) {
  return (
    <footer className="border-t border-[#E2E0D8] dark:border-[#262A30] bg-[#F5F4EF] dark:bg-[#0E0F11] no-print">
      <div className="max-w-6xl mx-auto px-5 sm:px-8 py-10 flex flex-col sm:flex-row sm:items-center justify-between gap-6">
        <div>
          <p className="font-serif text-lg font-semibold text-[#141413] dark:text-[#F5F3EE]">
            The Daily Brief AI
          </p>
          <p className="mt-1 text-xs text-[#52514C] dark:text-[#9E9C94] max-w-lg leading-relaxed">
            A calm ten-minute daily briefing on AI and technology. Official published editions draw
            from configured public RSS feeds with server-side AI synthesis; fictional sample
            editions remain available as a fallback preview.
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-x-6 gap-y-2 text-xs font-medium text-[#52514C] dark:text-[#B4B2AA]">
          <button
            type="button"
            onClick={onOpenLatest}
            className="hover:text-[#141413] dark:hover:text-[#F5F3EE] hover:underline underline-offset-4 cursor-pointer"
          >
            Latest edition
          </button>
          <button
            type="button"
            onClick={onOpenArchive}
            className="hover:text-[#141413] dark:hover:text-[#F5F3EE] hover:underline underline-offset-4 cursor-pointer"
          >
            Reading history
          </button>
          <button
            type="button"
            onClick={onResetLocalData}
            className="hover:text-[#7F1D1D] dark:hover:text-[#FCA5A5] hover:underline underline-offset-4 cursor-pointer"
          >
            Reset local data
          </button>
        </div>
      </div>
    </footer>
  );
}
