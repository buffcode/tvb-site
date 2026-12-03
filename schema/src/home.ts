import { z } from 'zod';
import { markdownSchema } from './markdown.ts';
import { dateSchema, idSchema, photoSchema } from './primitives.ts';
import {
  ENTRY_TARGET_PREFIXES,
  labelSchema,
  parseTarget,
  targetProblem,
  targetSchema,
} from './navigation.ts';
import type { ContentIssue, ContentStore } from './registry.ts';

/** File in the content root that holds the home page. */
export const HOME_FILE = 'home.yaml';

export const MAX_SECTIONS = 12;
export const MAX_COUNT = 6;
export const SECTION_TYPES = [
  'hero',
  'notice',
  'highlight',
  'events',
  'news',
  'teams',
  'text-image',
  'join',
  'series',
  'sponsors',
] as const;
export type SectionType = (typeof SECTION_TYPES)[number];
/** Only these section types may appear more than once. */
export const REPEATABLE_SECTION_TYPES: readonly SectionType[] = [
  'notice',
  'highlight',
  'text-image',
];

const titleSchema = z.string().min(1, 'Titel fehlt').max(120, 'höchstens 120 Zeichen');
const textSchema = markdownSchema.pipe(z.string().max(2000, 'höchstens 2000 Zeichen'));
const countSchema = z
  .number()
  .int('Anzahl muss eine ganze Zahl sein')
  .min(1, `Anzahl: 1 bis ${MAX_COUNT}`)
  .max(MAX_COUNT, `Anzahl: 1 bis ${MAX_COUNT}`);

export const buttonSchema = z.strictObject({ label: labelSchema, target: targetSchema });
export type Button = z.infer<typeof buttonSchema>;

const entryTargetSchema = targetSchema.refine(
  (value) => parseTarget(value)?.kind === 'entry',
  `Hier ist nur ein Eintrag erlaubt: ${Object.keys(ENTRY_TARGET_PREFIXES)
    .map((prefix) => `${prefix}:<id>`)
    .join(', ')}`,
);

const atMostOne =
  (first: string, second: string) =>
  (section: Record<string, unknown>): boolean =>
    section[first] === undefined || section[second] === undefined;

const heroSchema = z.strictObject({
  type: z.literal('hero'),
  title: titleSchema,
  text: textSchema.optional(),
  /** Without an image the site shows its own sample photo. */
  image: photoSchema.optional(),
  button: buttonSchema.optional(),
  secondaryButton: buttonSchema.optional(),
  variant: z.enum(['image', 'text']).default('image'),
});

const noticeSchema = z
  .strictObject({
    type: z.literal('notice'),
    title: titleSchema,
    text: textSchema,
    tone: z.enum(['info', 'warning']).default('info'),
    visibleFrom: dateSchema.optional(),
    visibleUntil: dateSchema.optional(),
  })
  .refine(
    (notice) =>
      notice.visibleFrom === undefined ||
      notice.visibleUntil === undefined ||
      notice.visibleUntil >= notice.visibleFrom,
    { path: ['visibleUntil'], message: 'Ende der Sichtbarkeit liegt vor dem Beginn' },
  );

const highlightSchema = z.strictObject({
  type: z.literal('highlight'),
  target: entryTargetSchema,
  variant: z.enum(['large', 'compact']).default('large'),
});

const eventsSchema = z.strictObject({
  type: z.literal('events'),
  count: countSchema.default(3),
  variant: z.enum(['list', 'cards']).default('list'),
  series: idSchema.optional(),
});

const newsSchema = z
  .strictObject({
    type: z.literal('news'),
    count: countSchema.default(3),
    variant: z.enum(['cards', 'list']).default('cards'),
    team: idSchema.optional(),
    department: idSchema.optional(),
  })
  .refine(atMostOne('team', 'department'), {
    path: ['department'],
    message: 'Entweder team oder department angeben, nicht beides',
  });

const teamsSchema = z.strictObject({
  type: z.literal('teams'),
  group: z.enum(['all', 'youth', 'seniors']).default('all'),
});

const textImageSchema = z.strictObject({
  type: z.literal('text-image'),
  title: titleSchema,
  text: textSchema,
  image: photoSchema,
  imagePosition: z.enum(['left', 'right']).default('right'),
  button: buttonSchema.optional(),
});

const joinSchema = z.strictObject({
  type: z.literal('join'),
  title: titleSchema,
  text: textSchema,
  button: buttonSchema,
  secondaryButton: buttonSchema.optional(),
});

const seriesSchema = z.strictObject({ type: z.literal('series'), series: idSchema });

const sponsorsSchema = z.strictObject({
  type: z.literal('sponsors'),
  levels: z.enum(['all', 'main']).default('all'),
});

