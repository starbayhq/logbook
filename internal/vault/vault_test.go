package vault

import (
	"archive/zip"
	"bytes"
	"errors"
	"fmt"
	"io"
	"io/fs"
	"maps"
	"os"
	"path/filepath"
	"slices"
	"strings"
	"sync"
	"testing"
	"time"
)

func open(t *testing.T, files map[string]string) (*Vault, string) {
	t.Helper()
	dir := t.TempDir()
	for p, text := range files {
		put(t, dir, p, text)
	}
	v, err := Open(dir, "Logs", t.TempDir())
	if err != nil {
		t.Fatal(err)
	}
	t.Cleanup(func() { v.Close() })
	return v, dir
}

func put(t *testing.T, dir, p, text string) {
	t.Helper()
	full := filepath.Join(dir, p)
	if err := os.MkdirAll(filepath.Dir(full), 0o755); err != nil {
		t.Fatal(err)
	}
	if err := os.WriteFile(full, []byte(text), 0o644); err != nil {
		t.Fatal(err)
	}
}

func get(t *testing.T, dir, p string) string {
	t.Helper()
	data, err := os.ReadFile(filepath.Join(dir, p))
	if err != nil {
		t.Fatal(err)
	}
	return string(data)
}

// files is every file in the vault, hidden ones too.
func files(t *testing.T, dir string) []string {
	t.Helper()
	var out []string
	filepath.WalkDir(dir, func(p string, d fs.DirEntry, err error) error {
		if err == nil && !d.IsDir() {
			rel, _ := filepath.Rel(dir, p)
			out = append(out, rel)
		}
		return err
	})
	return out
}

func paths(t *testing.T, v *Vault) []string {
	t.Helper()
	notes, _, _, _, err := v.List()
	if err != nil {
		t.Fatal(err)
	}
	out := []string{}
	for _, n := range notes {
		out = append(out, n.Path)
	}
	return out
}

func conflict(t *testing.T, err error) *Conflict {
	t.Helper()
	var c *Conflict
	if !errors.As(err, &c) {
		t.Fatalf("want a conflict, got %v", err)
	}
	return c
}

func TestListShowsNotesAndChangesNothing(t *testing.T) {
	v, dir := open(t, map[string]string{
		"Home.md": "home", "Projects/Harbor.MD": "x", "Büro/Notiz.markdown": "ü",
		".zennotes/vault.md": "no", "Projects/.hidden.md": "no", "trash/Old.md": "no",
		"Logs/trash/2026.md": "no", "Projects/trash/Keep.md": "yes",
		"image.png": "no", ".md": "no", "Latin.md": "caf\xe9",
	})
	put(t, dir, "Big.md", strings.Repeat("a", MaxNote+1))
	outside := filepath.Join(t.TempDir(), "secret.md")
	os.WriteFile(outside, []byte("secret"), 0o600)
	os.Symlink(outside, filepath.Join(dir, "Link.md"))
	os.Symlink(filepath.Dir(outside), filepath.Join(dir, "Folder"))
	before := files(t, dir)

	want := []string{"Büro/Notiz.markdown", "Home.md", "Projects/Harbor.MD", "Projects/trash/Keep.md"}
	if got := paths(t, v); !slices.Equal(got, want) {
		t.Fatalf("got %q", got)
	}
	_, skipped, _, _, _ := v.List()
	if len(skipped) != 2 || skipped[0] != (Skipped{"Big.md", "large"}) || skipped[1] != (Skipped{"Latin.md", "encoding"}) {
		t.Fatalf("skipped %v", skipped)
	}
	if after := files(t, dir); !slices.Equal(before, after) {
		t.Fatalf("listing changed the folder: %q", after)
	}
	batch := []string{"Home.md", "Folder/secret.md", "Büro/Notiz.markdown", "Latin.md", "Link.md", "Projects/Harbor.MD"}
	notes, done, err := v.Read(batch)
	if err != nil || done != len(batch) || len(notes) != 3 {
		t.Fatalf("%d notes, %d done, %v", len(notes), done, err)
	}
	for i, text := range []string{"home", "ü", "x"} {
		if notes[i].Text != text || notes[i].Hash != hashOf([]byte(text)) {
			t.Errorf("read %q for %q, want %q", notes[i].Text, notes[i].Path, text)
		}
	}
}

func TestSaveKeepsExactBytes(t *testing.T) {
	v, dir := open(t, nil)
	text := "\ufeff---\r\ntitle: x\r\n---\r\n\r\nüñí 🚀  \r\nlast\rline\n\n"
	note, err := v.Save("Projects/New/Note.md", "", text)
	if err != nil {
		t.Fatal(err)
	}
	if got := get(t, dir, "Projects/New/Note.md"); got != text {
		t.Fatalf("got %q", got)
	}
	if note.Hash != hashOf([]byte(text)) {
		t.Fatal("wrong hash")
	}
	if got := files(t, dir); len(got) != 1 {
		t.Fatalf("left behind %q", got)
	}
}

func TestSaveRefusesAStaleBase(t *testing.T) {
	v, dir := open(t, map[string]string{"A.md": "one"})
	base := hashOf([]byte("one"))
	// Same size, and well inside the clock's resolution, so only the bytes tell.
	if _, _, _, _, err := v.List(); err != nil {
		t.Fatal(err)
	}
	put(t, dir, "A.md", "two")
	for _, base := range []string{base, ""} { // with none, it would be a new note
		_, err := v.Save("A.md", base, "mine")
		if c := conflict(t, err); c.Current == nil || c.Current.Text != "two" {
			t.Fatalf("conflict %+v", c.Current)
		}
		if got := get(t, dir, "A.md"); got != "two" {
			t.Fatalf("the other edit was lost: %q", got)
		}
	}
	notes, _, _, _, _ := v.List()
	if notes[0].Hash != hashOf([]byte("two")) {
		t.Fatal("the list has an old hash")
	}
}

func TestSaveNeverBringsBackADeletedNote(t *testing.T) {
	v, dir := open(t, nil)
	_, err := v.Save("A.md", hashOf([]byte("one")), "mine")
	if c := conflict(t, err); c.Current != nil {
		t.Fatal("there is no current text")
	}
	if got := files(t, dir); len(got) != 0 {
		t.Fatalf("wrote %q", got)
	}
}

func TestSaveCanBeRepeated(t *testing.T) {
	v, dir := open(t, map[string]string{"A.md": "one"})
	first, err := v.Save("A.md", hashOf([]byte("one")), "two")
	if err != nil {
		t.Fatal(err)
	}
	first.Step = "" // only the first one did something
	again, err := v.Save("A.md", hashOf([]byte("one")), "two")
	if err != nil || again != first {
		t.Fatalf("%+v %v", again, err)
	}
	created, err := v.Save("B.md", "", "new")
	if err != nil {
		t.Fatal(err)
	}
	created.Step = ""
	if again, err = v.Save("B.md", "", "new"); err != nil || again != created {
		t.Fatalf("%+v %v", again, err)
	}
	if got := files(t, dir); len(got) != 2 {
		t.Fatalf("%q", got)
	}
}

