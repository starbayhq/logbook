#!/bin/sh
# Runs quick-log.sh in a home folder of its own, with a fake hyprctl. The PATH has nothing else that could reach
# the desktop this runs on, and no curl, as the script has all it needs in it.
command -v readlink >/dev/null && readlink -f / >/dev/null 2>&1 || exit 0 # not Linux
here=$(cd "$(dirname "$0")" && pwd)
dir=$(mktemp -d)
trap 'rm -rf "$dir"' EXIT
unset XDG_CONFIG_HOME # or something here could read the settings of this desktop
home=$dir/home hypr=$dir/home/.config/hypr program=$dir/home/.local/bin/logbook-entry
A=https://notes.example.com:8444 B=http://127.0.0.1:1248

# As the build does it, in web/vite.config.ts.
sed "/^@logbook-entry@\$/{
r $here/logbook-entry
d
}" "$here/quick-log.sh" >"$dir/quick-log.sh"

mkdir "$dir/bin"
for one in sh awk sed grep cat cp mv ln rm mkdir chmod mktemp readlink tr cmp find sort; do ln -s "$(command -v $one)" "$dir/bin"; done
for one in sleep chromium; do echo '#!/bin/sh' >"$dir/bin/$one"; done
# Knows what it was started with, and after a reload the shortcuts in the files. Like the real one, it takes
# none of them if there is something after a return, and says so.
cat >"$dir/bin/hyprctl" <<'EOS'
#!/bin/sh
[ ! -e "$dir/no-hyprland" ] || { echo 'HYPRLAND_INSTANCE_SIGNATURE not set! (is hyprland running?)'; exit 1; }
hypr=${XDG_CONFIG_HOME:-$HOME/.config}/hypr
case $1 in
  binds) cat "$dir/stock" "$dir/loaded" ;;
  configerrors) cat "$dir/errors"; echo ;;
  reload)
    echo reload >>"$dir/calls"
    [ ! -e "$dir/refuses" ] || { echo 'no such command'; exit 0; }
    echo ok
    [ ! -e "$dir/deaf" ] || exit 0
    set -- "$hypr/hyprland.lua"
    ! grep -q '^require("hypr.bindings")' "$1" || set -- "$1" "$HOME/.config/hypr/bindings.lua"
    ! grep -q '^require("hypr.more")' "$1" || set -- "$@" "$hypr/more.lua"
    cat "$dir/old-errors" >"$dir/errors"
    for file; do
      awk -v file="$file" 'over && /[^ \t]/ && !/^--/ { print file ":" NR ": <eof> expected"; exit } /^return/ { over = 1 }' "$file" >>"$dir/errors"
    done
    cmp -s "$dir/errors" "$dir/old-errors" || exit 0
    cat "$@" | awk -F '"' '/^(o|hl)\.bind\(/ {
      keys = $2; mask = 0
      if (keys ~ /SUPER/) mask += 64; if (keys ~ /CTRL/) mask += 4; if (keys ~ /ALT/) mask += 8; if (keys ~ /SHIFT/) mask += 1
      sub(/.* /, "", keys)
      name = /^o/ ? $4 : /description/ ? $(NF - 1) : ""
      printf "bind\n\tflags: \n\tmodmask: %d\n\tsubmap: \n\tkey: %s\n\tkeycode: 0\n\tcatchall: false\n\tdescription: %s\n\tdispatcher: HL.Dispatcher(exec_cmd)\n\targ: 1\n\n", mask, keys, name
    }' >"$dir/loaded" ;;
esac
EOS
chmod +x "$dir/bin/hyprctl" "$dir/bin/sleep" "$dir/bin/chromium"

bind() { printf 'bind\n\tflags: \n\tmodmask: %s\n\tsubmap: %s\n\tkey: %s\n\tkeycode: %s\n\tcatchall: false\n\tdescription: %s\n\tdispatcher: HL.Dispatcher(global)\n\targ: 1\n\n' "$@"; }

