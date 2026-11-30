import { z } from 'zod';

export const ID_PATTERN = /^[a-z0-9]+(?:-[a-z0-9]+)*$/;
export const idSchema = z
  .string()
  .regex(ID_PATTERN, 'Nur Kleinbuchstaben, Ziffern und Bindestriche erlaubt');

export function isHttpsUrl(value: string): boolean {
  try {
    return new URL(value).protocol === 'https:';
  } catch {
    return false;
  }
}
export const httpsUrlSchema = z.string().refine(isHttpsUrl, 'Nur https-Links erlaubt');

function isCalendarDate(value: string): boolean {
  const date = new Date(`${value}T00:00:00Z`);
  return !Number.isNaN(date.getTime()) && date.toISOString().startsWith(value);
}
export const dateSchema = z
  .string()
  .regex(/^\d{4}-\d{2}-\d{2}$/, 'Datum im Format JJJJ-MM-TT angeben')
  .refine(isCalendarDate, 'Ungültiges Datum');

export const timeSchema = z
  .string()
  .regex(/^(?:[01]\d|2[0-3]):[0-5]\d$/, 'Uhrzeit im Format HH:MM angeben');

export const seasonSchema = z
  .string()
  .regex(/^\d{4}\/\d{2}$/, 'Saison im Format 2025/26 angeben')
  .refine(
    (value) => (Number(value.slice(0, 4)) + 1) % 100 === Number(value.slice(5)),
    'Saisonjahre passen nicht zusammen',
  );

export const WEEKDAYS = ['mon', 'tue', 'wed', 'thu', 'fri', 'sat', 'sun'] as const;
export const weekdaySchema = z.enum(WEEKDAYS);
export type Weekday = z.infer<typeof weekdaySchema>;

export const mailAliasSchema = z
  .string()
  .regex(/^[a-z0-9]+(?:[.-][a-z0-9]+)*$/, 'Nur der Teil vor dem @ angeben, z. B. "jugend"');

export const phoneSchema = z
  .string()
  .regex(/^\+?[0-9][0-9 ()/-]{5,19}$/, 'Ungültige Telefonnummer');

export const MEDIA_FILE_PATTERN = /^[a-z0-9]+(?:-[a-z0-9]+)*\.(?:jpg|jpeg|png|webp|pdf)$/;
export const mediaRefSchema = z
  .string()
  .regex(
    /^media\/[a-z0-9]+(?:-[a-z0-9]+)*\.(?:jpg|jpeg|png|webp|pdf)$/,
    'Datei muss ein Upload aus media/ sein',
  );
export const imageRefSchema = mediaRefSchema.refine(
  (value) => !value.endsWith('.pdf'),
  'Hier ist nur ein Bild erlaubt',
);

export const trainingSlotSchema = z
  .strictObject({
    weekday: weekdaySchema,
    start: timeSchema,
    end: timeSchema,
    venue: idSchema,
  })
  .refine((slot) => slot.end > slot.start, {
    message: 'Ende muss nach dem Beginn liegen',
    path: ['end'],
  });
export type TrainingSlot = z.infer<typeof trainingSlotSchema>;

export const photoSchema = z.strictObject({
  file: imageRefSchema,
  alt: z.string().min(1, 'Bildbeschreibung (alt) fehlt').max(200),
  caption: z.string().max(300).optional(),
});
export type Photo = z.infer<typeof photoSchema>;

export const archivedSchema = z.boolean().default(false);
