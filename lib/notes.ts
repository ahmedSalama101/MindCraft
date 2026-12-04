export type Note = { id: string; title: string; folder: string; content: string; created: number; updated: number };

export const LINK_RE = /\[\[([^\]|#\n]+)(?:#[^\]|\n]*)?(?:\|([^\]\n]+))?\]\]/g;

export const uid = () => Math.random().toString(36).slice(2, 10) + Date.now().toString(36).slice(-4);
export const norm = (s: string) => s.trim().toLowerCase();

export function extractLinks(content: string): string[] {
  const out: string[] = [];
  for (const m of content.matchAll(LINK_RE)) out.push(m[1].trim());
  return out;
}

export function findByTitle(notes: Note[], title: string) {
  const t = norm(title);
  return notes.find((n) => norm(n.title) === t);
}

export function backlinks(notes: Note[], note: Note) {
  const t = norm(note.title);
  return notes.filter((n) => n.id !== note.id && extractLinks(n.content).some((l) => norm(l) === t));
}

export function uniqueTitle(notes: Note[], base: string) {
  let t = base, i = 2;
  while (findByTitle(notes, t)) t = `${base} ${i++}`;
  return t;
}

export function snippet(content: string, q: string, len = 90) {
  const i = content.toLowerCase().indexOf(q.toLowerCase());
  const start = Math.max(0, i - 25);
  return (i < 0 ? content.slice(0, len) : content.slice(start, start + len)).replace(/\s+/g, " ");
}

export const WELCOME: Omit<Note, "id" | "created" | "updated">[] = [
  {
    title: "Welcome to MDCraft",
    folder: "",
    content: `# Welcome to MDCraft

Your notes live **on this device**. They work offline and nothing is uploaded.

## Try it
- Tap **Edit** to write, **Read** to preview
- Link notes with double brackets: [[Ideas]] or [[Ideas|an alias]]
- Open a note's **Links** panel to see backlinks
- Check the **Graph** tab to see how your notes connect
- Use the search tab to find anything

## Markdown
- [x] Headings, lists, tasks
- [ ] \`inline code\`, **bold**, *italic*, ~~strike~~

> Blockquotes work too.

\`\`\`js
console.log("code blocks too");
\`\`\`

Install it: browser menu, then **Add to Home screen**.
`,
  },
  { title: "Ideas", folder: "", content: "# Ideas\n\nA place for loose thoughts. Back to [[Welcome to MDCraft]].\n\n- Build something small\n- Write it down\n", },
  { title: "Reading list", folder: "Projects", content: "# Reading list\n\nSee [[Ideas]] for what to read next.\n" },
];