func TestPathsStayInTheVault(t *testing.T) {
	v, dir := open(t, nil)
	outside := t.TempDir()
	os.WriteFile(filepath.Join(outside, "x.md"), []byte("secret"), 0o600)
	os.Symlink(outside, filepath.Join(dir, "out"))
	os.Symlink(filepath.Join(outside, "x.md"), filepath.Join(dir, "x.md"))
	for _, p := range []string{
		"", ".", "../x.md", "/etc/x.md", "a/../../x.md", "a//b.md", "./a.md", "a/", ".git/x.md", "a/.b/x.md", ".md",
		"a\x00.md", "a\nb.md", "x.txt", "x", "trash/x.md", "Logs/trash/x.md", strings.Repeat("a", 300) + ".md", "a\xff.md",
	} {
		if _, err := v.Save(p, "", "x"); !errors.Is(err, ErrPath) {
			t.Errorf("Save(%q) = %v", p, err)
		}
		if notes, done, err := v.Read([]string{p}); len(notes) != 0 || done != 1 || err != nil {
			t.Errorf("Read(%q) = %v %v", p, notes, err)
		}
	}
	for _, p := range []string{"out/new.md", "out/x.md", "x.md"} {
		if _, err := v.Save(p, "", "x"); err == nil {
			t.Errorf("Save(%q) worked", p)
		}
		if notes, _, _ := v.Read([]string{p}); len(notes) != 0 {
			t.Errorf("Read(%q) returned %v", p, notes)
		}
		if _, err := v.Trash(p, hashOf([]byte("secret"))); p != "out/new.md" && err == nil {
			t.Errorf("Trash(%q) worked", p)
		}
	}
	entries, _ := os.ReadDir(outside)
	if len(entries) != 1 || get(t, outside, "x.md") != "secret" {
		t.Fatal("something outside the vault changed")
	}
}

func TestNamesThatDifferOnlyInCase(t *testing.T) {
	v, _ := open(t, map[string]string{"Projects/Harbor.md": "x"})
	for _, p := range []string{"projects/New.md", "Projects/harbor.md", "Projects/Harbor.md/x.md"} {
		if _, err := v.Save(p, "", "y"); !errors.Is(err, ErrName) {
			t.Errorf("Save(%q) = %v", p, err)
		}
	}
}

func TestTrashAndRestore(t *testing.T) {
	v, dir := open(t, map[string]string{"P/A.md": "one", "trash/P/A.md": "older"})
	base := hashOf([]byte("one"))
	_, err := v.Trash("P/A.md", hashOf([]byte("stale")))
	conflict(t, err)
	where, err := v.Trash("P/A.md", base)
	if err != nil || where != "trash/P/A-2.md" {
		t.Fatalf("%q %v", where, err)
	}
	if get(t, dir, "trash/P/A.md") != "older" || get(t, dir, where) != "one" {
		t.Fatal("wrong text in the trash")
	}
	if again, err := v.Trash("P/A.md", base); again != "" || err != nil {
		t.Fatalf("trashing twice: %q %v", again, err)
	}
	put(t, dir, "P/A.md", "newer")
	note, err := v.Restore(where, "P/A.md")
	if err != nil || note.Path != "P/A-2.md" || note.Text != "one" {
		t.Fatalf("%+v %v", note, err)
	}
	if get(t, dir, "P/A.md") != "newer" {
		t.Fatal("restoring replaced a note")
	}
	if _, err := v.Restore("P/A.md", "B.md"); !errors.Is(err, ErrPath) {
		t.Fatal("restored a note that was not in the trash")
	}
}

func TestFiles(t *testing.T) {
	v, dir := open(t, map[string]string{
		"a.md": "a", "map.png": "12345", "assets/b.pdf": "1", "Plans/plan.md.zip": "", "Logs/c": "123", "Big.markdown": "caf\xe9",
		".DS_Store": "no", ".git/x.png": "no", "assets/.x.png": "no", "trash/d.png": "no", "Logs/Trash/e.png": "no",
	})
	os.Symlink("map.png", filepath.Join(dir, "link.png"))
	os.Symlink("assets", filepath.Join(dir, "linked"))
	all, err := v.Files()
	got := []string{}
	for _, one := range all {
		got = append(got, fmt.Sprint(one.Path, " ", one.Size))
		if time.Since(time.UnixMilli(one.Modified)) > time.Minute {
			t.Errorf("%s changed at %d", one.Path, one.Modified)
		}
	}
	if want := []string{"Logs/c 3", "Plans/plan.md.zip 0", "assets/b.pdf 1", "map.png 5"}; err != nil || !slices.Equal(got, want) {
		t.Fatalf("%q %v", got, err)
	}
}

func TestTrashAndRestoreAFile(t *testing.T) {
	v, dir := open(t, map[string]string{"P/a.png": "\xff1", "trash/P/a.png": "\xff0", "b": "b", "n.md": "n", "trash/n.md": "n"})
	where, err := v.Trash("P/a.png", "")
	if err != nil || where != "trash/P/a-2.png" || get(t, dir, where) != "\xff1" || get(t, dir, "trash/P/a.png") != "\xff0" {
		t.Fatalf("%q %v", where, err)
	}
	if again, err := v.Trash("P/a.png", ""); again != "" || err != nil {
		t.Fatalf("trashing twice: %q %v", again, err)
	}
	// Agents hear of notes only.
	for files, want := range map[bool]int{false: 1, true: 3} {
		if all, err := v.Trashed(files); len(all) != want || err != nil {
			t.Errorf("%v %v", all, err)
		}
	}
	put(t, dir, "P/a.png", "\xff2")
	if file, err := v.Restore(where, "P/a.png"); err != nil || file.Path != "P/a-2.png" || file.Text != "" {
		t.Fatalf("%+v %v", file, err)
	}
	if get(t, dir, "P/a.png") != "\xff2" || get(t, dir, "P/a-2.png") != "\xff1" {
		t.Fatal("restoring replaced a file")
	}
	_, err = v.Restore(where, "P/a.png")
	conflict(t, err)
	os.Symlink("b", filepath.Join(dir, "link"))
	for p, want := range map[string]error{"P": ErrPath, "link": ErrPath, "../b": ErrPath, ".b": ErrPath, "trash/P/a.png": ErrPath, "": ErrPath} {
		if _, err := v.Trash(p, ""); !errors.Is(err, want) {
			t.Errorf("Trash(%q) = %v", p, err)
		}
	}
	_, err = v.Trash("n.md", "") // a note still needs its hash
	conflict(t, err)
	for _, c := range [][2]string{{"trash/P/a.png", "a.md"}, {"trash/n.md", "n.png"}, {"trash/P/a.png", "../a.png"}, {"trash/P/a.png", "trash/b.png"}, {"P/a.png", "b.png"}} {
		if _, err := v.Restore(c[0], c[1]); !errors.Is(err, ErrPath) {
			t.Errorf("Restore(%q) = %v", c, err)
		}
	}
	if got := files(t, dir); !slices.Equal(got, []string{"P/a-2.png", "P/a.png", "b", "link", "n.md", "trash/P/a.png", "trash/n.md"}) {
		t.Fatalf("%q", got)
	}
}

func TestReadStopsEarly(t *testing.T) {
	big := strings.Repeat("a", MaxNote)
	v, _ := open(t, map[string]string{"1.md": big, "2.md": big, "3.md": "c"})
	notes, done, err := v.Read([]string{"gone.md", "1.md", "2.md", "3.md"})
	if err != nil || len(notes) != 2 || done != 3 {
		t.Fatalf("%d notes, %d done, %v", len(notes), done, err)
	}
}

func TestContentsKeepsThePlaceOfMissingNotes(t *testing.T) {
	v, _ := open(t, map[string]string{"first.md": "one", "bad.md": "\xff"})
	notes := []Note{{Path: "first.md"}, {Path: "gone.md"}, {Path: "bad.md"}, {Path: "next.md"}, {Path: "first.md"}}
	var got []string
	for note, err := range v.Contents(notes) {
		if err != nil {
			t.Fatal(err)
		}
		if note == nil {
			got = append(got, "")
			continue
		}
		got = append(got, note.Text)
		if note.Path == "next.md" {
			break
		}
		// No lock or read ahead while the caller looks at one note.
		if !v.mu.TryLock() {
			t.Fatal("holding up a save")
		}
		v.mu.Unlock()
		if _, err := v.Save("next.md", "", "two"); err != nil {
			t.Fatal(err)
		}
	}
	if !slices.Equal(got, []string{"one", "", "", "two"}) {
		t.Fatal(got)
	}
}

