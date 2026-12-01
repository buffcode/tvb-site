import { z } from 'zod';

/**
 * Tool input fields for a partial update: every field of `schema` becomes optional and loses its
 * default, so a field the caller did not send stays absent instead of overwriting the stored value.
 */
export function patchShape(schema: z.ZodObject): Record<string, z.ZodType> {
  return Object.fromEntries(
    Object.entries(schema.shape).map(([key, field]) => {
      const type = field as z.ZodType;
      const inner = type instanceof z.ZodDefault ? (type.unwrap() as z.ZodType) : type;
      return [key, inner.optional()];
    }),
  );
}
