#!/bin/sh
# Puts Quick Log, the small window of Logbook, on a key of Omarchy or Hyprland, and takes it off again.
# It says what it will change, asks first, and needs no sudo. Settings > General has the command:
#
#   curl -fsS https://ADDRESS/desktop/quick-log.sh | sh -s -- https://ADDRESS
#   curl -fsS https://ADDRESS/desktop/quick-log.sh | sh -s -- --remove
#
# With --program it only puts logbook-entry into ~/.local/bin, for a desktop with keyboard settings of its own.
#
# In the settings of Hyprland it changes one line, which says where it is from. If Hyprland does not take it,
# everything is put back. All of it is in functions, so half a download does nothing.
set -u
export LC_ALL=C

config=${XDG_CONFIG_HOME:-$HOME/.config}/hypr
main=$config/hyprland.lua
bindings=$HOME/.config/hypr/bindings.lua # where Omarchy looks for it
program=$HOME/.local/bin/logbook-entry
settings_dir='' program_dir=''
system=Hyprland name='Quick Log'
at='' real='' nr='' old='' had='' was='' # the line there is: its file, number and text, with its keys and address
undo='' made=''

# Only these lines are ours: what this script writes, and the two of the guide, which people typed themselves.
# Any other line is the work of somebody else, also if it starts the same program.
mark=' -- from quick-log.sh'
runs='"~/\.local/bin/logbook-entry https?://[A-Za-z0-9._-]+(:[0-9]+)?/?"'
ours="^(o\.bind\(\"[^\"]+\", \"Quick Log\", $runs\)|hl\.bind\(\"[^\"]+\", hl\.dsp\.exec_cmd\($runs\)(, [{] description = \"Quick Log\" [}])?\))"

# The build puts desktop/logbook-entry here, so that one download has it all.
helper() {
  cat <<'end of logbook-entry'
@logbook-entry@
end of logbook-entry
}

say() { printf '%s\n' "$*"; }
stop() { say "$*" >&2; exit 1; }
short() { case $1 in "$HOME"/*) say "~${1#"$HOME"}" ;; *) say "$1" ;; esac; }
indent() { sed 's/^[[:space:]]*/      /'; }
usage() { stop 'Give it the address of Logbook alone, such as https://notes.example.com, or --remove.'; }

# super alt a, Super+Alt+A or ALT + SUPER + A as SUPER + ALT + A. Nothing if this script cannot set it.
normal() {
  printf '%s\n' "$1" | tr 'a-z+-' 'A-Z  ' | awk 'NR == 1 {
    for (i = 1; i <= NF; i++)
      if ($i ~ /^(SUPER|WIN|META)$/) super = "SUPER + "
      else if ($i ~ /^(CTRL|CONTROL)$/) ctrl = "CTRL + "
      else if ($i == "ALT") alt = "ALT + "
      else if ($i == "SHIFT") shift = "SHIFT + "
      else if (key == "" && $i ~ /^([A-Z0-9]|F[1-9]|F1[0-2]|SPACE)$/) key = $i
      else bad = 1
    if (!bad && key != "" && (super ctrl alt) != "") print super ctrl alt shift key
  }'
}

# ALT + A as people write it.
label() { say "$1" | sed 's/SUPER/Super/; s/CTRL/Ctrl/; s/ALT/Alt/; s/SHIFT/Shift/; s/SPACE/Space/; s/ *+ */+/g'; }