# A new home. The settings are longer than what the script needs, and say things that look alike.
fresh() {
  name=$1
  rm -rf "$home" "$dir/no-hyprland" "$dir/deaf" "$dir/refuses"
  mkdir -p "$hypr" "$home/.local/bin"
  : >"$dir/loaded"; : >"$dir/calls"; : >"$dir/errors"; : >"$dir/old-errors"
  { bind 64 '' 'SUPER + code:10' 10 'Switch to workspace 1'; bind 8 hatchway A 0 'Only in a launcher'; bind 65 '' a 0 'With other keys'; bind 64 '' K 0 'Keybindings'; } >"$dir/stock"
  cat >"$hypr/hyprland.lua" <<'EOS'
-- My settings. é "quotes" \n $(rm -rf /)
dofile("/usr/share/omarchy/default/hypr/bootstrap.lua")
require("default.hypr.omarchy")
require("hypr.bindings")
hl.config({ general = { gaps_in = 5 } })
EOS
  cat >"$hypr/bindings.lua" <<'EOS'
-- o.bind("ALT + A", "Quick Log", "~/.local/bin/logbook-entry https://ADDRESS")
o.bind("SUPER + SHIFT + R", "SSH", "xdg-terminal-exec -e ssh your-server")

	o.bind("SUPER + H", nil, "echo 'a \"b\" \\ $HOME & c' | tee logbook")
EOS
  chmod 640 "$hypr/bindings.lua"
  keep
}
# What same compares with.
keep() { rm -rf "$dir/before"; cp -Rp "$home" "$dir/before"; }
plain() { printf '%s\n' '-- Mine' 'hl.bind("SUPER + E", hl.dsp.exec_cmd("thunar"))' >"$hypr/hyprland.lua"; rm "$hypr/bindings.lua"; keep; }
heard() { env -i dir="$dir" HOME="$home" PATH="$dir/bin" hyprctl reload >/dev/null; : >"$dir/calls"; } # Hyprland has read what is there

fail() { echo "$name: $*"; [ ! -e "$dir/said" ] || cat "$dir/said"; exit 1; }
# What was typed, then the arguments. It leaves what the script said in $said.
run() {
  typed=$1; shift
  printf "$typed" | env -i dir="$dir" HOME="$home" PATH="$dir/bin" ${xdg:+XDG_CONFIG_HOME="$xdg"} sh "$dir/quick-log.sh" "$@" >"$dir/said" 2>&1
  code=$?
  said=$(cat "$dir/said")
}
ok() { run "$@"; [ $code = 0 ] || fail "ended with $code"; }
no() { run "$@"; [ $code != 0 ] || fail 'did not fail'; }
says() { for one; do case $said in *"$one"*) ;; *) fail "does not say: $one" ;; esac; done; }
silent() { for one; do case $said in *"$one"*) fail "says: $one" ;; esac; done; }
has() { [ "$(grep -v '^--' "$1" | grep logbook-entry)" = "$2" ] || fail "$1 has: $(grep logbook-entry "$1")"; }
same() { diff -r "$dir/before" "$home" >/dev/null || fail "changed: $(diff -r "$dir/before" "$home")"; }
settings_same() { diff -r "$dir/before/.config" "$home/.config" >/dev/null || fail "changed: $(diff -r "$dir/before/.config" "$home/.config")"; }
installed() { cmp -s "$program" "$here/logbook-entry" && [ -x "$program" ] || fail 'the program is not there'; }
calls() { [ "$(cat "$dir/calls")" = "$1" ] || fail "called: $(cat "$dir/calls")"; : >"$dir/calls"; }

typed_o() { echo "o.bind(\"$1\", \"Quick Log\", \"~/.local/bin/logbook-entry $2\")"; }
typed_hl() { echo "hl.bind(\"$1\", hl.dsp.exec_cmd(\"~/.local/bin/logbook-entry $2\"))"; }
line_o() { echo "$(typed_o "$@") -- from quick-log.sh"; }
line_hl() { echo "hl.bind(\"$1\", hl.dsp.exec_cmd(\"~/.local/bin/logbook-entry $2\"), { description = \"Quick Log\" }) -- from quick-log.sh"; }

