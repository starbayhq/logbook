package vault

import (
	"archive/zip"
	"bytes"
	"context"
	"errors"
	"fmt"
	"io"
	"io/fs"
	"os"
	"path/filepath"
	"slices"
	"strings"
	"testing"
	"time"
)

type packed struct {
	name, body string
	mode       fs.FileMode
}

var packedAt = time.Unix(1_691_234_567, 0)

func pack(t *testing.T, entries ...packed) *bytes.Buffer {
	t.Helper()
	b := new(bytes.Buffer)
	z := zip.NewWriter(b)
	for _, entry := range entries {
		header := &zip.FileHeader{Name: entry.name, Modified: packedAt}
		if isNote(entry.name) {
			header.Method = zip.Deflate
		}
		header.SetMode(entry.mode)
		w, err := z.CreateHeader(header)
		if err != nil {
			t.Fatal(err)
		}
		if _, err := io.WriteString(w, entry.body); err != nil {
			t.Fatal(err)
		}
	}
	if err := z.Close(); err != nil {
		t.Fatal(err)
	}
	return b
}

func agree(rename func() error) error { return rename() }

func TestImportMixed(t *testing.T) {
	v, dir := open(t, map[string]string{"Home.md": "here", "tRips/old": "existing"})
	changed := v.Changed()
	note, big := "\ufeff# Coast\r\n\r\n", strings.Repeat("a", MaxNote+1)
	z := pack(t,
		packed{"Trips/Sea/A.MD", note, 0o755},
		packed{"Trips/Sea/B.markdown", big, 0},
		packed{"Trips/Sea/bad.md", "\xff", 0},
		packed{"Trips/Sea/cover.png", "\x00\xff", 0},
		packed{"Trips/assets/b.md", "b", 0},
		packed{"Trips/ideas.canvas", "{}", 0},
		packed{"Trips/Empty/", "", 0},
		packed{"Trips/Sea/", "", 0},
		packed{"Trips/", "", 0},
		packed{"Trips/Empty/.DS_Store", "cache", 0},
		packed{"Trips/.obsidian/", "", 0},
		packed{"Trips/.obsidian/c", "settings", 0},
		packed{"__MACOSX/._Trips", "metadata", 0},
		packed{"link", "/outside", fs.ModeSymlink},
	)
	i, err := v.PrepareImport(t.Context(), z)
	if err != nil {
		t.Fatal(err)
	}
	if i.Folder != "Trips-2" || i.Notes != 4 || i.Unreadable != 2 || i.Files != 2 || i.Empty != 1 ||
		i.Skipped != 4 || i.Bytes != int64(len(note)+len(big)+6) {
		t.Fatalf("%+v", i)
	}
	if got := paths(t, v); !slices.Equal(got, []string{"Home.md"}) || v.Changed() != changed {
		t.Fatal("visible during preview", got)
	}
	ok, err := i.Commit("My Trips", func(rename func() error) error {
		if v.mu.TryLock() {
			v.mu.Unlock()
			t.Fatal("session checked without lock")
		}
		return rename()
	})
	if !ok || err != nil || i.Folder != "My Trips" {
		t.Fatal(ok, err, i.Folder)
	}
	select {
	case <-changed:
	default:
		t.Fatal("no change announced")
	}
	if err := i.Discard(); err != nil {
		t.Fatal(err)
	}
	if ok, err := i.Commit("Another", nil); ok || !errors.Is(err, fs.ErrClosed) {
		t.Fatal(ok, err)
	}
	here := filepath.Join(dir, "My Trips")
	want := map[string]string{"Sea/A.MD": note, "Sea/B.markdown": big, "Sea/bad.md": "\xff", "Sea/cover.png": "\x00\xff", "assets/b.md": "b", "ideas.canvas": "{}"}
	for name, body := range want {
		if get(t, here, name) != body {
			t.Error(name)
		}
	}
	for _, name := range []string{".", "Sea", "Empty", "Sea/A.MD", "Sea/cover.png"} {
		info, err := os.Stat(filepath.Join(here, name))
		if err != nil || !info.ModTime().Equal(packedAt) || info.Mode().Perm()&0o077 != 0 {
			t.Error(name, info, err)
		}
	}
	if got := files(t, dir); len(got) != len(want)+2 || get(t, dir, "tRips/old") != "existing" {
		t.Error(got)
	}
	notes, skipped, empty, _, err := v.List()
	if err != nil || len(notes) != 3 || len(skipped) != 2 || !slices.Equal(empty, []string{"My Trips/Empty"}) {
		t.Error(notes, skipped, empty, err)
	}
}