func TestScanAfterFilesGrow(t *testing.T) {
	v, dir := open(t, map[string]string{"big.md": "a", "big.txt": "b", "small.md": "c"})
	for _, p := range []string{"big.md", "big.txt"} {
		if err := os.Truncate(filepath.Join(dir, p), MaxNote+1); err != nil {
			t.Fatal(err)
		}
	}
	// A large note drops out. An attachment can still be found by name.
	var seen [3]bool
	err := v.Scan([]Note{{Path: "big.md"}, {Path: "big.txt"}, {Path: "small.md"}}, func(i int, text []byte) {
		seen[i] = true
		if i == 1 && text != nil || i == 2 && string(text) != "c" {
			t.Errorf("file %d had %d bytes", i, len(text))
		}
	})
	if err != nil || seen != [3]bool{false, true, true} {
		t.Fatal(seen, err)
	}
}

func TestEntriesAtTheTop(t *testing.T) {
	dir := t.TempDir()
	put(t, dir, "2026-09-02-221102.md", "entry")
	put(t, dir, "trash/old.md", "old")
	v, err := Open(dir, ".", t.TempDir())
	if err != nil {
		t.Fatal(err)
	}
	defer v.Close()
	if v.Logs() != "" || !slices.Equal(paths(t, v), []string{"2026-09-02-221102.md"}) {
		t.Fatalf("%q %q", v.Logs(), paths(t, v))
	}
	for _, bad := range []string{"..", "/tmp", ".hidden", "a/../.."} {
		if _, err := Open(dir, bad, t.TempDir()); err == nil {
			t.Errorf("Open accepted Logs folder %q", bad)
		}
	}
	if _, err := Open(dir, ".", filepath.Join(dir, "state/history")); err == nil {
		t.Error("the history is where agents can read it")
	}
}

func TestModeIsKept(t *testing.T) {
	v, dir := open(t, map[string]string{"A.md": "one"})
	os.Chmod(filepath.Join(dir, "A.md"), 0o600)
	if _, err := v.Save("A.md", hashOf([]byte("one")), "two"); err != nil {
		t.Fatal(err)
	}
	info, _ := os.Stat(filepath.Join(dir, "A.md"))
	if info.Mode().Perm() != 0o600 {
		t.Fatalf("mode %v", info.Mode())
	}
}

func TestOnlyOneOfManyWritersWins(t *testing.T) {
	v, dir := open(t, map[string]string{"A.md": "start"})
	base := hashOf([]byte("start"))
	var wg sync.WaitGroup
	var mu sync.Mutex
	won := []string{}
	for i := range 20 {
		wg.Go(func() {
			text := strings.Repeat("x", i+1)
			_, err := v.Save("A.md", base, text)
			_, createErr := v.Save("Logs/B.md", "", text)
			v.List()
			mu.Lock()
			defer mu.Unlock()
			if err == nil {
				won = append(won, text)
			}
			if createErr == nil {
				won = append(won, "create")
			}
		})
	}
	wg.Wait()
	if len(won) != 2 || !slices.Contains(won, get(t, dir, "A.md")) {
		t.Fatalf("%d writes were accepted", len(won))
	}
}

func TestTrashInAnyCapitals(t *testing.T) {
	v, dir := open(t, map[string]string{
		"Projects/a.md": "a", "Trash/old.md": "old", "trash/projects/A.md": "other", "trash/Big.md": strings.Repeat("a", MaxNote+1),
		"Logs/TRASH/entry.md": "entry", "Logs/deep/trash/b.md": "b", "Projects/trash/c.md": "c",
	})
	if got := paths(t, v); !slices.Equal(got, []string{"Logs/deep/trash/b.md", "Projects/a.md", "Projects/trash/c.md"}) {
		t.Fatalf("listed %q", got)
	}
	if _, err := v.Save("TRASH/x.md", "", "x"); !errors.Is(err, ErrPath) {
		t.Fatal(err)
	}
	if where, err := v.Trash("Projects/a.md", hashOf([]byte("a"))); err != nil || get(t, dir, where) != "a" {
		t.Fatal(where, err)
	}
	// The last one to be deleted comes first, however old its text is.
	os.Chtimes(filepath.Join(dir, "Projects/trash/c.md"), time.Unix(0, 0), time.Unix(0, 0))
	time.Sleep(20 * time.Millisecond) // the disk has a slow clock
	last, err := v.Trash("Projects/trash/c.md", hashOf([]byte("c")))
	if err != nil {
		t.Fatal(err)
	}
	notes, err := v.Trashed(false)
	got := map[string]string{}
	for _, n := range notes {
		got[n.Path] = v.Origin(n.Path)
	}
	want := map[string]string{
		"Trash/old.md": "old.md", "trash/projects/A.md": "projects/A.md", "Logs/TRASH/entry.md": "Logs/entry.md",
		"trash/Projects/a.md": "Projects/a.md", last: "Projects/trash/c.md",
	}
	if err != nil || !maps.Equal(got, want) || notes[0].Path != last {
		t.Fatalf("%v %v", notes, err)
	}
	for _, p := range []string{"Projects/a.md", "Projects/trash/c.md", "trash.md", "Logs/x.md"} {
		if v.Origin(p) != p {
			t.Errorf("Origin(%q) = %q", p, v.Origin(p))
		}
	}
}

func TestLinkedFolders(t *testing.T) {
	v, dir := open(t, map[string]string{"Private/deep/s.md": "secret", "a.md": "a"})
	os.Symlink("Private", filepath.Join(dir, "link"))
	os.Symlink("Private", filepath.Join(dir, "trash"))
	base := hashOf([]byte("secret"))
	if notes, _, err := v.Read([]string{"link/deep/s.md", "trash/deep/s.md"}); len(notes) != 0 || err != nil {
		t.Fatal(notes, err)
	}
	if notes, err := v.Trashed(false); len(notes) != 0 || err != nil {
		t.Fatal(notes, err)
	}
	_, save := v.Save("link/deep/s.md", base, "x")
	_, create := v.Save("link/new.md", "", "x")
	_, trash := v.Trash("link/deep/s.md", base)
	_, restore := v.Restore("trash/deep/s.md", "s.md")
	for name, err := range map[string]error{
		"save": save, "create": create, "trash": trash, "restore": restore,
		"move from": v.Move("link/deep/s.md", "s.md"), "move to": v.Move("a.md", "link/a.md"),
	} {
		if !errors.Is(err, ErrPath) && !errors.Is(err, ErrName) {
			t.Errorf("%s: %v", name, err)
		}
	}
	if got := files(t, dir); !slices.Equal(got, []string{"Private/deep/s.md", "a.md", "link", "trash"}) || get(t, dir, "Private/deep/s.md") != "secret" {
		t.Fatal(got)
	}
}

func TestMove(t *testing.T) {
	v, dir := open(t, map[string]string{"P/A.md": "one", "B.md": "two", "trash/C.md": "three"})
	if err := v.Move("P/A.md", "New/Deep/A.md"); err != nil {
		t.Fatal(err)
	}
	for _, one := range []struct {
		from, to string
		want     error
	}{
		{"B.md", "New/Deep/A.md", ErrName}, {"B.md", "new/B.md", ErrName}, {"B.md", "trash/B.md", ErrPath},
		{"trash/C.md", "C.md", ErrPath}, {"B.md", "../B.md", ErrPath}, {"B.md", "B.txt", ErrPath},
	} {
		if err := v.Move(one.from, one.to); !errors.Is(err, one.want) {
			t.Errorf("%s to %s: %v", one.from, one.to, err)
		}
	}
	if err := errors.Join(v.Move("B.md", "b.md"), v.Move("b.md", "B.md")); err != nil { // only the capitals
		t.Fatal(err)
	}
	if c := conflict(t, v.Move("P/A.md", "Z.md")); c.Current != nil {
		t.Fatal("a note that is gone has a text")
	}
	if got := files(t, dir); !slices.Equal(got, []string{"B.md", "New/Deep/A.md", "trash/C.md"}) || get(t, dir, "New/Deep/A.md") != "one" {
		t.Fatalf("%q", got)
	}
}