fresh Omarchy
ok '\n' $A
says 'on Omarchy' 'This will' 'add to ~/.config/hypr/bindings.lua' "$(line_o 'ALT + A' $A)" 'Nothing else changes.' 'Done. Hyprland has Alt+A for Quick Log.' 'Press it'
has "$hypr/bindings.lua" "$(line_o 'ALT + A' $A)"
installed
[ "$(ls -A "$hypr" "$home/.local/bin")" = "$(printf '%s:\nbindings.lua\nhyprland.lua\n\n%s:\nlogbook-entry' "$hypr" "$home/.local/bin")" ] || fail 'left something behind'
[ "$(ls -l "$hypr/bindings.lua" | cut -c 1-10)" = -rw-r----- ] || fail 'the file has other rights'
cmp -s "$hypr/hyprland.lua" "$dir/before/.config/hypr/hyprland.lua" || fail 'hyprland.lua changed'
calls reload
grep -v "logbook-entry $A" "$hypr/bindings.lua" | cmp -s - "$dir/before/.config/hypr/bindings.lua" || fail 'other lines changed'

name='once more'
cp "$hypr/bindings.lua" "$dir/kept"
ok '\n' "$A/"
says 'It is all in place, with Alt+A.' 'Done.'
silent 'This will'
cmp -s "$hypr/bindings.lua" "$dir/kept" || fail 'the settings changed'
calls ''

name='another address and an old program, with a line after it'
echo '-- the last one' >>"$hypr/bindings.lua"
echo '# mine' >>"$program"
ok '\n' $B
says "$(line_o 'ALT + A' $A)" 'put in its place' "$(line_o 'ALT + A' $B)" 'with any changes you made in it'
has "$hypr/bindings.lua" "$(line_o 'ALT + A' $B)"
[ "$(tail -n 1 "$hypr/bindings.lua")" = '-- the last one' ] || fail 'the line moved'
sed '$d' "$hypr/bindings.lua" >"$dir/kept"; cat "$dir/kept" >"$hypr/bindings.lua"
installed

name='another shortcut later, which then stays'
ok 'super j\n\n' $B
has "$hypr/bindings.lua" "$(line_o 'SUPER + J' $B)"
says 'Hyprland has Super+J'
ok '\n' $B
says 'It is all in place, with Super+J.'

name='remove'
ok 'n\n' --remove
says 'delete ~/.local/bin/logbook-entry' 'Nothing was changed.'
silent 'any changes you made'
installed
ok '\n' --remove
says 'Your notes are not touched.' 'Done.'
same
if grep -q 'Quick Log' "$dir/loaded"; then fail 'Hyprland still has it'; fi
: >"$dir/calls"
ok '' --remove
says 'nothing was changed'
calls ''

fresh 'said no, or nothing'
ok 'n\n' $A; says 'Nothing was changed.'; same
ok '' $A; says 'Nothing was changed.'; same
ok 'super j\nn\n' $A; same

# Someone else saves a file while the question is on screen.
fresh 'another program arrived while the script was asking'
cp "$dir/quick-log.sh" "$dir/unchanged"
sed '/^  read -r answer/i\  echo "another program" >"$program"' "$dir/unchanged" >"$dir/quick-log.sh"
no '\n' --program; says 'has changed'
[ "$(cat "$program")" = 'another program' ] || fail 'the new program was replaced'
cp "$here/logbook-entry" "$program"
no '\n' --remove; says 'has changed'
[ "$(cat "$program")" = 'another program' ] || fail 'the new program was deleted'

fresh 'another copy of the installer has already put the line there'
sed '/^  read -r answer/i\  say "$line" >>"$at"' "$dir/unchanged" >"$dir/quick-log.sh"
no '\n' $A; says 'has changed'
has "$hypr/bindings.lua" "$(line_o 'ALT + A' $A)"
cp "$dir/unchanged" "$dir/quick-log.sh"

fresh 'the shortcut is taken'
bind 8 '' A 0 'Focus left' >>"$dir/stock"
ok 'alt+a\nSuper+1\nsuper + k\nshift+x\nAlt+A+B\nalt+$(id)\nAlt+Ctrl+L\nyes\n' $A
says 'Alt+A is taken: Focus left.' 'with Super+Alt+A on' 'Super+1 is taken: Switch to workspace 1.' 'Super+K is taken: Keybindings.' 'That does not work here.' 'Hyprland has Ctrl+Alt+L'
has "$hypr/bindings.lua" "$(line_o 'CTRL + ALT + L' $A)"

