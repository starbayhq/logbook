# Quick Log

One key opens a small window for a quick log. The same key hides it again.

- If the window is hidden, behind others or on another workspace, the key brings
  it to where you are, with the cursor in the last entry.
- If it is in front, the key hides it. The next time it is there at once.
- Esc saves and closes it. The key then opens a new one, which takes a moment longer.
- Ctrl+O, or **Open in a full window** in the menu, goes on with the same page in a
  full window, and closes this one.
- Whatever you start in it is an entry in Logs, also while you look at a folder.
  Your other notes can be searched and read in it, but not changed. Settings and
  all else are in the full window only.

It is the ordinary app in a window of its own, so it has the same notes and the
same sign-in as your browser. You need Chrome, Chromium, Brave or Edge, and
Logbook at an address that this computer can open. In a tab of the browser, the
same address opens all of Logbook.

First put the script where you keep your own programs:

```sh
install -D desktop/logbook-entry ~/.local/bin/logbook-entry
```

## Hyprland

You need a version with settings in Lua. This was tested with 0.57. The key
is Alt+A, if that is free. `hyprctl binds` lists the ones in use. On Omarchy, add
this line to `~/.config/hypr/bindings.lua`:

```lua
o.bind("ALT + A", "Quick Log", "~/.local/bin/logbook-entry https://ADDRESS")
```

Without Omarchy, add this one to `~/.config/hypr/hyprland.lua`:

```lua
hl.bind("ALT + A", hl.dsp.exec_cmd("~/.local/bin/logbook-entry https://ADDRESS"))
```

There are no window rules to add. The script tells Hyprland about its window
when it opens it: floating, in the middle, 860 by 580. To change the size, change it in the
script and close the window once.

## GNOME, KDE and others

Add a custom shortcut in the keyboard settings that runs
`logbook-entry https://ADDRESS`, with the full path to the script. There it can
only open the window, not hide it, and each press opens another one. Close it
when you are done.

## macOS and Windows

These two are not tested yet. As above, the key can only open the window.

- **macOS:** in Shortcuts, make a shortcut with the action Run Shell Script, and
  give it the key Option+A:
  `open -na "Google Chrome" --args --app="https://ADDRESS/log?small"`
- **Windows:** in the Keyboard Manager of PowerToys, let Alt+A start `chrome.exe`
  with `--app=https://ADDRESS/log?small`.

## Undo it

Remove the line or the shortcut, close the window, and delete
`~/.local/bin/logbook-entry`. Your notes are not touched.
