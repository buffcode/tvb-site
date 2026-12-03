import type { ContentStore, Entry, Notice, TrainingSlot } from '@tvb/schema';

/** Where a page shows notices: global ones and those for any of the listed ids. */
export interface NoticeFilter {
  global?: boolean;
  teams?: readonly string[];
  departments?: readonly string[];
  venues?: readonly string[];
}

/** A notice shows from `from` to `to`, both days included; missing ends are open. */
const inWindow = (notice: Notice, today: string): boolean =>
  (notice.from === undefined || notice.from <= today) &&
  (notice.to === undefined || today <= notice.to);

const shares = (ids: readonly string[], wanted: readonly string[] | undefined): boolean =>
  wanted !== undefined && ids.some((id) => wanted.includes(id));

function matches(notice: Notice, filter: NoticeFilter): boolean {
  const { scope } = notice;
  return (
    (filter.global === true && scope.global) ||
    shares(scope.teams, filter.teams) ||
    shares(scope.departments, filter.departments) ||
    shares(scope.venues, filter.venues)
  );
}

/** Active notices of the build day for a page, each once: warnings first, then by title. */
export function visibleNotices(
  store: ContentStore,
  today: string,
  filter: NoticeFilter,
): Entry<Notice>[] {
  return store.notices
    .filter((notice) => !notice.archived && inWindow(notice, today) && matches(notice, filter))
    .toSorted(
      (a, b) =>
        Number(b.tone === 'warning') - Number(a.tone === 'warning') ||
        a.title.localeCompare(b.title, 'de'),
    );
}

/** Venues of the training slots of a team or department, each once. */
export const slotVenueIds = (owner: { trainingSlots: readonly TrainingSlot[] }): string[] => [
  ...new Set(owner.trainingSlots.map((slot) => slot.venue)),
];
