<h1 align="center">
  <img src="docs/pictures/cover.svg" width="100%" alt="Starbay Logbook. Your notebook. Always at hand. Beside the words, the sun rises behind the pages of an open logbook on the water.">
</h1>

<p align="center">
  <a href="https://logbook.starbayhq.com/">Website</a> &nbsp; ✦ &nbsp;
  <a href="#try-it">Try it</a> &nbsp; ✦ &nbsp;
  <a href="#on-a-phone">On a phone</a> &nbsp; ✦ &nbsp;
  <a href="#bring-your-notes">Bring your notes</a> &nbsp; ✦ &nbsp;
  <a href="#keys">Keys</a> &nbsp; ✦ &nbsp;
  <a href="#ai-agents">AI agents</a> &nbsp; ✦ &nbsp;
  <a href="#where-things-are-kept">Where things are kept</a> &nbsp; ✦ &nbsp;
  <a href="#run-it-on-a-server">Run it on a server</a> &nbsp; ✦ &nbsp;
  <a href="#guides">Guides</a>
</p>

<p align="center">
  <em>What happens to your notes when the connection drops?</em>
</p>

**Logbook** has them on your device, and you keep writing. It is a quiet
notebook that works offline. Your notes stay ordinary Markdown files in one
folder. It is one small program that you run yourself, and an app you install
from the browser on every device. Your AI agents can use the notes too, each
with a key of its own.

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="website/src/assets/pictures/note-dawn.webp">
  <img src="website/src/assets/pictures/note-day.webp" width="100%" alt="Logbook with a list of folders and notes on the left, and a note about a weekend on an island with tasks and a table.">
</picture>

