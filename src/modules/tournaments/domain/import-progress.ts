export interface PageProgress {
  readonly totalPages: number;
  readonly completedPages: readonly number[];
}

export function hasCompletedEveryPage(progress: PageProgress | undefined): boolean {
  if (!progress) return false;
  if (progress.totalPages === 0) return progress.completedPages.includes(1);
  const completed = new Set(progress.completedPages);
  return Array.from({ length: progress.totalPages }, (_, index) => index + 1).every((page) =>
    completed.has(page),
  );
}