func TestImportFolder(t *testing.T) {
	v, dir := open(t, map[string]string{"existing": "here"})
	v.logs = "Journal/Entries"
	put(t, v.past.Dir(), "Book/old.md/version", "old")
	i, err := v.PrepareImport(t.Context(), pack(t, packed{"book/sub/a.md", "a", 0}))
	if err != nil || i.Folder != "book-2" {
		t.Fatal(i, err)
	}
	changed := v.Changed()
	refused := errors.New("signed out")
	if ok, err := i.Commit(i.Folder, func(func() error) error { return refused }); ok || !errors.Is(err, refused) {
		t.Error(ok, err)
	}
	if err := v.root.Mkdir(i.Folder, 0o700); err != nil {
		t.Fatal(err)
	}
	if err := v.root.Symlink("nowhere", "link"); err != nil {
		t.Fatal(err)
	}
	for _, name := range []string{"Book", "BoOk-2", i.Folder, "link", "existing"} {
		if ok, err := i.Commit(name, agree); ok || !errors.Is(err, ErrName) {
			t.Error(name, ok, err)
		}
	}
	for _, name := range []string{".", "", " ", ".hidden", "../out", "a/b", "A\\B", "C:relative", "a.md", "a\x00", "trASH", "ASSETS", "journal", strings.Repeat("a", 256)} {
		if ok, err := i.Commit(name, agree); ok || !errors.Is(err, ErrPath) {
			t.Error(name, ok, err)
		}
	}
	if v.Changed() != changed || get(t, v.past.Dir(), "Book/old.md/version") != "old" {
		t.Fatal("changed on refusal")
	}
	if ok, err := i.Commit("New", agree); !ok || err != nil || get(t, dir, "New/sub/a.md") != "a" {
		t.Error(ok, err)
	}
}

func TestImportKeepsSpecialAndSeparateFolders(t *testing.T) {
	for _, top := range []string{"assets", "Trash", "LOGS", "odd.md", ""} {
		v, dir := open(t, nil)
		entries := []packed{{top + "/x", "one", 0}}
		if top == "" {
			entries = []packed{{"one", "one", 0}, {"two/", "", 0}}
		}
		i, err := v.PrepareImport(t.Context(), pack(t, entries...))
		if err != nil || i.Folder != "Imported" {
			t.Fatal(i, err)
		}
		if ok, err := i.Commit(i.Folder, agree); !ok || err != nil || get(t, dir, "Imported/"+entries[0].name) != "one" {
			t.Error(ok, err)
		}
	}
}

func TestImportDotRoot(t *testing.T) {
	v, dir := open(t, nil)
	i, err := v.PrepareImport(t.Context(), pack(t,
		packed{"./", "", fs.ModeDir},
		packed{"./THUMBS.DB", "cache", 0},
		packed{"./Trips/", "", fs.ModeDir},
		packed{"./Trips/Desktop.ini", "settings", 0},
		packed{"./Trips/Thumbs.db/n.md", "note", 0},
	))
	if err != nil || i.Folder != "Trips" || i.Notes != 1 || i.Files != 0 || i.Skipped != 2 || i.Bytes != 4 {
		t.Fatal(i, err)
	}
	if ok, err := i.Commit(i.Folder, agree); !ok || err != nil || get(t, dir, "Trips/Thumbs.db/n.md") != "note" {
		t.Fatal(ok, err)
	}
}

func TestImportServerState(t *testing.T) {
	v, dir := open(t, nil)
	for _, pair := range [][2]string{
		{"state.json", "lock"},
		{"./Backup/Server/changes.json", "./Backup/Server/STATE.JSON"},
		{"nested/ſtate.json", "nested/locK"},
	} {
		z := pack(t, packed{"Notes/a.md", "note", 0}, packed{pair[0], "", 0}, packed{pair[1], "", 0})
		if i, err := v.PrepareImport(t.Context(), z); i != nil || !errors.Is(err, ErrImportState) {
			t.Fatal(pair, i, err)
		}
	}
	i, err := v.PrepareImport(t.Context(), pack(t,
		packed{"./State/state.json", "data", 0},
		packed{"State/lock/n.md", "note", 0},
		packed{"History/changes.json", "changes", 0},
		packed{"History/state.json/index", "index", 0},
	))
	if err != nil || i.Notes != 1 || i.Files != 3 {
		t.Fatal(i, err)
	}
	if ok, err := i.Commit(i.Folder, agree); !ok || err != nil || get(t, dir, "Imported/State/state.json") != "data" {
		t.Fatal(ok, err)
	}
}

