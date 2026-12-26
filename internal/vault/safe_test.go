package vault

import (
	"archive/zip"
	"bytes"
	"crypto/rand"
	"errors"
	"fmt"
	"io"
	"os"
	"path"
	"path/filepath"
	"slices"
	"strings"
	"syscall"
	"testing"
	"time"
)

// cost is how long the processor worked. The time on the clock also has every wait for a busy machine and its disk.
func cost(work func()) time.Duration {
	used := func() time.Duration {
		var all syscall.Rusage
		syscall.Getrusage(syscall.RUSAGE_SELF, &all)
		return time.Duration(all.Utime.Nano() + all.Stime.Nano())
	}
	before := used()
	work()
	return used() - before
}

// between does something right before each time that a save lets two files change places,
// which is after its last look. Then it returns what the system says.
func between(t *testing.T, work ...func()) {
	t.Helper()
	t.Cleanup(func() { swap = exchange })
	swap = func(dir *os.File, a, b string) error {
		if len(work) > 0 {
			next := work[0]
			work = work[1:]
			next()
		}
		return exchange(dir, a, b)
	}
}

// editor saves as most editors do: a new file takes the place of the old one.
func editor(t *testing.T, dir, p, text string) {
	t.Helper()
	temp := filepath.Join(t.TempDir(), "new")
	if err := errors.Join(os.WriteFile(temp, []byte(text), 0o644), os.Rename(temp, filepath.Join(dir, p))); err != nil {
		t.Fatal(err)
	}
}

// afterLink does something right after each time that a file gets a name in the notebook.
func afterLink(t *testing.T, work func(from, to string)) {
	t.Helper()
	before := link
	t.Cleanup(func() { link = before })
	link = func(root *os.Root, from, to string) error {
		err := before(root, from, to)
		if err == nil {
			work(from, to)
		}
		return err
	}
}

func canSwap(t *testing.T) {
	t.Helper()
	dir := t.TempDir()
	put(t, dir, "a", "a")
	put(t, dir, "b", "b")
	d, err := os.Open(dir)
	if err != nil {
		t.Fatal(err)
	}
	defer d.Close()
	if err := exchange(d, "a", "b"); err != nil {
		t.Skip("two files cannot change places here:", err)
	}
	if get(t, dir, "a") != "b" || get(t, dir, "b") != "a" {
		t.Fatal("they did not change places")
	}
}

func TestASaveNeverReplacesOneOfAnEditor(t *testing.T) {
	canSwap(t)
	base := hashOf([]byte("base"))
	for name, save := range map[string]func(v *Vault) error{
		"owner": func(v *Vault) error { _, err := v.Save("P/a.md", base, "browser"); return err },
		"agent": func(v *Vault) error { _, err := v.SaveByAgent("P/a.md", base, "browser"); return err },
	} {
		t.Run(name, func(t *testing.T) {
			v, dir := open(t, map[string]string{"P/a.md": "base"})
			between(t, func() { editor(t, dir, "P/a.md", "editor") })
			if c := conflict(t, save(v)); c.Current == nil || c.Current.Text != "editor" {
				t.Fatalf("%+v", c.Current)
			}
			if get(t, dir, "P/a.md") != "editor" {
				t.Fatal("the save of the editor is gone")
			}
			want := []string{"P/a.md"}
			if name == "agent" {
				want = append(want, "trash/P/a.md") // what it was about to replace
			}
			if got := files(t, dir); !slices.Equal(got, want) {
				t.Fatalf("%q", got)
			}
		})
	}
	t.Run("in the file itself", func(t *testing.T) {
		v, dir := open(t, map[string]string{"a.md": "base"})
		between(t, func() { put(t, dir, "a.md", "editor") })
		_, err := v.Save("a.md", base, "browser")
		conflict(t, err)
		if get(t, dir, "a.md") != "editor" {
			t.Fatal("the save of the editor is gone")
		}
	})
	t.Run("two in a row", func(t *testing.T) {
		v, dir := open(t, map[string]string{"P/a.md": "base"})
		between(t, func() { editor(t, dir, "P/a.md", "first") }, func() { editor(t, dir, "P/a.md", "second") })
		_, err := v.Save("P/a.md", base, "browser")
		conflict(t, err)
		if got := files(t, dir); !slices.Equal(got, []string{"P/a.md", "trash/P/a.md"}) || get(t, dir, got[0]) != "first" || get(t, dir, got[1]) != "second" {
			t.Fatalf("%q", got)
		}
	})
	t.Run("deleted after a save", func(t *testing.T) {
		v, dir := open(t, map[string]string{"P/a.md": "base"})
		between(t, func() { editor(t, dir, "P/a.md", "first") }, func() { os.Remove(filepath.Join(dir, "P/a.md")) })
		_, err := v.Save("P/a.md", base, "browser")
		if c := conflict(t, err); c.Current != nil {
			t.Fatalf("%+v", c.Current)
		}
		if got := files(t, dir); !slices.Equal(got, []string{"trash/P/a.md"}) || get(t, dir, got[0]) != "first" {
			t.Fatalf("%q", got)
		}
	})
	t.Run("deleted", func(t *testing.T) {
		v, dir := open(t, map[string]string{"P/a.md": "base"})
		between(t, func() { os.Remove(filepath.Join(dir, "P/a.md")) })
		_, err := v.Save("P/a.md", base, "browser")
		if c := conflict(t, err); c.Current != nil || len(files(t, dir)) != 0 {
			t.Fatalf("%+v %q", c.Current, files(t, dir))
		}
	})
	t.Run("a link", func(t *testing.T) {
		v, dir := open(t, map[string]string{"a.md": "base", "b.md": "b"})
		between(t, func() {
			os.Remove(filepath.Join(dir, "a.md"))
			os.Symlink("b.md", filepath.Join(dir, "a.md"))
		})
		if _, err := v.Save("a.md", base, "browser"); !errors.Is(err, ErrName) {
			t.Fatal(err)
		}
		if to, err := os.Readlink(filepath.Join(dir, "a.md")); err != nil || to != "b.md" || get(t, dir, "b.md") != "b" {
			t.Fatal(to, err)
		}
	})
	// If it cannot go to the trash, it stays where it is, and the next start tries again.
	t.Run("no trash", func(t *testing.T) {
		v, dir := open(t, map[string]string{"P/a.md": "base", "trash": "a file"})
		between(t, func() { editor(t, dir, "P/a.md", "first") }, func() { editor(t, dir, "P/a.md", "second") })
		if _, err := v.Save("P/a.md", base, "browser"); err == nil {
			t.Fatal("no error")
		}
		got := files(t, dir)
		if len(got) != 3 || get(t, dir, got[0]) != "second" || get(t, dir, "P/a.md") != "first" {
			t.Fatalf("%q", got)
		}
	})
}

