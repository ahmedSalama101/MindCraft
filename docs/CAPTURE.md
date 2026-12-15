# Capture: getting things into MindCraft

The cheapest real gain in this app is intake: a note should be one gesture away from whatever you are
reading. This page is the honest state of that, per platform, plus the URL contract every route in it
uses.

## The contract

Everything here is a query string on the app's own URL. There is no server to take a POST, because the app
is a static export: a share is a GET, and the page turns it into a note.

| URL | What it does |
| --- | --- |
| `/?title=<title>&text=<text>&url=<link>` | Creates one note, named after the title, or the first line of the text, or the site the link came from, and opens it. The link is put under the text unless the text already carries it. |
| `/?action=new` | Opens a new note, the same as the **+** button. |
| `/?action=search` | Opens the command palette, which is where search lives. |
| anything else | Nothing happens. The app's own parameters (`?debug=1`) are left alone. |

Sharing the same page twice opens the note it is already in; it does not make a second one. The check is on
the notebook: a note with this title **and** this body, in the space that is open. A title alone is not
enough, because two different notes can share a name. If the note's body has been edited since, the share no
longer matches it and a new note is made.

Two devices sharing the same link are not covered: they keep separate stores and nothing here syncs, so each
device gets its own note, which is the correct outcome today.

A share carries up to the note's own limit, 2,000,000 characters (`lib/limits.ts`); anything past it is
dropped rather than refused, and the link is dropped with it if it no longer fits.

The parameters are removed from the address bar as soon as the note exists, so a reload, a bookmark or a
back button does not make the note a second time.

## What works where

| Platform | Share sheet | Launcher shortcuts |
| --- | --- | --- |
| Android, Chrome | Yes. MindCraft appears in the share sheet once it is installed. | Yes: long-press the icon for **New note** and **Search**. |
| ChromeOS, Chrome | Yes, once installed. | Yes, where the shelf shows app shortcuts. |
| Windows/macOS/Linux, Chrome | No. Desktop Chrome does not offer a web share target, so MindCraft cannot appear in the system share sheet. | Not applicable. |
| iOS/iPadOS, Safari | No. Safari does not implement the Web Share Target API. See below. | No. |
| Firefox | No. | No. |

The rows above are what the browsers implement, not something the app can change: `share_target` is
declared in `public/manifest.webmanifest` and the browser either honours it or does not.

## iOS, honestly

There is no way for a web app to appear in the iOS share sheet. What exists is an iOS **Shortcut**, which
can take a share and open a URL:

1. In Shortcuts, make a shortcut that accepts URLs and text.
2. Add **URL Encode** for the text and the link.
3. Add **Open URLs** with
   `https://<your-mindcraft-host>/?text=<encoded text>&url=<encoded link>`.

Two limits are worth knowing before you rely on it:

- A Shortcut opens the URL in the browser. On iOS a web page in Safari and an installed web app keep
  **separate storage**, so the note lands in the browser's notebook, not in the installed app's. Nothing in
  the app can bridge that; only a native app could.
- If you use the app in Safari as your only copy, the Shortcut works as expected, and the note is in the
  same notebook as everything else you write there.

## Offline

A share is a navigation, and a navigation the browser already made once is answered from the cached app
shell when the network is gone, so sharing while offline still creates the note on the device. Nothing
about a share leaves the device: the text goes straight into the local notebook.

## Testing it by hand

Open the URLs above directly in the browser. `/?title=Hello&text=From%20the%20share%20sheet&url=https%3A%2F%2Fexample.com`
is the one the automated suite uses (`e2e/capture.spec.ts`), and the parsing is covered by
`lib/intake.test.ts`.
