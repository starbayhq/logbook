# Quick Log

One key opens a small window for a quick log. On Omarchy and Hyprland, the same
key hides it again.

- The first time, the cursor is in the last entry.
- If the window is hidden, behind others or on another workspace, the key brings
  it to where you are, as you left it.
- If it is in front, the key hides it. The next time it is there at once.
- Esc saves and closes it, or first leaves a search or the preview. The key then opens a
  new one, which takes a moment longer.
  What you wrote without a connection is sent the next time Logbook is open with one.
- Press Ctrl+O or choose **Open in a full window** to open the same page in a
  full window and close this one. Quick Log saves any files you just added on
  this computer first. If you see **The entry is ready**, press **Open in a full
  window** beside it.
- Whatever you start in it is an entry in Logs, also while you look at a folder.
  Your other notes can be searched, read and quoted in it, but not changed. Settings
  and all else are in the full window only.

It is the ordinary app in a window of its own, so it has the same notes and the
same sign-in as your browser. The key needs Chrome, Chromium, Brave or Edge, and
Logbook at an address that this computer can open. If you use Logbook in another
browser, sign in once in the window that opens. In a tab of the browser, the same
address opens all of Logbook.

## Start in Settings

Open **Settings > Capture**, or press Ctrl+K and then Q.

- **Try it** opens it now, in the browser you are in. The window you were in
  stays as it is.
- **Set up shortcut** has the steps for your desktop, with the address of
  your Logbook already in every command.

A browser cannot put anything on a key by itself, or see whether you did. So
Settings never says that the key is on. The command for Hyprland does check.

The rest of this page is for doing it by hand. Use your own address in place of
`https://ADDRESS`. No command has a key or a password in it.

## Omarchy and Hyprland

Run this in a terminal on the desktop where you want Quick Log:

```sh
curl -fsS https://ADDRESS/desktop/quick-log.sh | sh -s -- https://ADDRESS
```

It says what it will change and waits for Enter. It needs no sudo and no copy of
this repository, as your server has the script, in the version that belongs to it.
A command like this runs whatever that address sends, so use only the address of
your own Logbook. You can read the script first, at
`https://ADDRESS/desktop/quick-log.sh`.

1. It puts `logbook-entry` into `~/.local/bin`.
2. It looks at the shortcuts that Hyprland has now, and suggests Alt+A. If that is
   taken, it says by what and suggests another one. You can type your own, such as
   Super+J. A key that was set by its place on the keyboard, such as `code:38`, is
   read as on a US keyboard.
3. It adds one line to your settings. On Omarchy that is in
   `~/.config/hypr/bindings.lua`:

   ```lua
   o.bind("ALT + A", "Quick Log", "~/.local/bin/logbook-entry https://ADDRESS") -- from quick-log.sh
   ```

   Without Omarchy, it is in `~/.config/hypr/hyprland.lua`:

   ```lua
   hl.bind("ALT + A", hl.dsp.exec_cmd("~/.local/bin/logbook-entry https://ADDRESS"), { description = "Quick Log" }) -- from quick-log.sh
   ```

4. It lets Hyprland read its settings again, and says that it is done only when
   Hyprland lists the shortcut and has no new errors. Otherwise it puts
   everything back as it was. If you saved another change in the meantime, it
   keeps that change and says where to find the old file.

All other lines stay as they are. If a file is a link, as with dotfiles in a
repository, it stays a link, and what it leads to gets the line.

It changes only its own line, or one that you typed exactly as above, with or without
the words at its end. If you gave Quick Log a key in another way, or there is more
than one such line, the command says so and changes nothing. It also leaves settings
alone that it cannot write or that end with a `return`. It then shows the line for
you to add. Run it again after that, and it does the rest.

Run it once more to choose another key, to use another address, or to get the
`logbook-entry` of a newer Logbook. It changes its line then, and adds no second one.

You need a version of Hyprland with settings in Lua. This was tested with 0.57.
The address needs a name or an IPv4 address, as an IPv6 address such as `[::1]`
does not work here. If a proxy asks for a sign-in of its own before Logbook, the
command cannot get through it. Then install `desktop/logbook-entry` from the
repository and add the line yourself.

There are no window rules to add. `logbook-entry` tells Hyprland about its window
when it opens it: floating, in the middle, 860 by 580. To change the size, change it
in the script and close the window once. The command above says so before it
replaces a script that you changed.

## GNOME, KDE and others

These are not tested on a real desktop yet. First put `logbook-entry` into
`~/.local/bin`. This says first what it will do, and changes no settings:

```sh
curl -fsS https://ADDRESS/desktop/quick-log.sh | sh -s -- --program
```

Then add a custom shortcut in the keyboard settings that runs this. Most desktops
start it without a shell, so the `sh -c` is there to make sense of the `~`:

```sh
sh -c '~/.local/bin/logbook-entry https://ADDRESS'
```

There it can only open the window, not hide it, and each press opens another one.
Close it with Esc when you are done.

## macOS and Windows

These are not tested yet either. As above, the key can only open the window.

- **macOS:** in Shortcuts, make a shortcut with the action Run Shell Script, and
  give it the key Option+A:
  `open -na "Google Chrome" --args '--app=https://ADDRESS/log?small'`
- **Windows:** in the Keyboard Manager of PowerToys, let Alt+A start `chrome.exe`
  with `--app=https://ADDRESS/log?small`.

## Undo it

On Linux, this takes the line out of the settings of Hyprland again, if there is
one, and deletes `~/.local/bin/logbook-entry`. It also says first what it will do.
If something else in those settings uses the file, or it is a link, the file stays:

```sh
curl -fsS https://ADDRESS/desktop/quick-log.sh | sh -s -- --remove
```

If your server is gone, remove the line with `logbook-entry` in it and the file by
hand. On other desktops than Hyprland, also delete the shortcut where you added it.

Close the window if it is still open. Your notes are not touched.
