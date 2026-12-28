/**
 * The words that more than one file needs: the page, its tags, the manifest and llms.txt.
 * Every claim was checked in Logbook's source at the commit in src/logbook/commit.txt.
 */

import sky from './sky.json' with { type: 'json' };

/** The page, its tags and llms.txt take the tagline from here. The share image has it from
    Starbay's branding (tools/generate.mjs), and `pnpm check:brand` says when the two differ. */
export const tagline = ['Your notebook.', 'Always at hand.'] as const;

/** The flat sky of the drawings, also behind the header and in the browser's own bars. scripts/draw.mjs writes it. */
export { sky };

/** What the drawings show, for people who do not see them. Look at it when the drawings change. */
export const drawing = 'A computer and a handheld show the same notebook, beside a steaming coffee on a wooden dock. Behind them the sun rises over a wooded bay with a rocket and a lit cabin.';

const name = 'Starbay Logbook';
const repository = 'https://github.com/starbayhq/logbook';

export const site = {
  name,
  title: `${name} · ${tagline.join(' ')}`,
  description:
    'Logbook is a notebook that you run yourself. It works on your phone and computer without a connection, keeps your notes as plain Markdown files, and lets your AI agents use them.',
  previewAlt: `${name}. ${tagline.join(' ')} Beside the words, the sun rises behind the pages of an open logbook on the water.`,
  repository,
  guide: `${repository}/blob/main/docs/server.md`,
  build: `${repository}#build-it-yourself`,
  bring: `${repository}#bring-your-notes`,
  quickLog: `${repository}/blob/main/docs/entry-window.md`,
  roadmap: `${repository}/blob/main/ROADMAP.md`,
  releases: `${repository}/releases`,
  license: `${repository}/blob/main/LICENSE`,
  address: 'http://127.0.0.1:1248',
  maker: { name: 'Arpit Jalan', website: 'https://www.arpitjalan.com/', github: 'https://github.com/arpitjalan', x: '@arpitjalan' }
} as const;

/** Starbay and its projects, for the footer and llms.txt. */
export const starbay = {
  name: 'Starbay',
  url: 'https://www.starbayhq.com',
  what: 'The home of all four',
  tagline: 'Build your starship. Call it home.',
  /** In the order of Starbay’s homepage. */
  projects: [
    { name: 'Pilot', url: 'https://pilot.starbayhq.com', what: 'Your AI agent' },
    { name: 'Outpost', url: 'https://outpost.starbayhq.com', what: 'Your always-on server' },
    { name: 'Logbook', url: 'https://logbook.starbayhq.com', what: 'Your notebook' },
    { name: 'Deck', url: 'https://deck.starbayhq.com', what: 'Your Linux workstation' }
  ]
} as const;

/** From “Try it” in Logbook's README, with other line breaks. */
export const setup = `curl -fLo logbook \\
${repository}/releases/latest/download/logbook-linux-amd64
chmod +x logbook && mkdir -p notes
./logbook serve --vault notes --state state`;

/** From “AI agents” in Logbook's README, with other line breaks. */
export const connect = `claude mcp add --transport http \\
  logbook https://ADDRESS/mcp \\
  --header "Authorization: Bearer KEY"`;

/** Things to say to an agent, and what it does then. */
export const asks = [
  { say: 'What did Ines say about the tide?', does: 'It searches your notes and answers from them.' },
  { say: 'Make a note of the open tasks in my logs.', does: 'It finds them and writes a new note.' },
  { say: 'Add the thermos to my packing list.', does: 'It adds one line. The rest stays as it was.' }
] as const;

export const limits = [
  { what: 'A key of its own.', how: 'Remove the agent, and its key stops.' },
  { what: 'Only what you choose.', how: 'All notes, or some folders. It can only read them, until you let it change them too.' },
  { what: 'Your version stays.', how: 'What you wrote stays in the history when an agent changes it, and in the trash when it deletes it. You can both write in one note at the same time.' },
  { what: 'You see what it did.', how: 'A note says when an agent wrote last. Press there to see what differs from your version, or to take yours back. The app also lists the last 100 changes.' }
] as const;

export const readers = [
  { who: 'You', reads: 'After you sign in with your access key or a passkey.' },
  { who: 'Whoever controls the server', reads: 'The notes are ordinary files there, and Logbook does not encrypt them. Use a machine that you trust.' },
  { who: 'Whoever can open your device', reads: 'Each device keeps a copy of your notes until you sign out. Use a screen lock and an encrypted disk.' },
  { who: 'Your agents', reads: 'Only what you let them see. What an agent reads goes to whoever runs its model.' }
] as const;