func TestImportExportedNames(t *testing.T) {
	v, _ := open(t, map[string]string{"Paris/👩‍💻 Notes.md": "one", "Paris/Q: Supplies.md": "two"})
	var b bytes.Buffer
	if err := v.Export(&b); err != nil {
		t.Fatal(err)
	}
	i, err := v.PrepareImport(t.Context(), &b)
	if err != nil {
		t.Fatal(err)
	}
	defer i.Discard()
	if i.Notes != 2 || i.Folder != "Paris-2" {
		t.Fatal(i)
	}
}

func TestImportAfterInterruptedMove(t *testing.T) {
	v, _ := open(t, map[string]string{"Old/n.md": "before"})
	if _, err := v.Save("Old/n.md", hashOf([]byte("before")), "later"); err != nil {
		t.Fatal(err)
	}
	i, err := v.PrepareImport(t.Context(), pack(t, packed{"Trips/n.md", "new", 0}))
	if err != nil {
		t.Fatal(err)
	}
	// An interrupted move and an outside rename leave the name free again.
	if err := v.depart("Old", "Trips"); err != nil {
		t.Fatal(err)
	}
	if err := v.root.Rename("Old", "Trips"); err != nil {
		t.Fatal(err)
	}
	if err := v.root.Rename("Trips", "Travel"); err != nil {
		t.Fatal(err)
	}
	if ok, err := i.Commit("Trips", agree); !ok || err != nil {
		t.Fatal(ok, err)
	}
	if history, err := v.History("Trips/n.md"); err != nil || len(history) != 1 {
		t.Fatal("inherited another note’s history", history, err)
	}
}

func TestImportCanGoToTrash(t *testing.T) {
	v, _ := open(t, nil)
	long := strings.Repeat("x", 55)
	p := strings.Repeat(strings.Repeat("a", 194)+"/", 15) + "A.md"
	i, err := v.PrepareImport(t.Context(), pack(t, packed{long + "/" + p, "one", 0}))
	if err != nil || i.Folder != "Imported" {
		t.Fatal(i, err)
	}
	if ok, err := i.Commit(long, agree); ok || !errors.Is(err, ErrPath) {
		t.Fatal(ok, err)
	}
	if ok, err := i.Commit(i.Folder, agree); !ok || err != nil {
		t.Fatal(ok, err)
	}
	if _, err := v.TrashFolder(i.Folder, func(Folder) bool { return true }); err != nil {
		t.Fatal(err)
	}
}

func TestImportEmptyFolder(t *testing.T) {
	v, dir := open(t, nil)
	v.logs = "Imported"
	i, err := v.PrepareImport(t.Context(), pack(t, packed{"Imported/", "", 0}))
	if err != nil || i.Folder != "Imported-2" || i.Empty != 1 {
		t.Fatal(i, err)
	}
	if ok, err := i.Commit(i.Folder, agree); !ok || err != nil {
		t.Fatal(ok, err)
	}
	if info, err := os.Stat(filepath.Join(dir, "Imported-2", "Imported")); err != nil || !info.IsDir() {
		t.Fatal(info, err)
	}
}

func TestImportRejectsArchives(t *testing.T) {
	v, dir := open(t, nil)
	bad := func(src io.Reader) {
		t.Helper()
		if i, err := v.PrepareImport(t.Context(), src); i != nil || !errors.Is(err, ErrArchive) {
			t.Fatalf("%v, %v", i, err)
		}
	}
	bad(strings.NewReader("not a zip"))
	bad(pack(t))
	bad(pack(t, packed{".only", "", 0}))
	bad(pack(t, packed{"./", "", 0}))
	bad(pack(t, packed{"./", "", fs.ModeSymlink}, packed{"other", "", 0}))
	bad(pack(t, packed{"./", "", 0}, packed{"./", "", 0}, packed{"other", "", 0}))
	// A writer won't put a body on a directory. Rename a stored file in both headers.
	body := pack(t, packed{"xy", "data", 0}, packed{"other", "", 0})
	bad(bytes.NewReader(bytes.ReplaceAll(body.Bytes(), []byte("xy"), []byte("./"))))
	bad(pack(t, packed{"pipe", "", fs.ModeNamedPipe}))
	for _, name := range []string{"empty/", "./"} {
		broken := pack(t, packed{name, "", 0}, packed{"other", "", 0})
		broken.Bytes()[0] = 0
		bad(broken)
	}
	for _, name := range []string{
		"", ".", "/absolute", "a//b", "a/./b", ".hidden/../out", "../out", "x/..", "a\\b", "C:/file",
		"a/b\n", "a\x00b", "x\xff", strings.Repeat("x", 256), strings.Repeat("a/", maxDepth) + "x",
		"././a", "./.", ".//a", "./../out", "./C:/file", "./a//b", "./a\\b", "./a/../Thumbs.db", "./other",
	} {
		bad(pack(t, packed{"other", "", 0}, packed{name, "", 0}))
	}
	for _, names := range [][2]string{{"a", "a"}, {"a/", "a/"}, {"a", "a/"}, {"a/b", "a"}, {"a", "a/b"}, {"x/A", "x/a"}, {"X/a", "x/b"}, {"ς/a", "σ/b"}} {
		bad(pack(t, packed{names[0], "", 0}, packed{names[1], "", 0}))
	}
	z := pack(t, packed{"book/a", "body", 0}, packed{"book/b", "other", 0})
	z.Bytes()[bytes.Index(z.Bytes(), []byte("body"))] ^= 1
	bad(z)
	if names, err := os.ReadDir(dir); err != nil || len(names) != 0 {
		t.Fatal("left behind", names, err)
	}
}