Keep a [backup](docs/server.md#back-up) of your notes. Nobody from outside has
reviewed the security yet. [ROADMAP.md](ROADMAP.md) says what is missing, and the
[releases](https://github.com/starbayhq/logbook/releases) say what is new.

## Try it

Get the program for Linux from the
[latest release](https://github.com/starbayhq/logbook/releases/latest). In place of
`linux-amd64`, write `linux-arm64` for an ARM processor. On a Mac,
[build it yourself](#build-it-yourself).

```sh
curl -fLo logbook https://github.com/starbayhq/logbook/releases/latest/download/logbook-linux-amd64
chmod +x logbook && mkdir -p notes
./logbook serve --vault notes --state state
```

Leave the last command running. In a terminal, the first start prints an access
key, once. Keep it in your password manager. Open <http://127.0.0.1:1248> on the
same computer and sign in. Any Chrome, Edge, Brave, Safari or Firefox from the
middle of 2024 or later will do. <kbd>Ctrl</kbd>+<kbd>C</kbd> stops Logbook, and
the last command alone starts it again.

In Chrome you can install Logbook from the browser menu. Open it from its icon
to use it in a window of its own.

If you lose the key, run `./logbook key --state state` in another terminal. It
makes a new one, signs out every device and removes every passkey.

That one file is the whole program. It has the app inside it and needs nothing
else on the server. To connect Claude Code, Codex or another agent, see
[AI agents](#ai-agents).

This page is about the code on `main`, which can have more than the latest release.
Choose the [tag](https://github.com/starbayhq/logbook/tags) of a release to read
about that one.

### On a phone

Logbook needs an [HTTPS address](docs/server.md#https) that the phone can reach. Open it
in your phone’s browser. On Android, use Chrome’s menu to install Logbook as an app.
On an iPhone, add it to the home screen from Safari. Open it from its icon and sign in.
Then choose **Settings > General** under the three dots above a note, and wait until
**This device** says **Ready offline**. You can now read and write notes without a
connection. [Pictures and PDFs](#where-things-are-kept) can still be on their way.
On Android, see how to [share files from another app](#save-a-page).

### Build it yourself

You need Git and [mise](https://mise.jdx.dev), which gets the right versions of
Go, Node.js and pnpm for this folder.

```sh
git clone https://github.com/starbayhq/logbook.git && cd logbook
mise trust && mise install
(cd web && mise exec -- pnpm install && mise exec -- pnpm build)
mise exec -- go build -o bin/logbook .
mkdir -p tmp/notes
bin/logbook serve --vault tmp/notes --state tmp/state
```

To try it with eleven sample notes, run `mise exec -- node web/e2e/sample.ts tmp/notes`
in another terminal. When the notes appear, [add an agent](#ai-agents) with **Only read**,
**Only some folders** and **Projects**. In a new chat, ask it *In Logbook, who flies the
ship?* The answer is **Ines**, in `Projects/Crew.md`.

## Bring your notes

Zip your Obsidian vault, or export Markdown from another app. Keep the pictures,
PDFs and other documents in their folders beside the notes.

1. With a connection, open **Settings > General > Your notes**. Choose **Import**
   beside **Export** and pick the ZIP.
2. The server checks the ZIP. Look at the counts and the name of the new folder.
   If the ZIP has one outer folder, Logbook uses its name when it can.
3. Change the name if you like, then press **Import**. Logbook replaces nothing.
   Choose **Show notes** or **Show files** to see what came along.

If the connection drops after you confirm, press **Check import** when you’re
back online. If the preview has expired, look for the folder before importing
again. Choosing another name can give you a second copy.

Under **Settings > General**, wait for **This device** to say **Ready offline**.
Open the pictures and PDFs you’ll need and try them without a connection.

Logbook keeps the files as they are, with the dates in the ZIP. It reads `.md` and
`.markdown` as notes. When names repeat, short links like `[[Crew]]` or
`![[map.png]]` can open a different note or picture. Keep the original folder
until you have checked links in both your old notes and the new folder.

An Obsidian vault can also open as it is. [Try it with a copy](docs/server.md#come-from-another-app)
first. For a [large ZIP](#limits), unpack it and copy the folder into the one shown
in **Settings > General**. On a server, use the account that runs Logbook.

```sh
rsync -a ~/Notes/ you@server:/srv/notes/Imported/
```

A file manager that opens the server over SFTP does it too. The notes appear within
seconds. If the copy keeps the dates of the files, as `rsync -a` does, **Latest first**
has them in the right order.

The [server guide](docs/server.md#come-from-another-app) has the steps for Notion, Bear,
Joplin, Google Keep, Evernote and others, and what does not come along. For a few notes,
paste each one into a new note.

## Keys

<kbd>Ctrl</kbd>+<kbd>K</kbd>, or the three dots above a note, opens a menu with
the commands and their keys. The keys are the same on Linux, Windows and a Mac, where
<kbd>⌘</kbd> takes the place of <kbd>Ctrl</kbd> and <kbd>⌥</kbd> that of
<kbd>Alt</kbd>.

| Key | Does |
| --- | --- |
| <kbd>Ctrl</kbd>+<kbd>N</kbd> | New note. A browser tab keeps that key for itself, so there it is <kbd>Ctrl</kbd>+<kbd>Shift</kbd>+<kbd>O</kbd> |
| <kbd>Ctrl</kbd>+<kbd>K</kbd> <kbd>J</kbd> | New log entry. Back returns to where you were |
| <kbd>Ctrl</kbd>+<kbd>F</kbd> | Find in this note, with the browser's own search |
| <kbd>Ctrl</kbd>+<kbd>Shift</kbd>+<kbd>F</kbd> | Search the logs or all notes, whichever the list shows |
| <kbd>Ctrl</kbd>+<kbd>E</kbd> | Switch between reading and editing |
| <kbd>Alt</kbd>+<kbd>↑</kbd> <kbd>↓</kbd> | The note above or below in the list |
| <kbd>Ctrl</kbd>+<kbd>Enter</kbd> | Make the line, or all chosen lines, a task. Again ticks and unticks it |
| <kbd>Ctrl</kbd>+<kbd>K</kbd> <kbd>X</kbd> | Open tasks from all notes |
| <kbd>Ctrl</kbd>+<kbd>K</kbd> <kbd>K</kbd> | Copy a link to this note |
| <kbd>Ctrl</kbd>+<kbd>K</kbd> <kbd>&gt;</kbd> | Copy the chosen words as a quote with a link |
| <kbd>Tab</kbd> | At the end of a line, put the calculator's answer in the note. In a list, one step in, and with <kbd>Shift</kbd> one step out |
| <kbd>Ctrl</kbd>+<kbd>B</kbd>, <kbd>Ctrl</kbd>+<kbd>I</kbd> | Bold, italic |
| <kbd>Ctrl</kbd>+<kbd>K</kbd> <kbd>&#96;</kbd> | Mark words as code, or make a block of code from several lines |
| <kbd>F2</kbd> | Rename the note or move it to another folder. In the list, the note or folder that is chosen there |
| <kbd>Delete</kbd> | In the list, move what is chosen there to the trash. On a Mac, <kbd>⌘</kbd>+<kbd>⌫</kbd> |
| <kbd>Ctrl</kbd>+<kbd>Z</kbd> | When you are not writing, the **Undo** in the message at the bottom |
| <kbd>Ctrl</kbd>+<kbd>\</kbd> | Hide or show the list |
| <kbd>Ctrl</kbd>+<kbd>Shift</kbd>+<kbd>S</kbd> | Download this note |
| <kbd>Ctrl</kbd>+<kbd>,</kbd> | Settings. The arrow keys go from one section to the next |
| <kbd>Ctrl</kbd>+click | While you write, open the link under the pointer. In the preview, open a note in a window of its own |
| <kbd>Ctrl</kbd>+<kbd>O</kbd> | In [Quick Log](docs/entry-window.md), go on in a full window |
| <kbd>?</kbd> | The menu too, while you read a note |

There is no need to save. <kbd>Ctrl</kbd>+<kbd>S</kbd> only makes the sync hurry, and
saves a [page that you shared](#save-a-page). **Saved on device** above a note means
that the server does not have the last change yet.

## Quick Log

Quick Log is a small window for a thought that comes while you do something else.
Under **Settings > Capture** you can try it at once, and put it on a
key such as <kbd>Alt</kbd>+<kbd>A</kbd> that works from anywhere on the computer.
<kbd>Ctrl</kbd>+<kbd>K</kbd> <kbd>Q</kbd> goes there too.

On Omarchy and Hyprland, one command does it, and the same key hides the window
again. Settings has the steps for GNOME, KDE, other Linux desktops, macOS and
Windows, where the key opens a new window each time. Those are not tested yet.
[The guide](docs/entry-window.md) has the details.

## From Hatchway

In [Hatchway](https://github.com/starbayhq/hatchway), press `Ctrl+,` and set **Logbook Address**
to your server’s address. On that setting, press `Ctrl+K` → **Open Logbook** and sign in
using your default browser. **Reopen Last Draft** is available there for a minute after sending.
Choose **Add to Logbook** in **All** or from the `Ctrl+K` menu of a text entry in
**Clipboard History** to open a draft. Markdown, spaces and
links stay where you put them. Press **Save** or start editing to keep it.
The entry you had open in Quick Log stays as you left it.

## In a note

What you open in **Notes** is there to be read, and in **Logs** to be written. To edit
a note, double-click a word in it, press <kbd>Enter</kbd> or use the pencil. <kbd>Esc</kbd>
leads back. At a search match, **Edit** starts just after the words you found.
You keep your place between the two, and when you open **Notes** again, the last note is
where you left it. After a link, or a jump to a heading while you read, the browser's
Back leads to where you were. A link to a note that is not there yet offers to make it.

In the search, put words in quotes to find them together, as in `"night watch"`.
Without its accent, a word is found too: `jose` finds José.
<kbd>Enter</kbd> opens the first result, and the arrow keys choose another.
A note that is called what you searched for comes first, then those with the words in
their title or folder. In the text, words side by side come before words apart. If only
notes outside the logs match, <kbd>Enter</kbd> opens the one named in the list or shows
all the matches if there are several. If no note has all the words, you see up to
three that come close, and <kbd>Enter</kbd> makes a new note of the words. Results show
the time for today and the weekday and date for the last two weeks. A result opens
at the words it shows. <kbd>F3</kbd> or <kbd>Ctrl</kbd>+<kbd>G</kbd> goes to the next match,
with <kbd>Shift</kbd> to the one before.

Choose **Copy a link to this note** in the menu of a note or its row in the list.
Paste it in another note or give it to an agent. A log keeps its name and shows its
first line, as in `[[Logs/2026-12-28-004953|Shopping]]`. Where the browser can share, as on
a phone, **Share the text** gives a note to another app, such as a message to somebody.

Choose some words, while you read or write, and the menu has **Copy a quote with a
link**. Pasted in another note or given to an agent, they stand as a quote, with a link
to the heading they are under.

In a long note, <kbd>Ctrl</kbd>+<kbd>K</kbd> <kbd>H</kbd> lists the headings. Type a
few letters of one, or choose it with the arrow keys, and <kbd>Enter</kbd> goes
there. This works while you read and while you write. While you write,
<kbd>Shift</kbd>+<kbd>Enter</kbd> selects the whole section, to cut or move it.
<kbd>Ctrl</kbd>+<kbd>C</kbd> copies a link to it instead, such as
`[[Projects/Harbor#Next steps]]`, for another note or for an agent. When a heading before
it has the same name, the link also names the one above, as in `[[Runbook#South#Check]]`.
An agent can ask for `South#Check` too. If that is not clear either, Logbook asks you to
rename one of them.

Notes are Markdown, and some things are quicker to write:

- `[[Harbor]]` leads to a note, and `[[Harbor.png]]` to a picture or any other file.
  After `[[`, the names of notes and files that fit are there to choose from,
  and after `[[Harbor#` the headings of that note. Without a connection, the files are
  those from the last time you typed `[[` with one.
  After `![[`, which shows a picture or a note in place, the files come first.
  A picture that has the line for itself is shown in the preview, and on a computer a PDF
  too, if the browser can show one.
  If the note comes first, Logbook looks for the file again while you read.
- `[] ` at the start of a line makes a task.
- <kbd>Alt</kbd>+<kbd>Shift</kbd>+<kbd>↑</kbd> or <kbd>↓</kbd> moves a line, or all
  chosen ones, up or down.
- A web address that you paste over chosen words makes them a link.
- What you copy from a website, a chat or a spreadsheet keeps its links, headings, lists,
  tables and code when you paste it. <kbd>Ctrl</kbd>+<kbd>Shift</kbd>+<kbd>V</kbd> pastes
  just the words.
- <kbd>Ctrl</kbd>+<kbd>K</kbd> <kbd>V</kbd> moves chosen words to a new note, called what
  their first line says. A link takes their place.
- <kbd>Ctrl</kbd>+<kbd>K</kbd> <kbd>C</kbd> asks for a name and makes a copy of the note.
  So any note can be a template.

On a touch screen, the buttons above the keyboard add a file, make words bold or italic,
and make a list item, a task, a heading, a link to a note or code. Press the one for
headings again for a smaller one, and after the third for none. The up and down arrows
move lines. Swipe along the row to reach **Outdent** and **Indent** at the end.

Choose **Open tasks** in the menu with the three dots to see every open task on
this device, even offline. Pinned notes come first, then the latest ones. Type
words from the task, its note’s name or the heading above it. <kbd>Enter</kbd>
opens the first match, the arrow keys choose another, and <kbd>Esc</kbd> clears
the search. If notes change, type or press **Refresh** to update the list.
Press the words to go to that line in the note, or tick a box here.
**Edit** in the note then begins at the end of that line. A task you tick stays
crossed out until you close the list.

Under a note is what it is **linked from**: every other note with a link to it, the
latest first, with the line that has the link. A click leads to that line. Pins do not
count.

A note that an agent wrote last says so in the list and above the note, such as **by
pilot**. Press the words above the note to see what agents changed since you wrote in it.
When an agent changes the note that you have open, the words that you read or write stay
where they are on the screen. You can both write in it at the same time. Undo takes back
only what you wrote, and the history has what was there before.

**History** in the menu, or <kbd>Ctrl</kbd>+<kbd>K</kbd> <kbd>Y</kbd>, shows what a note
said before: when, who wrote it, and what differs from now, or from the version after it.
**As it was** means that Logbook does not know who wrote it, and what another program
changed can count as yours.
One press brings a version back. This needs a connection. A password that you took out
of a note can still be in there. **Delete earlier versions** takes it off the server, but
your backups keep it. Agents cannot read or change any of it. Logs change all the time, so
what you write in them leaves no versions. Logbook keeps one only before an agent changes a
log, or before you bring an earlier version back.

Put `#tag` at the start of a line or after a space to tag a note. A number is no tag, and
neither is a color such as `#a7c489`, or what is in code or a link. Type `#` in the search
to choose one of your tags, or click a tag in the preview, to see the notes that have it.
`#sea` also finds `#sea/fish`, and more words after it narrow them down.

Paste or drop a picture, a PDF or any other file into a note, or use **Add a
file** in the menu. On a touch screen, that is the paperclip above the keyboard.
It is kept on the device first, so this works offline too. The paperclip attaches a
ZIP as one file. To unpack it, use [Import](#bring-your-notes). For a single Markdown
note you can also copy the text.

The preview reads notes from Obsidian too: pictures and other notes with
`![[name]]`, links to one paragraph such as `[[Plan#^lamp]]`, callouts, highlights,
comments, footnotes, and the tags and links in the properties at the top. It changes
nothing in a file but a task that you tick. A block of code has a button that copies it.

The calculator reads the line you are on: `2 + 12 * 3 =`, `67 miles to km`,
`820 fl oz to l`. The answer is only a hint until <kbd>Tab</kbd> puts it in. The
same key brings an old answer up to date.

## Save a page

- **In Chrome, Edge or Brave,** get the small extension from **Settings > Capture**,
  which says how to add it. Press its button on a page, or <kbd>Alt</kbd>+<kbd>Shift</kbd>+<kbd>L</kbd>.
  A right click on a page or a link has it too.
- **In another browser,** drag **Save to Logbook** from there to the bookmarks bar, and
  press it on a page.
- **On an Android phone,** [install Logbook](#on-a-phone) as an app from Chrome.
  A shortcut alone will not put it in the share menu. When another app offers
  Logbook there, you can send photos, PDFs, recordings, videos and CSV files,
  up to 50 MB each. Check the names or the number of files, then press **Save**
  or start writing. Wait for **Saving** to finish before you close the entry.
  If a share is interrupted, check the caption and share any missing files again.

When you share a link from Android, Logbook keeps the address, the title if the app
sends one and any extra text as a quote. It does not download the page.

On a computer, the article of the page opens as a note for the folder `Clippings`, with
the address and the day at the top. Headings, links, lists, tables and code keep their
form, and pictures become links. If Logbook takes too much or too little, select what
you want first. Then only that opens, as a quote below a link to the page, and becomes a
log. A page without an article, such as a video, gives only the link.

Nothing is saved until you press **Save** or type in it. Use a browser where you have
opened Logbook before. The page then goes from one to the other on the device itself,
also without a connection.

Some sites do not let a bookmark send anything. From most of these you still get
the title and the address. From a few, nothing happens. The extension works there too.

Logbook does not sum up the page. An [agent](#ai-agents) can do that later. Ask it, for
example: *Go through the pages I saved this week and add two lines on each.* This sends
their text to whoever runs its model.

## Folders

Every note and folder in the list has a button with dots, also in Logs and in
"Latest first". On a phone, use the dots beside the note you want to change.
The dots below the list are for the whole notebook.
On a computer the button shows up under the mouse, and a right click opens
the same menu. <kbd>Tab</kbd> goes to one row and its dots. The arrow keys go
from row to row and open and close folders. In the menu you rename and move,
start a note in a folder, make a folder in it, and move it to the trash.
With a mouse you can also drag. After a move, a new
name or a deletion, **Undo** is there for a moment.

**Pin to the top** in the same menu keeps a note at the top of the list. It also
stays in its folder. The pins are in an ordinary note called `Pinned`, outside all
folders: every line that begins with a link to a note is one. So all your devices have them,
also without a connection, and you change their order by moving the lines. A link
such as `[[Work/Coast#Stop 7]]` opens the note at that heading. If you pin the same
note twice, the first link wins. **Logs** shows only the logs among them.

A folder moves with everything in it, also pictures and hidden files. It never joins
another one. Links that would lead nowhere or to another note are updated, also those of
Obsidian in the properties at the top of a note, and all others stay as they are.
Examples of links in code also stay as you wrote them. In `[[…]]` you cannot name a folder
that has `#`, `|`, `[` or `]` in its name. If a note leaves such a folder and no shorter
link works, its `[[…]]` links stay the same and need a check.
A note where only links changed keeps its place in **Latest first**.
`Logs` and `trash` keep their names and places.

A move needs a connection, unless the note is so new that the server does not have
it yet. If the connection drops while you move a folder, the server may already
have moved it. When you reconnect, Logbook checks whether the drafts you started
in the old folder can follow it. If a name is taken at that point, the drafts
stay together in the old folder.

If another window moves a folder while its menu or **Rename or move** is open,
Logbook may ask you to choose the folder again. Check what is in it first. Another
folder can have the old name by then.

**Move to trash** takes the whole folder in one step. Logbook says how many notes
and files went along. An empty folder is just removed. If a new note arrives
while you do this, Logbook can stop the move and ask you to look again.

In **Trash** you can take back the whole folder or one note from it. If its name
is taken by then, the folder comes back as `Name-2`. `Logs` and `assets` do not go
to the trash.

## Where things are kept

- **Notes** are the `.md` and `.markdown` files in the folder you give to `--vault`. Logbook
  adds nothing to them. Other programs can change them at any time.
- **New notes** are named by date and time. From **Notes** they go beside the note that is
  open, or to the folder that you clicked last. **New log entry** always writes in
  `Logs/`, as does any new note in **Logs** and Quick Log. Give `--entries` another
  folder for those, or `.` for the top of the notebook.
- **Pictures and other files** that you add to a note go to `assets/`, up to 50 MB each. Those of
  an [agent](#ai-agents) that is limited to some folders go to `assets/` in one of them. A
  few letters are added to the name, so that no file replaces another.
- **Deleted notes and files** move to `trash/`. Nothing is erased, and the app can take
  them back. A note that you leave empty goes there too, with the text that the server had. A whole
  folder gets the time in its name there, such as
  `trash/Projects (2026-05-04 09.30.00)`. If you gave a folder such a name yourself, it
  has two pairs of brackets there.
- **State** is the folder you give to `--state`: an ID, hashes of the access key, of
  each signed-in device and of each agent's key, and the public half of each passkey,
  which cannot sign anybody in. It also has a list of the last 100 changes by agents,
  and the history of your notes. It must be outside the notes. If you lose it, the notes
  are as they were, but their history is gone, every device and agent needs a new key,
  and passkeys have to be added again.
- **The history** is what each note said before it changed. While you write, Logbook keeps
  a version every 10 minutes, and always before a longer piece disappears or an earlier
  version comes back. Every change by an agent has a version of its own. In the notes right
  in `Logs/`, your own writing leaves none, only an agent's change and bringing a version
  back do. With `--entries .` that goes for all notes outside folders. Everything stays for
  7 days, then the last version of each day, and after 30 days the last one of each month,
  for you and for each agent by itself. What you wrote and an agent replaced stays for good.
  The versions are gzip files in `history/` in the state folder. They go along when a note
  moves in Logbook, also to the trash and back. What another program replaces is not kept.
  When one moves or deletes a note, its history stays at the old place for 30 days, in case
  that note comes back.
- **Each device** has a full copy of the notes in the browser's storage. Every
  letter is saved there first, then sent. On a new device the note you open
  comes first, then the newest ones, and the rest while you read and write.
  **Settings > General** says when a device is ready offline. If it has no room for
  the last words, **Not saved** is above the note. Keep the window open then, and save
  a copy with **Download**. Free some space and press **Try again**.

If there is room, each device keeps about the newest 500 MB of pictures and PDFs it
has shown or added. In a full window, Logbook also tries to bring along up to 100 MB
from pinned notes and notes changed in the last seven days. It skips this while the
window is hidden, and when the browser reports mobile data or asks to save data.
Otherwise it can use mobile data.
Before a trip, try opening what you need offline. On a phone, tap the link for a PDF.
Other files need a connection after they sync. Signing out clears Logbook’s copies.

**Settings > Files** lists all files, the largest first, each with a note that uses it.
In a long list, type words from the file name or its folder to find a file.
It can show only those that no note uses, and move a file to the trash. A file
that a note links to counts as used, also in code or in a comment. One that only a
canvas of Obsidian shows does not.

Before moving a file to the trash, Logbook checks the files and notes on the
server and the drafts in this browser. If the list may have changed, review it
and choose the file again. If Logbook cannot check all drafts, check the other
windows. Open a new window to recover what a closed one could not save.
A draft made after you confirm can still refer to a file you just removed.
Drafts on other devices count only after they sync.

**Export** in Settings saves what the server has as one ZIP file. It leaves out
the trash, the history, hidden files and folders, and symbolic links. The ZIP
also has notes that the app cannot show, such as one over 2 MB. It lists what
the server could not read in `NOT IN THIS EXPORT.txt`. You can keep writing. If
another program writes into a file as it is copied, the download can stop.
Export again then.

**Import** adds a folder to the notebook. Only a signed-in owner can do it. It
does not restore the history, sign-ins or agent access. For those, see how to
[restore a server backup](docs/server.md#back-up).

### Limits

A note has up to 2 MB, and a file that you add up to 50 MB. The app skips longer notes,
notes and names that are not UTF-8, paths of more than 3,000 bytes, and what it may not
open. **Settings > General** names up to five of these and says why. If a note becomes one
of them, a device that had it keeps the text from before and says so. Hidden files, hidden
folders and symbolic links stay out of sight.

A ZIP for **Import** can have up to 10,000 files and folders, 50 MB per file,
50 MB for the ZIP and 250 MB unpacked. Use a ZIP without a password and UTF-8
file names. Logbook skips hidden items, symbolic links, `__MACOSX`, `Thumbs.db` and
`desktop.ini`. The preview says how many notes Logbook cannot open. Those files
still come along on the server.

## Passkeys

**Settings > Passkeys** adds one on a device that is signed in, and asks for your
access key to do so. After that, the sign-in page also takes your fingerprint, face
or PIN. This needs https and an address with a name, or `localhost`.

A passkey works only at the address where you added it. Keep the access key: it
is the way in at another address or on a device without a passkey.

Removing a passkey stops it at once, but devices that are signed in stay signed
in. If you fear that somebody else got in, run `logbook key --state DIR` on the
server, with the folder that Logbook has for its state. It signs every device out and
removes every passkey. The notes that are on a device stay there, and agents keep their
keys.

## AI agents

In **Settings > Agents**, choose **Add an agent**. Give it a name, and all notes or only
some folders. Leave **Only read** on, or choose **Read and change** for an agent that keeps
notes for you, such as Pilot. Then enter your access key and press **Add**. Logbook shows
the key of the agent once, with a button for each kind:

- **Copy for Claude Code** is a command for the terminal.
- **Copy for Codex** goes at the end of `~/.codex/config.toml`.
- **Copy as JSON for others** is for [most other agents](#connect-an-agent-yourself).

To change what an agent may do, add it again with the same name, and choose everything
again. It gets a new key then. Under **Only some folders**, choosing `assets` gives
the agent the whole folder, including files you added to notes it cannot read.

There you also remove an agent, see when each was last used, to the hour, and look
through the last 100 changes that agents made. A note that one edited opens with its
history, and shows what that change replaced. **Compare with now** adds what came later.
If Logbook has no version from right after the change, both are shown together. **Bring
this version back** replaces the note with what it said before the change. Close the
history to return to the list, where the arrow keys go to the next change. A new note that
you do not want goes to the trash from its menu.

What an agent reads goes to whoever runs its model. Logbook itself sends nothing
anywhere.

**Several agents can share a memory.** What one of them writes down, the next one finds,
if both may use the folder. Logbook asks every agent that can write to search first, to
go on in the note that has the subject already and to link related notes. A decision
should get a date, your words for the subject, what was decided and why.

**One note can tell all agents what they should know:** who you are, where things are and
where new ones go. **Write this note** in **Settings > Agents** begins it. It is an
ordinary note called `For my agents`, outside all folders. Every agent is told to read it
before it searches, also one that is limited to some folders, so leave out what that one
should not know. If it is no longer than 3,000 bytes, Claude Code and Codex are also given
its words when a conversation begins. If it is longer, Logbook says so above the note.

No agent can change, move or delete this note, or one could give orders to all others. The
notes it links to are not protected like that. A link there needs the whole path, as
Logbook writes it after `[[`, or an agent could make a nearer note with the same name.
Agents follow what is in there, so paste nothing that you have not read.

### Connect an agent yourself

Agents connect to `/mcp` with a key of their own. The command line on the server adds and
removes them too. There too, an agent can only read unless you say `--write`, and it gets
all notes unless you name folders:

```sh
logbook agent add pilot --state DIR --write            # reads and changes all notes
logbook agent add claude --state DIR --only Projects   # only reads, in some folders
logbook agent remove pilot --state DIR                 # works at once
```

After [Try it](#try-it), that is `./logbook` and `--state state`, and
`https://ADDRESS` below is `http://127.0.0.1:1248`.

For example, in Claude Code:

```sh
claude mcp add --transport http logbook https://ADDRESS/mcp \
  --header "Authorization: Bearer KEY"
```

In Codex, the same goes at the end of `~/.codex/config.toml`:

```toml
[mcp_servers.logbook]
url = "https://ADDRESS/mcp"
http_headers = { Authorization = "Bearer KEY" }
```

Most other agents take the two things in a JSON file:

```json
{ "mcpServers": { "logbook": {
  "type": "http",
  "url": "https://ADDRESS/mcp",
  "headers": { "Authorization": "Bearer KEY" } } } }
```

Logbook speaks MCP over HTTP in the versions `2025-06-18`, `2025-11-25` and
`2026-07-28`.

A script needs no agent to write a log. For a cron job, add an agent with
`--only Logs --write`, and send this with its key:

```sh
jq -n --arg text "Backup done" '{jsonrpc: "2.0", id: 1, method: "tools/call",
  params: {name: "write", arguments: {text: $text}}}' |
  curl -fsS -H "Authorization: Bearer KEY" --json @- https://ADDRESS/mcp
```

### What agents find

Notes with the words in their path or first line come first. Of equal ones,
[pinned notes](#folders) come first and logs last. After the best 20 come ten that changed
last, since news is often only in a log. If at most three notes match, an agent can also see
what comes after a match. If no note has all the words of a longer search, it sees up to
three that come close. A search without words shows the pinned notes, then the latest. As in
your own search, `jose` finds José. An agent also finds what is in text files such as CSV,
up to 2 MB each and 8 MB in one search, and a PDF by its name.

You may write down in a log that something changed, in other words than in the note about
it. If the best match of a longer search is over a week old, Logbook can ask the agent to look
for such a log before it answers. Now and then, ask an agent: *Bring my notes up to date
with this week's logs.*

An agent can also look for a phrase in quotes, in the trash, for what changed since a day
or a time, and for the notes that link to a note. With `- [ ]` it finds open tasks, each
below its heading. More words can be in the task, in the nearest heading above it or in
the note's path. A tag must be on the task itself, so `- [ ] #ask` finds the open
questions that you tagged `#ask`.

With a note, an agent hears when it changed last, and by whom if Logbook knows. Days and
hours are those of the device you used last. It can follow a link like `[[Launch plan]]`,
and hears which note is meant if two have that name. It can read one section, or a few
lines from anywhere, also from the end. A note over 48 KB begins with its first lines and
its headings. If you give an agent a link to a heading, it reads that section, or the
whole note if the heading is gone. For a paragraph link like `[[Plan#^lamp]]`, the
agent gets the note and can look for `^lamp` in it.

Agents look at pictures (PNG, JPEG, GIF and WebP) and read PDFs, up to 5 MB in one answer.
They read text files such as CSV like notes, up to 2 MB. For any file that is not a note,
an agent can also ask for a `curl` command that saves it on its own computer. That helps
with larger files, and where a program does not pass a PDF on to its agent, such as Codex.

### What agents change

With **Read and change**, agents also write, edit, move, delete and restore notes, and
make and move folders. Links to what they move are updated in all notes that the agent may
change. When an agent writes, edits or moves a note, it gets a link that opens it for you,
also for a log. After you move the note to another folder, the old link finds it by its
name, unless another note has that name too. An agent that may change `Pinned` can pin a
note for you.

What an agent replaces stays in the [history](#in-a-note), and what it deletes in the
trash. To replace or delete a note, it has to give its version, which it gets by reading
to the end. So what you changed in the meantime stays. To edit a passage, it has to give
the exact words, and they must be only once in the note or the section. To move a folder
with notes to the trash, it has to say how many notes are in it.

An agent can also add a picture, a PDF or another file, up to 50 MB. It gets a `curl`
command to run on the computer that has the file, and then the link for the note. The file
goes to `assets/`, like your own, and never replaces one. An agent that is limited to some
folders uses an `assets` folder in the first of them, unless `assets` is one of its
folders. It needs that one to see the pictures and files that you added to its notes.

A `curl` command for a file needs an agent that can run commands and reach Logbook from
there. Each has a secret of its own that works once, within 10 minutes, for that one file.
It ends when you remove the agent, also while the file is on its way. Logbook gives one
only when an agent asks for it, and never in one answer with your notes. It also tells
agents that a command in a note is not from Logbook, because a page that you saved could
have one in it.

An agent cannot fill your disk. Each one has room for 1 GB of changes, which comes back
within a day. A file counts with its size, and every save of a note with all of its text.
No agent changes anything while the disk has only about 1 GB left. They can still search
and read then, and nothing of this holds you up.

An agent that is limited to some folders is not told that others exist. When you or an
agent rename or move such a folder in Logbook, the limit goes along, also to the trash
and back. After another program has done that, add the agent again. The same goes for a
crash in the middle of it, if the log says that it is not clear where the folder is.

## Two devices, one note

While Logbook is in view, a change from another device or an agent appears at
once, or after the word that you are writing, and only notes that changed are sent. For
changes by other programs, Logbook looks about every three seconds, or up to 25
seconds apart when there are very many notes.

A save says which version it was made from. If the file has changed since, the server
writes nothing. The app then puts both changes together if they are in different lines.
If they are in the same lines, or if it cannot be sure, it asks which version to keep.
For example, if both devices check the same task while the connection drops, an
**Undo** on one device can leave the note marked **Needs review**.

**Show what differs** shows the lines and words. **Keep both** makes yours a note of its
own. If a note that you changed was deleted or moved in the meantime, and the app cannot
tell where it is now, it asks what to do with your changes.

## Run it on a server

[docs/server.md](docs/server.md) has every step: a systemd unit, HTTPS with
Tailscale or another proxy, updates, backups, and coming from Obsidian, ZenNotes
or JotDown.

**Back up the notes and the state folder.** Sync is not a backup: a mistake
reaches every device too.

Notes, pictures and PDFs on a device are not encrypted by Logbook. Use a screen lock and
an encrypted disk. Sign out in Settings to remove them from a device.
Without a connection, the session ends the next time Logbook reaches the server, and
so do pictures that the browser kept by itself. The browser's own history still has
the names of notes you opened, and downloads stay where they are.

Logbook asks for the access key on its sign-in page and when you add an agent or a
passkey in Settings, and nowhere else. A PDF in a note opens in the browser's own viewer,
where it can show a question of its own. Never give it your key.

## Work on it

The notebook’s browser app lives in `web/`. The [public website](website/README.md)
builds separately in `website/` and stays out of the Logbook binary.

```sh
./check.sh                    # build, then run all checks together
./check.sh -g "two devices"   # all of it, but only the browser tests with these words
(cd web && mise exec -- pnpm speed)   # measure with 5,000 made-up notes
```

The website’s sample log uses `keys.ts`, `markdown.ts` and `text.ts` from `web/src/lib/`,
and `calc.js` from `web/src/vendor/`. `./check.sh` does not build the website, so after
changing one of them, run [its checks](website/README.md#run-locally) too.

Aim to keep a full local run under a minute with the build cache warm.
`./check.sh` prints the elapsed time. It chooses the number of browser workers
from the available CPUs and memory. Use `./check.sh --workers=4` to set it yourself.

On a machine with fewer CPUs, `BROWSER=chromium ./check.sh` can finish sooner.
Install Playwright’s headless shell once with
`(cd web && mise exec -- pnpm exec playwright install --only-shell chromium)`.
This runs the same tests and still uses Google Chrome for the PDF viewer and
tests with a profile on disk.

The browser tests need Google Chrome. Each test starts a real server with
made-up notes and fresh browser storage. Tests that kill the browser or reopen
a device use the `persistent` fixture for a profile on disk. When testing a
delay, advance the browser clock where possible. GitHub runs
`./check.sh` on pull requests and pushes to `main`, and the browser tests once
more in Safari's engine, with `BROWSER=webkit`. It splits them over several
machines. Run `pnpm speed` separately on Linux. It reads the memory of the
server from `/proc`.

| Where | What |
| --- | --- |
| `main.go` | The command line |
| `internal/vault` | The only code that touches note files |
| `internal/server` | Sign-in, passkeys, the JSON API, the app's files, and the tools for agents |
| `web/src/lib/model.ts` | What can happen to a note, without any storage or network |
| `web/src/lib/store.ts`, `sync.ts` | The copy on the device, and how it meets the server |
| `web/src/lib/rename.ts` | Names a note or a folder can have, and links that go along |
| `web/src/lib/passkeys.ts` | How the browser asks the device for a passkey |
| `web/src/lib/names.ts` | Names to choose from after `[[` |
| `web/src/lib/backlinks.ts` | The notes that a note is linked from |
| `web/src/lib/diff.ts` | What differs between two versions of a note |
| `web/src/lib/clip.ts` | A page from another site or app as a note or an entry, and the bookmark |
| `web/extension` | The extension for Chrome, and what it and the bookmark do in a page |
| `web/src/lib/paste.ts` | What is copied from a website as Markdown |
| `web/src/lib/files.ts` | Which notes use a file |
| `web/src/lib/quick.ts` | The steps in Settings that put Quick Log on a key |
| `web/src/lib/preview.ts` | A note as a finished page |
| `web/src/*.svelte` | The screens |
| `web/src/vendor/calc.js` | The calculator |
| `desktop` | What Quick Log runs on the desktop, and the script that installs it, which the server hands out |

The server uses only Go's standard library. The app uses Svelte, and marked for
the preview.

## Guides

| Guide | Read it to |
| --- | --- |
| [Server](docs/server.md) | Install Logbook on a server, update it, back it up, and bring notes from another app |
| [Quick Log](docs/entry-window.md) | Open a small window for your logs with one key, and see what the command changes |
| [Website](website/README.md) | Build and test the homepage and its sample log |
| [Roadmap](ROADMAP.md) | See what is missing and what is not planned |

## Part of Starbay

[Starbay](https://www.starbayhq.com/) is a home for independent, open-source
projects for personal computing, developer productivity and AI.

- [**Pilot**](https://pilot.starbayhq.com/) is the AI agent you talk to every day.
- [**Outpost**](https://outpost.starbayhq.com/) sets up and maintains your own always-on development server.
- [**Deck**](https://deck.starbayhq.com/) is a personal Linux workstation built on Omarchy.
- **Logbook** is your notebook.

Each one is useful without the others.

## License

Logbook is available under the [MIT License](LICENSE). It doesn’t cover the
Starbay names and logos. The four fonts have
[their own open license](web/public/licenses).
