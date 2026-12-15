/**
 * Returns a trimmed setting value, or empty string if blank/null/undefined.
 */
export const cleanSettingText = (value?: string | null): string =>
  typeof value === 'string' ? value.trim() : '';

/**
 * Checks whether rich-text HTML (e.g. WYSIWYG invoice notes) contains any visible text.
 */
export const hasRichTextContent = (html?: string | null): boolean => {
  if (!html) return false;
  const plain = html
    .replace(/<br\s*\/?>/gi, ' ')
    .replace(/<\/(p|div|li)>/gi, ' ')
    .replace(/<[^>]+>/g, '')
    .replace(/&nbsp;/gi, ' ')
    .trim();
  return plain.length > 0;
};