name='something else took it since'
bind 12 '' L 0 'Lock' >>"$dir/stock"
ok '\n' $A
says 'Ctrl+Alt+L is also on something else: Lock.' 'It is all in place'
ok 'ctrl+alt+l\nn\n' $A
says 'Ctrl+Alt+L is also on something else: Lock.'
has "$hypr/bindings.lua" "$(line_o 'CTRL + ALT + L' $A)"

fresh 'taken by the place of the key'
{ bind 8 '' code:38 38 'Focus left'; bind 72 '' 'SUPER + ALT + code:38' 38 ''; bind 64 '' code:65 65 Menu; bind 64 '' code:67 67 Help; bind 64 '' code:96 96 Full; } >>"$dir/stock"
ok 'super space\nsuper f1\nsuper f12\nn\n' $A
says 'Alt+A is taken: Focus left.' 'Super+Alt+A is taken: something without a name.' 'with Ctrl+Alt+A on' 'Super+Space is taken: Menu.' 'Super+F1 is taken: Help.' 'Super+F12 is taken: Full.'

fresh 'all that it suggests are taken'
{ bind 8 '' A 0 One; bind 72 '' A 0 Two; bind 12 '' A 0 Three; bind 72 '' Q 0 Four; } >>"$dir/stock"
ok '\ny\nn\n' $A; says 'Type a shortcut'; silent 'This will'; same
ok '\nsuper j\n\n' $A; says 'Hyprland has Super+J'
has "$hypr/bindings.lua" "$(line_o 'SUPER + J' $A)"

fresh Hyprland; plain
ok '\n' $A
says 'on Hyprland' 'Hyprland has Alt+A' 'Press it'
has "$hypr/hyprland.lua" "$(line_hl 'ALT + A' $A)"
ok '\n' $A; says 'It is all in place'
ok 'super+j\n\n' $B
has "$hypr/hyprland.lua" "$(line_hl 'SUPER + J' $B)"
ok '\n' --remove
same

fresh 'no browser'; plain
mv "$dir/bin/chromium" "$dir/chromium"; ok '\n' $A; mv "$dir/chromium" "$dir/bin/chromium"
says 'Hyprland has Alt+A' 'It opens nothing yet' 'none of them was found'; silent 'Press it'

fresh 'Omarchy that does not load bindings.lua'
grep -v hypr.bindings "$hypr/hyprland.lua" >"$dir/kept"; cp "$dir/kept" "$hypr/hyprland.lua"
ok '\n' $A
says 'on Hyprland' 'add to ~/.config/hypr/hyprland.lua'
ok '\n' --remove; says Done

# The guide had people write these two lines by hand.
for form in o hl; do
  fresh "the line of the guide, $form"
  if [ $form = o ]; then file=$hypr/bindings.lua; else plain; file=$hypr/hyprland.lua; fi
  keep
  typed_$form 'ALT + A' https://old.example.com >>"$file"; echo '-- the end' >>"$file"
  heard
  ok '\n' https://old.example.com
  has "$file" "$(typed_$form 'ALT + A' https://old.example.com)"; calls ''
  ok '\n' $A; says 'Hyprland has Alt+A'
  has "$file" "$(line_$form 'ALT + A' $A)"
  [ "$(tail -n 1 "$file")" = '-- the end' ] || fail 'the line moved'
  ok '\n' $A; says 'It is all in place'
done
name='the line of the guide in the other file'
fresh "$name"; typed_hl 'ALT + A' $B >>"$hypr/hyprland.lua"; heard
ok '\n' $A
has "$hypr/hyprland.lua" "$(line_hl 'ALT + A' $A)"
has "$hypr/bindings.lua" ''

fresh 'more than one line'; plain
{ typed_hl 'ALT + A' $A; typed_hl 'SUPER + Q' $B; } >>"$hypr/hyprland.lua"; heard; keep
no '\n' $A; says 'more than one line' "$(typed_hl 'ALT + A' $A)" "$(typed_hl 'SUPER + Q' $B)"; same
no '\n' --remove; says 'more than one line'; same
calls ''

