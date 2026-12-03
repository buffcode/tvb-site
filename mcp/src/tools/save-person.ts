import { idSchema, personSchema, phoneSchema } from '@tvb/schema';
import type { ToolContext } from '../context.ts';
import { photoInputSchema } from '../media.ts';
import { patchShape } from '../patch-shape.ts';
import type { ToolResult } from '../result.ts';
import { saveMerged } from '../save-merged.ts';

export const savePersonShape = {
  id: idSchema
    .optional()
    .describe(
      'Zum Ändern einer bestehenden Person (siehe list_content people); ohne ID wird eine neue angelegt',
    ),
  ...patchShape(personSchema),
  phone: phoneSchema
    .nullable()
    .optional()
    .describe(
      'Telefonnummer; wird öffentlich neben der Person angezeigt (Kontakt-, Mannschafts-, Vorstands-, Abteilungs- und Trainerseite). Nur auf eigenen Wunsch der Person speichern; null entfernt sie',
    ),
  photo: photoInputSchema
    .nullable()
    .optional()
    .describe(
      'Foto als { uploadId, alt } nach request_upload oder { file, alt } für eine vorhandene Datei; null entfernt das Foto',
    ),
};

export type SavePersonInput = { id?: string; photo?: unknown } & Record<string, unknown>;

export function savePerson(ctx: ToolContext, input: SavePersonInput): Promise<ToolResult> {
  const { id, photo, ...fields } = input;
  return saveMerged(ctx, {
    collection: 'people',
    id,
    fields,
    nameField: 'name',
    media: [
      {
        field: 'photo',
        input: photo,
        kinds: ['image'],
        main: true,
        photo: true,
      },
    ],
  });
}
