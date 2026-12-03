import {
  REQUIRED_PAGE_IDS,
  RESERVED_PAGE_IDS,
  collections,
  type CollectionName,
  type ContentIssue,
  type ContentStore,
} from './registry.ts';

type Target = CollectionName | 'media';

interface Reference {
  path: string;
  target: Target;
  value: string;
}

function labelOf(target: Target): string {
  return target === 'media' ? 'Datei' : collections[target].label;
}

const one = (path: string, target: Target, value: string | undefined): Reference[] =>
  value === undefined ? [] : [{ path, target, value }];

const many = (path: string, target: Target, values: readonly string[]): Reference[] =>
  values.map((value, index) => ({ path: `${path}.${index}`, target, value }));

const galleryOf = (gallery: readonly { file: string }[] | undefined): Reference[] =>
  (gallery ?? []).map((photo, index) => ({
    path: `gallery.${index}.file`,
    target: 'media',
    value: photo.file,
  }));

const venuesOf = (slots: readonly { venue: string }[]): Reference[] =>
  slots.map((slot, index) => ({
    path: `trainingSlots.${index}.venue`,
    target: 'venues',
    value: slot.venue,
  }));

/** Ids from `start` along `replaces` back to `start`, when the chain returns there; else undefined. */
function replacementCircle(
  replaces: ReadonlyMap<string, string | undefined>,
  start: string,
): string[] | undefined {
  const path = [start];
  for (let next = replaces.get(start); next !== undefined; next = replaces.get(next)) {
    path.push(next);
    if (next === start) return path;
    if (path.indexOf(next) < path.length - 1) return undefined;
  }
  return undefined;
}