fresh 'one line from the script, and one from the guide'
line_o 'ALT + A' $A >>"$hypr/bindings.lua"
typed_hl 'SUPER + J' $B >>"$hypr/hyprland.lua"; heard; keep
no '\n' $B; says 'more than one line'; same
no '\n' --remove; says 'more than one line'; same; calls ''

fresh 'a shortcut with a path of its own'
typed_o 'ALT + A' "$A/work" >>"$hypr/bindings.lua"; heard; keep
ok '\n' $B; says 'did not put there'; same
ok '\n' --remove; says 'nothing was changed'; same; calls ''

# None of these is ours, so none may change, and there must not be a second one.
while read -r other; do
  fresh "the work of somebody else: $other"
  printf '%s\n' "$other" >>"$hypr/bindings.lua"; heard; keep
  ok '\n' $A; says 'did not put there' 'bindings.lua' 'Nothing was changed.'; same; calls ''
  ok '\n' --remove; says 'nothing was changed'; same; calls ''
done <<'EOS'
o.bind("ALT + A", "Archive", "my-logbook-entry --archive")
o.bind("ALT + A", "Quick Log", "~/.local/bin/logbook-entry https://a.example.com && notify-send hi")
o.bind("ALT + A", "Quick Log", "LOGBOOK_URL=https://a.example.com ~/.local/bin/logbook-entry")
o.bind("ALT + A", "Notes", "~/.local/bin/logbook-entry https://a.example.com")
if laptop then o.bind("ALT + A", "Quick Log", "~/.local/bin/logbook-entry https://a.example.com") end
o.bind("ALT + A", "Quick Log", "~/.local/bin/logbook-entry https://a.example.com", { locked = true })
hl.bind("ALT + A", hl.dsp.exec_cmd("logbook-entry https://a.example.com"), { description = 'Quick Log' })
EOS

fresh 'a kit that looks after itself'
mkdir -p "$home/kit"
sed 's/860, 580/900, 600/' "$here/logbook-entry" >"$home/kit/logbook-entry"; chmod +x "$home/kit/logbook-entry"
ln -s ../../kit/logbook-entry "$program"
printf '%s\n' 'local toggle = os.getenv("HOME") .. "/.local/bin/logbook-entry"' 'bind("ALT + A", "Quick Log", toggle)' >"$home/kit/kit.lua"
ln -s ../../kit/kit.lua "$hypr/kit.lua"
bind 8 '' A 0 'Quick Log' >>"$dir/stock"
keep
ok '\n' $A
says 'did not put there' '      Alt+A' '~/.config/hypr/kit.lua' 'Nothing was changed.'
same; calls ''
ok '\n' --remove
says 'nothing was changed' 'stays, as it is a link'
same; calls ''

name='a program that is a link'
rm "$hypr/kit.lua"; bind 0 '' XF86Mail 0 Mail >"$dir/stock"
ok '\n' $A
says 'is a link to another version' 'Hyprland has Alt+A'
[ -L "$program" ] && grep -q '900, 600' "$home/kit/logbook-entry" || fail 'the link was replaced'
ok '\n' --remove
says 'stays, as it is a link'
[ -L "$program" ] || fail 'the link is gone'
chmod -x "$home/kit/logbook-entry"; keep
no '\n' $A; says 'cannot be started'; same

fresh 'settings that are a link'
mkdir "$home/dotfiles"; mv "$hypr/bindings.lua" "$home/dotfiles/"; ln -s ../../dotfiles/bindings.lua "$hypr/bindings.lua"; keep
ok '\n' $A
[ -L "$hypr/bindings.lua" ] || fail 'the link was replaced'
has "$home/dotfiles/bindings.lua" "$(line_o 'ALT + A' $A)"
ok '\n' --remove; same

fresh 'a line in another file that Hyprland reads'
echo 'require("hypr.more")' >>"$hypr/hyprland.lua"
typed_o 'ALT + Q' $A >"$hypr/more.lua"; heard; keep
ok '\n' $A; says 'did not put there' '      Alt+Q' '~/.config/hypr/more.lua'; same; calls ''

fresh 'something else uses the program'
ok '\n' $A
typed_o 'ALT + A' $A >"$hypr/more.lua"
ok '\n' --remove
says 'stays, as this has something else that uses it: ~/.config/hypr/more.lua'
installed
has "$hypr/bindings.lua" ''

