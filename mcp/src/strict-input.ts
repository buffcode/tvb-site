import { z } from 'zod';

/**
 * Object schema that rejects fields it does not know and names the allowed ones, instead of
 * dropping the unknown ones without a word.
 */
export function strictObjectWithHelp<Shape extends Record<string, z.ZodType>>(
  shape: Shape,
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

/**
 * Input schema of a tool that rejects fields it does not know instead of dropping them.
 * The SDK turns a raw shape into a plain `z.object`, which strips unknown keys without a word,
 * so every tool passes its shape through here and the SDK receives a strict object schema.
 */
export function strictInput<Shape extends Record<string, z.ZodType>>(
  shape: Shape = {} as Shape,
): z.ZodObject<Shape, z.core.$strict> {
  return strictObjectWithHelp(shape);
}