// On a Mac and on some network drives, a rename does it.
func TestSaveWithoutASwap(t *testing.T) {
	t.Cleanup(func() { swap = exchange })
	for _, no := range []error{errors.ErrUnsupported, syscall.ENOSYS, syscall.EINVAL, syscall.EOPNOTSUPP, syscall.ENOTSUP} {
		swap = func(*os.File, string, string) error { return no }
		v, dir := open(t, map[string]string{"a.md": "base"})
		if _, err := v.Save("a.md", hashOf([]byte("base")), "browser"); err != nil {
			t.Fatal(no, err)
		}
		if got := files(t, dir); !slices.Equal(got, []string{"a.md"}) || get(t, dir, "a.md") != "browser" {
			t.Fatalf("%q", got)
		}
	}
}

func TestAFailedSwapReplacesNothing(t *testing.T) {
	canSwap(t)
	save := func(t *testing.T, fails int) (string, error) {
		v, dir := open(t, map[string]string{"P/a.md": "base"})
		t.Cleanup(func() { swap = exchange })
		n := 0
		swap = func(dirs *os.File, a, b string) error {
			if n++; n == 1 {
				editor(t, dir, "P/a.md", "editor")
			}
			if n == fails {
				return syscall.EIO
			}
			return exchange(dirs, a, b)
		}
		_, err := v.Save("P/a.md", hashOf([]byte("base")), "browser")
		return dir, err
	}
	dir, err := save(t, 1)
	if got := files(t, dir); !errors.Is(err, syscall.EIO) || !slices.Equal(got, []string{"P/a.md"}) || get(t, dir, "P/a.md") != "editor" {
		t.Fatalf("%q %v", got, err)
	}
	// The save of the editor cannot go back, so it is kept.
	dir, err = save(t, 2)
	if got := files(t, dir); !errors.Is(err, syscall.EIO) || !slices.Equal(got, []string{"P/a.md", "trash/P/a.md"}) || get(t, dir, "P/a.md") != "browser" || get(t, dir, "trash/P/a.md") != "editor" {
		t.Fatalf("%q %v", got, err)
	}
}

// After a crash in the middle of a save, only the file aside may have what another
// program saved in that moment.
func TestWhatACrashLeftIsKept(t *testing.T) {
	const when = " (2026-01-02 03.04.05)"
	one, two := rand.Text()[:26], rand.Text()[:26]
	long := strings.Repeat("n", 255-len(when)) + when // no room for it in the trash
	dir := t.TempDir()
	put(t, dir, "P/.logbook-"+one+".md", "editor")
	put(t, dir, "trash/Q"+when+"/.logbook-"+two+".markdown", "other")
	put(t, dir, long+"/.logbook-"+one+".md", "long")
	// These are not Logbook's.
	theirs := []string{".obsidian/.logbook-" + one + ".md"}
	for _, name := range []string{"draft.md", one[1:] + ".md", one + "A.md", strings.ToLower(two) + ".md", "0" + one[1:] + ".md", one + ".md.md", one + ".txt", "draft.tmp", one + "~.tmp"} {
		theirs = append(theirs, "P/.logbook-"+name)
	}
	old := time.Now().Add(-2 * time.Hour)
	for _, p := range theirs {
		put(t, dir, p, "not ours")
		os.Chtimes(filepath.Join(dir, p), old, old)
	}
	v, err := Open(dir, "Logs")
	if err != nil {
		t.Fatal(err)
	}
	defer v.Close()
	want := append(theirs, "trash/P/logbook-"+one+".md", "trash/Q"+when+"/logbook-"+two+".markdown", long+"/logbook-"+one+".md")
	slices.Sort(want)
	got := files(t, dir)
	slices.Sort(got)
	if !slices.Equal(got, want) || get(t, dir, "trash/P/logbook-"+one+".md") != "editor" {
		t.Fatalf("%q", got)
	}
}

