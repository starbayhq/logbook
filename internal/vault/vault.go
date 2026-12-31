// Package vault is the only code that touches note files. A note is a Markdown
// file in one folder. Nothing is added to the file or kept beside it. Other
// files, such as pictures, are only added, in a folder of their own, or moved
// to the trash and back.
//
// Every change names the SHA-256 of the file it was made from. If the file has
// changed since, by any program, nothing is written and the caller gets the
// current text back.
package vault

import (
	"archive/zip"
	"bytes"
	"cmp"
	"crypto/rand"
	"crypto/sha256"
	"encoding/binary"
	"encoding/hex"
	"errors"
	"fmt"
	"io"
	"io/fs"
	"iter"
	"maps"
	"os"
	"path"
	"path/filepath"
	"regexp"
	"runtime"
	"slices"
	"strconv"
	"strings"
	"sync"
	"sync/atomic"
	"syscall"
	"time"
	"unicode"
	"unicode/utf8"
)

const (
	// MaxNote is the largest file that is treated as a note.
	MaxNote = 2 << 20
	// maxBatch bounds the text one Read returns, not counting its last note.
	maxBatch = 4 << 20
	// racy is how long after a change a file could change again without its
	// times moving, so a hash taken inside it is not remembered.
	racy = 100 * time.Millisecond
	// maxDepth is for new folders. To list one takes a step for each above it, so
	// a few very deep ones would hold everything up.
	maxDepth = 32
	maxPath  = 3000

	trashDir  = "trash"
	assetsDir = "assets"
	// binned comes after the name of a folder that is in the trash as a whole.
	binned = " (2006-01-02 15.04.05)"
	// lastEnd is the longest one that firstFree adds.
	lastEnd = "-1000"
	when    = `\d{4}-\d\d-\d\d \d\d\.\d\d\.\d\d`
)

var (
	// whole matches such a folder and everything in it: trash/Projects (2026-12-23 14.05.10)/Harbor.md
	whole = regexp.MustCompile(`^(.*?[^/])( \(` + when + `\))(/.*)?$`)
	// The owner can have given a folder such a name too. On the way to the trash it
	// gets one more pair of brackets, Projects ((2026-12-23 14.05.10)), and loses it
	// on the way back. What is in a folder that went as a whole stays as it is.
	dated  = regexp.MustCompile(` \((\(*` + when + `\)*)\)(/|$)`)
	marked = regexp.MustCompile(` \(\((\(*` + when + `\)*)\)\)(/|$)`)
	// escaped matches what the export writes for a backslash, and what it writes for that.
	escaped = regexp.MustCompile(`(?i)%((?:25)*5C)`)
	// ours matches the names that hidden makes, and no other file of the owner.
	ours = regexp.MustCompile(`^\.logbook-[A-Z2-7]{26}\.(tmp|(?i:md|markdown))$`)
)

// hidden is a new name in dir that only Logbook knows.
func hidden(dir, ext string) string { return path.Join(dir, ".logbook-"+rand.Text()[:26]+ext) }

// inBin is where p goes in the trash, if there is room for it with this end. The path also
// needs some for the end that firstFree adds, there or on the way back. Without it, the
// trash could not show it.
func inBin(p, end string) (string, error) {
	to := trashDir + "/" + dated.ReplaceAllString(p, " ((${1}))${2}")
	if !validFolder(to+end) || len(to+lastEnd) > maxPath {
		return "", ErrLong
	}
	return to, nil
}

// Binned is where the folder p is after it went to the trash as a whole at this time.
func Binned(p string, at time.Time) string {
	return trashDir + "/" + dated.ReplaceAllString(p, " ((${1}))${2}") + at.Format(binned)
}

func offBin(p string) string { return marked.ReplaceAllString(p, " (${1})${2}") }

var (
	ErrPath = errors.New("not a note path")
	// ErrLong is ErrPath for one that is too long, here or in the trash.
	ErrLong = fmt.Errorf("too long: %w", ErrPath)
	// errLarge is ErrPath for a file that is too large for a note.
	errLarge = fmt.Errorf("too large: %w", ErrPath)
	ErrText  = errors.New("not a note text")
	ErrName  = errors.New("another file already has this name")
	// errAbove is ErrName for a folder on the way, where another name for the file is no help.
	errAbove = fmt.Errorf("a folder: %w", ErrName)
	// ErrFolder is for a folder that has to stay where it is, or cannot go there.
	ErrFolder = errors.New("a folder cannot go there")
	ErrFull   = errors.New("there is something in the folder")
	// ErrInventory means the window did not say which file list it saw.
	ErrInventory = errors.New("missing file list")
	// ErrExport is for an export that would miss something without saying so.
	ErrExport = errors.New("a file changed or moved during the export")
)

// Conflict reports that a file is not what the change was made from.
// Current is nil if the note is gone or a file list needs to be read again.
type Conflict struct{ Current *Content }

func (c *Conflict) Error() string { return "the note has changed" }

// Note identifies one version of a note.
type Note struct {
	Path     string `json:"path"`
	Hash     string `json:"hash"`
	Modified int64  `json:"modified"` // Unix milliseconds
	// Step is only set by a save, and says what it did to the Fingerprint.
	Step string `json:"step,omitempty"`
}

type Content struct {
	Note
	Agent string `json:"agent,omitempty"` // who wrote it, if somebody looked that up, see WrittenBy
	Text  string `json:"text"`
	file  stamp
}

// File is a file that is not a note, such as a picture.
type File struct {
	Path     string `json:"path"`
	Size     int64  `json:"size"`
	Modified int64  `json:"modified"` // Unix milliseconds
}

// Folder is a whole folder in the trash. Files are all things in it that are not
// notes, also hidden ones.
type Folder struct {
	Path     string `json:"path"`
	From     string `json:"from"`
	Modified int64  `json:"modified"` // when it went there, in Unix milliseconds
	Notes    int    `json:"notes"`
	Files    int    `json:"files"`
	// Hash of the note paths, only while deciding whether to move the folder.
	Names string `json:"-"`
}

// Skipped is a Markdown file Logbook leaves alone, or a folder that it may not
// read, with a slash at the end, and why.
type Skipped struct {
	Path   string `json:"path"`
	Reason string `json:"reason"`
}

type Vault struct {
	// Leaving hears of a folder right before it goes to another path, and says if an agent has a
	// limit there. If it fails, the folder stays. The number is the folder's own, whatever its path is, see Went.
	Leaving func(from, to string, number uint64) (limited bool, err error)

	root *os.Root
	logs string
	past *Vault // the folder with the history, which has none itself

	mu      sync.Mutex // held for every operation, so checks and writes are one step
	hashes  map[string]hashed
	scan    uint64
	exports map[*zip.Writer]map[stamp]bool // the files that each export under way has yet to pack

	changed chan struct{}
}

type hashed struct {
	scan uint64 // the last list that could reuse this hash
	file stamp
	hash string // empty if the file is not valid UTF-8
}

// stamp tells whether a path still has the same file, as it was. Programs can set the
// time of modification, but not that of the last change.
type stamp struct {
	size, modified, changed int64
	number                  uint64
}

func stampOf(info fs.FileInfo) stamp {
	return stamp{info.Size(), info.ModTime().UnixNano(), placed(info).UnixNano(), info.Sys().(*syscall.Stat_t).Ino}
}

// anywhere is the stamp without what changes when the file moves.
func (s stamp) anywhere() stamp {
	s.changed = 0
	return s
}

// Tag changes with the content of a file.
func Tag(info fs.FileInfo) string { return hashOf(fmt.Append(nil, stampOf(info)))[:32] }

// Open uses the folder at dir. Logs is the folder for new entries, relative to dir,
// or "." for dir itself. History is the folder for what notes said before, outside of dir.
func Open(dir, logs, history string) (*Vault, error) {
	v, err := in(dir, logs)
	if err != nil {
		return nil, err
	}
	if history, err = filepath.Abs(history); err != nil {
		return nil, err
	}
	if p, err := filepath.Rel(v.Dir(), history); err == nil && validFolder(filepath.ToSlash(p)) {
		return nil, errors.New("the state must be outside the notes, or agents could read it")
	}
	if err := os.MkdirAll(history, 0o700); err != nil {
		return nil, err
	}
	if v.past, err = in(history, "."); err != nil {
		return nil, err
	}
	v.past.removeTemps()
	v.follow() // the last server may have stopped in the middle of a move. On a full disk, every change tries it again.
	v.removeTemps()
	return v, nil
}

func in(dir, logs string) (*Vault, error) {
	logs = path.Clean(logs)
	if logs != "." && !validFolder(logs) {
		return nil, fmt.Errorf("the folder for entries, %q, must be a plain folder inside the vault", logs)
	}
	dir, err := filepath.Abs(dir)
	if err != nil {
		return nil, err
	}
	root, err := os.OpenRoot(dir)
	if err != nil {
		return nil, err
	}
	return &Vault{root: root, logs: logs, hashes: map[string]hashed{}, exports: map[*zip.Writer]map[stamp]bool{}, changed: make(chan struct{})}, nil
}

