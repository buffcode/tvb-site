import { z } from 'zod';
import { markdownSchema } from './markdown.ts';
import {
  archivedSchema,
  dateSchema,
  httpsUrlSchema,
  idSchema,
  imageRefSchema,
  mailAliasSchema,
  mediaRefSchema,
  phoneSchema,
  photoSchema,
  seasonSchema,
  timeSchema,
  trainingSlotSchema,
} from './primitives.ts';

const nameSchema = z.string().min(1, 'Name fehlt').max(120);
const titleSchema = z.string().min(1, 'Titel fehlt').max(160);
const orderSchema = z.number().int().default(100);
const idListSchema = z.array(idSchema).default([]);

/** Title for search engines and the browser tab, instead of the visible title; the site adds its name. */
const seoTitleSchema = z
  .string()
  .min(1, 'SEO-Titel fehlt')
  .max(60, 'SEO-Titel: höchstens 60 Zeichen');
/** Text for `<meta name="description">`, as search engines show it under the title. */
const seoDescriptionSchema = z
  .string()
  .min(50, 'SEO-Beschreibung: mindestens 50 Zeichen')
  .max(160, 'SEO-Beschreibung: höchstens 160 Zeichen');

export const genderSchema = z.enum(['female', 'male', 'mixed']);
export type Gender = z.infer<typeof genderSchema>;

export const ageClassSchema = z.enum(['senior', 'A', 'B', 'C', 'D', 'E', 'F', 'pre-group', 'kiga']);
export type AgeClass = z.infer<typeof ageClassSchema>;

export const teamSchema = z
  .strictObject({
    name: nameSchema,
    gender: genderSchema,
    ageClass: ageClassSchema,
    season: seasonSchema,
    matchMode: z.enum(['league', 'tournaments', 'none']),
    league: z.string().min(1).max(120).optional(),
    group: z.string().min(1).max(120).optional(),
    coaches: idListSchema,
    trainingSlots: z.array(trainingSlotSchema).default([]),
    nuligaUrl: httpsUrlSchema.optional(),
    icsUrl: httpsUrlSchema.optional(),
    photo: photoSchema.optional(),
    seoTitle: seoTitleSchema.optional(),
    seoDescription: seoDescriptionSchema.optional(),
    order: orderSchema,
    archived: archivedSchema,
  })
  .refine((team) => team.matchMode !== 'league' || team.league !== undefined, {
    message: 'Liga fehlt (Spielbetrieb "league")',
    path: ['league'],
  });
export type Team = z.infer<typeof teamSchema>;

export const departmentSchema = z.strictObject({
  name: nameSchema,
  description: markdownSchema,
  leader: idSchema.optional(),
  trainingSlots: z.array(trainingSlotSchema).default([]),
  intake: z.enum(['open', 'full']).default('open'),
  order: orderSchema,
  archived: archivedSchema,
});
export type Department = z.infer<typeof departmentSchema>;

export const personSchema = z.strictObject({
  name: nameSchema,
  phone: phoneSchema.optional(),
  photo: photoSchema.optional(),
  archived: archivedSchema,
});
export type Person = z.infer<typeof personSchema>;

export const roleKindSchema = z.enum(['board', 'trainer', 'department', 'function']);
export type RoleKind = z.infer<typeof roleKindSchema>;

export const roleSchema = z.strictObject({
  title: titleSchema,
  kind: roleKindSchema,
  people: idListSchema,
  mailAlias: mailAliasSchema.optional(),
  termEnd: z.number().int().min(2000).max(2100).optional(),
  order: orderSchema,
  archived: archivedSchema,
});
export type Role = z.infer<typeof roleSchema>;

export const venueSchema = z.strictObject({
  name: nameSchema,
  kind: z.enum(['hall', 'field', 'clubhouse']),
  street: z.string().min(1, 'Straße fehlt').max(120),
  postalCode: z.string().regex(/^\d{5}$/, 'Postleitzahl mit 5 Ziffern angeben'),
  city: z.string().min(1, 'Ort fehlt').max(80),
  directions: markdownSchema.optional(),
  parking: z.string().max(500).optional(),
  notes: z.string().max(500).optional(),
  archived: archivedSchema,
});
export type Venue = z.infer<typeof venueSchema>;

/** Photo gallery of a post or page, shown as a grid after the text. */
export const gallerySchema = z
  .array(photoSchema)
  .min(2, 'Eine Galerie braucht mindestens 2 Fotos')
  .max(30, 'Eine Galerie hat höchstens 30 Fotos');

export const newsSchema = z.strictObject({
  title: titleSchema,
  date: dateSchema,
  teams: idListSchema,
  departments: idListSchema,
  image: photoSchema.optional(),
  gallery: gallerySchema.optional(),
  /** First day the post is on the live site; before it, only previews show it. */
  publishAt: dateSchema.optional(),
  seoTitle: seoTitleSchema.optional(),
  seoDescription: seoDescriptionSchema.optional(),
  archived: archivedSchema,
});
export type News = z.infer<typeof newsSchema>;

/** Whether a post with `publishAt` is still hidden from the live site on `today` (JJJJ-MM-TT). */
export function isScheduled(post: { publishAt?: string | undefined }, today: string): boolean {
  return post.publishAt !== undefined && post.publishAt > today;
}

const labelSchema = z.string().min(1).max(160);

export const EVENT_STATUSES = ['scheduled', 'cancelled', 'postponed'] as const;
export type EventStatus = (typeof EVENT_STATUSES)[number];

/** Last day of an event; an event without `end` lasts one day. */
export function eventEnd(event: { start: string; end?: string | undefined }): string {
  return event.end ?? event.start;
}

