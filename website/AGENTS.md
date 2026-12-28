# Working on the Starbay Logbook website

- Work from `website/`. The notebook app lives in [../web/](../web/). Keep the setup and agent commands in sync with [Logbook’s README](../README.md).
- Keep one homepage that people read in about two minutes. No handbook and no blog.
- Claim only what Logbook does today, and check it in its source. Be exact about who can read the notes. Say that nobody from outside has reviewed its security until that changes.
- Follow Starbay's brand guides. Short sentences, curly quotes, sentence case, no em dashes and no praise.
- Never change the logos, colors, fonts, `src/styles/base.css` or the files in `src/logbook/` here. Copy them again with the scripts below.
- The log on the page must feel like Logbook, by keyboard and by touch. Without JavaScript the page shows a finished example.
- Nothing from other servers, no tracking code and nothing that moves by itself. The live site uses Cloudflare Web Analytics, so don’t claim that it has no analytics.
- Keep private paths, names and notes out of texts and pictures.
- Run the checks in the README, and look at the page in both themes on a phone and a desktop.
- Ask the owner before you commit, push or publish.

## Where things come from

- **Words** that more than one file needs, the tagline and the description of the drawing are in [src/data/site.ts](src/data/site.ts). [llms.txt](src/pages/llms.txt.ts) uses the same data as the page.
- **Logo, colors and fonts** are copies from Starbay’s branding folder. After a change there, run `pnpm brand`, and `pnpm check:brand` to compare. The default folder is `../../starbay-branding`. Set `BRANDING_DIR` to use another location. The tagline is also in its `tools/generate.mjs`, for the share image, and the check says when the two differ.
- **The drawing** is made by `node scripts/draw.mjs`: four files `src/assets/art/dock-{day,dawn}{,-phone}.svg` and the color of their sky in `src/data/sky.json`. To use other files, keep these names, the sizes (2000 × 1200, and 1300 × 1252 for phones) and the flat sky behind the words. The tests check that the words stay clear of it. Its description for people who do not see it is `drawing` in `src/data/site.ts`.
- **The log one can write in** runs on Logbook’s own code in `src/logbook/`, unchanged. `pnpm run sync` copies it again and notes the commit. Review changes to [Editor.svelte](../web/src/Editor.svelte) against [src/scripts/editor.ts](src/scripts/editor.ts) by hand.
- **The pictures of the app** are real, with made-up notes. Build Logbook, then run `pnpm pictures`, and look at each one before you publish it.