fresh 'other settings than those of Hyprland'
xdg=$home/other; mkdir -p "$xdg/hypr"
echo '-- Mine' >"$xdg/hypr/hyprland.lua"; typed_o 'ALT + A' $B >>"$hypr/bindings.lua"; keep
ok '\n' $A
says 'on Hyprland' 'add to ~/other/hypr/hyprland.lua'
settings_same
has "$xdg/hypr/hyprland.lua" "$(line_hl 'ALT + A' $A)"
ok '\n' --remove; same
xdg=

fresh 'another program has the name'
echo 'echo hello' >"$program"; keep
no '\n' $A; says 'is something else'; same
no '\n' --program; says 'is something else'; same
ok '\n' --remove; says 'nothing was changed'; same

fresh 'no settings in Lua'
mv "$hypr/hyprland.lua" "$hypr/hyprland.conf"; keep
no '\n' $A; says 'settings in Lua'; same

fresh 'no Hyprland'
: >"$dir/no-hyprland"
no '\n' $A; says 'does not answer here'; same

# From here on something goes wrong on the way. The program and the settings are then as they were.
fresh 'someone saved between reading and replacing the file'
mv "$dir/bin/ln" "$dir/link"
cat >"$dir/bin/ln" <<'EOS'
#!/bin/sh
"$dir/link" "$@" || exit 1
case $1 in */bindings.lua) echo '-- new work' >>"$1" ;; esac
EOS
chmod +x "$dir/bin/ln"
no '\n' $A
grep -q '^-- new work$' "$hypr/bindings.lua" || fail 'the new work is gone'
[ ! -e "$program" ] || fail 'a program was installed'
mv "$dir/link" "$dir/bin/ln"

fresh 'the backup could not be finished'
# On a disk without hard links, even a copy may stop in the middle.
mv "$dir/bin/ln" "$dir/link"; mv "$dir/bin/cp" "$dir/copy"
printf '#!/bin/sh\nexit 1\n' >"$dir/bin/ln"
cat >"$dir/bin/cp" <<'EOS'
#!/bin/sh
case $3 in
  *quick-log-old*|*/copy) echo 'only half the file' >"$3"; exit 1 ;;
  *) exec "$dir/copy" "$@" ;;
esac
EOS
chmod +x "$dir/bin/ln" "$dir/bin/cp"
no '\n' $A; same
mv "$dir/copy" "$dir/bin/cp"
: >"$dir/refuses"
no '\n' $A; same
mv "$dir/link" "$dir/bin/ln"

fresh 'the new program must work as soon as it arrives'
mv "$dir/bin/mv" "$dir/move"
cat >"$dir/bin/mv" <<'EOS'
#!/bin/sh
"$dir/move" "$@" || exit 1
case $3 in */logbook-entry) [ -x "$3" ] || exit 1 ;; esac
EOS
chmod +x "$dir/bin/mv"
ok '\n' --program; installed
mv "$dir/move" "$dir/bin/mv"
ok '\n' --remove; same

fresh 'only the first lines of the program fit'
mv "$dir/bin/cat" "$dir/cat"
printf '#!/bin/sh\nsed -n "1,3p"\nexit 1\n' >"$dir/bin/cat"
chmod +x "$dir/bin/cat"
no '\n' --program; says 'could not be unpacked'; same
mv "$dir/cat" "$dir/bin/cat"

mine() { { cat "$here/logbook-entry"; echo '# mine'; } >"$program"; chmod +x "$program"; keep; }

fresh 'Hyprland does not list the shortcut'; mine
: >"$dir/deaf"
no '\n' $A; says 'does not list the shortcut' 'put back as it was'; silent Done; same

fresh 'Hyprland does not read its settings'; mine
: >"$dir/refuses"
no '\n' $A; says 'does not accept the line' 'could not read the old settings'; silent Done 'Everything was put back'; same

