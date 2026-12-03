import { z } from 'zod';

/** Optional scalar field without default: `null` removes it from the stored entry. */
function clearable(type: z.ZodType): boolean {
  if (!(type instanceof z.ZodOptional)) return false;
  const inner = type.unwrap() as z.ZodType;
  return !(inner instanceof z.ZodObject || inner instanceof z.ZodArray);
}

/**
 * Tool input fields for a partial update: every field of `schema` becomes optional and loses its
 * default, so a field the caller did not send stays absent instead of overwriting the stored value.
 * An optional scalar field without default also accepts `null`, which removes it (see saveMerged).
 */
export function patchShape(schema: z.ZodObject): Record<string, z.ZodType> {
  return Object.fromEntries(
    Object.entries(schema.shape).map(([key, field]) => {
      const type = field as z.ZodType;
      if (clearable(type)) {
        return [key, ((type as z.ZodOptional).unwrap() as z.ZodType).nullable().optional()];
      }
      const inner = type instanceof z.ZodDefault ? (type.unwrap() as z.ZodType) : type;
      return [key, inner.optional()];
    }),
  );
}