// Notes from an archive often have the same time, and then the same size is no
// sign that a path still has the same note.
func TestListSeesNotesThatChangePlaces(t *testing.T) {
	v, dir := open(t, map[string]string{"Mon.md": "mon", "Fri.md": "fri"})
	for _, p := range []string{"Mon.md", "Fri.md"} {
		os.Chtimes(filepath.Join(dir, p), time.Unix(1e9, 0), time.Unix(1e9, 0))
	}
	before, _, _, _, _ := v.List()
	for _, move := range [][2]string{{"Fri.md", "x.md"}, {"Mon.md", "Fri.md"}, {"x.md", "Mon.md"}} {
		if err := v.Move(move[0], move[1]); err != nil {
			t.Fatal(err)
		}
	}
	after, _, _, _, _ := v.List()
	if after[0].Hash != hashOf([]byte("mon")) || after[1].Hash != hashOf([]byte("fri")) || fingerprint("", before, nil, nil) == fingerprint("", after, nil, nil) {
		t.Fatal(after)
	}
}

// Listing very deep folders takes so long that nobody could save meanwhile.
func TestNewFoldersAreNotVeryDeep(t *testing.T) {
	deep := strings.Repeat("d/", maxDepth)
	v, dir := open(t, map[string]string{"old/" + deep + "a.md": "a", "b.md": "b"})
	if _, err := v.Save(deep+"a.md", "", "x"); !errors.Is(err, ErrPath) {
		t.Fatal(err)
	}
	if err := v.Move("b.md", deep+"b.md"); !errors.Is(err, ErrPath) {
		t.Fatal(err)
	}
	if got := files(t, dir); len(got) != 2 {
		t.Fatal(got)
	}
	// What is there already can be used, deleted and taken back.
	if _, err := v.Save("old/"+deep+"new.md", "", "x"); err != nil {
		t.Fatal(err)
	}
	where, err := v.Trash("old/"+deep+"a.md", hashOf([]byte("a")))
	if err != nil {
		t.Fatal(err)
	}
	if _, err := v.Restore(where, v.Origin(where)); err != nil {
		t.Fatal(err)
	}
}

// Whoever can work out the marks can find changes that leave the tag as it is.
func TestMarksCannotBeWorkedOut(t *testing.T) {
	if sum := hashOf([]byte("Logs")); fingerprint("Logs", nil, nil, nil) == sum[:32] {
		t.Fatal("the mark is only the hash of the line")
	}
}

// Another program saves, by renaming a new file over the note, while the note
// is moved. The new text must be at the old or the new path.
func TestMoveNeverLosesANewerFile(t *testing.T) {
	v, dir := open(t, nil)
	from, to, temp := filepath.Join(dir, "a.md"), filepath.Join(dir, "b.md"), filepath.Join(t.TempDir(), "new")
	moves, kept := 0, 0
	for end := time.Now().Add(500 * time.Millisecond); time.Now().Before(end); moves++ {
		os.Remove(to)
		put(t, dir, "a.md", "old")
		os.WriteFile(temp, []byte("new"), 0o644)
		saved := make(chan bool)
		go func() {
			for start := time.Now(); time.Since(start) < time.Duration(moves%100)*time.Microsecond; {
			}
			os.Rename(temp, from)
			close(saved)
		}()
		err := v.Move("a.md", "b.md")
		<-saved
		var c *Conflict
		if errors.As(err, &c) {
			kept++
		}
		first, _ := os.ReadFile(from)
		second, _ := os.ReadFile(to)
		if string(first) != "new" && string(second) != "new" {
			t.Fatalf("move %d lost the new text: %q %q %v", moves, first, second, err)
		}
	}
	if got := files(t, dir); len(got) > 2 {
		t.Fatalf("left behind %q", got)
	}
	t.Log(moves, "moves, and the new file was seen first in", kept)
}

func TestFilesByName(t *testing.T) {
	v, dir := open(t, map[string]string{
		"Plans/Harbor.md": "x", "Plans/pier.png": "same folder", "pier.png": "top", "map.png": "top map",
		"Deep/down/img/crane.png": "deep", "img/crane.png": "short", "Archive/Fog.PNG": "capitals",
		".hidden/secret.png": "no", ".dot.png": "no", "trash/old.png": "no", "Logs/trash/older.png": "no",
	})
	os.Symlink(filepath.Join(dir, "map.png"), filepath.Join(dir, "link.png"))
	os.Symlink(filepath.Join(dir, "Deep"), filepath.Join(dir, "Linked"))
	outside := filepath.Join(t.TempDir(), "outside.png")
	os.WriteFile(outside, []byte("no"), 0o644)
	os.Symlink(outside, filepath.Join(dir, "Plans", "outside.png"))
	for name, want := range map[string]string{
		"pier.png": "same folder", "/map.png": "top map", "../map.png": "top map", "../../../map.png": "top map",
		"crane.png": "short", "down/img/crane.png": "deep", "fog.png": "capitals", "Plans/pier.png": "same folder",
		"rane.png": "", "": "", ".": "", "..": "", "Plans": "", "map.png/x": "", "missing.png": "", "a\x00b": "",
		".hidden/secret.png": "", "secret.png": "", ".dot.png": "", "dot.png": "",
		"trash/old.png": "", "../Trash/old.png": "", "old.png": "", "older.png": "",
		"link.png": "", "Linked/down/img/crane.png": "", "outside.png": "", outside: "",
	} {
		p, err := v.Find(name, "Plans/Harbor.md", func(string) bool { return true })
		if want == "" {
			if !errors.Is(err, fs.ErrNotExist) {
				t.Errorf("%q: %v", name, err)
			}
			continue
		}
		file, info, err := v.Open(p)
		if err != nil {
			t.Errorf("%q: %v", name, err)
			continue
		}
		got, _ := io.ReadAll(file)
		file.Close()
		if string(got) != want || info.Size() != int64(len(want)) {
			t.Errorf("%q = %q, not %q", name, got, want)
		}
	}
	for _, p := range []string{"", ".", "..", "Plans", "trash/old.png", "link.png", "Plans/outside.png", ".dot.png", "../x", outside} {
		if _, _, err := v.Open(p); !errors.Is(err, fs.ErrNotExist) {
			t.Errorf("opened %q: %v", p, err)
		}
	}
}