fresh 'another save while Hyprland reads the settings'
cp "$dir/bin/hyprctl" "$dir/hyprctl"
sed '/^    echo reload/i\    [ -s "$dir/calls" ] || { echo "-- added while reloading" >>"$hypr/bindings.lua"; echo "# added since" >>"$HOME/.local/bin/logbook-entry"; }' "$dir/hyprctl" >"$dir/bin/hyprctl"
: >"$dir/refuses"
no '\n' $A
silent 'Everything was put back'
grep -q 'added while reloading' "$hypr/bindings.lua" && grep -q 'added since' "$program" || fail 'lost a later change'
says 'still in' 'has changed'
cat "$dir/hyprctl" >"$dir/bin/hyprctl"

fresh 'no program there before, and none after'
: >"$dir/deaf"
no '\n' $A; same

fresh 'settings that end with a return'; mine
echo 'return {}' >>"$hypr/bindings.lua"; keep
no '\n' $A; says 'ends with a return' "$(line_o 'ALT + A' $A)"; same; calls ''
name='and one in a place where the script does not see it'
sed 's/^return/ return/' "$hypr/bindings.lua" >"$dir/kept"; cat "$dir/kept" >"$hypr/bindings.lua"; keep
sed 's/\^return/^ *return/' "$dir/bin/hyprctl" >"$dir/kept"; cp "$dir/bin/hyprctl" "$dir/hyprctl"; cat "$dir/kept" >"$dir/bin/hyprctl"
no '\n' $A; says 'does not accept the line. It says:' 'expected' 'put back as it was'; same
cat "$dir/hyprctl" >"$dir/bin/hyprctl"
name='the line put there by hand'
sed 's/^ return/return/' "$dir/before/.config/hypr/bindings.lua" >"$hypr/bindings.lua"; keep
{ sed '$d' "$dir/before/.config/hypr/bindings.lua"; line_o 'ALT + A' $A; echo 'return {}'; } >"$hypr/bindings.lua"; heard
ok '\n' $A; says 'Hyprland has Alt+A'; installed
ok '\n' $B; has "$hypr/bindings.lua" "$(line_o 'ALT + A' $B)"
ok '\n' --remove; settings_same

fresh 'Hyprland cannot say whether it accepted the settings'
cp "$dir/bin/hyprctl" "$dir/hyprctl"
sed 's/configerrors) cat/configerrors) [ ! -s "$dir\/calls" ] || exit 1; cat/' "$dir/hyprctl" >"$dir/bin/hyprctl"
no '\n' $A; silent 'Done.'; says 'put back as it was'; same
cat "$dir/hyprctl" >"$dir/bin/hyprctl"

fresh 'errors from before'
echo 'colors.lua:3: no such color' | tee "$dir/errors" >"$dir/old-errors"
ok '\n' $A; says 'Hyprland has Alt+A'

if [ "$(id -u)" != 0 ]; then
  for what in "$hypr" "$hypr/bindings.lua"; do
    fresh "cannot be changed: $what"; mine
    was=$(ls -ld "$what" | cut -c 1-10); chmod a-w "$what"
    no '\n' $A; says 'cannot change ~/.config/hypr/bindings.lua' "$(line_o 'ALT + A' $A)"
    chmod u+w "$what"; [ "$(ls -ld "$what" | cut -c 1-10)" = "$was" ] || fail 'other rights'
    same; calls ''
  done
  fresh 'cannot read the settings to see what uses the program'
  ok '\n' $A
  chmod 200 "$hypr/bindings.lua"
  no '\n' --remove; says 'cannot read'; installed; calls reload
  chmod 640 "$hypr/bindings.lua"
  has "$hypr/bindings.lua" "$(line_o 'ALT + A' $A)"

  fresh 'another settings file that cannot be read'
  ok '\n' $A
  typed_o 'ALT + Q' $A >"$hypr/more.lua"
  chmod 000 "$hypr/more.lua"
  no '\n' --remove; says 'cannot read'; installed; calls reload
  chmod 640 "$hypr/more.lua"
  has "$hypr/bindings.lua" "$(line_o 'ALT + A' $A)"

  fresh 'the folder of the program cannot be changed'
  chmod 555 "$home/.local/bin"
  no '\n' $A; says 'could not be written' 'put back'
  chmod 755 "$home/.local/bin"
  same
  name='nor can the program go'
  ok '\n' $A; chmod 555 "$home/.local/bin"
  no '\n' --remove; says 'could not be deleted. All else is done.'; silent 'Done.'
  chmod 755 "$home/.local/bin"
  settings_same
