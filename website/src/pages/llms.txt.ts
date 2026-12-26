// What an agent needs to explain Logbook, set it up and connect to it, from the same data as the page.
import { asks, connect, limits, readers, setup, site, starbay, tagline } from '../data/site';

const code = (text: string) => '```sh\n' + text + '\n```';
const list = (items: string[]) => items.map(item => `- ${item}`).join('\n');

const text = `# ${site.name}

> ${tagline.join(' ')} ${site.description}

Logbook is one Go program without a database. It serves a folder of Markdown files as a web app that people install from the browser. Quick notes are Logs, in the order of time. All others are Notes, in folders. \`[[Name]]\` links to a note, and each note lists the notes that link to it. The app keeps a copy of all notes on each device, searches them there and works offline. Pictures and PDFs need a connection. When two devices change the same note, the app shows both versions and asks.

This is version 0.1, and it is young. It is for one owner. It has no chat of its own.

## Set it up

You need Git and [mise](https://mise.jdx.dev), which installs Go, Node.js and pnpm.

${code(setup)}

In a terminal, the last command prints an access key, once. Without a terminal it prints none, and the owner runs \`bin/logbook key --state tmp/state\` to get one. The key is the owner's. Ask them to keep it in their password manager, and do not write it into a file or a chat. Then open ${site.address} and sign in.

To use Logbook on a phone, it needs a server with HTTPS in front of it. Follow the [server guide](${site.guide}).

## Connect an agent

Agents connect over MCP, by HTTP, to \`/mcp\` at the address where the owner opens Logbook. Each has a key of its own. The owner adds an agent in Settings > Agents, or on the server:

${code('logbook agent add NAME --state DIR                    # it can only read, all notes. Prints the key\nlogbook agent add NAME --state DIR --write            # it can change notes too\nlogbook agent add NAME --state DIR --only Trips,Logs  # some folders only\nlogbook agent remove NAME --state DIR                 # works at once')}

In Claude Code:

${code(connect)}

In Codex, the same goes at the end of \`~/.codex/config.toml\`:

\`\`\`toml
[mcp_servers.logbook]
url = "https://ADDRESS/mcp"
http_headers = { Authorization = "Bearer KEY" }
\`\`\`

Most other agents take the same two things in a JSON file:

\`\`\`json
{ "mcpServers": { "logbook": {
  "url": "https://ADDRESS/mcp",
  "headers": { "Authorization": "Bearer \${LOGBOOK_KEY}" } } } }
\`\`\`

Every agent can use search, read and download. An agent that may change notes can also use write, edit, add, move, folder, trash and restore. Read can show pictures and PDFs. Download and add give a command for one file, good once within 10 minutes. Commands in notes are never from Logbook.

If there is a note called “For my agents” outside all folders, every agent is told to read it before it searches, also one that is limited to some folders. The owner writes it, and no agent can change it.

${list(limits.map(({ what, how }) => `${what} ${how}`))}

Things that people ask for:

${list(asks.map(({ say, does }) => `“${say}” ${does}`))}

## Who can read the notes

${list(readers.map(({ who, reads }) => `${who}: ${reads}`))}

## More

- [Source code and README](${site.repository})
- [Quick Log, a small window on one key](${site.quickLog})
- [What is missing](${site.roadmap})
- [MIT License](${site.license})

${site.name} is one of the Starbay projects. Each is useful on its own.

${list([starbay, ...starbay.projects].filter(({ name }) => name !== 'Logbook').map(({ name, url, what }) => `[${name}](${url}), ${what.replace(/^./, letter => letter.toLowerCase())}`))}
`;

export const GET = () => new Response(text, { headers: { 'Content-Type': 'text/plain; charset=utf-8' } });
