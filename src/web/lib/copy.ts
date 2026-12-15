/**
 * Formats a journal label in sentence case for visible undo and redo text.
 *
 * Journal labels are stored in Title Case (for example "Edit Action") and name generic
 * actions, so lowering the whole label keeps proper nouns out of the result.
 *
 * @param label - The raw journal label.
 * @returns The sentence-case label.
 * @example sentenceCase("Edit Action") // "edit action"
 */
export function sentenceCase(label: string): string {
  return label.toLowerCase();
}