func TestMoveAFolder(t *testing.T) {
	all := map[string]string{
		"P/A.md": "one", "P/Deep/B.md": "two", "P/pier.png": "png", "P/.hidden/c.md": "three", "P/.d": "four", "P/large.md": strings.Repeat("x", MaxNote+1),
		"Q/A.md": "other", "note.md": "five", "Logs/trash/old.md": "six", "Logs/sub/x.md": "seven", "trash/T/t.md": "eight", "Büro/a.md": "nine",
	}
	v, dir := open(t, all)
	outside := t.TempDir()
	put(t, outside, "secret.md", "secret")
	os.Symlink(outside, filepath.Join(dir, "P/link"))
	os.Symlink("P", filepath.Join(dir, "alias"))
	os.Mkdir(filepath.Join(dir, "Empty"), 0o755)
	before := files(t, dir)
	for _, one := range []struct {
		from, to string
		want     error
	}{
		{"P", "Q", ErrName}, {"P", "q", ErrName}, {"P", "Empty", ErrName}, {"P", "Q/A.md/x", ErrName}, {"P", "P", ErrName}, {"P", "note.md", ErrFolder},
		{"P", "P/Deep/P", ErrFolder}, {"P", "p/x", ErrName}, {"P/Deep", "P/deep/x", ErrName},
		{"Logs", "Entries", ErrFolder}, {"P", "Logs", ErrFolder}, {"P", "logs", ErrFolder}, {"Logs/trash", "Old", ErrPath},
		{"P", "trash/P", ErrPath}, {"P", "Trash", ErrPath}, {"P", "Logs/Trash", ErrPath}, {"trash", "T", ErrPath}, {"trash/T", "T", ErrPath},
		{"P/.hidden", "h", ErrPath}, {"P", ".hidden", ErrPath}, {"P", "Q/.git/P", ErrPath}, {".", "x", ErrPath}, {"P", ".", ErrPath}, {"", "x", ErrPath}, {"P", "", ErrPath},
		{"../" + filepath.Base(dir) + "/P", "x", ErrPath}, {"P", "../x", ErrPath}, {"P", "/x", ErrPath}, {"P/", "x", ErrPath}, {"P", "x/../../y", ErrPath}, {"P", outside + "/x", ErrPath},
		{"alias", "x", ErrPath}, {"alias/Deep", "x", ErrPath}, {"P/link", "x", ErrPath}, {"P/link/x", "x", ErrPath}, {"Q", "P/link/Q", ErrName}, {"Q", "alias/Q", ErrName}, {"Q", "alias", ErrName},
		{"P/pier.png", "x.png", ErrPath}, {"P", strings.Repeat("d/", maxDepth) + "P", ErrFolder}, {"P", strings.Repeat("d/", maxDepth-1) + "P", ErrFolder},
	} {
		if err := v.Move(one.from, one.to); !errors.Is(err, one.want) {
			t.Errorf("%s to %s: %v", one.from, one.to, err)
		}
	}
	conflict(t, v.Move("Gone", "x"))
	if after := files(t, dir); !slices.Equal(before, after) {
		t.Fatalf("a refused move changed something: %q", after)
	}
	if entries, _ := os.ReadDir(dir); len(entries) != 8 {
		t.Fatal("a refused move left a folder behind", entries)
	}

	changed := v.Changed()
	for _, move := range [][2]string{{"P", "New/Place"}, {"New/Place", "New/place"}, {"Q", "P"}, {"Logs/sub", "Sub"}, {"Büro", "Bu\u0308ro"}} {
		if err := v.Move(move[0], move[1]); err != nil {
			t.Fatal(move, err)
		}
	}
	select {
	case <-changed:
	default:
		t.Fatal("nobody was told")
	}
	for p, text := range all {
		for _, move := range [][2]string{{"P/", "New/place/"}, {"Q/", "P/"}, {"Logs/sub/", "Sub/"}, {"Büro/", "Bu\u0308ro/"}} {
			if rest, ok := strings.CutPrefix(p, move[0]); ok {
				p = move[1] + rest
				break
			}
		}
		if got := get(t, dir, p); got != text {
			t.Errorf("%s is %.20q", p, got)
		}
	}
	if link, err := os.Readlink(filepath.Join(dir, "New/place/link")); err != nil || link != outside || get(t, outside, "secret.md") != "secret" {
		t.Fatal(link, err)
	}
	// Both have the same name and the same size as others had before.
	if notes, _, _ := v.Read([]string{"P/A.md", "New/place/A.md"}); notes[0].Text != "other" || notes[1].Text != "one" {
		t.Fatal(notes)
	}
	if n := len(files(t, dir)); n != len(before) {
		t.Fatal(n, "files, not", len(before))
	}
}

// Moves one below the other must not make folders that are deeper than new ones may be.
func TestMovesDoNotAddUpToDeepFolders(t *testing.T) {
	half := strings.Repeat("d/", maxDepth/2)
	v, dir := open(t, map[string]string{"a/" + half + "a.md": "a", "b/" + half + "b.md": "b", "old/" + half + half + "c.md": "c"})
	if err := v.Move("a", "b/"+half+"a"); !errors.Is(err, ErrFolder) {
		t.Fatal(err)
	}
	if err := v.Move("old", "older"); err != nil { // not deeper than it was
		t.Fatal(err)
	}
	if err := v.MakeFolder("older/" + half + half + "x"); !errors.Is(err, ErrFolder) {
		t.Fatal(err)
	}
	if err := v.Move("a", "b/a"); err != nil || len(files(t, dir)) != 3 {
		t.Fatal(err)
	}
	long := strings.Repeat("n", 250)
	deep := long + strings.Repeat("/"+long, 10)
	put(t, dir, deep+"/l.md", "l")
	if err := v.Move(long, "b/"+long); err != nil {
		t.Fatal(err)
	}
	if err := v.Move("b/"+long, "b/a/"+long); err != nil {
		t.Fatal(err)
	}
	if err := v.Move("b/a/"+long, long[:240]+"/"+long); !errors.Is(err, ErrFolder) {
		t.Fatal(err)
	}
}

func TestEmptyFolders(t *testing.T) {
	v, dir := open(t, map[string]string{"P/A.md": "one", "Pictures/a.png": "png", "trash/T/t.md": "t", ".git/x": "x"})
	os.MkdirAll(filepath.Join(dir, ".git/empty"), 0o755)
	os.MkdirAll(filepath.Join(dir, "trash/empty"), 0o755)
	empty := func() []string {
		t.Helper()
		_, _, empty, _, err := v.List()
		if err != nil {
			t.Fatal(err)
		}
		return empty
	}
	mark := func() string {
		notes, skipped, empty, _, _ := v.List()
		return fingerprint("Logs", notes, skipped, empty)
	}
	first := mark()
	for _, p := range []string{"New", "P/In/Deep", "Garden"} {
		changed := v.Changed()
		if err := v.MakeFolder(p); err != nil {
			t.Fatal(p, err)
		}
		<-changed
	}
	if got := empty(); !slices.Equal(got, []string{"Garden", "New", "P/In/Deep"}) || mark() == first {
		t.Fatalf("%q", got)
	}
	for p, want := range map[string]error{
		"New": ErrName, "new": ErrName, "p/x": ErrName, "Pictures": ErrName, "P/A.md": ErrFolder, "x.md": ErrFolder, "P/A.md/x": ErrName,
		"trash/x": ErrPath, "Logs/trash": ErrPath, ".x": ErrPath, "a/.x": ErrPath, "../x": ErrPath, "/x": ErrPath, "": ErrPath, ".": ErrPath, "a//b": ErrPath, "a\nb": ErrPath,
		strings.Repeat("d/", maxDepth-1) + "d": ErrFolder,
	} {
		if err := v.MakeFolder(p); !errors.Is(err, want) {
			t.Errorf("%q: %v", p, err)
		}
	}
	put(t, dir, "Garden/.DS_Store", "x")
	os.Symlink("New", filepath.Join(dir, "alias"))
	for p, want := range map[string]error{
		"P": ErrFull, "P/In": ErrFull, "Garden": ErrFull, "Pictures": ErrFull, "P/A.md": ErrPath, "Pictures/a.png": ErrPath,
		"trash": ErrPath, "trash/empty": ErrPath, ".git/empty": ErrPath, ".": ErrPath, "../x": ErrPath, "alias": ErrPath,
	} {
		if err := v.RemoveFolder(p); !errors.Is(err, want) {
			t.Errorf("%q: %v", p, err)
		}
	}
	conflict(t, v.RemoveFolder("Gone"))
	// The last one that is taken out leaves an empty folder, and the first one in ends it.
	if err := errors.Join(v.RemoveFolder("New"), v.RemoveFolder("P/In/Deep"), v.Move("P/A.md", "P/In/A.md"), v.Move("P/In", "In")); err != nil {
		t.Fatal(err)
	}
	if got := empty(); !slices.Equal(got, []string{"Garden", "P"}) {
		t.Fatalf("%q", got)
	}
}