func (v *Vault) Close() error { return v.root.Close() }

// Free is how many bytes are left on the disk, or on that of the history if it has less. It is
// without end if the system does not say.
func (v *Vault) Free() float64 { return min(v.free(), v.past.free()) }

// Dir is the vault's folder on this machine.
func (v *Vault) Dir() string { return v.root.Name() }

// Logs is the folder for new entries, or "" for the top of the vault.
func (v *Vault) Logs() string {
	if v.logs == "." {
		return ""
	}
	return v.logs
}

// Changed returns a channel that closes when a note changes through this
// vault. What other programs do is only seen by a look at the List.
func (v *Vault) Changed() <-chan struct{} {
	v.mu.Lock()
	defer v.mu.Unlock()
	return v.changed
}

func (v *Vault) tell() {
	close(v.changed)
	v.changed = make(chan struct{})
}

func hashOf(data []byte) string {
	sum := sha256.Sum256(data)
	return hex.EncodeToString(sum[:])
}

func isNote(name string) bool {
	ext := strings.ToLower(path.Ext(name))
	return (ext == ".md" || ext == ".markdown") && len(name) > len(ext)
}

func validName(name string) bool {
	return name != "" && name[0] != '.' && len(name) <= 255 && utf8.ValidString(name) &&
		!strings.ContainsFunc(name, func(r rune) bool { return r < ' ' || r == 0x7f })
}

func validFolder(dir string) bool {
	if !fs.ValidPath(dir) || len(dir) > maxPath {
		return false
	}
	return validNames(dir)
}

func validNames(p string) bool {
	for part := range strings.SplitSeq(p, "/") {
		if !validName(part) {
			return false
		}
	}
	return true
}

func validNote(p string) bool { return validFolder(p) && isNote(path.Base(p)) }

// origin knows both places deleted notes are kept: the top of the vault, and
// the folder for entries, which is where JotDown puts them. Capitals make no
// difference, because on a Mac they do not.
func (v *Vault) origin(p string) (from string, trashed bool) {
	if top, rest, _ := strings.Cut(p, "/"); strings.EqualFold(top, trashDir) {
		return rest, true
	}
	if entry, ok := strings.CutPrefix(p, v.logs+"/"); ok {
		if top, rest, _ := strings.Cut(entry, "/"); strings.EqualFold(top, trashDir) {
			return v.logs + "/" + rest, true
		}
	}
	return p, false
}

func (v *Vault) inTrash(p string) bool {
	_, trashed := v.origin(p)
	return trashed
}

// Origin is where something in the trash came from. Other paths stay as they are.
func (v *Vault) Origin(p string) string {
	from, trashed := v.origin(p)
	if !trashed {
		return p
	}
	if in := whole.FindStringSubmatch(from); in != nil {
		return offBin(in[1]) + in[3]
	}
	return offBin(from)
}

// Below is Origin for limits. For what is in a folder that went to the trash as a whole,
// it is only the folder above that one, with a slash, because by now another one can
// have the name it had.
func (v *Vault) Below(p string) string {
	from, trashed := v.origin(p)
	if !trashed {
		return p
	}
	if in := whole.FindStringSubmatch(from); in != nil {
		above, _ := path.Split(offBin(in[1]))
		return above
	}
	return offBin(from)
}

// asFolder is what to open for the folder at p. With the dot, the system opens nothing else.
// Another program can put a pipe there at any time, and opening that waits until somebody
// writes to it, which would hold up everything for good.
func asFolder(p string) string { return p + "/." }

// tree is the vault for fs.WalkDir. The one that os.Root has refuses a name that is
// not UTF-8, and then nothing at all could be listed.
type tree struct{ *os.Root }

func (t tree) Open(p string) (fs.File, error) { return t.Root.Open(p) }

func (t tree) ReadDir(p string) ([]fs.DirEntry, error) {
	all, err := t.entries(p)
	entries := make([]fs.DirEntry, len(all))
	for i, info := range all {
		entries[i] = fs.FileInfoToDirEntry(info)
	}
	return entries, err
}

// An os.Root gets the file information for every entry as it reads a folder.
// Use that directly on the walks that need it, without a DirEntry for each file.
func (t tree) entries(p string) ([]fs.FileInfo, error) {
	dir, err := t.Root.Open(asFolder(p))
	if err != nil {
		return nil, err
	}
	defer dir.Close()
	all, err := dir.Readdir(-1)
	slices.SortFunc(all, func(a, b fs.FileInfo) int { return cmp.Compare(a.Name(), b.Name()) })
	return all, err
}

// To check a new name, there is no need to stat and sort every file in the folder.
func (t tree) names(p string) ([]string, error) {
	dir, err := t.Root.Open(asFolder(p))
	if err != nil {
		return nil, err
	}
	defer dir.Close()
	return dir.Readdirnames(-1)
}

func (t tree) matching(p, name string) ([]fs.FileInfo, error) {
	names, err := t.names(p)
	if err != nil {
		return nil, err
	}
	var found []fs.FileInfo
	for _, entry := range names {
		if !strings.EqualFold(entry, name) {
			continue
		}
		info, err := t.Lstat(path.Join(p, entry))
		if errors.Is(err, fs.ErrNotExist) {
			continue
		}
		if err != nil {
			return nil, err
		}
		found = append(found, info)
	}
	return found, nil
}

// each calls look for every folder and every ordinary file. Hidden ones, symbolic
// links and the trash are left out. Why is "name" if Logbook takes no such name, and
// "read" for a folder that look knows already, when it turns out that nobody can read it.
func (v *Vault) each(look func(p string, d fs.FileInfo, why string) error) error {
	var walk func(string, fs.FileInfo, string) error
	walk = func(folder string, parent fs.FileInfo, above string) error {
		entries, err := tree{v.root}.entries(folder)
		if err != nil && parent == nil {
			return err
		}
		if err != nil && !errors.Is(err, fs.ErrNotExist) { // a folder can go away in the meantime
			if err := look(folder, parent, "read"); err != nil {
				return err
			}
		}
		prefix := ""
		if parent != nil {
			prefix = folder + "/"
		}
		for _, d := range entries {
			if d.Name()[0] == '.' || !d.IsDir() && !d.Mode().IsRegular() {
				continue
			}
			next := prefix + d.Name()
			if v.inTrash(next) {
				continue
			}
			why := above
			if !validName(d.Name()) {
				why = "name"
			}
			if err := look(next, d, why); err != nil {
				return err
			}
			if d.IsDir() {
				if err := walk(next, d, why); err != nil {
					return err
				}
			}
		}
		return nil
	}
	return walk(".", nil, "")
}

// List returns every note, sorted by path, and the folders with nothing in them.
// All other folders can be told from the paths. The one for entries is left out,
// because it is made again whenever it is needed. Notice other files on
// the same walk.
func (v *Vault) List() (notes []Note, skipped []Skipped, empty []string, hasFiles bool, err error) {
	notes, skipped, empty, err = v.list(func(string, fs.FileInfo) { hasFiles = true })
	return
}

// All is List and Files in one go.
func (v *Vault) All() (notes []Note, files []File, empty []string, err error) {
	notes, _, empty, err = v.list(func(p string, d fs.FileInfo) { files = withFile(files, p, d) })
	return notes, files, empty, err
}

