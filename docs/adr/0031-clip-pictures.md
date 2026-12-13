# 31. A clip keeps the page's pictures, through one proxy

Date: 2026-12-11

## Status

Accepted. One part of it is a privacy decision the owner should know about before it ships: the clip
talks to a second host, `images.weserv.nl`, which fetches the pictures.

## Context

A bookmark keeps the page's text and dropped its pictures. That was not an oversight: a remote picture is
never loaded, because the renderer refuses every image that is not a file on the device (`lib/markdown.ts`)
and the content policy names no image host (`img-src 'self' data: blob:`). A note that reaches out to a
stranger's server when it is opened tells that server when it was read, which is the opposite of what a
local-first notebook promises.

So the rule stayed and the clip had to change: fetch the pictures once, while the page is being clipped,
and keep the bytes on the device the same way a pasted picture is kept (`attach:<id>`,
`lib/attachments.ts`).

That ran into the policy a second time. `connect-src` names the hosts the app may talk to, and a page's
pictures live on whatever host the page chose. A `fetch` to one of those is refused by the browser before
it leaves. Two ways out: open `connect-src` to every host, or name one service that fetches pictures and
answers with CORS allowed.

## Decision

Name one service. `images.weserv.nl` is added to `lib/preview-hosts.json`, beside `r.jina.ai`, the reader
that already fetches the page itself. It is free, needs no key, sends `access-control-allow-origin: *`,
and takes the picture's address in its query string with a width, so what is stored is the size a note
draws at (`w=1200`) rather than a camera's original.

What the proxy sees, stated plainly because it is the cost of the feature: the address of every picture in
every clip. It does not see the note, the person, the device or the other notes, and the address it is
asked for is one the reader service has already been sent as part of the page. A person who would rather
not have this can keep the app offline while clipping: the note then keeps its link and says so.

The clip then, in order:

1. `picturesIn` finds the page's pictures, once each, resolved against the page (`lib/clip-pictures.ts`).
   A relative address is the page's own host; a `data:` picture is already in the text and is left alone.
2. `savePictures` fetches each one through the proxy with no credentials and no referrer, keeps the bytes,
   and caps what it keeps: 24 pictures, 10 MB each, 24 MB in total. A blob under 512 bytes is a tracking
   pixel, not a picture, and is dropped.
3. `rewritePictures` points the page's markdown at the copies on the device.
4. `pageText` keeps `attach:` pictures and drops what is still remote, and the note says in one line how
   many pictures were not kept (`picturesUnsaved`).

The cap and the line are the "offline-safe or clearly explained" half of the deal: a picture that could
not be fetched leaves a note that says so rather than a note that quietly lost half its photographs.

## Consequences

What a fresh clip now keeps: the page's text, its pictures on the device, its links, and its video as a
link (a note cannot hold a video; the link still plays). Ads are not a separate problem: the reader hands
back the article, not the page furniture. A picture the page repeats is stored and written once.

What still degrades:

- **The live editor shows a picture as a link.** Read mode draws it. This is not new for clips: a pasted
  picture behaves the same way today, and fixing it means drawing attachments inside the editor.
- **A site that refuses the proxy loses its pictures**, and the note says how many. The alternative was a
  policy that lets the app talk to any host, which is worse.
- **Animated GIFs may lose their animation** when the proxy resizes them.
- **A clip is capped** at 24 pictures and 24 MB; a long photo essay keeps its beginning and says so.
- **The proxy is a third party in the clip path**, which the owner should weigh against the app's
  local-first promise before this ships.