# Every shortcut that Hyprland has at this moment: SUPER + A, a tab and what it does. Those of a submap do not count.
# Some are set by the place of the key, such as code:38, which is read here as on a US keyboard.
shortcuts() {
  hyprctl binds 2>/dev/null | awk '
    function row(from, keys, i) { for (i = 1; i <= length(keys); i++) by[from + i - 1] = substr(keys, i, 1) }
    function put(mods) {
      if (!any || map != "") return
      if (code in by) key = by[code]
      if (int(mask / 64) % 2) mods = "SUPER + "
      if (int(mask / 4) % 2) mods = mods "CTRL + "
      if (int(mask / 8) % 2) mods = mods "ALT + "
      if (mask % 2) mods = mods "SHIFT + "
      print mods toupper(key) "\t" name
    }
    BEGIN {
      row(10, "1234567890"); row(24, "QWERTYUIOP"); row(38, "ASDFGHJKL"); row(52, "ZXCVBNM"); by[65] = "SPACE"
      for (i = 1; i <= 10; i++) by[66 + i] = "F" i
      by[95] = "F11"; by[96] = "F12"
    }
    /^bind/ { put(); any = 1; mask = code = 0; key = map = name = ""; next }
    {
      at = index($0, ": ")
      what = substr($0, 1, at - 1)
      gsub(/[ \t]/, "", what)
      value = substr($0, at + 2)
      if (what == "modmask") mask = value + 0
      else if (what == "keycode") code = value + 0
      else if (what == "key") key = value
      else if (what == "submap") map = value
      else if (what == "description") name = value
    }
    END { put() }'
}

# What is on these keys already, apart from the line there is.
taken() {
  mine=0
  [ "$(normal "$had")" != "$1" ] || mine=1
  shortcuts | awk -F '\t' -v keys="$1" -v mine="$mine" -v name="$name" '
    $1 != keys { next }
    mine && $2 == name { mine = 0; next }
    { print ($2 == "" ? "something without a name" : $2); exit }'
}

# Whether Hyprland has them for Quick Log.
listed() {
  shortcuts | awk -F '\t' -v keys="$(normal "$1")" -v name="$name" '
    (keys == "" || $1 == keys) && $2 == name { found = 1 }
    END { exit !found }'
}
gone() { ! listed "$had"; }

# Waits up to two seconds for it.
soon() {
  tries=20
  until "$@"; do
    tries=$((tries - 1))
    [ $tries -gt 0 ] || return 1
    sleep 0.1
  done
}

answers() { case $(hyprctl binds 2>/dev/null) in *modmask:*) ;; *) return 1 ;; esac; }
errors() { hyprctl configerrors 2>/dev/null; }
# Hyprland reads new settings by itself for most people, but not for all.
reload() { reply=$(hyprctl reload config-only 2>&1) && [ "$reply" = ok ]; }
# Whether it could read them, with no errors that were not there $before.
accepts() { now=; reload && now=$(errors) || return 1; [ -z "$now" ] || [ "$now" = "$before" ]; }

is_program() { [ -f "$1" ] && sed -n 2p "$1" | grep -q 'Quick Log, the small window of Logbook'; }

has_browser() {
  for one in omarchy-launch-webapp google-chrome-stable chromium chromium-browser brave brave-browser microsoft-edge-stable; do
    if command -v "$one" >/dev/null 2>&1; then return; fi
  done
  say 'It opens nothing yet: Quick Log needs Chrome, Chromium, Brave or Edge, and none of them was found.'
  return 1
}

# Whether hyprland.lua loads this module.
loads() { grep -Eq "^[[:space:]]*require.*[\"']$1[\"']" "$main"; }

