#!/bin/sh
# Runs logbook-entry with a fake hyprctl and a fake browser, and compares what it asks of them.
command -v flock >/dev/null || exit 0 # not Linux
dir=$(mktemp -d)
trap 'rm -rf "$dir"' EXIT
ln -s "$(command -v flock)" "$(command -v sleep)" "$(command -v cat)" "$(command -v mv)" "$dir"
entry='Window abc1 -> Buy milk: class: no:
	class: brave-notes.example.com__log-Default'
cat >"$dir/hyprctl" <<'EOS'
#!/bin/sh
case $1 in
  clients) echo 'Window def2 -> Mail:'; echo '	class: chrome-abcdefgh-Default'; cat "$dir/window" ;;
  activewindow) cat "$dir/active" ;;
  activeworkspace) echo 'workspace 3 (3) on monitor eDP-1:' ;;
  *) echo "$1 $2" >>"$dir/calls" ;;
esac
EOS
# The launcher can ask for the window while the fake browser is opening it.
cat >"$dir/google-chrome-stable" <<'EOS'
#!/bin/sh
echo "browser $*" >>"$dir/calls"
echo "$entry" >"$dir/next"
mv "$dir/next" "$dir/window"
EOS
chmod +x "$dir/hyprctl" "$dir/google-chrome-stable"
export dir entry

expect() { # NAME, the window there is, the one in front, then a pattern for each call
  name=$1; echo "$2" >"$dir/window"; echo "$3" >"$dir/active"; : >"$dir/calls"; shift 3
  PATH=$dir XDG_RUNTIME_DIR=$dir "$(dirname "$0")/logbook-entry" https://notes.example.com:8444/ || exit 1
  while read -r call; do
    case $call in $1) shift ;; *) echo "$name: did not expect: $call"; exit 1 ;; esac
  done <"$dir/calls"
  [ $# = 0 ] || { echo "$name: missing: $1"; exit 1; }
}
url='browser --app=https://notes.example.com:8444/log?small'
here="*window.move*0xabc1*workspace = '3'*" center='*center*0xabc1*' focus='*focus*0xabc1*'
export HYPRLAND_INSTANCE_SIGNATURE=x
expect 'no window' '' 'Invalid' 'eval*window_rule*' "$url" "$here" "$center" "$focus"
expect 'in front' "$entry" 'Window abc1 -> Buy milk:' "*window.move*0xabc1*workspace = 'special:logbook-entry'*"
expect 'hidden, behind or elsewhere' "$entry" 'Window def2 -> Mail:' "$here" "$center" "$focus"
expect 'a forged title' "Window x'})evil() -> Mail:
	class: brave-notes.example.com__log-Default" 'Invalid' 'eval*window_rule*' "$url" "$here" "$center" "$focus"
expect 'nothing in front' "$entry" 'Invalid' "$here" "$center" "$focus"