func (v *Vault) list(other func(p string, d fs.FileInfo)) ([]Note, []Skipped, []string, error) {
	v.mu.Lock()
	defer v.mu.Unlock()
	dir, _ := v.root.Open(".")
	if dir != nil {
		defer dir.Close()
	}
	var data bytes.Buffer
	notes, skipped := make([]Note, 0, len(v.hashes)), []Skipped{}
	v.scan++
	seen := 0
	empty := map[string]bool{}
	err := v.each(func(p string, info fs.FileInfo, why string) error {
		leave := func(p, why string) error {
			skipped = append(skipped, Skipped{p, why})
			return nil
		}
		delete(empty, path.Dir(p))
		if info.IsDir() {
			if why == "read" {
				delete(empty, p)
				return leave(p+"/", why)
			}
			if why == "" && p != v.logs {
				empty[p] = true
			}
			return nil
		}
		if !isNote(info.Name()) {
			if why == "" {
				other(p, info)
			}
			return nil
		}
		if why != "" {
			return leave(p, why)
		}
		if info.Size() > MaxNote {
			return leave(p, "large")
		}
		if len(p) > maxPath { // another program made it, and nothing here takes such a path
			return leave(p, "path")
		}
		known := v.hashes[p]
		keep := known.file == stampOf(info)
		if !keep {
			started := time.Now()
			now, err := v.loadInto(dir, p, &data)
			switch {
			case errors.Is(err, errLarge): // it grew since
				return leave(p, "large")
			case errors.Is(err, fs.ErrNotExist) || errors.Is(err, ErrPath):
				return nil
			case err != nil: // one bad file must not hold up all others
				return leave(p, "read")
			}
			info = now
			known = hashed{file: stampOf(info)}
			if utf8.Valid(data.Bytes()) {
				known.hash = hashOf(data.Bytes())
			}
			keep = started.Sub(placed(info)) > racy && int64(data.Len()) == info.Size()
		}
		if keep {
			known.scan = v.scan
			v.hashes[p] = known
			seen++
		}
		if known.hash == "" {
			return leave(p, "encoding")
		}
		notes = append(notes, Note{Path: p, Hash: known.hash, Modified: info.ModTime().UnixMilli()})
		return nil
	})
	if err != nil {
		return nil, nil, nil, err
	}
	// Reuse the map on every look. Only sweep it when a path went away
	// or a file can no longer be remembered.
	if seen != len(v.hashes) {
		maps.DeleteFunc(v.hashes, func(_ string, h hashed) bool { return h.scan != v.scan })
	}
	slices.SortFunc(notes, func(a, b Note) int { return cmp.Compare(a.Path, b.Path) })
	return notes, skipped, slices.Sorted(maps.Keys(empty)), nil
}

// Files returns every file that is not a note, in the order in which Find looks
// at them. It takes no lock either.
func (v *Vault) Files() ([]File, error) {
	files := []File{}
	err := v.each(func(p string, d fs.FileInfo, why string) error {
		if !d.IsDir() && !isNote(d.Name()) && why == "" {
			files = withFile(files, p, d)
		}
		return nil
	})
	return files, err
}

func withFile(files []File, p string, info fs.FileInfo) []File {
	return append(files, File{p, info.Size(), info.ModTime().UnixMilli()})
}

// Inventory gives the Files panel one mark of every file and note. A move
// can change what a link means without changing either the note or its target.
func (v *Vault) Inventory() ([]File, string, error) {
	files, sum, err := v.inventory("")
	return files, sum.String(), err
}

// At removal only the mark of the remaining files is needed. Trash checks
// the chosen file last and adds its mark back to compare with the list.
func (v *Vault) inventory(except string) (files []File, sum mark, err error) {
	if except == "" {
		files = []File{}
	}
	err = v.each(func(p string, d fs.FileInfo, why string) error {
		if why != "" || d.IsDir() || p == except {
			return nil
		}
		sum = sum.xor(stampOf(d).mark(p))
		if except == "" && !isNote(d.Name()) {
			files = withFile(files, p, d)
		}
		return nil
	})
	return
}

// lstat looks at what is at p. It follows no symbolic links, so that everything
// has one path.
func (v *Vault) lstat(p string) (fs.FileInfo, error) {
	for dir := path.Dir(p); dir != "."; dir = path.Dir(dir) {
		if info, err := v.root.Lstat(dir); err == nil && info.Mode()&fs.ModeSymlink != 0 {
			return nil, ErrPath
		}
	}
	info, err := v.root.Lstat(p)
	if errors.Is(err, syscall.ENOTDIR) {
		return nil, ErrPath
	}
	return info, err
}

// stat is lstat for an ordinary file.
func (v *Vault) stat(p string) (fs.FileInfo, error) {
	info, err := v.lstat(p)
	if err == nil && !info.Mode().IsRegular() {
		return nil, ErrPath
	}
	return info, err
}

// open opens the ordinary file at p. Another program can put a link in its place, or in that
// of a folder above, at any time, which could lead to what an agent may not see. So this goes
// down one folder at a time, and each has to be the one that is there and not behind a link.
func (v *Vault) open(p string) (*os.File, fs.FileInfo, error) {
	for range 10 {
		file, info, err := v.down(p)
		if err != errReplaced {
			return file, info, err
		}
	}
	return nil, nil, errReplaced
}

// errReplaced is for something that another program replaced in between, as many do to save.
var errReplaced = errors.New("another program keeps replacing a file")

// down is one try to open the file.
func (v *Vault) down(p string) (*os.File, fs.FileInfo, error) {
	dir := v.root
	for {
		name, rest, deeper := strings.Cut(p, "/")
		info, err := dir.Lstat(name)
		if err == nil && (deeper && !info.IsDir() || !deeper && !info.Mode().IsRegular()) {
			err = ErrPath
		}
		var file *os.File
		var below *os.Root
		var opened fs.FileInfo
		if err == nil && deeper {
			below, err = dir.OpenRoot(asFolder(name))
			if err == nil {
				opened, err = below.Stat(".")
			}
		} else if err == nil {
			file, err = dir.OpenFile(name, os.O_RDONLY|syscall.O_NONBLOCK, 0) // or a pipe holds it up
			if err == nil {
				opened, err = file.Stat()
			}
		}
		if dir != v.root {
			dir.Close()
		}
		if info != nil && (errors.Is(err, fs.ErrNotExist) || errors.Is(err, syscall.ENOTDIR) || err == nil && !os.SameFile(info, opened)) {
			err = errReplaced
		}
		switch {
		case err != nil:
			if file != nil {
				file.Close()
			}
			if below != nil {
				below.Close()
			}
			return nil, nil, err
		case !deeper:
			return file, opened, nil
		}
		dir, p = below, rest
	}
}

// List, Read and Scan can reuse one buffer and the open directory for many notes.
func (v *Vault) loadInto(dir *os.File, p string, data *bytes.Buffer) (fs.FileInfo, error) {
	file, info := openListed(dir, p)
	if file == nil {
		var err error
		file, info, err = v.open(p)
		if err != nil {
			return nil, err
		}
	}
	defer file.Close()
	if info.Size() > MaxNote {
		return nil, errLarge
	}
	data.Reset()
	data.Grow(int(info.Size()) + bytes.MinRead)
	_, err := data.ReadFrom(io.LimitReader(file, MaxNote+1))
	if data.Len() > MaxNote { // it grew since
		return nil, errLarge
	}
	return info, err
}

// read returns nil without an error if there is no file at p.
func (v *Vault) read(p string) (*Content, error) {
	return v.readFrom(nil, p, new(bytes.Buffer))
}

func (v *Vault) readFrom(dir *os.File, p string, data *bytes.Buffer) (*Content, error) {
	info, err := v.loadInto(dir, p, data)
	if errors.Is(err, fs.ErrNotExist) {
		return nil, nil
	}
	if err != nil {
		return nil, err
	}
	if !utf8.Valid(data.Bytes()) {
		return nil, ErrPath
	}
	return &Content{Note: Note{Path: p, Hash: hashOf(data.Bytes()), Modified: info.ModTime().UnixMilli()}, Text: data.String(), file: stampOf(info)}, nil
}

// is tells whether the note at p has this hash.
func (v *Vault) is(p, hash string) bool {
	found, err := v.read(p)
	return err == nil && found != nil && found.Hash == hash
}

// conflict is the error for a file that changed at this moment.
func (v *Vault) conflict(p string) error {
	found, err := v.there(p)
	if err != nil {
		return err
	}
	return &Conflict{found}
}

// there is read for a note. For any other file it gives the stamp without reading the file.
func (v *Vault) there(p string) (*Content, error) {
	if isNote(p) {
		return v.read(p)
	}
	info, err := v.stat(p)
	if errors.Is(err, fs.ErrNotExist) {
		return nil, nil
	}
	if err != nil {
		return nil, err
	}
	return &Content{Note: Note{Path: p, Modified: info.ModTime().UnixMilli()}, file: stampOf(info)}, nil
}

// Find returns the path of the file that the note at from means by name: a path
// from the folder of the note, or from the top of the vault, or in the folder for
// added files, or the end of any path. Of several, the shortest is meant. Without one the error is
// fs.ErrNotExist. A path that may refuses is not looked at, so that not even
// the time this takes tells of it. It takes no lock, so a large vault never
// holds up a save.
func (v *Vault) Find(name, from string, may func(string) bool) (string, error) {
	near := path.Join(path.Dir(from), name)
	name = path.Clean("/" + name)[1:]
	for _, p := range []string{near, name, path.Join(assetsDir, name)} {
		if !may(p) {
			continue
		}
		if _, err := v.file(p); !errors.Is(err, fs.ErrNotExist) {
			return p, err
		}
	}
	found := ""
	err := v.each(func(p string, d fs.FileInfo, why string) error {
		at := len(p) - len(name)
		if d.IsDir() || why != "" || !may(p) || at < 0 || at > 0 && p[at-1] != '/' {
			return nil
		}
		if strings.EqualFold(p[at:], name) && (found == "" || len(p) < len(found)) {
			found = p
		}
		return nil
	})
	if err == nil && found == "" {
		err = fs.ErrNotExist
	}
	return found, err
}