// Another program saves into a folder while it moves back and forth. What it was
// told is saved must still be there.
func TestMovingAFolderLosesNoSave(t *testing.T) {
	v, dir := open(t, map[string]string{"a/x.md": "x"})
	const moves = 64
	var writing sync.WaitGroup
	saved := 0
	// Start saving after the walk of the folder, just before the rename.
	v.Leaving = func(from, to string, _ uint64) (bool, error) {
		started := make(chan struct{})
		writing.Go(func() {
			for i := range 8 {
				for _, p := range []string{from, to} {
					name := filepath.Join(dir, p, fmt.Sprintf("%d.md", saved))
					if err := os.WriteFile(name, []byte("new"), 0o644); err == nil {
						saved++
					} else if !errors.Is(err, fs.ErrNotExist) {
						t.Error(err)
					}
				}
				if i == 0 {
					close(started)
				}
			}
		})
		<-started
		return false, nil
	}
	from, to := "a", "b"
	for range moves {
		err := v.Move(from, to)
		writing.Wait()
		if err != nil {
			t.Fatal(err)
		}
		from, to = to, from
	}
	if got := len(files(t, dir)); saved < moves || got != saved+1 {
		t.Fatal(got, "files after", saved, "saves")
	}
	for i := range saved {
		if get(t, dir, fmt.Sprintf("%s/%d.md", from, i)) != "new" {
			t.Fatal("lost save", i)
		}
	}
	t.Log(moves, "moves and", saved, "saves")
}

// during does something in the middle of an export.
type during struct {
	bytes.Buffer
	work func()
}

func (d *during) Write(p []byte) (int, error) {
	if work := d.work; work != nil {
		d.work = nil
		work()
	}
	return d.Buffer.Write(p)
}

func TestExportKeepsDatesAndUsesPrivateModes(t *testing.T) {
	v, _ := open(t, map[string]string{"Trip/a.md": "a", "Trip/map.png": "map"})
	if err := errors.Join(
		v.root.Mkdir("Trip/Empty", 0o755),
		v.root.Chmod("Trip/map.png", 0o755),
		v.root.Symlink("Trip", "Alias"),
	); err != nil {
		t.Fatal(err)
	}
	want := map[string]struct {
		at   int64
		mode fs.FileMode
	}{
		"Trip/":        {1_700_000_001, fs.ModeDir | 0o700},
		"Trip/Empty/":  {1_700_000_003, fs.ModeDir | 0o700},
		"Trip/a.md":    {1_700_000_005, 0o600},
		"Trip/map.png": {1_700_000_007, 0o600},
	}
	for name, one := range want {
		at := time.Unix(one.at, 0)
		if err := v.root.Chtimes(strings.TrimSuffix(name, "/"), at, at); err != nil {
			t.Fatal(err)
		}
	}
	for _, f := range exportReader(t, v, nil).File {
		one, ok := want[f.Name]
		if !ok || f.Mode() != one.mode || f.ModifiedDate == 0 || f.Modified.Unix() != one.at {
			t.Errorf("%q: %v, %v", f.Name, f.Mode(), f.Modified)
		}
		delete(want, f.Name)
	}
	if len(want) != 0 {
		t.Errorf("missing %v", want)
	}
}

func TestAnExportHasWhatMovesMeanwhile(t *testing.T) {
	v, _ := open(t, map[string]string{"A/a.bin": strings.Repeat("x", 1<<20), "Z/Only.md": "only", "Z/Deep/pier.png": "png", "Zone.md": "zone"})
	got := exported(t, v, func() {
		if err := errors.Join(v.Move("Z", "A/Z"), v.Move("Zone.md", "A/Zone.md")); err != nil {
			t.Error(err)
		}
	})
	if got["A/Z/Only.md"] != "only" || got["A/Z/Deep/pier.png"] != "png" || got["A/Zone.md"] != "zone" {
		t.Errorf("%q", slices.Sorted(maps.Keys(got)))
	}
}

// An editor saves in place after the first part has gone out.
func TestAnExportNeverHasHalfAFile(t *testing.T) {
	for _, size := range []int{3, 1 << 20} {
		v, dir := open(t, map[string]string{"plan.pdf": strings.Repeat("x", 1<<20)})
		out := &during{work: func() {
			put(t, dir, "plan.pdf", strings.Repeat("y", size))
			at := time.Unix(1, 0) // another time, also on a disk with a slow clock
			if err := os.Chtimes(filepath.Join(dir, "plan.pdf"), at, at); err != nil {
				t.Fatal(err)
			}
		}}
		if err := v.Export(out); !errors.Is(err, ErrExport) || out.work != nil {
			t.Errorf("after a save of %d bytes: %v", size, err)
		}
		if _, err := zip.NewReader(bytes.NewReader(out.Bytes()), int64(out.Len())); err == nil {
			t.Error("a failed export looks complete")
		}
	}
}

// Two moves while a file goes out can leave a note out, or not. A save never does.
func TestAnExportMissesNoNoteAndMindsNoSave(t *testing.T) {
	all := map[string]string{"A/a.md": "first", "M.pdf": strings.Repeat("x", 1<<20), "Z/a.md": "last"}
	for name, one := range map[string]struct {
		work func(v *Vault, dir string) error
		want map[string]string // nil if it has to stop
	}{
		// A/a.md is in the ZIP already, and Z/a.md is not. Its text would be missing.
		"two moves": {func(v *Vault, _ string) error { return errors.Join(v.Move("A", "B"), v.Move("Z", "A")) }, nil},
		"one move": {func(v *Vault, _ string) error { return v.Move("A/a.md", "B.md") },
			map[string]string{"A/a.md": "first", "B.md": "first", "Z/a.md": "last"}},
		"a save": {func(v *Vault, _ string) error {
			_, err := v.Save("Z/a.md", hashOf([]byte("last")), "last and more")
			return err
		}, map[string]string{"A/a.md": "first", "Z/a.md": "last and more"}},
		// A program that syncs sets the date from the other computer.
		"a save by another program": {func(v *Vault, dir string) error {
			put(t, dir, ".new", "from the phone")
			old := time.Now().Add(-time.Hour)
			return errors.Join(os.Chtimes(filepath.Join(dir, ".new"), old, old), os.Rename(filepath.Join(dir, ".new"), filepath.Join(dir, "A/a.md")))
		}, map[string]string{"A/a.md": "first", "Z/a.md": "last"}},
	} {
		t.Run(name, func(t *testing.T) {
			v, dir := open(t, all)
			work := func() {
				if err := one.work(v, dir); err != nil {
					t.Fatal(err)
				}
			}
			if one.want == nil {
				if err := v.Export(&during{work: work}); !errors.Is(err, ErrExport) {
					t.Fatal(err)
				}
				return
			}
			got := exported(t, v, work)
			maps.DeleteFunc(got, func(p, _ string) bool { return !isNote(p) })
			if !maps.Equal(got, one.want) {
				t.Fatal(got)
			}
		})
	}
}

// Other programs can make a path that is longer than any that Logbook makes.
func TestALongPathIsNotLeftOutInSilence(t *testing.T) {
	deep := strings.Repeat(strings.Repeat("d", 199)+"/", 15)
	fits, long := deep[:maxPath-len("a.md")-1]+"/a.md", deep+"b.md"
	v, dir := open(t, map[string]string{fits: "fits", long: "long", deep + "pier.png": "png"})
	if len(fits) != maxPath || len(long) <= maxPath {
		t.Fatal(len(fits), len(long))
	}
	notes, skipped, _, _, err := v.List()
	if err != nil || len(notes) != 1 || notes[0].Path != fits || !slices.Equal(skipped, []Skipped{{long, "path"}}) {
		t.Fatal(notes, skipped, err)
	}
	got := exported(t, v, nil)
	for _, p := range files(t, dir) {
		if got[p] != get(t, dir, p) {
			t.Errorf("%d bytes: %q", len(p), got[p])
		}
	}
}

func exportReader(t *testing.T, v *Vault, work func()) *zip.Reader {
	t.Helper()
	out := &during{work: work}
	if err := v.Export(out); err != nil {
		t.Fatal(err)
	}
	packed, err := zip.NewReader(bytes.NewReader(out.Bytes()), int64(out.Len()))
	if err != nil {
		t.Fatal(err)
	}
	return packed
}

// exported is what an export has if this work is done in the middle of it.
func exported(t *testing.T, v *Vault, work func()) map[string]string {
	t.Helper()
	all := map[string]string{}
	for _, one := range exportReader(t, v, work).File {
		file, err := one.Open()
		if err != nil {
			t.Fatal(err)
		}
		data, err := io.ReadAll(file)
		if err != nil {
			t.Fatal(err)
		}
		all[one.Name] = string(data)
	}
	return all
}