func TestWhatACrashLeftBesideAShortName(t *testing.T) {
	// The note fits. The longer name beside it, even without its dot, does not.
	parent := strings.Repeat(strings.Repeat("d", 197)+"/", 15)
	name := hidden("", ".md")
	v, dir := open(t, map[string]string{parent + "a.md": "browser", parent + name: "editor"})
	if got := paths(t, v); !slices.Equal(got, []string{parent + "a.md"}) || get(t, dir, got[0]) != "browser" {
		t.Fatal("the note changed")
	}
	gone, err := v.Trashed(false)
	if err != nil || len(gone) != 1 {
		t.Fatalf("the editor's text is missing from the trash: %v %v", gone, err)
	}
	if note, err := v.Restore(gone[0].Path, "Recovered.md"); err != nil || note.Text != "editor" {
		t.Fatal(note, err)
	}
}

// Whatever goes to the trash is listed there and comes back, also if its name was taken
// meanwhile. What has no room for that stays where it is.
func TestTheTrashTakesOnlyWhatCanComeBack(t *testing.T) {
	const when = " (2026-12-23 14.05.10)"
	fill := func(n int, end string) string { // a path with n bytes
		dirs := strings.Repeat(strings.Repeat("d", 199)+"/", (n-len(end)-1)/200)
		return dirs + strings.Repeat("x", n-len(dirs)-len(end)) + end
	}
	name := func(n int, end string) string { return strings.Repeat("n", n-len(end)) + end }
	most := maxPath - len("trash/") - len("-1000")
	for what, c := range map[string]struct {
		p    string
		fits bool
	}{
		"path":                     {fill(most, ".md"), true},
		"longer path":              {fill(most+1, ".md"), false},
		"path with a time":         {fill(most-2, when+"/a.md"), true},
		"longer path with a time":  {fill(most-1, when+"/a.md"), false},
		"long name":                {"P/" + name(255, ".md"), true},
		"long name in Hindi":       {"P/" + strings.Repeat("न", 84) + ".md", true},
		"folder with a time":       {name(253, when) + "/a.md", true},
		"longer folder and a time": {name(254, when) + "/a.md", false},
	} {
		t.Run(what, func(t *testing.T) {
			v, dir := open(t, nil)
			saved, err := v.Save(c.p, "", "words")
			if err != nil {
				t.Fatal(err)
			}
			where, err := v.Trash(c.p, saved.Hash)
			if !c.fits {
				if !errors.Is(err, ErrLong) || !errors.Is(err, ErrPath) {
					t.Fatal(err)
				}
				// The copy of what an agent replaces has no room either.
				if _, err := v.SaveByAgent(c.p, saved.Hash, "more"); !errors.Is(err, ErrLong) {
					t.Fatal(err)
				}
				if got := files(t, dir); !slices.Equal(got, []string{c.p}) || get(t, dir, c.p) != "words" {
					t.Fatalf("%q", got)
				}
				return
			}
			if err != nil {
				t.Fatal(err)
			}
			if list, err := v.Trashed(false); err != nil || len(list) != 1 || list[0].Path != where {
				t.Fatal(list, err)
			}
			if _, err := v.Save(c.p, "", "another one"); err != nil {
				t.Fatal(err)
			}
			back, err := v.Restore(where, v.Origin(where))
			stem, ok := strings.CutSuffix(back.Path, "-2.md")
			if err != nil || !ok || !strings.HasPrefix(c.p, stem) || len(c.p)-len(back.Path) > 3 || !validNote(back.Path) || get(t, dir, back.Path) != "words" {
				t.Fatal(back.Path, err)
			}
		})
	}
	t.Run("a whole folder", func(t *testing.T) {
		p := name(254, when) + "/In"
		v, dir := open(t, map[string]string{p + "/a.md": "a"})
		if _, err := v.TrashFolder(p, yes); !errors.Is(err, ErrFolder) {
			t.Fatal(err)
		}
		if got := files(t, dir); !slices.Equal(got, []string{p + "/a.md"}) {
			t.Fatalf("%q", got)
		}
	})
}