fi

fresh 'stopped half way'; mine
printf '#!/bin/sh\nkill -TERM $PPID\n' >"$dir/bin/sleep"; : >"$dir/deaf"
no '\n' $A; says 'put back as it was'; same
echo '#!/bin/sh' >"$dir/bin/sleep"

fresh 'removed while Hyprland is not there'
ok '\n' $A
: >"$dir/no-hyprland"
ok '\n' --remove; says 'Hyprland does not answer here'; silent 'Done.'; same
name='removed, but Hyprland keeps it'
fresh "$name"; ok '\n' $A; : >"$dir/deaf"
ok '\n' --remove; says 'still has the shortcut'; silent 'Done.'; same

# For a desktop with keyboard settings of its own.
fresh 'only the program'
rm -r "$home/.config" "$home/.local"; : >"$dir/no-hyprland"; keep
ok 'n\n' --program; says 'Nothing was changed.'; same
ok '\n' --program; says 'put a small program into ~/.local/bin/logbook-entry' 'Nothing else changes.' 'Done.'
installed
ok '' --program; says 'all in place'
echo '# mine' >>"$program"
ok 'n\n' --program; says 'with any changes you made in it'
ok 'n\n' --remove; says 'with any changes you made in it'
grep -q '# mine' "$program" || fail 'the changes are gone'
ok '\n' --remove; says 'Done.'
[ ! -e "$program" ] && [ ! -e "$home/.config" ] || fail 'something is still there'

fresh 'an address without a host or with a bad port'
for bad in https://:443 https://notes:many https://notes:123:4 https://notes:65536 https://notes: https://notes..example.com https://300.400.500.600; do
  no '\n' "$bad"; says 'Give it the address'; same; calls ''
done

fresh 'an address with capitals'
ok '\n' https://Notes.Example.COM:8444/
has "$hypr/bindings.lua" "$(line_o 'ALT + A' $A)"
ok '\n' --remove; same

fresh 'no address'
for bad in '' notes.example.com ftp://a.example.com https:// "$A/log" 'https://me:key@a.example.com' 'https://a.example.com"); os.execute("id' 'https://a$(id).example.com' "https://a'b" 'https://a b' 'https://a\b' 'https://a&b' 'https://é.example.com' 'https://a
b'; do
  no '\n' "$bad"; says 'Give it the address'; same; calls ''
done
no '\n'; no '\n' $A more; same

name='straight from the repository'
no_program=$(printf '\n' | env -i HOME="$home" PATH="$dir/bin" sh "$here/quick-log.sh" $A 2>&1) && fail 'did not fail'
case $no_program in *'has no program in it'*) ;; *) fail "says: $no_program" ;; esac
same

# As people run it: the script comes through a pipe, and the answers from the terminal.
if command -v script >/dev/null && command -v setsid >/dev/null; then
  fresh 'through a pipe'
  export dir home here A
  piped='cat "$dir/quick-log.sh" | env -i dir="$dir" HOME="$home" PATH="$dir/bin" sh -s -- $A'
  { sleep 1; printf 'super+j\n'; sleep 1; printf '\n'; sleep 1; } | script -qec "$piped" /dev/null >"$dir/said" 2>&1 || fail "ended with $?"
  said=$(cat "$dir/said")
  says 'Hyprland has Super+J'
  installed
  fresh 'no terminal'
  setsid -w sh -c "$piped" >"$dir/said" 2>&1 </dev/null && fail 'did not fail'
  said=$(cat "$dir/said")
  says 'Run this in a terminal'
  same
  # Part of it does nothing, wherever it ends.
  size=$(wc -c <"$dir/quick-log.sh")
  for part in 0 1000 5000 9000 14000 $((size - 200)) $((size - 11)) $((size - 5)); do
    fresh "a download that stopped at $part"
    head -c "$part" "$dir/quick-log.sh" | env -i dir="$dir" HOME="$home" PATH="$dir/bin" sh -s -- $A >/dev/null 2>&1
    same; calls ''
  done
fi