// file looks at a file that may be shown. Any other is one that is not there.
func (v *Vault) file(p string) (fs.FileInfo, error) {
	if !validFolder(p) || v.inTrash(p) {
		return nil, fs.ErrNotExist
	}
	info, err := v.stat(p)
	if errors.Is(err, ErrPath) {
		return nil, fs.ErrNotExist
	}
	return info, err
}

// Open opens the file at p, which Find returned.
func (v *Vault) Open(p string) (*os.File, fs.FileInfo, error) {
	if _, err := v.file(p); err != nil {
		return nil, nil, err
	}
	file, info, err := v.open(p)
	if errors.Is(err, ErrPath) {
		err = fs.ErrNotExist
	}
	return file, info, err
}

// Export writes every folder, note and other file into one ZIP file, without the
// trash. What cannot be read is named in a file of its own there. After any other
// error it has no end, so nobody takes it for a whole one.
func (v *Vault) Export(to io.Writer) error {
	out, buf, left := zip.NewWriter(to), make([]byte, 32<<10), map[stamp]bool{}
	v.mu.Lock()
	v.exports[out] = left
	err := v.each(func(_ string, d fs.FileInfo, _ string) error {
		if !d.IsDir() {
			left[stampOf(d).anywhere()] = true
		}
		return nil
	})
	v.mu.Unlock()
	defer func() {
		v.mu.Lock()
		delete(v.exports, out)
		v.mu.Unlock()
	}()
	if err != nil {
		return err
	}
	// People go on meanwhile, and what moves can get to where it has looked
	// already. So it looks again until there is nothing new.
	done, closed := map[string]bool{}, map[string]bool{}
	for before := -1; before < len(done); {
		before = len(done)
		if err := v.export(out, done, closed, left, buf); err != nil {
			return err
		}
	}
	maps.DeleteFunc(closed, func(p string, _ bool) bool { return done[p] }) // it could be read later
	if len(closed) > 0 {
		name := "NOT IN THIS EXPORT.txt"
		for done[name] {
			name = "_" + name
		}
		entry := &zip.FileHeader{Name: name, Modified: time.Now(), Method: zip.Deflate}
		entry.SetMode(0o600)
		into, err := out.CreateHeader(entry)
		if err != nil {
			return err
		}
		if _, err := fmt.Fprintf(into, "Logbook could not read these, so they are missing here:\n\n%s\n", strings.Join(slices.Sorted(maps.Keys(closed)), "\n")); err != nil {
			return err
		}
	}
	return out.Close()
}

