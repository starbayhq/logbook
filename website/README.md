<h1 align="center">
  <picture>
    <source media="(prefers-color-scheme: dark)" srcset="public/brand/logbook-dark.svg">
    <img src="public/brand/logbook.svg" width="64" alt="">
  </picture><br>
  Starbay Logbook’s website
</h1>

<p align="center">
  <a href="https://logbook.starbayhq.com">Open the site</a> &nbsp; ✦ &nbsp;
  <a href="#run-locally">Run locally</a> &nbsp; ✦ &nbsp;
  <a href="#where-things-are">Where things are</a> &nbsp; ✦ &nbsp;
  <a href="../README.md#try-it">Try Logbook</a>
</p>

This folder builds the homepage of **Starbay Logbook**, a self-hosted notebook, for `logbook.starbayhq.com`. The log on the page runs on Logbook’s own code, so you can write in it before you install anything.
[Astro](https://astro.build) generates the static pages. The live site uses [Cloudflare Web Analytics](https://developers.cloudflare.com/web-analytics/) to count visits and measure page speed.

## Run locally

You need Node.js 22.23.4 or newer and pnpm 12.30.1. Run these commands from `website/`. The site has its own lockfile and builds independently of the [notebook app](../web/).

```sh
pnpm install --frozen-lockfile
pnpm dev
```

Open the [homepage](http://localhost:4321/). Changes appear as you save.

| Command | What it does |
| --- | --- |
| `pnpm build` | Builds the site into `dist/` |
| `pnpm preview` | Serves the built site |
| `pnpm check` | Compares the sample log’s source with Logbook and checks types |
| `pnpm run sync` | Copies the editor files from [Logbook](../web/src/) and records the source commit |
| `pnpm check:brand` | Compares the brand files with `../../starbay-branding` or `BRANDING_DIR` |
| `pnpm check:dist` | Checks the built files. With `--online` it also opens every link |
| `pnpm test` | Tests the built site in a browser. Run `pnpm exec playwright install chromium` once before |
| `pnpm shoot` | Takes pictures of the built page in light and dark, on a desktop and on a phone. With `--full` it takes the whole page |
| `pnpm pictures` | Takes the pictures of Logbook again. [AGENTS.md](AGENTS.md) says what it needs |

After changing any of the five files used by the sample log, run `pnpm run sync` and review the changes. Both `pnpm run sync --check` and GitHub Actions compare the copies without writing to them. Set `LOGBOOK_DIR` to use a different Logbook checkout for the editor or the pictures.

## Publish on Cloudflare

The [Wrangler configuration](wrangler.jsonc) serves `dist/` at `logbook.starbayhq.com` on the `logbook-website` Worker.

Automatic builds require the [Cloudflare Workers & Pages GitHub App](https://developers.cloudflare.com/workers/ci-cd/builds/git-integration/github-integration/#repository-access) to have access to `starbayhq/logbook`. In the organization’s **Installed GitHub Apps**, choose **Configure** for that app. If **Repository access** is set to **Only select repositories**, include `logbook` in the list.

In [Workers Builds](https://developers.cloudflare.com/workers/ci-cd/builds/advanced-setups/), choose `starbayhq/logbook`, production branch `main` and root directory `website`. Use `pnpm build` for the build and `npx wrangler deploy` for deployment. Set the [include path](https://developers.cloudflare.com/workers/ci-cd/builds/build-watch-paths/) to `website/*` so app-only changes can skip the build.

After pushing a change under `website/` to `main`, open the build history for `logbook-website`. Find the build triggered by your push, match its commit to the one you pushed and check that its version is serving traffic. Type a line in the [sample log](https://logbook.starbayhq.com/#write).

## Where things are

```text
src/pages/index.astro   the homepage
src/pages/llms.txt.ts   the same facts for agents
src/data/site.ts        names, descriptions, links and words that several files need
src/components/         header and footer, and the parts of the page
src/logbook/            Logbook’s own code for the log on the page, unchanged
src/assets/             drawings, pictures and fonts
src/styles/             colors, type and layout
scripts/                checks and tools
```

[AGENTS.md](AGENTS.md) has the rules, and says where the words, drawings and pictures come from.

## Design

The site follows the Starbay design rules: the Starship Dawn and Starship Day palettes, Fraunces and Literata for reading, and Instrument Sans for controls. `src/styles/colors.css`, the fonts and everything in `public/brand/` are unchanged copies from Starbay’s branding files. Change them there first.

## License

The code and text are available under the [MIT License](../LICENSE). The Starbay names and logos are not part of it. The typefaces have their own license, the SIL Open Font License 1.1, in each folder of `src/assets/fonts/`.