export const eventSchema = z
  .strictObject({
    title: titleSchema,
    series: idSchema.optional(),
    start: dateSchema,
    end: dateSchema.optional(),
    time: timeSchema.optional(),
    endTime: timeSchema.optional(),
    status: z.enum(EVENT_STATUSES).default('scheduled'),
    venue: idSchema,
    description: markdownSchema.optional(),
    ageClasses: z.array(z.string().min(1).max(60)).default([]),
    fees: z
      .array(z.strictObject({ label: labelSchema, amountEur: z.number().nonnegative() }))
      .default([]),
    deadlines: z.array(z.strictObject({ label: labelSchema, date: dateSchema })).default([]),
    schedule: z
      .array(z.strictObject({ date: dateSchema, time: timeSchema, label: labelSchema }))
      .default([]),
    participants: z
      .array(
        z.strictObject({
          group: z.string().min(1).max(80),
          clubs: z.array(z.string().min(1).max(120)),
        }),
      )
      .default([]),
    documents: idListSchema,
    sponsors: idListSchema,
    liveTickerUrl: httpsUrlSchema.optional(),
    helperSignupUrl: httpsUrlSchema.optional(),
    archived: archivedSchema,
  })
  .superRefine((event, ctx) => {
    if (event.end !== undefined && event.end < event.start) {
      ctx.addIssue({ code: 'custom', message: 'Ende liegt vor dem Beginn', path: ['end'] });
    }
    if (event.endTime === undefined) return;
    if (event.time === undefined) {
      ctx.addIssue({
        code: 'custom',
        message: 'Endzeit nur zusammen mit Beginn (time) angeben',
        path: ['endTime'],
      });
    } else if (eventEnd(event) === event.start && event.endTime <= event.time) {
      ctx.addIssue({ code: 'custom', message: 'Endzeit liegt vor dem Beginn', path: ['endTime'] });
    }
  });
export type ClubEvent = z.infer<typeof eventSchema>;

export const documentSchema = z.strictObject({
  title: titleSchema,
  group: z.string().min(1, 'Gruppe fehlt').max(80),
  file: mediaRefSchema,
  year: z.number().int().min(1900).max(2100).optional(),
  archived: archivedSchema,
});
export type ContentDocument = z.infer<typeof documentSchema>;

export const sponsorSchema = z.strictObject({
  name: nameSchema,
  logo: imageRefSchema,
  url: httpsUrlSchema.optional(),
  level: z.enum(['main', 'partner', 'supporter']).default('supporter'),
  tournamentPartner: z.boolean().default(false),
  order: orderSchema,
  archived: archivedSchema,
});
export type Sponsor = z.infer<typeof sponsorSchema>;

export const feeTableSchema = z.strictObject({
  title: titleSchema,
  rows: z
    .array(
      z.strictObject({
        category: z.string().min(1).max(120),
        amountEur: z.number().nonnegative(),
        period: z.enum(['month', 'quarter', 'year', 'once']),
      }),
    )
    .min(1, 'Mindestens eine Zeile angeben'),
  notes: markdownSchema.optional(),
  order: orderSchema,
  /** First day the table applies; before it, the site shows it as upcoming („ab …“). */
  validFrom: dateSchema.optional(),
  /** Id of the fee table this one replaces from `validFrom` on. */
  replaces: idSchema.optional(),
  archived: archivedSchema,
});
export type FeeTable = z.infer<typeof feeTableSchema>;

export const pageSchema = z.strictObject({
  title: titleSchema,
  section: z.enum(['club', 'handball', 'support-association', 'prevention', 'legal']).optional(),
  /** Date of the last change to the text; the site shows it as "Stand" under the title. */
  updated: dateSchema.optional(),
  image: photoSchema.optional(),
  gallery: gallerySchema.optional(),
  seoTitle: seoTitleSchema.optional(),
  seoDescription: seoDescriptionSchema.optional(),
  order: orderSchema,
  archived: archivedSchema,
});
export type Page = z.infer<typeof pageSchema>;

export const NOTICE_TONES = ['info', 'warning'] as const;

export const noticeScopeSchema = z
  .strictObject(
    {
      global: z.boolean().default(false),
      teams: idListSchema,
      departments: idListSchema,
      venues: idListSchema,
    },
    {
      error: (issue) =>
        issue.code === 'invalid_type' && issue.input === undefined
          ? 'Bereich (scope) fehlt: global true oder Listen teams, departments, venues angeben'
          : undefined,
    },
  )
  .refine(
    (scope) =>
      scope.global ||
      scope.teams.length > 0 ||
      scope.departments.length > 0 ||
      scope.venues.length > 0,
    'Bereich fehlt: global true oder mindestens eine Mannschaft (teams), Abteilung (departments) oder einen Ort (venues) angeben',
  );
export type NoticeScope = z.infer<typeof noticeScopeSchema>;

/** Time-bound hint (hall closed, training cancelled) shown from `from` to `to` where `scope` says. */
export const noticeSchema = z
  .strictObject({
    title: z.string().min(1, 'Titel fehlt').max(120, 'höchstens 120 Zeichen'),
    text: markdownSchema.pipe(z.string().min(1, 'Text fehlt').max(2000, 'höchstens 2000 Zeichen')),
    tone: z.enum(NOTICE_TONES).default('info'),
    from: dateSchema.optional(),
    to: dateSchema.optional(),
    scope: noticeScopeSchema,
    archived: archivedSchema,
  })
  .refine(
    (notice) => notice.from === undefined || notice.to === undefined || notice.to >= notice.from,
    { path: ['to'], message: 'Ende (to) liegt vor dem Beginn (from)' },
  );
export type Notice = z.infer<typeof noticeSchema>;
