import { z } from 'zod';

/**
 * Input schema of a tool that rejects fields it does not know instead of dropping them.
 * The SDK turns a raw shape into a plain `z.object`, which strips unknown keys without a word,
 * so every tool passes its shape through here and the SDK receives a strict object schema.
 */
export function strictInput<Shape extends Record<string, z.ZodType>>(
  shape: Shape = {} as Shape,
): z.ZodObject<Shape, z.core.$strict> {
  const allowed = Object.keys(shape);
  return z.strictObject(shape, {
    error: (issue) => {
      if (issue.code !== 'unrecognized_keys') return undefined;
      const names = issue.keys.map((key) => `„${key}“`).join(', ');
      const label = issue.keys.length === 1 ? 'Unbekanntes Feld' : 'Unbekannte Felder';
      return `${label} ${names}. Erlaubte Felder: ${allowed.length > 0 ? allowed.join(', ') : 'keine'}.`;
    },
  });
}