// export adds what is not done yet, and notes what cannot be read. A name that Logbook
// does not take stays as it is.
func (v *Vault) export(out *zip.Writer, done, closed map[string]bool, left map[stamp]bool, buf []byte) error {
	return v.each(func(p string, d fs.FileInfo, why string) error {
		if why == "read" {
			closed[p+"/"] = true
			return nil
		}
		if done[p] {
			// The ZIP has another file that was here before. One that it has yet to get came
			// from where this had not looked, and would be missing under both names.
			v.mu.Lock()
			defer v.mu.Unlock()
			if !d.IsDir() && left[stampOf(d).anywhere()] {
				return ErrExport
			}
			return nil
		}
		// Windows takes a backslash for a folder, also for one outside. A name that has
		// %5C already becomes %255C, that one %25255C, and so on. Any other % stays.
		name := strings.ReplaceAll(escaped.ReplaceAllString(p, "%25${1}"), `\`, "%5C")
		if d.IsDir() {
			done[p] = true
			entry := &zip.FileHeader{Name: name + "/"}
			entry.SetMode(fs.ModeDir | 0o700)
			entry.Modified = d.ModTime()
			_, err := out.CreateHeader(entry)
			return err
		}
		v.mu.Lock()
		file, info, err := v.open(p) // also one with a path that is too long for anything else
		if err == nil {
			delete(left, stampOf(info).anywhere())
		}
		v.mu.Unlock()
		if errors.Is(err, fs.ErrNotExist) || errors.Is(err, ErrPath) {
			return nil // it is gone, or something else is there now
		}
		if err != nil {
			closed[p] = true
			return nil
		}
		defer file.Close()
		done[p] = true
		entry := &zip.FileHeader{Name: name, Modified: info.ModTime(), Method: zip.Store} // most files are packed already
		entry.SetMode(0o600)
		if isNote(p) {
			entry.Method = zip.Deflate
		}
		into, err := out.CreateHeader(entry)
		if err != nil {
			return err
		}
		size, err := io.CopyBuffer(into, io.LimitReader(file, info.Size()), buf)
		if err != nil {
			return err
		}
		// An editor that writes into the file itself can leave half of it here.
		now, err := file.Stat()
		if err == nil && (size != info.Size() || now.Size() != size || !now.ModTime().Equal(info.ModTime())) {
			err = ErrExport
		}
		return err
	})
}

// Trashed returns the paths of deleted notes, the last to get there first, and of
// other files too if files is set. Modified is when that was.
func (v *Vault) Trashed(files bool) ([]Note, error) {
	notes := []Note{}
	err := fs.WalkDir(tree{v.root}, ".", func(p string, d fs.DirEntry, err error) error {
		if p != "." && closed(err) {
			return nil
		}
		if err != nil {
			return err
		}
		if d.IsDir() {
			if p != "." && !v.inTrash(p) && !strings.HasPrefix(v.logs+"/", p+"/") {
				return fs.SkipDir
			}
			return nil
		}
		if !d.Type().IsRegular() || !validFolder(p) || !v.inTrash(p) || !files && !isNote(p) {
			return nil
		}
		info, err := d.Info()
		if closed(err) {
			return nil
		}
		if err == nil && (info.Size() <= MaxNote || !isNote(p)) {
			since := placed(info)
			if at := binnedAt(p); !at.IsZero() {
				since = at
			}
			notes = append(notes, Note{Path: p, Modified: since.UnixMilli()})
		}
		return err
	})
	if err != nil {
		return nil, err
	}
	slices.SortStableFunc(notes, func(a, b Note) int { return cmp.Compare(b.Modified, a.Modified) })
	return notes, nil
}

// closed tells of an error that is only about one file or folder: it is gone, or
// Logbook may not read it.
func closed(err error) bool {
	return errors.Is(err, fs.ErrNotExist) || errors.Is(err, fs.ErrPermission)
}

// binnedAt is when the whole folder that p is in, or is, went to the trash.
func binnedAt(p string) (at time.Time) {
	if in := whole.FindStringSubmatch(p); in != nil {
		at, _ = time.ParseInLocation(binned, in[2], time.Local)
	}
	return at
}

// TrashedFolders returns the folders that went to the trash as a whole and still
// have something in them.
func (v *Vault) TrashedFolders() ([]Folder, error) {
	folders := []Folder{}
	err := fs.WalkDir(tree{v.root}, trashDir, func(p string, d fs.DirEntry, err error) error {
		if closed(err) {
			return nil
		}
		if err != nil || !d.IsDir() || !validFolder(p) || !whole.MatchString(p) {
			return err
		}
		if entries, err := (tree{v.root}).names(p); err != nil && !closed(err) {
			return err
		} else if len(entries) > 0 {
			one, err := v.inside(p, false)
			if err != nil {
				return err
			}
			folders = append(folders, one)
		}
		return fs.SkipDir
	})
	return folders, err
}

// CompareNames orders valid UTF-8 names as the browser does. UTF-16 sorts
// surrogate pairs before U+E000 through U+FFFF. Only those last characters
// start with EE or EF in UTF-8, and all other bytes are already in order.
func CompareNames(a, b string) int {
	order := func(c byte) int {
		if c == 0xee || c == 0xef {
			return 256 + int(c)
		}
		return int(c)
	}
	for i := range min(len(a), len(b)) {
		if a[i] != b[i] {
			return order(a[i]) - order(b[i])
		}
	}
	return len(a) - len(b)
}

// inside counts what is in a folder.
func (v *Vault) inside(dir string, moving bool) (Folder, error) {
	var paths []string
	all := Folder{Path: dir, From: v.Origin(dir), Modified: binnedAt(dir).UnixMilli()}
	err := fs.WalkDir(tree{v.root}, dir, func(p string, d fs.DirEntry, err error) error {
		if closed(err) {
			return nil
		}
		if err != nil || d.IsDir() {
			return err
		}
		if d.Type().IsRegular() && validNote(p) {
			all.Notes++
			if moving {
				paths = append(paths, p[len(dir)+1:])
			}
		} else {
			all.Files++
		}
		return nil
	})
	if moving {
		// The app sorts the paths as UTF-16. None has a line break.
		slices.SortFunc(paths, CompareNames)
		all.Names = hashOf([]byte(strings.Join(paths, "\n")))
	}
	return all, err
}

// Read returns the notes at paths, in order. It stops early once it has a few
// megabytes, so ask again for the rest. A note that no longer exists is left
// out. Done is how many of the paths were looked at.
func (v *Vault) Read(paths []string) (notes []Content, done int, err error) {
	v.mu.Lock()
	defer v.mu.Unlock()
	var dir *os.File
	if len(paths) > 1 {
		dir, _ = v.root.Open(".")
		if dir != nil {
			defer dir.Close()
		}
	}
	var data bytes.Buffer
	notes = make([]Content, 0, min(len(paths), 500))
	size := 0
	for _, p := range paths {
		if size >= maxBatch {
			break
		}
		done++
		note, err := v.readNote(dir, p, &data)
		if err != nil {
			return nil, 0, err
		}
		if note == nil {
			continue
		}
		size += len(note.Text)
		notes = append(notes, *note)
	}
	return notes, done, nil
}

// Contents reads in order, as far as the caller needs. It yields nil at the
// place of a missing note and lets a save through between any two reads.
func (v *Vault) Contents(notes []Note) iter.Seq2[*Content, error] {
	return func(yield func(*Content, error) bool) {
		dir, _ := v.root.Open(".")
		if dir != nil {
			defer dir.Close()
		}
		var data bytes.Buffer
		for _, note := range notes {
			v.mu.Lock()
			one, err := v.readNote(dir, note.Path, &data)
			v.mu.Unlock()
			if !yield(one, err) || err != nil {
				return
			}
		}
	}
}

func (v *Vault) readNote(dir *os.File, p string, data *bytes.Buffer) (*Content, error) {
	if !validNote(p) {
		return nil, nil
	}
	note, err := v.readFrom(dir, p, data)
	if errors.Is(err, ErrPath) {
		return nil, nil
	}
	if err != nil {
		delete(v.hashes, p) // so that the next List reads it too, and leaves it out
	}
	return note, err
}

// IsText tells whether a file that is not a note is text.
func IsText(data []byte) bool { return utf8.Valid(data) && bytes.IndexByte(data, 0) < 0 }

// Unread is the Hash of a file that Scan passes on without its text.
const Unread = "-"

// Scan calls look with the text of every note or other file, several at the same time. It
// takes no lock, so a long search never holds up a save. The text is only good
// during the call, because the next note is read into the same memory. It is nil for a
// file that has none, or that nobody can read.
func (v *Vault) Scan(notes []Note, look func(i int, text []byte)) error {
	if len(notes) == 0 {
		return nil
	}
	dir, _ := v.root.Open(".")
	if dir != nil {
		defer dir.Close()
	}
	var next atomic.Int64
	problems := make([]error, min(len(notes), 8, runtime.GOMAXPROCS(0)))
	var workers sync.WaitGroup
	scan := func(worker int) {
		var data bytes.Buffer
		for i := int(next.Add(1)) - 1; i < len(notes); i = int(next.Add(1)) - 1 {
			if notes[i].Hash == Unread {
				look(i, nil)
				continue
			}
			_, err := v.loadInto(dir, notes[i].Path, &data)
			note := isNote(notes[i].Path)
			switch {
			case err == errLarge && !note:
				look(i, nil)
			case errors.Is(err, fs.ErrNotExist) || errors.Is(err, ErrPath): // it grew since, and is no note any more
			case note && err != nil && !errors.Is(err, fs.ErrPermission):
				problems[worker] = err
			case err != nil || !note && !IsText(data.Bytes()):
				look(i, nil)
			default:
				look(i, data.Bytes())
			}
		}
	}
	for worker := 1; worker < len(problems); worker++ {
		workers.Go(func() { scan(worker) })
	}
	scan(0)
	workers.Wait()
	return errors.Join(problems...)
}

// Save writes text to the note at p if the file still has the hash base. An
// empty base means the note is new. Repeating a save that already worked is
// not a conflict, so a lost answer can be retried.
func (v *Vault) Save(p, base, text string) (Note, error) {
	return v.SaveBy(Writer{Owner: true}, p, base, text)
}

// SaveBy is Save for anybody. The history keeps what an agent replaces, see remember.
func (v *Vault) SaveBy(by Writer, p, base, text string) (Note, error) {
	v.mu.Lock()
	defer v.mu.Unlock()
	return v.save(p, base, text, by, false)
}

func (v *Vault) save(p, base, text string, by Writer, back bool) (Note, error) {
	if !validNote(p) || v.inTrash(p) {
		return Note{}, ErrPath
	}
	if len(text) > MaxNote || !utf8.ValidString(text) {
		return Note{}, ErrText
	}
	current, err := v.read(p)
	if errors.Is(err, ErrPath) {
		return Note{}, ErrName // something is there, and it is not a note
	}
	if err != nil {
		return Note{}, err
	}
	hash := hashOf([]byte(text))
	switch {
	case current != nil && current.Hash == hash:
		return current.Note, nil
	case current == nil && base != "":
		return Note{}, &Conflict{}
	case current != nil && current.Hash != base:
		return Note{}, &Conflict{current}
	case current == nil:
		if err := v.makeRoom(p, ""); err != nil {
			return Note{}, err
		}
	}
	if err := v.remember(p, current, hash, text, by, back); err != nil {
		return Note{}, err
	}
	if err := v.write(p, []byte(text), current, by.Links); errors.Is(err, ErrPath) {
		return Note{}, ErrName // it is not a note any more
	} else if err != nil {
		return Note{}, err
	}
	info, err := v.root.Lstat(p)
	if err != nil {
		return Note{}, err
	}
	for _, left := range v.exports {
		if current != nil && left[current.file.anywhere()] { // now it has to pack the new file
			delete(left, current.file.anywhere())
			left[stampOf(info).anywhere()] = true
		}
	}
	saved := Note{Path: p, Hash: hash, Modified: info.ModTime().UnixMilli()}
	step := saved.mark()
	if current != nil {
		step = step.xor(current.mark())
	}
	saved.Step = step.String()
	return saved, nil
}

// write replaces the file at p in one step, or creates it if current is nil.
// Creating never replaces a file that appeared in the meantime. With links, the note stays where it is in the list.
func (v *Vault) write(p string, data []byte, current *Content, links bool) (err error) {
	defer v.tell()
	mode, ext := fs.FileMode(0o644), ".tmp"
	if current != nil {
		info, err := v.root.Lstat(p)
		if err != nil {
			return err
		}
		mode, ext = info.Mode().Perm(), path.Ext(p) // removeTemps keeps a note
	}
	temp := hidden(path.Dir(p), ext)
	file, err := v.root.OpenFile(temp, os.O_WRONLY|os.O_CREATE|os.O_EXCL, mode)
	if err != nil {
		return err
	}
	spare := true // nothing is lost without the file at temp
	defer func() {
		file.Close()
		if spare {
			v.root.Remove(temp)
		}
	}()
	if current != nil {
		if err := file.Chmod(mode); err != nil {
			return err
		}
	}
	if _, err := file.Write(data); err != nil {
		return err
	}
	if links && current != nil { // a second later, as a backup may only look at the size and the time
		at := time.UnixMilli(min(current.Modified+1000, time.Now().UnixMilli()))
		if err := v.root.Chtimes(temp, at, at); err != nil {
			return err
		}
	}
	if err := file.Sync(); err != nil {
		return err
	}
	if err := file.Close(); err != nil {
		return err
	}
	switch {
	case current == nil:
		err = link(v.root, temp, p)
		if errors.Is(err, ErrName) {
			found, readErr := v.read(p)
			if readErr == nil && found != nil {
				return &Conflict{found}
			}
			return err
		}
	case !v.is(p, current.Hash): // another program saved while the new file was written
		return v.conflict(p)
	default:
		spare = false
		spare, err = v.replace(temp, p, current.Hash, hashOf(data))
	}
	if err != nil {
		return err
	}
	return v.syncDir(path.Dir(p))
}

// swap and link are variables so that tests can act right before or after them.
var swap = exchange

// link gives a file a second name, and never takes one that something else has.
var link = func(root *os.Root, from, to string) error {
	err := root.Link(from, to)
	if errors.Is(err, fs.ErrExist) {
		return ErrName
	}
	return err
}

// replace puts the new file at temp in the place of the old one at p. It tells whether
// what is at temp then can go. Another program may save after the last look at p. So
// the two change places in one step, and what came out tells what was replaced.
func (v *Vault) replace(temp, p, old, fresh string) (spare bool, err error) {
	dir, err := v.root.Open(asFolder(path.Dir(p)))
	if err != nil {
		return true, err
	}
	defer dir.Close()
	err = swap(dir, path.Base(temp), path.Base(p))
	if errors.Is(err, errors.ErrUnsupported) || errors.Is(err, syscall.EINVAL) {
		// A Mac and some network drives cannot do that. Linux says EINVAL for a file
		// system that cannot. There, a save since the last look is lost.
		return true, v.root.Rename(temp, p)
	}
	if err == nil {
		if v.is(temp, old) {
			return true, nil
		}
		// The save of the other program goes back. That brings out the new text, or yet
		// another save, or nothing if p is gone.
		err = swap(dir, path.Base(temp), path.Base(p))
	}
	// What is not the new text is kept, also after an error.
	if !v.is(temp, fresh) {
		if err := v.rescue(temp, p); err != nil {
			return false, err
		}
	}
	if err != nil && !errors.Is(err, fs.ErrNotExist) {
		return true, err
	}
	return true, v.conflict(p)
}

// rescue moves what another program saved at p, and what is in a hidden file now, to
// the trash. If there is no room for it, or p is there already, it goes next to p.
func (v *Vault) rescue(temp, p string) error {
	to, err := inBin(p, "")
	if err != nil || v.inTrash(p) {
		to = p
	}
	_, err = v.move(temp, to, nil)
	return err
}

func (v *Vault) syncDir(dir string) error {
	d, err := v.root.Open(asFolder(dir))
	if err != nil {
		return err
	}
	defer d.Close()
	return d.Sync()
}

// AssetsIn is the folder for files that are not notes: the one for the whole vault,
// or for one folder of it.
func AssetsIn(folder string) string { return path.Join(folder, assetsDir) }

// IsFileName tells whether AddFile takes a file with this name.
func IsFileName(name string) bool {
	return validName(name) && !isNote(name) && !strings.ContainsFunc(name, unseen)
}

// AddFile puts a file that is not a note, such as a picture, at p, which is in
// AssetsIn(in). It returns where the file is, as that folder may have capitals. It
// never replaces a file. Adding the same bytes again is a success, so a lost answer
// can be retried. When all has come in, it asks sure with that path. After an error from
// that, there is no file.
func (v *Vault) AddFile(in, p string, data io.Reader, sure func(p string) error) (File, error) {
	name, ok := strings.CutPrefix(p, AssetsIn(in)+"/")
	if !ok || !IsFileName(name) || !validFolder(p) || v.inTrash(p) || isNote(in) {
		return File{}, ErrPath
	}
	dir, err := v.assets(in)
	if err != nil {
		return File{}, err
	}
	// Everything goes through this one folder, also when another gets its name or a link does.
	into, err := v.root.OpenRoot(asFolder(dir))
	if err != nil {
		return File{}, err
	}
	defer into.Close()
	temp := hidden("", ".tmp")
	file, err := into.OpenFile(temp, os.O_WRONLY|os.O_CREATE|os.O_EXCL, 0o600)
	if err != nil {
		return File{}, err
	}
	defer func() {
		file.Close()
		into.Remove(temp)
	}()
	// Nothing is locked while the bytes come in, which can take minutes.
	sum := sha256.New()
	size, err := io.Copy(io.MultiWriter(file, sum), data)
	if err != nil {
		return File{}, err
	}
	if err := errors.Join(file.Sync(), file.Close()); err != nil {
		return File{}, err
	}
	v.mu.Lock()
	defer v.mu.Unlock()
	p = path.Join(dir, name)
	if err := sure(p); err != nil {
		return File{}, err
	}
	there, err := v.lstat(dir)
	if err != nil {
		return File{}, err
	}
	if here, err := into.Stat("."); err != nil || !os.SameFile(here, there) {
		return File{}, cmp.Or(err, fs.ErrNotExist)
	}
	if err := v.makeRoom(p, ""); err != nil {
		return File{}, err
	}
	if err := link(into, temp, name); errors.Is(err, ErrName) {
		if same, err := v.hasBytes(p, size, sum.Sum(nil)); err != nil {
			return File{}, err
		} else if !same {
			return File{}, ErrName
		}
	} else if err != nil {
		return File{}, err
	}
	return File{Path: p, Size: size}, v.syncDir(dir)
}

// unseen finds what does not belong in the name of a file: a slash of either
// kind, and letters that cannot be seen or turn the ones after them around.
func unseen(r rune) bool {
	return r == '/' || r == '\\' || unicode.In(r, unicode.Cc, unicode.Cf, unicode.Co, unicode.Zl, unicode.Zp)
}

// assets returns the folder for files that are not notes in the folder in, or for the
// whole vault if that is "", and makes it if there is none. One with capitals is used
// as it is. Notes find a file by its name.
func (v *Vault) assets(in string) (string, error) {
	if in != "" {
		// This makes the folder itself, and refuses one that is a symbolic link.
		v.mu.Lock()
		err := v.makeRoom(in+"/"+hidden("", ""), "")
		v.mu.Unlock()
		if err != nil {
			return "", err
		}
	}
	in = path.Clean(in)
	entries, err := tree{v.root}.matching(in, assetsDir)
	if err != nil {
		return "", err
	}
	dir := ""
	for _, entry := range entries {
		if !entry.IsDir() {
			return "", ErrPath // also a symbolic link
		}
		dir = max(dir, entry.Name()) // the usual lowercase name comes last
	}
	if dir != "" {
		return path.Join(in, dir), nil
	}
	dir = path.Join(in, assetsDir)
	if err := v.root.Mkdir(dir, 0o700); err != nil && !errors.Is(err, fs.ErrExist) {
		return "", err
	}
	return dir, v.syncDir(in)
}

// hasBytes tells whether there is an ordinary file at p with this content.
func (v *Vault) hasBytes(p string, size int64, sum []byte) (bool, error) {
	file, info, err := v.open(p)
	if errors.Is(err, ErrPath) {
		return false, nil
	}
	if err != nil {
		return false, err
	}
	defer file.Close()
	if info.Size() != size {
		return false, nil
	}
	found := sha256.New()
	_, err = io.Copy(found, file)
	return bytes.Equal(found.Sum(nil), sum), err
}

// makeRoom creates the folders above p. It refuses a name that differs from an
// existing one only in case, because the vault may be copied to a Mac. Folders
// in the trash may differ so, because deleting has to work, and so may what goes
// to p from the same folder.
func (v *Vault) makeRoom(p, from string) error {
	parent := "."
	parts := strings.Split(p, "/")
	for i, name := range parts {
		entries, err := tree{v.root}.matching(parent, name)
		if errors.Is(err, fs.ErrNotExist) {
			if len(parts) > maxDepth && !v.inTrash(p) {
				return ErrPath
			}
			break
		}
		if err != nil {
			return err
		}
		folder := i < len(parts)-1
		for _, entry := range entries {
			if entry.Name() == name {
				if folder && !entry.IsDir() {
					return errAbove
				}
			} else if !(folder && v.inTrash(p)) && (folder || path.Join(parent, entry.Name()) != from) {
				if folder {
					return errAbove
				}
				return ErrName
			}
		}
		parent = path.Join(parent, name)
	}
	return v.folders(path.Dir(p))
}

// folders makes the folder p and the ones above it, so that no crash takes a new one away again,
// and what was saved in it.
func (v *Vault) folders(p string) error {
	if _, err := v.root.Lstat(p); !errors.Is(err, fs.ErrNotExist) {
		return err
	}
	if err := v.folders(path.Dir(p)); err != nil {
		return err
	}
	if err := v.root.Mkdir(p, 0o755); err != nil && !errors.Is(err, fs.ErrExist) {
		return err
	}
	return v.syncDir(path.Dir(p))
}

// Trash moves a note with this hash, or a file without requiring a list.
// Browser requests go through TrashFrom to check the list the owner saw.
func (v *Vault) Trash(p, base string) (string, error) {
	where, _, err := v.trash(p, base)
	return where, err
}

// TrashFrom requires the mark from Inventory for a file. An older window
// may still be open after an update and would otherwise move a replacement.
// The next mark lets the window remove another file without a new list.
func (v *Vault) TrashFrom(p, base string) (where, next string, err error) {
	if base == "" && !isNote(p) {
		return "", "", ErrInventory
	}
	return v.trash(p, base)
}

func (v *Vault) trash(p, base string) (where, next string, err error) {
	if !validFolder(p) || v.inTrash(p) {
		return "", "", ErrPath
	}
	v.mu.Lock()
	defer v.mu.Unlock()
	check := !isNote(p) && base != ""
	var rest mark
	if check {
		_, rest, err = v.inventory(p)
		if err != nil {
			return "", "", err
		}
	}
	current, err := v.there(p)
	if check && errors.Is(err, ErrPath) { // replaced by a folder or a link
		return "", "", &Conflict{}
	}
	if err != nil {
		return "", "", err
	}
	if check {
		if current == nil || rest.xor(current.file.mark(p)).String() != base {
			return "", "", &Conflict{}
		}
		next = rest.String()
	} else if current == nil {
		return "", "", nil
	} else if current.Hash != base {
		return "", "", &Conflict{current}
	}
	to, err := inBin(p, "")
	if err != nil {
		return "", "", err
	}
	where, err = v.move(p, to, current)
	return where, next, err
}

// Restore moves a note or another file out of the trash, back to the path to or a
// free name next to it.
func (v *Vault) Restore(from, to string) (Content, error) {
	if !validFolder(from) || !v.inTrash(from) || !validFolder(to) || v.inTrash(to) || isNote(from) != isNote(to) {
		return Content{}, ErrPath
	}
	v.mu.Lock()
	defer v.mu.Unlock()
	current, err := v.there(from)
	if err != nil {
		return Content{}, err
	}
	if current == nil {
		return Content{}, &Conflict{}
	}
	p, err := v.move(from, to, current)
	if err != nil {
		return Content{}, err
	}
	current.Path = p
	return *current, nil
}

// Move gives the note or the folder at from another path. It never replaces
// anything, and joins no folders.
func (v *Vault) Move(from, to string) error {
	if !validFolder(from) || v.inTrash(from) || !validFolder(to) || v.inTrash(to) {
		return ErrPath
	}
	v.mu.Lock()
	defer v.mu.Unlock()
	info, err := v.lstat(from)
	if errors.Is(err, fs.ErrNotExist) {
		return &Conflict{}
	}
	if err != nil {
		return err
	}
	if info.IsDir() {
		return v.moveFolder(from, to, info)
	}
	if !isNote(from) || !isNote(to) {
		return ErrPath
	}
	if current, err := v.read(from); err != nil {
		return err
	} else if current == nil {
		return &Conflict{}
	}
	return v.rename(from, to, nil)
}

func within(p, dir string) bool { return p == dir || strings.HasPrefix(p, dir+"/") }

// moveFolder takes everything in the folder along in one step, also what is hidden.
// So a crash leaves it at one of the two places, and a program that has a file in
// it open goes on in the same file.
func (v *Vault) moveFolder(from, to string, info fs.FileInfo) (err error) {
	// New entries would go on under the old name, and what is in their trash would
	// come back as notes. Or notes would go into that trash. On a Mac, capitals make
	// no difference.
	logs := strings.ToLower(v.logs)
	if within(logs, strings.ToLower(from)) || within(logs, strings.ToLower(to)) || from != to && within(to, from) || isNote(to) {
		return ErrFolder
	}
	if v.taken(to, from) {
		return ErrName
	}
	deeper, longer := strings.Count(to, "/") > strings.Count(from, "/") && !v.inTrash(to), len(to) > len(from)
	err = fs.WalkDir(tree{v.root}, from, func(p string, _ fs.DirEntry, err error) error {
		p = to + p[len(from):]
		if deeper && strings.Count(p, "/") >= maxDepth || longer && len(p) > maxPath {
			return ErrFolder
		}
		if errors.Is(err, fs.ErrNotExist) {
			return nil
		}
		return err
	})
	if err != nil {
		return err
	}
	if err := v.makeRoom(to, from); err != nil {
		return err
	}
	// On a Mac, a name that differs only in capitals is the same folder. If another
	// program makes the new one right after this look, the rename fails, or replaces
	// it while nothing is in it.
	if there, err := v.root.Lstat(to); err == nil && (from == to || !os.SameFile(info, there)) {
		return ErrName
	} else if err != nil && !errors.Is(err, fs.ErrNotExist) {
		return err
	}
	if v.Leaving != nil {
		limited, err := v.Leaving(from, to, numberOf(info))
		if err == nil && limited {
			err = v.setAside(to)
		}
		if err != nil {
			return err
		}
	}
	if err := v.depart(from, to); err != nil {
		return err
	}
	defer func() { err = cmp.Or(err, v.follow()) }()
	err = v.root.Rename(from, to)
	if errors.Is(err, syscall.ENOTEMPTY) || errors.Is(err, fs.ErrExist) || errors.Is(err, syscall.ENOTDIR) {
		return ErrName
	}
	if err != nil {
		return err
	}
	defer v.tell()
	return errors.Join(v.syncDir(path.Dir(to)), v.syncDir(path.Dir(from)))
}

// numberOf is the inode. It goes along with a folder, and no other one has it at the same time.
func numberOf(info fs.FileInfo) uint64 { return uint64(info.Sys().(*syscall.Stat_t).Ino) }

// Went says whether the folder with this number, which was to go from one path to the
// other, is there now. Another folder may have one of the names by now. It is not sure if
// the folder is at neither, or if nobody can look.
func (v *Vault) Went(from, to string, number uint64) (yes, sure bool) {
	at := func(p string) fs.FileInfo {
		if info, err := v.lstat(p); err == nil && info.IsDir() && numberOf(info) == number {
			return info
		}
		return nil
	}
	old, fresh := at(from), at(to)
	if old != nil && fresh != nil { // on a Mac, other capitals. Some file systems use a number twice.
		return true, os.SameFile(old, fresh)
	}
	return fresh != nil, old != nil || fresh != nil
}

// MakeFolder makes an empty folder, and the ones above it.
func (v *Vault) MakeFolder(p string) error {
	if !validFolder(p) || v.inTrash(p) {
		return ErrPath
	}
	if isNote(p) || strings.Count(p, "/") >= maxDepth-1 { // a note has to fit in it
		return ErrFolder
	}
	v.mu.Lock()
	defer v.mu.Unlock()
	defer v.tell()
	if err := v.makeRoom(p, ""); err != nil {
		return err
	}
	if err := v.root.Mkdir(p, 0o755); errors.Is(err, fs.ErrExist) {
		return ErrName
	} else if err != nil {
		return err
	}
	return v.syncDir(path.Dir(p))
}

// RemoveFolder removes a folder that has nothing in it, not even a hidden file.
func (v *Vault) RemoveFolder(p string) error {
	if !validFolder(p) || v.inTrash(p) {
		return ErrPath
	}
	v.mu.Lock()
	defer v.mu.Unlock()
	_, err := v.removeFolder(p)
	return err
}

func (v *Vault) removeFolder(p string) (fs.FileInfo, error) {
	info, err := v.lstat(p)
	if errors.Is(err, fs.ErrNotExist) {
		return nil, &Conflict{}
	}
	if err != nil {
		return nil, err
	}
	if !info.IsDir() {
		return nil, ErrPath
	}
	// With the slash, a file that takes its place at this moment stays.
	if err := v.root.Remove(p + "/"); errors.Is(err, syscall.ENOTEMPTY) || errors.Is(err, fs.ErrExist) {
		return info, ErrFull
	} else if err != nil {
		return nil, err
	}
	defer v.tell()
	return info, v.syncDir(path.Dir(p))
}

// TrashFolder moves a folder to the trash in one step, with everything in it. If sure
// says no to how much that is, it stays, and the error is ErrFull. One with nothing in
// it is removed, and then the path is "".
func (v *Vault) TrashFolder(p string, sure func(Folder) bool) (Folder, error) {
	if !validFolder(p) || v.inTrash(p) {
		return Folder{}, ErrPath
	}
	v.mu.Lock()
	defer v.mu.Unlock()
	info, err := v.removeFolder(p)
	if !errors.Is(err, ErrFull) {
		return Folder{}, err
	}
	// Notes everywhere show what is in the folder for added files. One with the name of a
	// note could not come back, and one with a very long name cannot take the time in it.
	to, err := inBin(p, binned)
	if err != nil || strings.EqualFold(p, assetsDir) || isNote(p) {
		return Folder{}, ErrFolder
	}
	gone, err := v.inside(p, true)
	if err != nil {
		return Folder{}, err
	}
	ok := sure(gone)
	gone.Names = ""
	if !ok {
		return gone, ErrFull
	}
	gone.Path, err = v.bin(p, to, info)
	gone.Modified = binnedAt(gone.Path).UnixMilli()
	return gone, err
}

// bin gives the folder at p the path to, with the time at its end.
func (v *Vault) bin(p, to string, info fs.FileInfo) (where string, err error) {
	at := time.Now()
	for range 1000 {
		where = to + at.Format(binned)
		if err = v.moveFolder(p, where, info); !errors.Is(err, ErrName) || errors.Is(err, errAbove) {
			break
		}
		at = at.Add(time.Second) // another one with this name went there in the same second
	}
	return where, err
}

// setAside is for a folder that comes to p with the limit of an agent. Single notes that went to
// the trash from there are from an earlier folder with this name, and Below would take them for
// the agent's. So they become a whole folder in the trash, as if that one had gone there now.
func (v *Vault) setAside(p string) error {
	if v.inTrash(p) {
		return nil
	}
	places := []string{trashDir + "/" + p}
	if entry, ok := strings.CutPrefix(p, v.logs+"/"); ok {
		places = append(places, v.logs+"/"+trashDir+"/"+entry)
	}
	for _, old := range places {
		old = dated.ReplaceAllString(old, " ((${1}))${2}")
		info, err := v.lstat(old)
		if errors.Is(err, fs.ErrNotExist) || errors.Is(err, ErrPath) || err == nil && !info.IsDir() {
			continue
		}
		if err == nil {
			_, err = v.bin(old, old, info)
		}
		if err != nil {
			return err
		}
	}
	return nil
}

// RestoreFolder takes a whole folder out of the trash, back to the path to or a free
// name next to it, and returns where it is.
func (v *Vault) RestoreFolder(from, to string) (string, error) {
	in := whole.FindStringSubmatch(from)
	if in == nil || in[3] != "" || !validFolder(from) || !v.inTrash(from) || !validFolder(to) || v.inTrash(to) {
		return "", ErrPath
	}
	v.mu.Lock()
	defer v.mu.Unlock()
	info, err := v.lstat(from)
	if errors.Is(err, fs.ErrNotExist) {
		return "", &Conflict{}
	}
	if err != nil {
		return "", err
	}
	if !info.IsDir() {
		return "", ErrPath
	}
	return firstFree(to, "", func(to string) error { return v.moveFolder(from, to, info) })
}

// move is rename, to the first free one of to, to-2, to-3 and so on.
func (v *Vault) move(from, to string, want *Content) (string, error) {
	return firstFree(to, path.Ext(to), func(to string) error { return v.rename(from, to, want) })
}

// matches checks the temporary link. Making it sets ctime, so compare the
// rest of the stamp, including the file number in case an editor replaced it.
func (v *Vault) matches(p string, want *Content) bool {
	if want.Hash != "" {
		return v.is(p, want.Hash)
	}
	info, err := v.stat(p)
	return err == nil && stampOf(info).anywhere() == want.file.anywhere()
}

// rename moves the file at from if it still matches want, or any file if want is nil.
func (v *Vault) rename(from, to string, want *Content) (err error) {
	if v.taken(to, from) {
		return ErrName
	}
	defer v.tell()
	if err := v.makeRoom(to, from); err != nil {
		return err
	}
	if err := v.depart(from, to); err != nil {
		return err
	}
	defer func() { err = cmp.Or(err, v.follow()) }()
	// Other programs can save at from and at to in every moment. What this file is and
	// where it goes is only told from a second name of it, which they do not know.
	mine := hidden(path.Dir(from), ".tmp")
	if err := link(v.root, from, mine); err != nil {
		return err
	}
	defer v.root.Remove(mine)
	if want != nil && !v.matches(mine, want) { // another program saved since the last look
		return v.conflict(from)
	}
	// A link fails if the name is taken. A rename would replace what is there.
	if err := link(v.root, mine, to); err != nil {
		return err
	}
	// Only give up the old name once the disk has kept the new one.
	if err := v.syncDir(path.Dir(to)); err != nil {
		return err
	}
	if !v.Same(mine, to) { // another program saved there already, so this is its name
		return ErrName
	}
	// Another program may have saved a new file at from since then. Take aside
	// what is there and look. The list shows the name aside, so a crash or an
	// error on the way cannot hide the only copy of something.
	aside := "logbook-" + rand.Text()
	if ext := path.Ext(from); len(aside)+len(ext) <= 255 {
		aside += ext
	}
	aside = path.Join(path.Dir(from), aside)
	if err := v.root.Rename(from, aside); err != nil && !errors.Is(err, fs.ErrNotExist) {
		return err
	} else if err == nil {
		if !v.Same(mine, aside) { // it goes back, and is not a part of this
			if _, err := firstFree(from, path.Ext(from), func(p string) error { return link(v.root, aside, p) }); err != nil {
				return err
			}
		}
		if err := v.root.Remove(aside); err != nil {
			return err
		}
	}
	return v.syncDir(path.Dir(from))
}

// taken tells whether something else than what is at from has the name p. Up to 1000 names
// are tried for one note or folder, so this look comes before all that takes long. What
// another program does after it is found later.
func (v *Vault) taken(p, from string) bool {
	_, err := v.root.Lstat(p)
	return err == nil && (p == from || !v.Same(p, from))
}

// Same tells whether two names are of one file.
func (v *Vault) Same(a, b string) bool {
	one, err := v.root.Lstat(a)
	other, bad := v.root.Lstat(b)
	return err == nil && bad == nil && os.SameFile(one, other)
}

func firstFree(to, ext string, put func(string) error) (string, error) {
	// Leave room for the number and at least one letter. A very long
	// ending after a full stop gives up its last letters like any name.
	if len(ext)+len(lastEnd)+utf8.UTFMax > 255 {
		ext = ""
	}
	dir, stem := path.Split(strings.TrimSuffix(to, ext))
	for i := 2; ; i++ {
		if !validFolder(to) {
			return "", ErrLong
		}
		err := put(to)
		if !errors.Is(err, ErrName) || errors.Is(err, errAbove) || i > 1000 {
			return to, err
		}
		end := "-" + strconv.Itoa(i) + ext
		for len(stem) > 1 && len(stem+end) > 255 { // a very long name gives up its last letters
			_, size := utf8.DecodeLastRuneInString(stem)
			stem = stem[:len(stem)-size]
		}
		to = dir + stem + end
	}
}

// removeTemps clears what a crash in the middle of a write left behind. A note can be
// what another program saved in that moment, so it is kept.
func (v *Vault) removeTemps() {
	fs.WalkDir(tree{v.root}, ".", func(p string, d fs.DirEntry, err error) error {
		if err != nil || p == "." {
			return nil
		}
		name := d.Name()
		if d.IsDir() {
			if name[0] == '.' {
				return fs.SkipDir
			}
			return nil
		}
		if !ours.MatchString(name) || !d.Type().IsRegular() {
			return nil
		}
		if isNote(name) {
			to := path.Join(path.Dir(p), name[1:])
			if len(to) > maxPath { // the note had a shorter name, now lost
				to = name[1:] // straight into the trash
			}
			v.rescue(p, to)
		} else if info, err := d.Info(); err == nil && time.Since(info.ModTime()) > time.Hour {
			v.root.Remove(p)
		}
		return nil
	})
}

// A mark stands for one line of a list. Marks are joined by XOR, so the same
// step takes one out or puts it in, in any order.
type mark [2]uint64

// secret is another one after each start. With it, nobody can work out changes
// whose marks cancel each other out.
var secret = rand.Text()

func markOf(line string) mark { return markedLine([]byte(secret + line)) }

func markedLine(line []byte) mark {
	sum := sha256.Sum256(line)
	return mark{binary.BigEndian.Uint64(sum[:8]), binary.BigEndian.Uint64(sum[8:16])}
}

func (m mark) xor(other mark) mark { return mark{m[0] ^ other[0], m[1] ^ other[1]} }
func (m mark) String() string      { return fmt.Sprintf("%016x%016x", m[0], m[1]) }

func (s stamp) mark(p string) mark {
	var buf [256]byte
	line := append(buf[:0], secret...)
	line = append(line, p...)
	line = append(line, 0)
	for _, n := range [...]uint64{uint64(s.size), uint64(s.modified), uint64(s.changed), s.number} {
		line = binary.LittleEndian.AppendUint64(line, n)
	}
	return markedLine(line)
}

func (n Note) mark() mark {
	// Most paths fit here, so a look at thousands of notes leaves little to collect.
	var buf [256]byte
	line := append(buf[:0], secret...)
	line = append(line, n.Path...)
	line = append(line, 0)
	line = append(line, n.Hash...)
	return markedLine(strconv.AppendInt(append(line, 0), n.Modified, 10))
}

// NoteSummary keeps the part of a list's fingerprint that belongs to its notes.
// Sum is what the app checks after applying a partial list.
type NoteSummary struct {
	notes mark
	Sum   uint64
}

// Update accounts for one version entering or leaving the list.
func (s *NoteSummary) Update(n Note, removed bool) {
	s.notes = s.notes.xor(n.mark())
	first, _ := strconv.ParseUint(n.Hash[:8], 16, 64)
	if removed {
		s.Sum -= first
	} else {
		s.Sum += first
	}
}

// Fingerprint changes whenever what List returns or the folder for entries does.
// A device that saved a note works out the new one with the Step of the save,
// so its own notes are no news to it.
func Fingerprint(logs string, notes []Note, skipped []Skipped, empty []string) string {
	var s NoteSummary
	for _, n := range notes {
		s.notes = s.notes.xor(n.mark())
	}
	return s.Fingerprint(logs, skipped, empty)
}

func (s NoteSummary) Fingerprint(logs string, skipped []Skipped, empty []string) string {
	all := markOf(logs).xor(s.notes)
	for _, one := range skipped {
		all = all.xor(markOf(fmt.Sprintf("\x00%s\x00%s", one.Path, one.Reason)))
	}
	for _, p := range empty {
		all = all.xor(markOf("\x00" + p + "/"))
	}
	return all.String()
}