export const sectionSchema = z.discriminatedUnion(
  'type',
  [
    heroSchema,
    noticeSchema,
    highlightSchema,
    eventsSchema,
    newsSchema,
    teamsSchema,
    textImageSchema,
    joinSchema,
    seriesSchema,
    sponsorsSchema,
  ],
  { error: `Unbekannter Abschnittstyp. Erlaubt: ${SECTION_TYPES.join(', ')}` },
);
export type Section = z.infer<typeof sectionSchema>;

export const homeSchema = z.strictObject({
  sections: z
    .array(sectionSchema)
    .min(1, 'mindestens 1 Abschnitt')
    .max(MAX_SECTIONS, `höchstens ${MAX_SECTIONS} Abschnitte`)
    .superRefine((sections, ctx) => {
      const seen = new Set<string>();
      sections.forEach((section, index) => {
        if (!REPEATABLE_SECTION_TYPES.includes(section.type) && seen.has(section.type)) {
          ctx.addIssue({
            code: 'custom',
            path: [index, 'type'],
            message: `Der Abschnitt "${section.type}" darf nur einmal vorkommen`,
          });
        }
        seen.add(section.type);
      });
    }),
});
export type Home = z.infer<typeof homeSchema>;

/** Cross-checks of the home page against the entries and files it points to. */
export function checkHome(store: ContentStore): ContentIssue[] {
  const home = store.home;
  if (!home) return [];
  const issues: ContentIssue[] = [];
  const add = (path: string, message: string): void => {
    issues.push({ file: HOME_FILE, path, message });
  };
  const target = (path: string, value: string | undefined): void => {
    const message = value === undefined ? undefined : targetProblem(value, store);
    if (message) add(path, message);
  };
  const exists = (
    path: string,
    label: string,
    id: string | undefined,
    entries: { id: string; archived: boolean }[],
  ): void => {
    if (id === undefined) return;
    const entry = entries.find((candidate) => candidate.id === id);
    if (!entry) add(path, `Verweis ins Leere: ${label} "${id}" gibt es nicht`);
    else if (entry.archived) add(path, `${label} "${id}" ist archiviert`);
  };
  const image = (path: string, file: string | undefined): void => {
    if (file !== undefined && !store.media.includes(file)) {
      add(path, `Verweis ins Leere: Datei "${file}" gibt es nicht`);
    }
  };
  const series = (path: string, value: string | undefined): void => {
    if (value === undefined) return;
    if (!store.events.some((event) => !event.archived && event.series === value)) {
      add(
        path,
        `Reihe „${value}“ hat keinen Termin. Den Abschnitt mit save_home ändern oder einen Termin der Reihe anlegen`,
      );
    }
  };
  home.sections.forEach((section, index) => {
    const at = (field: string): string => `sections.${index}.${field}`;
    switch (section.type) {
      case 'hero':
        image(at('image.file'), section.image?.file);
        target(at('button.target'), section.button?.target);
        target(at('secondaryButton.target'), section.secondaryButton?.target);
        break;
      case 'highlight':
        target(at('target'), section.target);
        break;
      case 'series':
      case 'events':
        series(at('series'), section.series);
        break;
      case 'news':
        exists(at('team'), 'Mannschaft', section.team, store.teams);
        exists(at('department'), 'Abteilung', section.department, store.departments);
        break;
      case 'text-image':
        image(at('image.file'), section.image.file);
        target(at('button.target'), section.button?.target);
        break;
      case 'join':
        target(at('button.target'), section.button.target);
        target(at('secondaryButton.target'), section.secondaryButton?.target);
        break;
      default:
        break;
    }
  });
  return issues;
}

/** Today's home page, section by section (labels and texts as in `site/src/pages/index.astro`). */
export const DEFAULT_HOME: Home = {
  sections: [
    {
      type: 'hero',
      title: 'Handball in Biefang seit 1912',
      button: { label: 'Probetraining', target: 'area:trainingszeiten#probetraining' },
      secondaryButton: { label: 'Termine', target: 'area:termine' },
      variant: 'image',
    },
    { type: 'series', series: 'jugendturnier' },
    { type: 'events', count: 3, variant: 'list' },
    { type: 'news', count: 3, variant: 'cards' },
    { type: 'teams', group: 'all' },
    {
      type: 'join',
      title: 'Mitmachen',
      text: 'Komm einfach zum Probetraining vorbei: Turnschuhe und eine Trinkflasche genügen, alles andere stellen wir. Das erste Probetraining ist kostenlos und unverbindlich. Fragen beantworten die Trainerteams.',
      button: { label: 'Trainingszeiten', target: 'area:trainingszeiten' },
      secondaryButton: { label: 'Kontakt aufnehmen', target: 'area:kontakt' },
    },
    { type: 'sponsors', levels: 'all' },
  ],
};
