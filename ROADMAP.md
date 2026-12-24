# Roadmap

Writing comes first. Everything here has to earn its place, and a later version
must not make an earlier one slower.

## 0.1, now

Done and tested on made-up notes: the server, sign-in, the editor, preview, the
calculator, tasks, names of notes and files to choose from after `[[`, search,
entries, folders, making, renaming and moving them, trash, the offline app,
sync, changes from elsewhere that appear at once, keeping both versions when two
devices change one note and showing the words that differ, pictures, PDFs and
other files, a list of them that shows which ones no note uses, passkeys, saving
pages from the browser and from Android's share menu, and agents over MCP, which
also look at pictures, read PDFs and add files.

Still to do:

- A security review of everything by somebody who did not write it.
- A limit for all that agents write and add together. A note can have up to 2 MB and a
  file up to 50 MB, but an agent that may write can still fill the disk.

## 0.2, faster and easier

- Names of files after `[[` without a connection too. The app has to keep the list
  of files on the device for that.
- Sync that asks only for what changed. Today every device asks for the whole
  list, which is fine for 5,000 notes.
- Pinned notes.

## 0.3, a longer memory

- Agents that only suggest, for notes where you want the last word.
- History of a note.
- Backlinks, daily notes, all tasks in one place, templates.

## Later, maybe

- Currency rates in the calculator. They need a request to another service, so
  they stay off until there is a good way to ask.
- Keeping pictures and PDFs on the device, for when there is no connection.
- Search on the server for very large folders.
- Working together with the rest of Starbay.

## Not planned

Several owners, live editing by several people, plugins, a graph, publishing,
separate phone apps and a second AI chat.
