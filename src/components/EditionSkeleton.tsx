export function EditionSkeleton() {
  return (
    <div
      role="status"
      aria-live="polite"
      aria-label="Loading newspaper edition"
      className="py-12 animate-pulse"
    >
      <div className="max-w-lg mx-auto text-center space-y-3 pb-10 border-b border-[#E2E0D8] dark:border-[#262A30]">
        <div className="h-3 w-48 mx-auto bg-[#E8E6DF] dark:bg-[#22262C]" />
        <div className="h-12 w-72 mx-auto bg-[#E2E0D8] dark:bg-[#1E2228]" />
        <div className="h-4 w-64 mx-auto bg-[#E8E6DF] dark:bg-[#22262C]" />
      </div>

      <div className="pt-10 grid grid-cols-1 lg:grid-cols-12 gap-8">
        <div className="lg:col-span-7 aspect-[16/10] bg-[#E8E6DF] dark:bg-[#1E2228]" />
        <div className="lg:col-span-5 space-y-4">
          <div className="h-3 w-36 bg-[#E8E6DF] dark:bg-[#22262C]" />
          <div className="h-8 w-full bg-[#E2E0D8] dark:bg-[#1E2228]" />
          <div className="h-8 w-4/5 bg-[#E2E0D8] dark:bg-[#1E2228]" />
          <div className="h-4 w-full bg-[#ECEAE3] dark:bg-[#20242A]" />
          <div className="h-4 w-11/12 bg-[#ECEAE3] dark:bg-[#20242A]" />
          <div className="h-4 w-3/4 bg-[#ECEAE3] dark:bg-[#20242A]" />
        </div>
      </div>
      <span className="sr-only">Loading edition content...</span>
    </div>
  );
}
