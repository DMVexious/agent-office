// What the dashboard shows of a tool call, shortened. Used by hooks/approve.js, on the machine where the session runs.
export function previewOf(tool, input = {}) {
  if (!input || typeof input !== 'object') return '';
  const pick = input.command ?? input.file_path ?? input.notebook_path ?? input.url ?? input.query ?? input.pattern ?? input.path;
  let s = typeof pick === 'string' ? pick : JSON.stringify(input);
  if (input.description && typeof input.description === 'string' && typeof input.command === 'string') s = `${input.command}\n# ${input.description}`;
  return s.length > 600 ? s.slice(0, 597) + '…' : s;
}