// The note that goes to the trash is the one that was meant, not one saved right after the look.
func TestTrashTakesOnlyWhatWasSeen(t *testing.T) {
	v, dir := open(t, map[string]string{"a.md": "newer"})
	v.mu.Lock()
	defer v.mu.Unlock()
	_, err := v.move("a.md", "trash/a.md", hashOf([]byte("seen")))
	if c := conflict(t, err); c.Current == nil || c.Current.Text != "newer" {
		t.Fatalf("%+v", c.Current)
	}
	if got := files(t, dir); !slices.Equal(got, []string{"a.md"}) {
		t.Fatalf("%q", got)
	}
}

// An editor saves at the moment in which a file comes to a place or leaves one.
func TestAMoveNeverTakesTheSaveOfAnEditor(t *testing.T) {
	text := strings.Repeat("a", 1000)
	hash := hashOf([]byte(text))
	restore := func(v *Vault) (string, error) {
		note, err := v.Restore("trash/P/a.md", "P/a.md")
		return note.Path, err
	}
	trash := func(v *Vault) (string, error) { return v.Trash("P/a.md", hash) }
	move := func(v *Vault) (string, error) { return "Q/b.md", v.Move("P/a.md", "Q/b.md") }
	for name, c := range map[string]struct {
		from, to, saves string // the editor saves here once there is a file at to
		work            func(v *Vault) (string, error)
		at              string // where the file goes
		err             error
	}{
		"to, restore":   {"trash/P/a.md", "P/a.md", "P/a.md", restore, "P/a-2.md", nil},
		"to, trash":     {"P/a.md", "trash/P/a.md", "trash/P/a.md", trash, "trash/P/a-2.md", nil},
		"to, move":      {"P/a.md", "Q/b.md", "Q/b.md", move, "P/a.md", ErrName},
		"from, restore": {"trash/P/a.md", "P/a.md", "trash/P/a.md", restore, "P/a.md", nil},
		"from, trash":   {"P/a.md", "trash/P/a.md", "P/a.md", trash, "trash/P/a.md", nil},
		"from, move":    {"P/a.md", "Q/b.md", "P/a.md", move, "Q/b.md", nil},
	} {
		t.Run(name, func(t *testing.T) {
			v, dir := open(t, map[string]string{c.from: text})
			afterLink(t, func(_, to string) {
				if to == c.to {
					editor(t, dir, c.saves, "editor")
				}
			})
			at, err := c.work(v)
			if !errors.Is(err, c.err) || err == nil && at != c.at {
				t.Error(at, err)
			}
			want := []string{c.saves, c.at}
			slices.Sort(want)
			if got := files(t, dir); !slices.Equal(got, want) || get(t, dir, c.saves) != "editor" || get(t, dir, c.at) != text {
				t.Fatalf("%q", got)
			}
		})
	}

	// It saves before the check, so nothing goes anywhere.
	t.Run("before", func(t *testing.T) {
		v, dir := open(t, map[string]string{"P/a.md": text})
		afterLink(t, func(from, to string) {
			if from == "P/a.md" {
				put(t, dir, "P/a.md", "editor")
			}
			if to == "trash/P/a.md" {
				t.Error("it was in the trash before the check")
			}
		})
		_, err := trash(v)
		if c := conflict(t, err); c.Current == nil || c.Current.Text != "editor" {
			t.Fatalf("%+v", c.Current)
		}
		if got := files(t, dir); !slices.Equal(got, []string{"P/a.md"}) {
			t.Fatalf("%q", got)
		}
	})

	// It saves twice, and the second time while the first save goes back.
	t.Run("twice", func(t *testing.T) {
		v, dir := open(t, map[string]string{"P/a.md": text})
		afterLink(t, func(from, to string) {
			if to == "trash/P/a.md" {
				editor(t, dir, "P/a.md", "first")
			}
		})
		next := link
		link = func(root *os.Root, from, to string) error {
			if to == "P/a.md" {
				editor(t, dir, to, "second")
			}
			return next(root, from, to)
		}
		if _, err := trash(v); err != nil {
			t.Fatal(err)
		}
		if got := files(t, dir); !slices.Equal(got, []string{"P/a-2.md", "P/a.md", "trash/P/a.md"}) || get(t, dir, "P/a-2.md") != "first" || get(t, dir, "P/a.md") != "second" {
			t.Fatalf("%q", got)
		}
	})
}

// A name that the disk has not confirmed yet must not be the only one.
func TestAMoveKeepsTheOldNameUntilTheNewOneIsSynced(t *testing.T) {
	if os.Geteuid() == 0 {
		t.Skip("root can read everything")
	}
	v, dir := open(t, map[string]string{"Work/a.md": "words"})
	t.Cleanup(func() { os.Chmod(dir, 0o700) })
	afterLink(t, func(_, to string) {
		if to == "b.md" {
			// The new name is there, but the folder cannot open for Sync.
			if err := os.Chmod(dir, 0o300); err != nil {
				t.Fatal(err)
			}
		}
	})
	if err := v.Move("Work/a.md", "b.md"); !errors.Is(err, os.ErrPermission) {
		t.Fatal(err)
	}
	if get(t, dir, "Work/a.md") != "words" {
		t.Fatal("lost the original")
	}
}

