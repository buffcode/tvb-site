import { pageSchema } from '@tvb/schema';

/** Tool input of the SEO fields of pages, news and teams; `null` removes a field. */
export const seoShape = {
  seoTitle: pageSchema.shape.seoTitle
    .unwrap()
    .nullable()
    .optional()
    .describe(
      'Titel für Suchmaschinen und den Browser-Tab (1 bis 60 Zeichen), statt des sichtbaren Titels; die Website hängt den Vereinsnamen an. null entfernt ihn.',
    ),
  seoDescription: pageSchema.shape.seoDescription
    .unwrap()
    .nullable()
    .optional()
    .describe(
      'Beschreibung für Suchmaschinen (50 bis 160 Zeichen): ein bis zwei Sätze, worum es geht. Ohne sie gibt die Seite keine Beschreibung an. null entfernt sie.',
    ),
};