// An old archive has such names, and Linux takes them.
func TestAStrangeNameIsNotLeftOutInSilence(t *testing.T) {
	v, dir := open(t, map[string]string{"Home.md": "home", "R/a.md": "a"})
	strange := map[string]string{"Caf\xe9.md": "1", "R\xe9sum\xe9s/b.md": "2", "R\xe9sum\xe9s/c.png": "3", "R/tab\tb.md": "4", "R/line\nb.md": "5", "Only\x7f/d.png": "6"}
	for p, text := range strange {
		full := filepath.Join(dir, p)
		os.MkdirAll(filepath.Dir(full), 0o755)
		if err := os.WriteFile(full, []byte(text), 0o644); err != nil {
			t.Skip("this disk takes no such name: ", err)
		}
	}
	notes, skipped, empty, _, err := v.List()
	want := []Skipped{{"Caf\xe9.md", "name"}, {"R/line\nb.md", "name"}, {"R/tab\tb.md", "name"}, {"R\xe9sum\xe9s/b.md", "name"}}
	if err != nil || len(notes) != 2 || !slices.Equal(skipped, want) || len(empty) > 0 {
		t.Fatalf("%v %q %q %v", notes, skipped, empty, err)
	}
	if files, err := v.Files(); err != nil || len(files) > 0 {
		t.Fatal(files, err)
	}
	all := exported(t, v, nil)
	for p, text := range strange {
		if all[p] != text {
			t.Errorf("%q is %q in the export", p, all[p])
		}
	}
	// A folder with one in it can still go to the trash and back.
	put(t, dir, "Old/x.md", "x")
	put(t, dir, "Old/D\xe9/y.md", "y")
	gone, err := v.TrashFolder("Old", func(Folder) bool { return true })
	if err != nil || gone.Notes+gone.Files != 2 {
		t.Fatal(gone, err)
	}
	if folders, err := v.TrashedFolders(); err != nil || len(folders) != 1 {
		t.Fatal(folders, err)
	}
	if notes, err := v.Trashed(true); err != nil || len(notes) != 1 {
		t.Fatal(notes, err)
	}
	if _, err := v.RestoreFolder(gone.Path, "Old"); err != nil || get(t, dir, "Old/D\xe9/y.md") != "y" {
		t.Fatal(err)
	}
}

// Such as one that was made with sudo.
func TestWhatNobodyCanReadHoldsUpNothing(t *testing.T) {
	if os.Geteuid() == 0 {
		t.Skip("root can read everything")
	}
	v, dir := open(t, map[string]string{"A.md": "a", "Shut.md": "s", "Dark/Deep/b.md": "b", "Dark/pier.png": "p", "Names/c.md": "c", "trash/Old.md": "o", "trash/Shut/x.md": "x"})
	shut := map[string]os.FileMode{"Shut.md": 0, "Dark": 0, "Names": 0o400, "trash/Shut": 0}
	for p, mode := range shut {
		os.Chmod(filepath.Join(dir, p), mode)
	}
	t.Cleanup(func() {
		for p := range shut {
			os.Chmod(filepath.Join(dir, p), 0o700)
		}
	})
	notes, skipped, empty, _, err := v.List()
	want := []Skipped{{"Dark/", "read"}, {"Names/", "read"}, {"Shut.md", "read"}}
	if err != nil || len(notes) != 1 || !slices.Equal(skipped, want) || len(empty) > 0 {
		t.Fatal(notes, skipped, empty, err)
	}
	if files, err := v.Files(); err != nil || len(files) > 0 {
		t.Fatal(files, err)
	}
	if _, err := v.Find("pier.png", "A.md", func(string) bool { return true }); !errors.Is(err, fs.ErrNotExist) {
		t.Fatal(err)
	}
	if notes, err := v.Trashed(true); err != nil || len(notes) != 1 {
		t.Fatal(notes, err)
	}
	all := exported(t, v, nil)
	if all["A.md"] != "a" || !strings.HasSuffix(all["NOT IN THIS EXPORT.txt"], "\n\nDark/\nNames/\nShut.md\n") {
		t.Fatalf("%q", all)
	}
	// It is there again as soon as Logbook may read it.
	for p := range shut {
		os.Chmod(filepath.Join(dir, p), 0o700)
	}
	if got := paths(t, v); !slices.Equal(got, []string{"A.md", "Dark/Deep/b.md", "Names/c.md", "Shut.md"}) {
		t.Fatal(got)
	}
	if all := exported(t, v, nil); all["Shut.md"] != "s" || all["NOT IN THIS EXPORT.txt"] != "" {
		t.Fatalf("%q", all)
	}
}

func TestAFolderInTheWayIsSaidAtOnce(t *testing.T) {
	v, _ := open(t, map[string]string{"trash/pier/A.md": "a", "Pier/B.md": "b"})
	tries := 0
	_, err := firstFree("pier/A.md", ".md", func(to string) error {
		tries++
		return v.rename("trash/pier/A.md", to, nil)
	})
	if !errors.Is(err, ErrName) || tries != 1 {
		t.Fatalf("%v after %d tries", err, tries)
	}
}

func yes(Folder) bool { return true }

func TestTrashFolderNamesFollowTheBrowser(t *testing.T) {
	// In UTF-16, all supplementary characters come between U+D7FF and U+E000.
	paths := []string{"A.md", "A/B.md", "\ud7ff.md", "\U00010000.md", "🛶.md", "\U0010fffd.md", "\ue000.md", "\ufffd.md"}
	notes := map[string]string{}
	for _, p := range paths {
		notes["Trip/"+p] = ""
	}
	v, _ := open(t, notes)
	var names string
	_, err := v.TrashFolder("Trip", func(f Folder) bool {
		names = f.Names
		return false
	})
	if !errors.Is(err, ErrFull) || names != hashOf([]byte(strings.Join(paths, "\n"))) {
		t.Fatal(names, err)
	}
}