export function checkReferences(store: ContentStore): ContentIssue[] {
  const known: Record<Target, Set<string>> = {
    teams: new Set(store.teams.map((e) => e.id)),
    departments: new Set(store.departments.map((e) => e.id)),
    people: new Set(store.people.map((e) => e.id)),
    roles: new Set(store.roles.map((e) => e.id)),
    venues: new Set(store.venues.map((e) => e.id)),
    news: new Set(store.news.map((e) => e.id)),
    events: new Set(store.events.map((e) => e.id)),
    documents: new Set(store.documents.map((e) => e.id)),
    sponsors: new Set(store.sponsors.map((e) => e.id)),
    fees: new Set(store.fees.map((e) => e.id)),
    pages: new Set(store.pages.map((e) => e.id)),
    notices: new Set(store.notices.map((e) => e.id)),
    media: new Set(store.media),
  };
  const issues: ContentIssue[] = [];
  const check = (file: string, references: Reference[]): void => {
    for (const ref of references) {
      if (!known[ref.target].has(ref.value)) {
        issues.push({
          file,
          path: ref.path,
          message: `Verweis ins Leere: ${labelOf(ref.target)} "${ref.value}" gibt es nicht`,
        });
      }
    }
  };

  for (const t of store.teams) {
    check(`teams/${t.id}.yaml`, [
      ...many('coaches', 'roles', t.coaches),
      ...venuesOf(t.trainingSlots),
      ...one('photo.file', 'media', t.photo?.file),
    ]);
  }
  for (const d of store.departments) {
    check(`departments/${d.id}.yaml`, [
      ...one('leader', 'roles', d.leader),
      ...venuesOf(d.trainingSlots),
    ]);
  }
  for (const p of store.people) {
    check(`people/${p.id}.yaml`, one('photo.file', 'media', p.photo?.file));
  }
  for (const r of store.roles) {
    check(`roles/${r.id}.yaml`, many('people', 'people', r.people));
  }
  for (const n of store.news) {
    check(`news/${n.id}.md`, [
      ...many('teams', 'teams', n.teams),
      ...many('departments', 'departments', n.departments),
      ...one('image.file', 'media', n.image?.file),
      ...galleryOf(n.gallery),
    ]);
  }
  for (const e of store.events) {
    check(`events/${e.id}.yaml`, [
      ...one('venue', 'venues', e.venue),
      ...many('documents', 'documents', e.documents),
      ...many('sponsors', 'sponsors', e.sponsors),
    ]);
  }
  for (const d of store.documents) {
    check(`documents/${d.id}.yaml`, one('file', 'media', d.file));
  }
  for (const s of store.sponsors) {
    check(`sponsors/${s.id}.yaml`, one('logo', 'media', s.logo));
  }
  const replaces = new Map(store.fees.map((f) => [f.id, f.replaces]));
  for (const f of store.fees) {
    if (f.replaces === undefined) continue;
    const file = `fees/${f.id}.yaml`;
    const issue = (message: string) => issues.push({ file, path: 'replaces', message });
    if (f.replaces === f.id) {
      issue(
        'Eine Beitragstabelle kann sich nicht selbst ersetzen; entferne replaces oder gib die ID der bisherigen Tabelle an',
      );
      continue;
    }
    check(file, one('replaces', 'fees', f.replaces));
    if (f.validFrom === undefined) {
      issue(
        `replaces braucht validFrom: gib den ersten Tag an, ab dem diese Tabelle die Tabelle "${f.replaces}" ersetzt, oder entferne replaces`,
      );
    }
    const circle = replacementCircle(replaces, f.id);
    if (circle) {
      issue(
        `Beitragstabellen ersetzen sich im Kreis (${circle.join(' → ')}); entferne replaces bei einer von ihnen`,
      );
    }
  }
  const archived: Record<'teams' | 'departments' | 'venues', Set<string>> = {
    teams: new Set(store.teams.filter((e) => e.archived).map((e) => e.id)),
    departments: new Set(store.departments.filter((e) => e.archived).map((e) => e.id)),
    venues: new Set(store.venues.filter((e) => e.archived).map((e) => e.id)),
  };
  for (const n of store.notices) {
    const file = `notices/${n.id}.yaml`;
    const references = (['teams', 'departments', 'venues'] as const).flatMap((target) =>
      many(`scope.${target}`, target, n.scope[target]),
    );
    check(file, references);
    // An active notice must not show on (or for) something that is hidden from the site.
    if (n.archived) continue;
    for (const ref of references) {
      const target = ref.target as keyof typeof archived;
      if (archived[target].has(ref.value)) {
        issues.push({
          file,
          path: ref.path,
          message: `Verweis ins Leere: ${labelOf(target)} "${ref.value}" ist archiviert`,
        });
      }
    }
  }
  const aliasOwner = new Map<string, string>();
  for (const r of store.roles) {
    if (!r.mailAlias || r.archived) continue;
    const owner = aliasOwner.get(r.mailAlias);
    if (owner === undefined) {
      aliasOwner.set(r.mailAlias, r.title);
    } else {
      issues.push({
        file: `roles/${r.id}.yaml`,
        path: 'mailAlias',
        message: `Mailadresse „${r.mailAlias}“ ist schon der Rolle „${owner}“ zugeordnet`,
      });
    }
  }
  for (const p of store.pages) {
    check(`pages/${p.id}.md`, [
      ...one('image.file', 'media', p.image?.file),
      ...galleryOf(p.gallery),
    ]);
    if (RESERVED_PAGE_IDS.includes(p.id)) {
      issues.push({
        file: `pages/${p.id}.md`,
        path: '',
        message: `Seiten-ID "${p.id}" ist reserviert`,
      });
    }
  }
  return issues;
}

export function checkRequiredPages(store: ContentStore): ContentIssue[] {
  const present = new Set(store.pages.filter((p) => !p.archived).map((p) => p.id));
  return REQUIRED_PAGE_IDS.filter((id) => !present.has(id)).map((id) => ({
    file: `pages/${id}.md`,
    path: '',
    message: 'Pflichtseite fehlt',
  }));
}