func TestImportDiscard(t *testing.T) {
	v, dir := open(t, nil)
	start := func() *Import {
		i, err := v.PrepareImport(t.Context(), pack(t, packed{"book/f/a", "a", 0}, packed{"book/f/empty/", "", 0}))
		if err != nil {
			t.Fatal(err)
		}
		return i
	}
	i := start()
	for range 2 {
		if err := i.Discard(); err != nil {
			t.Fatal(err)
		}
	}
	if entries, err := os.ReadDir(dir); err != nil || len(entries) != 0 {
		t.Fatal(entries, err)
	}
	i = start()
	if ok, err := i.Commit(i.Folder, func(rename func() error) error {
		put(t, dir, i.temp+"/f/a", "someone's edit")
		return rename()
	}); ok || !errors.Is(err, ErrArchive) {
		t.Fatal("published a changed preview")
	}
	if err := i.Discard(); err == nil || get(t, dir, i.temp+"/f/a") != "someone's edit" {
		t.Error(err)
	}
	i = start()
	put(t, dir, i.temp+"/photo.png", "new")
	if ok, err := i.Commit(i.Folder, agree); ok || err == nil {
		t.Fatal("published a file added after preview")
	}
	i.Discard()
	i = start()
	if ok, err := i.Commit(i.Folder, func(rename func() error) error {
		if err := v.root.Rename(i.temp, "moved"); err != nil {
			t.Fatal(err)
		}
		put(t, dir, i.temp+"/f/a", "someone's file")
		return rename()
	}); ok || err == nil {
		t.Fatal(ok, err)
	}
	if err := i.Discard(); err == nil || get(t, dir, i.temp+"/f/a") != "someone's file" || get(t, dir, "moved/f/a") != "a" {
		t.Error(err)
	}
}

type zeros struct{}

func (zeros) Read(p []byte) (int, error) { clear(p); return len(p), nil }

func TestImportLimitsAndCancellation(t *testing.T) {
	v, dir := open(t, nil)
	reject := func(ctx context.Context, src io.Reader, want error) {
		t.Helper()
		if i, err := v.PrepareImport(ctx, src); i != nil || !errors.Is(err, want) {
			t.Fatalf("%v, %v, want %v", i, err, want)
		}
	}
	ctx, cancel := context.WithCancel(t.Context())
	cancel()
	reject(ctx, pack(t, packed{"x", "hello", 0}), context.Canceled)
	reject(t.Context(), io.LimitReader(zeros{}, maxZIP+1), ErrImportLarge)
	// Store with no descriptor. Only the directory claims this much data.
	for _, test := range []struct {
		n, size int
		want    error
	}{
		{1, maxZIP + 1, ErrImportLarge},
		{6, maxZIP, ErrImportLarge},
		{maxEntries + 1, 0, ErrImportLarge},
		{1, 1, ErrArchive}, // even a zero checksum has to match
		{1, 0, ErrArchive}, // the body is larger than the declared size
	} {
		b := new(bytes.Buffer)
		z := zip.NewWriter(b)
		for n := range test.n {
			out, err := z.CreateRaw(&zip.FileHeader{Name: fmt.Sprint(n), UncompressedSize64: uint64(test.size), CompressedSize64: 1})
			if err != nil {
				t.Fatal(err)
			}
			if _, err := io.WriteString(out, "x"); err != nil {
				t.Fatal(err)
			}
		}
		if err := z.Close(); err != nil {
			t.Fatal(err)
		}
		reject(t.Context(), b, test.want)
	}
	if entries, err := os.ReadDir(dir); err != nil || len(entries) != 0 {
		t.Fatal(entries, err)
	}
}