func TestTrashAFolder(t *testing.T) {
	all := map[string]string{
		"Work/P 2.0/A.md": "one", "Work/P 2.0/Deep/B.md": "two", "Work/P 2.0/pier.png": "png", "Work/P 2.0/.hidden/c.md": "three", "Work/P 2.0/.d": "four",
		"Work/P 2.0/large.md": strings.Repeat("x", MaxNote+1), "Work/x.md": "x", "trash/Work/P 2.0/A.md": "older",
	}
	v, dir := open(t, all)
	os.Symlink("../x.md", filepath.Join(dir, "Work/P 2.0/link.md"))
	before := files(t, dir)

	// It stays if that is more than was thought.
	gone, err := v.TrashFolder("Work/P 2.0", func(all Folder) bool { return all.Notes == 2 })
	if !errors.Is(err, ErrFull) || gone.Notes != 3 || gone.Files != 4 || !slices.Equal(files(t, dir), before) {
		t.Fatalf("%+v %v", gone, err)
	}
	changed := v.Changed()
	first, err := v.TrashFolder("Work/P 2.0", yes)
	if err != nil || first.Notes != 3 || first.Files != 4 || first.From != "Work/P 2.0" || time.Since(time.UnixMilli(first.Modified)) > time.Minute {
		t.Fatalf("%+v %v", first, err)
	}
	<-changed
	for p, text := range all {
		if rest, ok := strings.CutPrefix(p, "Work/P 2.0"); ok && get(t, dir, first.Path+rest) != text {
			t.Errorf("%s is not in the trash as it was", p)
		}
	}
	if get(t, dir, "trash/Work/P 2.0/A.md") != "older" || !slices.Equal(paths(t, v), []string{"Work/x.md"}) {
		t.Fatal("something else changed")
	}
	// A save from before finds no note, and one of a new note makes a new folder.
	_, err = v.Save("Work/P 2.0/A.md", hashOf([]byte("one")), "more")
	conflict(t, err)
	if _, err := v.Save("Work/P 2.0/A.md", "", "newer"); err != nil {
		t.Fatal(err)
	}
	// Another one with this name in the same second.
	second, err := v.TrashFolder("Work/P 2.0", yes)
	if err != nil || second.Path == first.Path || second.Notes != 1 {
		t.Fatalf("%+v %v", second, err)
	}
	folders, err := v.TrashedFolders()
	if err != nil || len(folders) != 2 || !slices.Contains(folders, first) || !slices.Contains(folders, second) {
		t.Fatalf("%+v %v", folders, err)
	}
	notes, _ := v.Trashed(true)
	since := map[string]int64{}
	for _, one := range notes {
		if v.Origin(one.Path) == "Work/P 2.0/Deep/B.md" {
			since["whole"] = one.Modified
		}
	}
	if since["whole"] != first.Modified {
		t.Fatal("a note in it says that it was there longer", since, first)
	}

	// One note alone, and then all the rest beside it.
	if note, err := v.Restore(first.Path+"/A.md", v.Origin(first.Path+"/A.md")); err != nil || note.Path != "Work/P 2.0/A.md" || note.Text != "one" {
		t.Fatalf("%+v %v", note, err)
	}
	if where, err := v.RestoreFolder(first.Path, first.From); err != nil || where != "Work/P 2.0-2" || get(t, dir, where+"/.hidden/c.md") != "three" {
		t.Fatal(where, err)
	}
	if where, err := v.RestoreFolder(second.Path, "work/p 2.0"); !errors.Is(err, ErrName) { // the folder above has other capitals
		t.Fatal(where, err)
	}
	if where, err := v.RestoreFolder(second.Path, "Gone/Deep/P"); err != nil || get(t, dir, where+"/A.md") != "newer" {
		t.Fatal(where, err)
	}
	_, err = v.RestoreFolder(second.Path, "x")
	conflict(t, err)
	if n := len(files(t, dir)); n != len(before)+1 {
		t.Fatal(n, "files, not", len(before)+1)
	}
}

func TestFoldersThatDoNotGoToTheTrash(t *testing.T) {
	long := strings.Repeat("n", 250)
	deep := "d/" + strings.Repeat("d/", maxDepth-2)
	v, dir := open(t, map[string]string{
		"P/A.md": "one", "P/.x/a.md": "x", "In/Logs/e.md": "e", "In/Logs/2025/f.md": "f", "In/Logs/trash/T/t.md": "t", "Assets/a.png": "png", "P/assets/b.png": "png", "trash/T/t.md": "t",
		"odd.md/a.md": "a", long + "/a.md": "a", deep + "a.md": "a", "trash/P (2026-01-02 03.04.05)/In/a.md": "a", "Q (2026-01-02 03.04.05)/a.md": "a", "trash/file (2026-01-02 03.04.05)": "x",
	})
	v.logs = "In/Logs"
	os.Symlink("P", filepath.Join(dir, "alias"))
	os.MkdirAll(filepath.Join(dir, "Empty/In"), 0o755)
	before := files(t, dir)
	for p, want := range map[string]error{
		"In/Logs": ErrFolder, "in/logs": nil, "In": ErrFolder, "Assets": ErrFolder, "odd.md": ErrFolder, long: ErrFolder,
		"trash": ErrPath, "Trash": ErrPath, "trash/T": ErrPath, "In/Logs/trash": ErrPath, "In/Logs/trash/T": ErrPath, "P/.x": ErrPath, ".": ErrPath, "": ErrPath, "/P": ErrPath, "P/": ErrPath,
		"../" + filepath.Base(dir) + "/P": ErrPath, "P/../P": ErrPath, "alias": ErrPath, "alias/.x": ErrPath, "P/A.md": ErrPath,
	} {
		_, err := v.TrashFolder(p, yes)
		if want == nil { // only there on a Mac
			conflict(t, err)
		} else if !errors.Is(err, want) {
			t.Errorf("%q: %v", p, err)
		}
	}
	for _, c := range [][2]string{
		{"trash/T", "T"}, {"trash", "x"}, {"P", "x"}, {"Q (2026-01-02 03.04.05)", "Q"}, {"trash/P (2026-01-02 03.04.05)/In", "In"}, {"trash/file (2026-01-02 03.04.05)", "file"},
		{"trash/P (2026-01-02 03.04.05)", "trash/x"}, {"trash/P (2026-01-02 03.04.05)", "../x"}, {"trash/P (2026-01-02 03.04.05)", ".x"}, {"trash/../P (2026-01-02 03.04.05)", "x"},
	} {
		if where, err := v.RestoreFolder(c[0], c[1]); !errors.Is(err, ErrPath) {
			t.Error(c, where, err)
		}
	}
	for _, to := range []string{"In/Logs", "P/x.md"} { // not into the logs' place, nor as a note
		if where, err := v.RestoreFolder("trash/P (2026-01-02 03.04.05)", to); !errors.Is(err, ErrFolder) {
			t.Error(to, where, err)
		}
	}
	if after := files(t, dir); !slices.Equal(before, after) {
		t.Fatalf("%q", after)
	}

	// What is in them may go, and so may what is as deep as it gets.
	for _, p := range []string{"In/Logs/2025", "P/assets", strings.TrimSuffix(deep, "/")} {
		gone, err := v.TrashFolder(p, yes)
		if err != nil {
			t.Fatal(p, err)
		}
		if where, err := v.RestoreFolder(gone.Path, v.Origin(gone.Path)); err != nil || where != p {
			t.Fatal(where, err)
		}
	}
	if after := files(t, dir); !slices.Equal(before, after) {
		t.Fatalf("%q", after)
	}
	// Nothing in it at all, and only folders.
	if gone, err := v.TrashFolder("Empty/In", nil); err != nil || gone.Path != "" {
		t.Fatal(gone, err)
	}
	os.MkdirAll(filepath.Join(dir, "Empty/In"), 0o755)
	gone, err := v.TrashFolder("Empty", yes)
	if folders, _ := v.TrashedFolders(); err != nil || gone.Path == "" || len(folders) != 2 {
		t.Fatal(gone, err, folders)
	}
}

// Notes are saved while their folder goes to the trash and comes back. Every one that
// was saved is somewhere.
func TestTrashingAFolderLosesNoSave(t *testing.T) {
	v, dir := open(t, map[string]string{"P/x.md": "x"})
	var savers sync.WaitGroup
	var saved sync.Map
	stop := make(chan bool)
	for i := range 4 {
		savers.Go(func() {
			for n := 0; ; n++ {
				select {
				case <-stop:
					return
				default:
				}
				text := fmt.Sprint(i, " ", n)
				if _, err := v.Save(fmt.Sprintf("P/%d-%d.md", i, n), "", text); err != nil {
					t.Error(err)
				}
				saved.Store(text, true)
			}
		})
	}
	trashed := 0
	for end := time.Now().Add(300 * time.Millisecond); time.Now().Before(end); {
		gone, err := v.TrashFolder("P", yes)
		var none *Conflict
		if errors.As(err, &none) {
			continue
		}
		if err != nil {
			t.Fatal(err)
		}
		if trashed++; trashed%2 == 0 {
			if _, err := v.RestoreFolder(gone.Path, gone.From); err != nil {
				t.Fatal(err)
			}
		}
	}
	close(stop)
	savers.Wait()
	for _, p := range files(t, dir) {
		saved.Delete(get(t, dir, p))
	}
	saved.Range(func(text, _ any) bool { t.Error("lost:", text); return true })
	t.Log(trashed, "times in the trash")
}

// fingerprint is that of a whole list.
func fingerprint(logs string, notes []Note, skipped []Skipped, empty []string) string {
	var s NoteSummary
	for _, n := range notes {
		s.notes = s.notes.xor(n.mark())
	}
	return s.Fingerprint(logs, skipped, empty)
}
