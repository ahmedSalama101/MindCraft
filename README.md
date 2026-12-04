# MDCraft

A local-first markdown notes app in the spirit of Obsidian. It runs in the browser, installs on your phone as a PWA, works offline, and keeps every note on your own device.

**Live app:** https://ahmedsalama101.github.io/MDCraft/

## What works in v0.1

- Markdown editor with a phone-friendly toolbar (links, bold, italic, heading, list, task, quote, code) and a Read mode (GFM: tables, task lists, code blocks)
- Notes and nested folders (`Work/Ideas`), move a note between folders
- `[[Wiki links]]` and `[[Note|alias]]` with autocomplete while you type
- Backlinks panel for every note
- Renaming a note updates links that point to it
- Full-text search across titles and content
- Graph view of how your notes link (tap a node to open, drag to move)
- Local persistence in the browser, offline use through a service worker, installable to the home screen
- Backup export and import (`.json`), import single `.md` files, download a note as `.md`
- Right-to-left text works (auto text direction), including Arabic

## Not yet built

Tags, plugins, canvas, themes, sync between devices, attachments and images from the device, and graph filters. They are left out until they work end to end.

## Run it

```bash
npm install
npm run dev        # http://localhost:3000
npm run build      # static export in ./out
```

For a sub-path deployment such as GitHub Pages: `NEXT_PUBLIC_BASE_PATH=/MDCraft npm run build`.

## Stack

Next.js (static export), React, TypeScript, Tailwind CSS, `marked` and `DOMPurify`. No backend.

## Data

Notes are stored in your browser's `localStorage`. Clearing site data deletes them, so use Export backup now and then.

## License

MIT
