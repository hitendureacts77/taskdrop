/** "<name> · TaskDrop" for the browser tab, cut to a readable length; null with no name. Pure (pageTitle.test.ts). */
export function pageTitle(name: string | null | undefined, max = 60): string | null {
  const clean = (name ?? '').replace(/\s+/g, ' ').trim();
  if (!clean) return null;
  const chars = Array.from(clean);
  return `${chars.length > max ? `${chars.slice(0, max - 1).join('').trimEnd()}…` : clean} · TaskDrop`;
}