// A file system without a second name for a file refuses before anything has moved.
func TestAMoveWithoutLinksChangesNothing(t *testing.T) {
	v, dir := open(t, map[string]string{"a.md": "a"})
	before := link
	t.Cleanup(func() { link = before })
	link = func(*os.Root, string, string) error { return syscall.EPERM }
	if _, err := v.Trash("a.md", hashOf([]byte("a"))); !errors.Is(err, syscall.EPERM) {
		t.Fatal(err)
	}
	if got := files(t, dir); !slices.Equal(got, []string{"a.md"}) {
		t.Fatalf("%q", got)
	}
}

func TestAnAgentNeverReplacesTheOwnersTextWithoutACopy(t *testing.T) {
	for name, change := range map[string]func(t *testing.T, v *Vault, dir string){
		"saved and changed back": func(t *testing.T, v *Vault, _ string) {
			for _, text := range [][2]string{{"plan", "plan with changes"}, {"plan with changes", "plan"}} {
				if _, err := v.Save("a.md", hashOf([]byte(text[0])), text[1]); err != nil {
					t.Fatal(err)
				}
			}
		},
		"saved with the same text": func(t *testing.T, v *Vault, _ string) {
			if _, err := v.Save("a.md", "", "plan"); err != nil {
				t.Fatal(err)
			}
		},
		"changed and changed back by an editor": func(t *testing.T, _ *Vault, dir string) {
			editor(t, dir, "a.md", "plan with changes")
			editor(t, dir, "a.md", "plan")
		},
		"changed back in the file itself": func(t *testing.T, _ *Vault, dir string) {
			time.Sleep(20 * time.Millisecond) // the clock of the file system goes in steps
			put(t, dir, "a.md", "plan with changes")
			put(t, dir, "a.md", "plan")
		},
		"moved and moved back": func(t *testing.T, v *Vault, _ string) {
			if err := errors.Join(v.Move("a.md", "b.md"), v.Move("b.md", "a.md")); err != nil {
				t.Fatal(err)
			}
		},
		"deleted and written again": func(t *testing.T, v *Vault, dir string) {
			os.Remove(filepath.Join(dir, "a.md"))
			if _, err := v.Save("a.md", "", "plan"); err != nil {
				t.Fatal(err)
			}
		},
	} {
		t.Run(name, func(t *testing.T) {
			v, dir := open(t, nil)
			if _, err := v.SaveByAgent("a.md", "", "plan"); err != nil {
				t.Fatal(err)
			}
			change(t, v, dir)
			for _, text := range [][2]string{{"plan", "new plan"}, {"new plan", "newer plan"}} {
				if _, err := v.SaveByAgent("a.md", hashOf([]byte(text[0])), text[1]); err != nil {
					t.Fatal(err)
				}
			}
			if got := files(t, dir); !slices.Equal(got, []string{"a.md", "trash/a.md"}) || get(t, dir, "trash/a.md") != "plan" {
				t.Fatalf("%q", got)
			}
		})
	}
}

// A copy or an unpacked archive can bring a note with the size and the time of the old one.
func TestListSeesAChangeWithTheSameTime(t *testing.T) {
	stamp := time.Unix(1_700_000_000, 0)
	for name, save := range map[string]func(t *testing.T, dir, p, text string){"in the file": put, "a new file": editor} {
		t.Run(name, func(t *testing.T) {
			v, dir := open(t, nil)
			set := func(text string) string {
				save(t, dir, "a.md", text)
				os.Chtimes(filepath.Join(dir, "a.md"), stamp, stamp)
				notes, _, _, err := v.List()
				if err != nil {
					t.Fatal(err)
				}
				if notes[0].Hash != hashOf([]byte(text)) {
					t.Errorf("the list has another text than %q", text)
				}
				return Fingerprint("", notes, nil, nil)
			}
			if set("one") == set("two") {
				t.Error("the tag is the same")
			}
			// Now with one that is remembered.
			time.Sleep(racy + 20*time.Millisecond)
			before := set("two")
			time.Sleep(racy + 20*time.Millisecond)
			v.List()
			if _, ok := v.hashes["a.md"]; !ok {
				t.Error("the hash is not remembered")
			}
			if set("six") == before {
				t.Error("the tag is the same")
			}
		})
	}
}

