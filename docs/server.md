# Logbook on a server

Logbook is one program. It needs a folder for the notes, a folder for its
state, and something in front of it that speaks HTTPS. These steps are for
Linux with systemd. They use `/srv/notes` for the notes. Yours can be anywhere,
also in a home folder.

## Start it

On the server, start in an empty folder. Get the program, the unit and the checksums
of the latest [release](https://github.com/starbayhq/logbook/releases).
For an ARM processor, replace `amd64` with `arm64` in both steps.

```sh
release=https://github.com/starbayhq/logbook/releases/latest/download
curl -fLO "$release/logbook-linux-amd64"
curl -fLO "$release/logbook.service"
curl -fLO "$release/SHA256SUMS"
sha256sum --check --ignore-missing SHA256SUMS
```

Check that **both** the program and `logbook.service` say `OK`. The command skips
the program for the other processor. Only then rename the one you downloaded.

```sh
mv logbook-linux-amd64 logbook
```

Or build it yourself. Get the code and the tools on your computer, as the first two steps
of [Build it yourself](../README.md#build-it-yourself) do. For a release, run `git checkout`
with its number, such as `v0.3.0`. Then build the app, and the program that has it inside.
For an ARM processor, write `arm64` in place of `amd64`:

```sh
(cd web && mise exec -- pnpm install && mise exec -- pnpm build)
CGO_ENABLED=0 GOOS=linux GOARCH=amd64 mise exec -- go build -trimpath -o bin/linux/logbook .
scp bin/linux/logbook deploy/logbook.service you@server:
```

Put both in place on the server:

```sh
sudo install -m 755 logbook /usr/local/bin/logbook
sudo install -m 644 logbook.service /etc/systemd/system/logbook.service
```

If there are no notes yet, make the folder first. In place of `you`, write the user
that Logbook will run as:

```sh
sudo install -d -m 700 -o you /srv/notes
```

Open the unit with `sudoedit /etc/systemd/system/logbook.service`. Set `User` to
the user who owns the notes. Put the folder with the notes in `ExecStart`, `BindPaths`
and `RequiresMountsFor`. If it is on a disk of its own, the last one makes Logbook wait
for that disk. Then close the notes to other users of the server, and start it:

```sh
sudo chmod 700 /srv/notes
sudo systemctl daemon-reload
sudo systemctl enable --now logbook
curl --retry 5 --retry-connrefused http://127.0.0.1:1248/healthz # says ok
```

It starts again by itself after a failure and after a restart of the server. It
can write to the two folders and nowhere else, and it cannot see the rest of
the home folders. `journalctl -u logbook` shows its log, which never has a note
or a key in it.

Logbook needs hard links, so keep both on an ordinary Linux disk, not on
a FAT stick or a network share.

## The first key

Run this as the user in the unit, or with `sudo`.

```sh
logbook key --state /var/lib/logbook
```

It prints the key once. Keep it in your password manager. The same command makes a new
key later. It signs every device out and removes every passkey, so that nobody who got
in before can come back with one. The notes that are on a device stay there. Sign in
with the new key and add your passkeys again. A download that is running still finishes,
and agents keep their keys.

## HTTPS

Logbook listens only on the server itself. On that computer you can use
`http://localhost:1248`. On other devices Logbook needs an HTTPS address of its
own, not a folder of another site. Use a certificate the browser trusts. If you
click past a warning, you may be able to sign in but the browser cannot save the
app for offline use. Check **Settings > General > This device**.

With [Tailscale Serve](https://tailscale.com/docs/features/tailscale-serve),
only devices in your tailnet can reach it, as far as its access rules let them.
They still have to sign in. `sudo tailscale serve --https=8444 off` undoes it.

```sh
sudo tailscale serve --bg --https=8444 http://127.0.0.1:1248
tailscale serve status                  # shows the address
```

Other apps may answer at the same name on other ports. They cannot use your
sign-in: it is kept in storage that belongs to Logbook's port, and not in a cookie,
which every port would get. Only type the access key at Logbook's own address.

Such an app can also ask the browser for your Logbook passkey, because a passkey
belongs to the host name and not to the port. It cannot sign in to Logbook with it:
the browser writes the full address into what the device signs, and Logbook takes a
passkey only from the address where it was added. But it can replace or delete the
passkey on your device. If that happens, or after a change of the name, the port or
http to https, sign in with the access key and add the passkeys again.

With Caddy, `reverse_proxy 127.0.0.1:1248` in a site of its own is enough.
Another proxy must pass on the `Host` header, set `X-Forwarded-Proto` to `https`
and let requests of 50 MB through, which can take a slow phone half an hour. In
nginx that is `client_max_body_size 50m`. Some addresses have the name of a note or a
file in them, so these show up in its log if it keeps one. It must not ask for a
password of its own (Basic auth), because that takes the header the app needs.

Let Logbook's HTML through unchanged. Compression is fine. If a proxy adds a
script or rewrites the page, the browser cannot match it to the app it is
installing. It keeps the previous offline copy if it has one.

Passkeys need the exact address too. If the proxy changes `Host`, leaves out its
port or does not set `X-Forwarded-Proto`, Settings says so and adds none. The
access key works all the same. In nginx, use `proxy_set_header Host $http_host`,
because `$host` leaves out the port.

An open window keeps one request waiting for up to 25 seconds, so that changes
appear at once. A proxy must allow that long for an answer. Caddy, Tailscale and
nginx do so by themselves. In nginx, `proxy_read_timeout` has to stay above 25
seconds. If it is shorter, everything still works, but changes can take 20
seconds to appear.

## Add an agent

Use [Settings > Agents](../README.md#ai-agents) in the app, or do it here, again as the
user in the unit. This lets Pilot read and change the notes in `Projects`, and read the note
`For my agents`. Without `--write` it can only read, and without `--only` it gets all notes:

```sh
logbook agent add pilot --only Projects --write --state /var/lib/logbook
```

The command prints the key and what the agent can do. It works at once, without a
restart. Give every agent the address where you open
Logbook yourself, followed by `/mcp`, also an agent on the server itself. When it
links to a note, it uses the address it is connected to. With
`http://127.0.0.1:1248/mcp` everything else works too, but its links open only on
the server. Files that agents add or save go through `/mcp/file`, so a proxy that lets
only some paths through needs that one too. The [README](../README.md#ai-agents) shows
the rest: limits, settings and taking a key away.

Logbook's log says when an agent has added as much as it may for now, and when agents
can change nothing because the disk has only about 1 GB left.

## Update, and go back

In **Settings > General**, look under **About**. It shows the last release, also
for a server built after it. The commit ID beside it says exactly what runs.
Press it to see the commit on GitHub. **+ local changes** means there were
uncommitted changes when the server was built.

Press the version to open the [release notes](https://github.com/starbayhq/logbook/releases).
They say what changed and what to do before updating. [Download and rename the
program](#start-it), or build it yourself. Before building, get the release in the
folder with the code.

```sh
git fetch --tags
git checkout vNUMBER # as on the page of the release
mise install
```

Once the new program is on the server, keep a copy of the old one and swap them.

```sh
sudo cp -p /usr/local/bin/logbook /usr/local/bin/logbook.before
sudo install -m 755 logbook /usr/local/bin/logbook
sudo systemctl restart logbook
curl --retry 5 --retry-connrefused http://127.0.0.1:1248/healthz # says ok
logbook version # says exactly which build it is
```

What you write during the restart waits on your device. On each device, open
the list of notes and press **Update** when it appears. Other windows of the
same browser may then offer **Reload**. If you see **Not saved**, keep the
window open and save a copy with **Download**. Free some space, then press
**Try again** before updating.

To remove an attachment in **Settings > Files**, the app and server must both
support checking the file list. An older window may report a server problem
when you try. Update or reload that window, then open **Files** again. With an
older server you can still browse the list in the new app.

Before going back, wait for **Synced** on each device. If a note says
**Needs review**, check both versions. An older server can accept a delayed
save after you’ve already undone that edit in another window.

To go back, restore the old program and restart Logbook.

```sh
sudo mv /usr/local/bin/logbook.before /usr/local/bin/logbook
sudo systemctl restart logbook
```

## Back up

Sync is not a backup: a mistake reaches every device too. Copy both folders
every day, and keep the copies on another machine. Logbook can keep running, but a note
that moves at that moment can be missing in the copy. If that must not happen, stop it
first. With `umask`, other users of the server cannot read the copy.

```sh
sudo sh -c 'umask 077; tar -C / -czf logbook-$(date +%F-%H%M).tar.gz srv/notes var/lib/logbook'
```

The state has what your notes said before they changed, so keep it as private as the
notes. With it your devices also stay signed in. Without it they see another notebook, and
what they had not sent yet must be downloaded from each of them by hand.

If only a few notes are damaged, unpack the backup somewhere else and copy back just those.

To restore everything, keep a copy of the newer notes first. Every device takes over the
restored ones, even where its own copy is newer. Only what it had not sent yet still comes
to the server then. On a new server, install the program and the unit as above, but do not
start it. Then put both folders aside, or what is newer than the backup gets mixed into
the history of your notes:

```sh
sudo systemctl stop logbook
sudo mv /srv/notes /srv/notes.old       # if there is one
sudo mv /var/lib/logbook /var/lib/logbook.old   # the same
sudo tar -C / -xpzf logbook-2027-01-31-0900.tar.gz
sudo systemctl enable --now logbook
curl --retry 5 --retry-connrefused http://127.0.0.1:1248/healthz # says ok
```

An old state also knows old keys and passkeys. If you made a new key, took one
from an agent or removed a passkey since the backup, do that again.

Try a restore once before you need it.

## Come from another app

To add notes to a running Logbook, [import a ZIP](../README.md#bring-your-notes).
Zip only the folder of notes and their files. Keep the state folder private.
To bring back an entire server, follow [Back up](#back-up).

The server checks one ZIP at a time in a hidden folder beside the notes. Cancel
or sign out to discard a preview. It expires after 15 minutes. If the connection
drops when you confirm, press **Check import**. The server remembers the result
for 15 minutes after it creates the folder. After a restart or a longer wait,
look for the folder first.

To use an existing folder as the whole notebook, try a copy on the computer
that has the notes. This uses a different port so another Logbook can keep running.

```sh
cp -a ~/Notes ~/notes-trial
logbook serve --listen 127.0.0.1:1249 --vault ~/notes-trial --state ~/notes-trial-state
```

Open <http://127.0.0.1:1249> there and sign in with the key that it prints. New entries go
to `Logs`, or to the folder in `--entries`:

| You come from | `--vault` | `--entries` |
| --- | --- | --- |
| Obsidian | The vault | The folder you use for new notes, such as `Inbox` |
| ZenNotes | The vault | `quick`, or rename that folder to `Logs` first and leave this out |
| JotDown | The folder with your notes | `.` |

If quick notes are in a folder inside your other notes, give the whole folder to
`--vault` and the inner one to `--entries`.

If your app can export Markdown, keep pictures and folders beside the notes.
Import the ZIP or unpack it into a new folder on the server.

- In [Notion](https://www.notion.com/help/export-your-content), choose **Markdown & CSV**
  with the subpages. A database becomes a CSV file, which your agents can search and the
  app cannot. Choose **Latest first** in the list to see titles instead of long file names.
- In **Joplin**, choose **Markdown + Front Matter**, which keeps the tags. A to-do of Joplin
  is a whole note, and **Open tasks** finds only lines such as `- [ ] Call Sam`.
- In [Bear](https://bear.app/faq/export-your-notes/), choose **Markdown** and keep the
  tags. A link to a heading is `[[Trip/Breakfast]]` there and `[[Trip#Breakfast]]` here,
  so change those.
- For plain text, save a copy of each file as UTF-8 with a name ending in `.md`.

[Obsidian’s free Importer](https://obsidian.md/help/import) can make Markdown files
from [Apple Notes](https://obsidian.md/help/import/apple-notes) on a Mac,
[Google Keep](https://obsidian.md/help/import/google-keep) from a Google Takeout ZIP,
[Evernote](https://obsidian.md/help/import/evernote) from an ENEX file and
[OneNote](https://obsidian.md/help/import/onenote) from a Microsoft account or a
`.onepkg` file. Import into an empty Obsidian vault, check the notes and copy that
folder into Logbook’s folder.

An agent that may change your notes can clean up what came. After Notion, ask it: *Use
move to remove the long ID at the end of the names of the notes and folders in Imported.
Keep names that are the same apart, check the links, and tell me what was lost.* If it can
run commands too, it can also make notes from an ENEX file or a Takeout ZIP of up to 50 MB
that you add to a note. Look at some of the notes before you delete the export.

Only `.md` and `.markdown` files are notes. **Settings > Files** lists the other
files, also outside `assets/`. In the folders you allow, an agent can read notes,
other text files, PDFs and pictures in PNG, JPEG, GIF and WebP, and save any file on
its own computer.

A folder called `trash`, or `Trash`, at the top or in the folder for new entries is
Logbook's own trash. If you have notes in one that you use, give it another name first.

Logbook skips hidden files and folders such as `.obsidian`, and symbolic links. What else
it skips is under [Limits](../README.md#limits).

Import keeps links as written. Check links from the root of the old notebook
and short links to files that share a name. Include the folder to tell two notes
apart, as in `[[Projects/Crew]]`. Names under `aliases` at the top of a note do
not work in links. In `[[…]]`, a `#` begins a heading. For a `#` in a file or folder name,
use `%23` in a Markdown link, as in `![Bay](Images/Bay%20%232.png)` or
`[the pier](Plan%232.md#Pier)`.

A Mac can save the é of a name as an e and a separate accent. It looks the same, but a
link does not find that note. On a Linux server, install `convmv` and give the copy
the usual names with `convmv -r -f utf8 -t utf8 --nfc --notest ~/notes-trial`.

When you are happy, sign out of the trial and stop it. What you wrote in it is in the copy,
so take over what you want to keep. Then give the real folder to `--vault` and a new one to
`--state`, because the old one knows only the copy.

**To go back,** stop Logbook and open the old app. Your files are where they
were, and only what you or your agents changed has changed, and the links to what was
moved. What you deleted is in
`trash/`. A note whose path is so long that it could not come back from there
does not go to the trash. Give it a shorter one first.

If a move stops with a disk error, look in both places before trying again.
The same file can still have both names.

**What may run beside it on the same folder.** Other editors may. Logbook
notices what they change. If you changed the note too, it puts both together, or
asks you if it cannot tell what goes where. Close a note there before you write in it
here, because the other editor may not look before it saves. A folder sync such as
Syncthing may too. Its conflict copies show up as notes. A script that waits for changes
has to watch the folder and not one file, because each save puts a new file in the place
of the old one. It should leave out names that begin with a dot. Logbook uses them for a
moment while it saves.

When only links change in a note after a move, its file gets the time from before and one
second, but none in the future. So the note keeps its place in the list, and a backup sees
that it changed.

If another program saves in the very moment in which Logbook does, it depends on the
system. On Linux with an Intel, AMD or ARM processor of 64 bits, Logbook looks at what it has
just replaced. If that is a newer save, it puts it back and deals with your changes in the same
way. A Mac and some drives, such as those in the network, cannot do that. There, a save by
another program in the last instant before Logbook's own is lost. On every system, Logbook
puts a new file in the place of the old one, so what a program writes later into a file that
it kept open is lost too. A move, the trash and a restore replace nothing on any system: if
another program puts a file there meanwhile, both stay. If it writes into the note itself,
the note has the new text, as at any other time.

After a crash during a save, look in the trash for a note whose name starts with
`logbook-`. It may have what another editor saved at the same time. If the path
is too long, look at the top of the trash or beside the original note.

**What may not.** A second Logbook, and the server or the sync of your old app,
such as a ZenNotes server. They keep copies of their own and can put an old text
over a new one.