# Finds the one line that this script may change, in the files that Hyprland reads.
look() {
  [ -f "$main" ] || return 0
  [ -r "$main" ] || stop "This script cannot read $(short "$main"). Nothing was changed."
  if loads default.hypr.omarchy && loads hypr.bindings && [ -f "$bindings" ]; then system=Omarchy; fi
  pattern="$ours( -- from quick-log[.]sh)?$"
  one=$(grep -nE "$pattern" "$main") two=
  [ $system = Hyprland ] || two=$(grep -nE "$pattern" "$bindings")
  if [ -n "$one$two" ]; then
    if [ "$(printf '%s\n' "$one" "$two" | grep -c .)" != 1 ]; then
      say 'There is more than one line for Quick Log, and this script cannot know which one to change:'
      printf '%s\n' "$one" "$two" | grep . | sed 's/^[0-9]*://' | indent
      stop 'Nothing was changed. Take out those that you do not want, and run this again.'
    fi
    nr=$one$two old=${one#*:}${two#*:}
    nr=${nr%%:*} had=${old#*\"} was=${old##*logbook-entry }
    had=${had%%\"*} was=${was%%\"*}
    case $old in *'"Quick Log"'*) ;; *) name= ;; esac
  fi
  if [ -n "$two" ] || [ -z "$one" ] && [ $system = Omarchy ]; then at=$bindings; else at=$main; fi
  real=$(readlink -f "$at")
  [ "$at" -ef "$real" ] && cp "$real" "$tmp/original" || stop "This script cannot read $(short "$at"). Nothing was changed."
}

# The files of settings that have this in any other line.
others() {
  [ -d "$config" ] || return 0
  also=$config
  [ $system = Hyprland ] || also=${bindings%/*}
  find -L "$config" "$also" -name '*.lua' -type f >"$tmp/lua" || stop "This script cannot read all of $(short "$config"). Nothing was changed."
  sort -u "$tmp/lua" | while IFS= read -r file; do
    [ -r "$file" ] || stop "This script cannot read $(short "$file"). Nothing was changed."
    skip=0
    [ "$(readlink -f "$file")" != "$real" ] || skip=${nr:-0}
    if awk -v skip="$skip" 'NR != skip && !/^[ \t]*--/' "$file" | grep -Eq "$1"; then short "$file"; fi
  done
}

line_for() {
  case ${old:-$at} in
    o.* | "$bindings") say "o.bind(\"$1\", \"Quick Log\", \"~/.local/bin/logbook-entry $url\")$mark" ;;
    *) say "hl.bind(\"$1\", hl.dsp.exec_cmd(\"~/.local/bin/logbook-entry $url\"), { description = \"Quick Log\" })$mark" ;;
  esac
}

# For settings that this script should not write. Once the line is there, it does the rest.
by_hand() {
  say "$1"
  if [ -n "$old" ]; then say 'Nothing was changed. Put this in place of the line for Quick Log, and run this again:'
  else say 'Nothing was changed. Add this line yourself, and run this again:'; fi
  say "$line" | indent
  exit 1
}

can_write() {
  [ "$(readlink -f "$at")" = "$real" ] && cmp -s "$real" "$tmp/original" || stop "$(short "$at") has changed since. Run this again."
  [ -w "$real" ] && [ -w "${real%/*}" ]
}

# Gives a file the text that comes in, and keeps the old one beside it until all is done.
swap() {
  if [ "$1" = "$program" ]; then
    : >"$2/new" && chmod 755 "$2/new" || return 1
  else cp -p "$1" "$2/new" || return 1; fi
  if [ -e "$1" ]; then
    # A copy can stop half way. Only a complete one may go back in place of the original.
    ln "$1" "$2/old" 2>/dev/null || { cp -p "$1" "$2/copy" && mv "$2/copy" "$2/old"; } || return 1
  fi
  cat >"$2/new" || return 1
  if [ "$1" = "$program" ]; then same_program
  else can_write || return 1; fi
  mv -f "$2/new" "$1"
}

# Puts $line in the place of the old one, or at the end. Without a $line, the old one goes.
write_settings() {
  [ -z "$old" ] || [ "$(sed -n "${nr}p" "$real")" = "$old" ] || stop "$(short "$at") has changed since. Run this again."
  settings_dir=$(mktemp -d "${real%/*}/.quick-log.XXXXXXXXXX") || stop "$(short "$at") could not be written."
  line=$line awk -v nr="${nr:-0}" '
    NR == nr { if (ENVIRON["line"] != "") print ENVIRON["line"]; next }
    { print }
    END { if (!nr) print ENVIRON["line"] }' "$real" >"$tmp/settings" && swap "$real" "$settings_dir" <"$tmp/settings" || stop "$(short "$at") could not be written."
}

put_program() {
  [ -n "$put" ] || return 0
  same_program
  [ -e "$program" ] || made=1
  mkdir -p "${program%/*}" && program_dir=$(mktemp -d "${program%/*}/.quick-log.XXXXXXXXXX") &&
    swap "$program" "$program_dir" <"$tmp/logbook-entry" || stop "$(short "$program") could not be written."
}

finished() { undo=; }

# A reload can take seconds. A later save belongs to the person who made it.
unchanged() { [ ! -L "$1" ] && [ -f "$1" ] && cmp -s "$1" "$2"; }

tidy() {
  [ -n "$2" ] || return 0
  if [ -n "$undo" ] && [ -f "$2/old" ] && [ ! "$2/old" -ef "$1" ] &&
    ! { unchanged "$1" "$3" && mv -f "$2/old" "$1"; }; then
    back=
    say "The old $(short "$1") is still in $(short "$2/old")."
    return
  fi
  rm -rf "$2"
}

# Runs at every end. If the work stopped half way, for whatever reason, the old files come back.
leave() {
  back=1
  tidy "$real" "$settings_dir" "$tmp/settings" >&2
  tidy "$program" "$program_dir" "$tmp/logbook-entry" >&2
  if [ -n "$undo" ]; then
    if [ -n "$made" ] && [ -e "$program" ] && ! { unchanged "$program" "$tmp/logbook-entry" && rm -f "$program"; }; then
      back=
      say "$(short "$program") has changed or could not be removed. It stays."
    fi
    if [ -n "$real" ] && ! reload; then
      back=
      say 'Hyprland could not read the old settings. Log out and in again.'
    fi
    [ -z "$back" ] || say 'Everything was put back as it was.'
  fi >&2
  rm -rf "$tmp"
}

# Asks, and leaves the words in $answer. When this script comes through a pipe, they are typed in the terminal.
ask() {
  printf '%s ' "$1"
  read -r answer <&3 || { answer=n; say; }
}

agree() {
  say
  ask 'Press Enter to go on, or n to stop:'
  case $answer in '' | [Yy] | [Yy][Ee][Ss]) ;; *) say 'Nothing was changed.'; exit 0 ;; esac
}

open_terminal() {
  case $0 in *quick-log.sh) exec 3<&0; return ;; esac
  (: </dev/tty) 2>/dev/null || stop 'Run this in a terminal, as it asks before it changes anything.'
  exec 3</dev/tty
}

# The question can stay on screen for a long time. Only replace or remove what we asked about.
same_program() {
  if [ -f "$tmp/previous" ]; then
    unchanged "$program" "$tmp/previous" && return
  elif [ ! -e "$program" ] && [ ! -L "$program" ]; then return; fi
  stop "$(short "$program") has changed since. Run this again."
}

# Says in $put what there is to do for the program.
check_program() {
  put='put a small program into'
  if [ -L "$program" ]; then
    is_program "$program" && [ -x "$program" ] || stop "$(short "$program") is a link to something else, or to something that cannot be started. Move it away first."
    put=
    cmp -s "$tmp/logbook-entry" "$program" || say "$(short "$program") is a link to another version than the one of this Logbook. It stays as it is."
  elif [ -e "$program" ]; then
    is_program "$program" || stop "$(short "$program") is something else. Move it away first."
    cp "$program" "$tmp/previous" || stop "This script cannot read $(short "$program")."
    put='replace, with any changes you made in it,'
    if cmp -s "$tmp/logbook-entry" "$program" && [ -x "$program" ]; then put=; fi
  fi
}

# Says what there is to do with these keys, and leaves it in $write and $line.
plan() {
  write=1
  line=$(line_for "$keys")
  if [ "$keys $url" = "$had $was" ]; then write= line=$old; fi

  say
  by=$(taken "$(normal "$keys")")
  [ -z "$by" ] || say "$(label "$keys") is also on something else: $by."
  if [ -z "$put$write" ]; then
    say "It is all in place, with $(label "$keys")."
    return
  fi
  say 'This will'
  [ -z "$put" ] || say "  - $put $(short "$program")"
  if [ -n "$write" ]; then
    if [ -z "$old" ]; then say "  - add to $(short "$at")"
    else
      say "  - take out of $(short "$at")"
      say "$old" | indent
      say '  - put in its place'
    fi
    say "$line" | indent
    say '  - let Hyprland read its settings again'
  fi
  say 'Nothing else changes.'
}

install() {
  case ${url#*://} in '' | *[!A-Za-z0-9.:_-]*) usage ;; esac
  say "${url#*://}" | awk -F: '
    NF > 2 || $1 !~ /^[a-zA-Z0-9_-]+([.][a-zA-Z0-9_-]+)*[.]?$/ { exit 1 }
    NF == 2 && ($2 !~ /^[0-9]+$/ || $2 > 65535) { exit 1 }
    $1 ~ /^[0-9.]+$/ {
      if (split($1, part, /[.]/) != 4) exit 1
      for (i = 1; i <= 4; i++) if (part[i] > 255) exit 1
    }' || usage
  # Chromium uses the lower-case host in the name of the window.
  url=$(say "$url" | tr A-Z a-z)
  answers || stop 'Hyprland does not answer here. Run this in a terminal on the desktop where you want Quick Log.'
  [ -f "$main" ] || stop "There is no $(short "$main"). Quick Log needs a version of Hyprland with its settings in Lua. This was tested with 0.57."
  look

  # Without a line of ours, anything for Quick Log is the work of somebody who wants it as it is.
  if [ -z "$old" ]; then
    where=$(others "logbook-entry|[\"']Quick Log[\"']") || exit 1
    other=$(shortcuts | awk -F '\t' '$2 == "Quick Log" { print $1; exit }')
    if [ -n "$where$other" ]; then
      say 'Your settings have something for Quick Log already, which this script did not put there:'
      [ -z "$other" ] || label "$other" | indent
      [ -z "$where" ] || say "$where" | indent
      say 'Nothing was changed. If this script should do it, take that out first.'
      exit 0
    fi
  fi
  check_program

  keys=$had
  if [ -z "$keys" ]; then
    for keys in 'ALT + A' 'SUPER + ALT + A' 'CTRL + ALT + A' 'SUPER + ALT + Q' ''; do
      [ -n "$keys" ] || break
      by=$(taken "$keys")
      [ -n "$by" ] || break
      say "$(label "$keys") is taken: $by."
    done
    line=$(line_for "${keys:-SUPER + J}")
    if grep -q '^return' "$at"; then by_hand "$(short "$at") ends with a return, and nothing may come after that."; fi
  fi

  if [ -n "$keys" ]; then
    say "Quick Log with $(label "$keys") on $system, for $url"
    plan
  fi
  while say; do
    if [ -z "$keys" ]; then ask 'Type a shortcut such as Super+J, or n to stop:'
    elif [ -n "$put$write" ]; then ask 'Press Enter to go on, type another shortcut such as Super+J, or n to stop:'
    else ask 'Press Enter to leave it so, or type another shortcut such as Super+J:'; fi
    case $answer in
      '' | [Yy] | [Yy][Ee][Ss]) if [ -n "$keys" ]; then break; fi ;;
      [NnQq] | [Nn][Oo]) say 'Nothing was changed.'; exit 0 ;;
    esac
    wanted=$(normal "$answer")
    by=$(taken "$wanted")
    if [ -z "$wanted" ]; then say 'That does not work here. Use Super, Ctrl or Alt with a letter, a number, F1 to F12 or Space.'
    elif [ "$wanted" = "$(normal "$had")" ]; then keys=$had; plan
    elif [ -n "$by" ]; then say "$(label "$wanted") is taken: $by."
    else keys=$wanted; plan; fi
  done

  [ -z "$write" ] || can_write || by_hand "This script cannot change $(short "$at")."
  before=$(errors) || stop 'Hyprland cannot report errors in its settings. Nothing was changed.'
  undo=1
  put_program
  if [ -n "$write" ]; then
    write_settings
    name='Quick Log'
    accepts || stop "Hyprland does not accept the line.${now:+ It says: $now}"
  elif ! listed "$keys"; then
    accepts || stop "Hyprland does not accept the line.${now:+ It says: $now}"
  fi
  soon listed "$keys" || stop 'The line is there, but Hyprland does not list the shortcut. hyprctl configerrors may say why.'
  finished

  say
  say "Done. Hyprland has $(label "$keys") for Quick Log."
  ! has_browser || say 'Press it to show Quick Log, and again to hide it.'
}

only_program() {
  check_program
  if [ -z "$put" ]; then say "It is all in place: $(short "$program")"
  else
    say 'This will'
    say "  - $put $(short "$program")"
    say 'Nothing else changes.'
    agree
    undo=1
    put_program
    finished
    say
    say 'Done. Now add the shortcut in the settings of your desktop.'
  fi
  has_browser || :
}

remove() {
  look
  drop='' keep=''
  if [ -L "$program" ]; then keep=', as it is a link that you look after yourself.'
  elif is_program "$program"; then
    keep=$(others logbook-entry) || exit 1
    if [ -n "$keep" ]; then keep=", as this has something else that uses it: $keep"
    else
      cp "$program" "$tmp/previous" || stop "This script cannot read $(short "$program")."
      drop="delete $(short "$program")"
      cmp -s "$tmp/logbook-entry" "$program" || drop="$drop, with any changes you made in it"
    fi
  fi
  if [ -n "$old$drop" ]; then
    say 'This will'
    [ -z "$old" ] || { say "  - take out of $(short "$at")"; say "$old" | indent; }
    [ -z "$drop" ] || say "  - $drop"
  else say 'There is nothing of this script here, so nothing was changed.'; fi
  [ -z "$keep" ] || say "$(short "$program") stays$keep"
  [ -n "$old$drop" ] || exit 0
  say 'Your notes are not touched.'
  agree

  [ -z "$drop" ] || same_program
  still=
  if [ -n "$old" ]; then
    can_write || stop "This script cannot change $(short "$at"). Nothing was changed. Take the line out yourself, and run this again."
    before= line=
    if answers; then before=$(errors) || stop 'Hyprland cannot report errors in its settings. Nothing was changed.'; fi
    undo=1
    write_settings
    if ! answers; then still='Hyprland does not answer here. The shortcut may work until it reads its settings again.'
    elif ! accepts; then stop "Hyprland does not accept its settings without the line.${now:+ It says: $now}"
    elif ! soon gone; then still='The line is gone, but Hyprland still has the shortcut. Log out and in again.'; fi
    finished
  fi
  if [ -n "$drop" ]; then
    same_program
    rm -f "$program" || stop "$(short "$program") could not be deleted. All else is done."
  fi
  say
  say "${still:-Done. If the window of Quick Log is still open, close it.}"
}

start() {
  [ $# = 1 ] || usage
  tmp=$(mktemp -d) || exit 1
  trap leave EXIT
  trap 'exit 1' HUP INT TERM
  open_terminal
  helper >"$tmp/logbook-entry" || stop 'The program could not be unpacked. Nothing was changed.'
  is_program "$tmp/logbook-entry" || stop 'This copy of the script has no program in it. Take it from your Logbook: Settings > General > Quick Log.'
  case $1 in
    --remove) remove ;;
    --program) only_program ;;
    http://* | https://*) url=${1%/}; install ;;
    *) usage ;;
  esac
}

start "$@"