func TestEveryNameInAnExportIsAnother(t *testing.T) {
	names := []string{`a\b.md`, "a%5Cb.md", "a%5cb2.md", "a%255Cb.md", "a%25255Cb.md", `a%\b.md`, "a%%5Cb.md", `a%25\b.md`, "100%.md", "50% off.md", "a%20b.md", "a%25b.md", `d%5C/x.md`, `d\/x.md`}
	all := map[string]string{}
	for _, name := range names {
		all[name] = name
	}
	v, _ := open(t, all)
	var out bytes.Buffer
	if err := v.Export(&out); err != nil {
		t.Fatal(err)
	}
	packed, err := zip.NewReader(bytes.NewReader(out.Bytes()), int64(out.Len()))
	if err != nil {
		t.Fatal(err)
	}
	seen := map[string]bool{}
	for _, one := range packed.File {
		name := strings.ToLower(one.Name) // Windows and a Mac see no difference
		if seen[name] || strings.Contains(name, `\`) {
			t.Errorf("%q", one.Name)
		}
		seen[name] = true
	}
	for _, name := range []string{"a%5cb.md", "100%.md", "50% off.md", "a%20b.md", "a%25b.md"} { // as they are
		if !seen[name] {
			t.Errorf("%q is missing", name)
		}
	}
	if len(seen) != len(names)+2 {
		t.Error(len(seen))
	}
}

// A folder of the notebook can have a name like one that went to the trash as a whole.
func TestATimeInTheNameOfAFolder(t *testing.T) {
	const when = " (2026-12-23 14.05.10)"
	work := "Work" + when
	v, dir := open(t, map[string]string{
		work + "/Team/a.md": "a", work + "/Team/b.md": "b", work + "/In" + when + "/c.md": "c", work + "/Scan" + when: "scan", "Work ((2026-12-23 14.05.10))/d.md": "d",
	})
	before := files(t, dir)

	// Single ones come from where they were, and no folder is offered.
	var places []string
	for _, p := range before {
		base := ""
		if isNote(p) {
			base = hashOf([]byte(get(t, dir, p)))
		}
		where, err := v.Trash(p, base)
		if err != nil {
			t.Fatal(err)
		}
		if v.Origin(where) != p || v.Below(where) != p {
			t.Errorf("%q comes from %q, below %q", where, v.Origin(where), v.Below(where))
		}
		places = append(places, where)
	}
	if folders, err := v.TrashedFolders(); err != nil || len(folders) != 0 {
		t.Fatal(folders, err)
	}
	gone, err := v.Trashed(true)
	if err != nil || len(gone) != len(before) {
		t.Fatal(gone, err)
	}
	for _, one := range gone {
		if time.Since(time.UnixMilli(one.Modified)) > time.Minute {
			t.Error("the time in the name is taken for that of the deletion:", one.Path)
		}
	}
	for _, where := range places {
		if _, err := v.Restore(where, v.Origin(where)); err != nil {
			t.Fatal(err)
		}
	}
	if got := files(t, dir); !slices.Equal(got, before) {
		t.Fatalf("%q", got)
	}

	// So do whole ones, in such a folder, with such a name, or with one inside.
	for _, p := range []string{work + "/Team", work + "/In" + when, work, "Work ((2026-12-23 14.05.10))"} {
		gone, err := v.TrashFolder(p, yes)
		if err != nil {
			t.Fatal(err)
		}
		if folders, err := v.TrashedFolders(); err != nil || len(folders) != 1 || folders[0] != gone || gone.From != p {
			t.Fatalf("%+v %+v %v", folders, gone, err)
		}
		if above := strings.TrimPrefix(path.Dir(p)+"/", "./"); v.Below(gone.Path+"/x.md") != above {
			t.Errorf("%q is below %q", gone.Path, v.Below(gone.Path+"/x.md"))
		}
		if where, err := v.RestoreFolder(gone.Path, gone.From); err != nil || where != p {
			t.Fatal(where, err)
		}
	}
	if got := files(t, dir); !slices.Equal(got, before) {
		t.Fatalf("%q", got)
	}

	// The copy of what an agent replaces too.
	if _, err := v.SaveByAgent(work+"/Team/a.md", hashOf([]byte("a")), "more"); err != nil {
		t.Fatal(err)
	}
	if folders, _ := v.TrashedFolders(); len(folders) != 0 {
		t.Fatal(folders)
	}
}

// Trash of earlier versions has names of the owner's folders as they were.
func TestOldTrashComesBack(t *testing.T) {
	const when = " (2026-12-23 14.05.10)"
	v, dir := open(t, map[string]string{
		"trash/P/A" + when + "/a.md": "a", "trash/P/A" + when + "/In" + when + "/b.md": "b", // a whole folder with one like it inside
		"trash/B" + when + when + "/c.md":              "c",                    // one that had a time in its name
		"trash/Work" + when + "/Team/d.md":             "d",                    // a single note, which looks like a whole folder
		"trash/Work" + when + "/Team" + when + "/e.md": "e", "trash/x.md": "x", // a whole one in such a folder
	})
	folders, err := v.TrashedFolders()
	if err != nil {
		t.Fatal(err)
	}
	var from []string
	for _, one := range folders {
		from = append(from, one.From)
		if _, err := v.RestoreFolder(one.Path, one.From); err != nil {
			t.Fatal(err)
		}
	}
	if !slices.Equal(from, []string{"B" + when, "P/A", "Work"}) {
		t.Errorf("%q", from)
	}
	if _, err := v.Restore("trash/x.md", v.Origin("trash/x.md")); err != nil {
		t.Fatal(err)
	}
	want := []string{"B" + when + "/c.md", "P/A/In" + when + "/b.md", "P/A/a.md", "Work/Team/d.md", "Work/Team" + when + "/e.md", "x.md"}
	if got := files(t, dir); !slices.Equal(got, want) {
		t.Fatalf("%q", got)
	}
}

func TestFoldersInAFolderComeBackWithoutNotes(t *testing.T) {
	v, dir := open(t, nil)
	if err := v.MakeFolder("Work/empty/sub"); err != nil {
		t.Fatal(err)
	}
	gone, err := v.TrashFolder("Work", yes)
	if err != nil {
		t.Fatal(err)
	}
	os.Mkdir(filepath.Join(dir, "trash/None (2026-01-02 03.04.05)"), 0o755) // what single notes left
	if folders, err := v.TrashedFolders(); err != nil || !slices.Equal(folders, []Folder{gone}) {
		t.Fatal(folders, err)
	}
	if where, err := v.RestoreFolder(gone.Path, gone.From); err != nil || where != "Work" {
		t.Fatal(where, err)
	}
	if info, err := os.Stat(filepath.Join(dir, "Work/empty/sub")); err != nil || !info.IsDir() {
		t.Fatal(err)
	}
}

// Another program puts links in the place of a file and of a folder all the time. What
// is behind them has other limits.
func TestLinksThatComeAndGo(t *testing.T) {
	v, dir := open(t, map[string]string{"P/x.md": "public", "P/d/y.md": "public", "Private/x.md": "secret", "Private/y.md": "secret", "Private/assets/z": "z"})
	at := func(p string) string { return filepath.Join(dir, p) }
	stop, stopped := make(chan bool), make(chan bool)
	go func() {
		defer close(stopped)
		for {
			select {
			case <-stop:
				return
			default:
			}
			os.Symlink("../Private/x.md", at("P/.link"))
			os.Rename(at("P/.link"), at("P/x.md"))
			os.WriteFile(at("P/.file"), []byte("public"), 0o600)
			os.Rename(at("P/.file"), at("P/x.md"))
			os.Rename(at("P/d"), at("P/.d"))
			os.Symlink("../Private", at("P/d"))
			os.Remove(at("P/d"))
			os.Rename(at("P/.d"), at("P/d"))
			os.Rename(at("P/assets"), at("P/.assets"))
			os.Symlink("../Private/assets", at("P/assets"))
			os.Remove(at("P/assets"))
			os.Rename(at("P/.assets"), at("P/assets"))
		}
	}()
	good := 0
	for end := time.Now().Add(2 * time.Second); time.Now().Before(end); {
		for _, p := range []string{"P/x.md", "P/d/y.md"} {
			if file, _, err := v.Open(p); err == nil {
				if data, _ := io.ReadAll(file); string(data) == "secret" {
					t.Fatal("a file from elsewhere: " + p)
				}
				file.Close()
				good++
			}
			if note, _ := v.read(p); note != nil && note.Text == "secret" {
				t.Fatal("a note from elsewhere: " + p)
			}
			v.Scan([]Note{{Path: p}}, func(_ int, text []byte) {
				if string(text) == "secret" {
					t.Error("found elsewhere: " + p)
				}
			})
		}
		v.AddFile("P", "P/assets/"+rand.Text(), strings.NewReader("x"), func(string) error { return nil })
	}
	close(stop)
	<-stopped
	if entries, _ := os.ReadDir(at("Private/assets")); good < 100 || len(entries) != 1 {
		t.Fatal(good, entries)
	}
}

// A pipe waits for somebody who writes to it. Nobody does, so what opens one never ends, and
// nobody can use the vault any more if it is held meanwhile.
func TestAFolderThatBecomesAPipe(t *testing.T) {
	canSwap(t)
	for name, use := range map[string]func(*Vault){
		"read":    func(v *Vault) { v.Read([]string{"P/x.md"}) },
		"list":    func(v *Vault) { v.List() },
		"scan":    func(v *Vault) { v.Scan([]Note{{Path: "P/x.md"}}, func(int, []byte) {}) },
		"trashed": func(v *Vault) { v.TrashFolder("P", func(Folder) bool { return false }) },
		"add":     func(v *Vault) { v.assets("P") },
		"make":    func(v *Vault) { v.Save("P/new/y.md", "none", "y"); v.makeRoom("P/y.md", "") },
		"sync":    func(v *Vault) { v.syncDir("P") },
		"start":   func(v *Vault) { v.removeTemps() },
	} {
		t.Run(name, func(t *testing.T) {
			t.Parallel()
			v, dir := open(t, map[string]string{"P/x.md": "x", "P/assets/z": "z"})
			if err := syscall.Mkfifo(filepath.Join(dir, ".pipe"), 0o600); err != nil {
				t.Skip("no pipes here:", err)
			}
			top, err := os.Open(dir)
			if err != nil {
				t.Fatal(err)
			}
			end, done, swapped := time.Now().Add(time.Second), make(chan bool), make(chan bool)
			defer func() { <-swapped; top.Close() }()
			go func() {
				for time.Now().Before(end) {
					exchange(top, "P", ".pipe")
				}
				close(swapped)
			}()
			go func() {
				for time.Now().Before(end) {
					use(v)
				}
				close(done)
			}()
			select {
			case <-done:
			case <-time.After(5 * time.Second):
				t.Fatal("it waits for the pipe")
			}
		})
	}
}

// The folder for files is replaced while a file comes in.
func TestAFolderThatChangesDuringAFile(t *testing.T) {
	for name, put := range map[string]func(dir string){
		"a link":         func(dir string) { os.Symlink("Private", filepath.Join(dir, "assets")) },
		"another folder": func(dir string) { os.Mkdir(filepath.Join(dir, "assets"), 0o700) },
		"nothing":        func(string) {},
	} {
		v, dir := open(t, map[string]string{"assets/old.png": "old", "Private/a.md": "a"})
		_, err := v.AddFile("", "assets/new.png", strings.NewReader("new"), func(string) error {
			os.Rename(filepath.Join(dir, "assets"), filepath.Join(dir, "was"))
			put(dir)
			return nil
		})
		was, _ := os.ReadDir(filepath.Join(dir, "was"))
		private, _ := os.ReadDir(filepath.Join(dir, "Private"))
		now, _ := os.ReadDir(filepath.Join(dir, "assets"))
		if name == "a link" {
			now = nil
		}
		if err == nil || len(was) != 1 || len(private) != 1 || len(now) != 0 {
			t.Error(name, err, was, private, now)
		}
	}
}

// The vault is held while an agent's change is saved, so the versions that are in the trash already are not all read.
func TestManyKeptVersionsCostLittle(t *testing.T) {
	files := map[string]string{"a.md": "the last one"}
	for i := range 300 {
		files["trash/a"+strings.TrimSuffix(fmt.Sprintf("-%d", i+1), "-1")+".md"] = fmt.Sprintf("%05d", i) + strings.Repeat("x", 500_000)
	}
	files["trash/a.md"] = "the first one"
	v, dir := open(t, files)
	long := cost(func() {
		if _, err := v.SaveByAgent("a.md", hashOf([]byte("the last one")), "of an agent"); err != nil {
			t.Fatal(err)
		}
	})
	if get(t, dir, "trash/a-301.md") != "the last one" {
		t.Fatal("no copy")
	}
	// One that is there already is still found if there are few.
	put(t, dir, "a.md", "the first one")
	if _, err := v.SaveByAgent("a.md", hashOf([]byte("the first one")), "of an agent again"); err != nil {
		t.Fatal(err)
	}
	if _, err := os.Stat(filepath.Join(dir, "trash/a-302.md")); err == nil {
		t.Fatal("a second copy")
	}
	all := cost(func() {
		for i := range 300 {
			v.is("trash/a-"+fmt.Sprint(i+2)+".md", "")
		}
	})
	if long > all/3 {
		t.Fatalf("it took %v, and to read all of them %v", long, all)
	}
}

// While a free name is looked for, nobody else can save. So a name that is taken has to
// cost next to nothing, or an agent could hold the owner up with a thousand of them.
func TestTakenNamesCostNothing(t *testing.T) {
	const names = 900
	start := map[string]string{"a.md": "mine", "trash/a.md": "0"}
	for i := range 1000 {
		start[fmt.Sprintf("trash/w (2026-05-04 09.30.00)/%d.md", i)] = "x"
	}
	for i := 2; i <= names; i++ {
		start[fmt.Sprintf("trash/a-%d.md", i)] = fmt.Sprint(i)
	}
	v, dir := open(t, start)
	for i := 1; i <= names; i++ {
		os.Mkdir(filepath.Join(dir, map[bool]string{true: "w", false: fmt.Sprintf("w-%d", i)}[i == 1]), 0o755)
	}
	links, before := 0, link
	t.Cleanup(func() { link = before })
	link = func(root *os.Root, from, to string) error { links++; return before(root, from, to) }

	if _, err := v.SaveByAgent("a.md", hashOf([]byte("mine")), "changed"); err != nil {
		t.Fatal(err)
	}
	if kept := get(t, dir, fmt.Sprintf("trash/a-%d.md", names+1)); kept != "mine" || links != 1 {
		t.Fatalf("%q was kept, after %d tries", kept, links)
	}
	links = 0
	if to, err := v.Trash("a.md", hashOf([]byte("changed"))); err != nil || to != fmt.Sprintf("trash/a-%d.md", names+2) || links != 2 {
		t.Fatal(to, err, links)
	}
	// It would look at 1000 notes for each of 900 names.
	took := cost(func() {
		if to, err := v.RestoreFolder("trash/w (2026-05-04 09.30.00)", "w"); err != nil || to != fmt.Sprintf("w-%d", names+1) {
			t.Fatal(to, err)
		}
	})
	if took > 2*time.Second {
		t.Fatal("it took", took)
	}
}
