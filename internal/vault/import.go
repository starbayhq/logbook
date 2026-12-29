package vault

import (
	"archive/zip"
	"bytes"
	"cmp"
	"context"
	"errors"
	"hash/crc32"
	"io"
	"io/fs"
	"os"
	"path"
	"strings"
	"syscall"
	"unicode"
	"unicode/utf8"
)

const (
	maxZIP      = 50 << 20 // also the limit for any one file in it
	maxExpanded = 250 << 20
	maxEntries  = 10_000
)

var (
	ErrArchive     = errors.New("not a usable ZIP file")
	ErrImportLarge = errors.New("the import is too large")
	ErrImportState = errors.New("the ZIP contains Logbook server state")
)

// Import is a preview of a folder, already unpacked but still hidden. The
// caller serializes Commit and Discard and must discard an unused preview.
type Import struct {
	Folder     string `json:"folder"`
	Notes      int    `json:"notes"`
	Files      int    `json:"files"`
	Bytes      int64  `json:"bytes"`
	Skipped    int    `json:"skipped"`
	Empty      int    `json:"empty"`
	Unreadable int    `json:"unreadable"` // included in Notes

	v       *Vault
	temp    string
	stage   *os.Root
	longest int // bytes after the destination folder, including the slash
	made    []staged
}

type staged struct {
	name string // a trailing slash for a directory
	file stamp
}

// Reuse one reader and its buffers for the upload and every file in it.
type importReader struct {
	ctx  context.Context
	src  io.LimitedReader
	data [32 << 10]byte
	text bytes.Buffer
}

func (r *importReader) Read(p []byte) (int, error) {
	if err := r.ctx.Err(); err != nil {
		return 0, err
	}
	return r.src.Read(p)
}

// File.ReadFrom would bypass the shared copy buffer.
type writeOnly struct{ io.Writer }

// NewReader builds the whole directory before it returns the entry count.
// Bound the work it can do on metadata, separately from the file contents.
type zipIndex struct {
	io.ReaderAt
	ctx  context.Context
	left int
}

func (d *zipIndex) ReadAt(p []byte, off int64) (int, error) {
	if err := d.ctx.Err(); err != nil {
		return 0, err
	}
	if d.left >= 0 {
		if len(p) > d.left {
			return 0, ErrImportLarge
		}
		d.left -= len(p)
	}
	return d.ReaderAt.ReadAt(p, off)
}

// PrepareImport reads one ZIP without holding up saves. The ZIP needs random
// access. Unlink it at once so that even a crash leaves no copy of the upload.
func (v *Vault) PrepareImport(ctx context.Context, src io.Reader) (*Import, error) {
	name := hidden("", ".tmp")
	disk, err := v.root.OpenFile(name, os.O_CREATE|os.O_EXCL|os.O_RDWR, 0o600)
	if err != nil {
		return nil, err
	}
	defer disk.Close()
	if err := v.root.Remove(name); err != nil {
		return nil, err
	}
	r := &importReader{ctx: ctx, src: io.LimitedReader{R: src, N: maxZIP + 1}}
	size, err := io.CopyBuffer(writeOnly{disk}, r, r.data[:])
	if size > maxZIP {
		return nil, ErrImportLarge
	}
	if err != nil {
		return nil, err
	}
	source := &zipIndex{disk, ctx, 8 << 20}
	z, err := zip.NewReader(source, size)
	if canceled := ctx.Err(); err == ErrImportLarge || canceled != nil {
		return nil, errors.Join(err, canceled)
	}
	if err != nil {
		return nil, ErrArchive
	}
	source.left = -1
	i := &Import{v: v, temp: hidden("", ".import"), Folder: "Imported"}
	root, err := i.index(ctx, z.File, size)
	if err != nil {
		return nil, err
	}
	if err := v.root.Mkdir(i.temp, 0o700); err != nil {
		return nil, err
	}
	i.stage, err = v.root.OpenRoot(i.temp)
	if err != nil {
		v.root.Remove(i.temp + "/")
		return nil, err
	}
	if err = i.here(); err == nil {
		err = i.unpack(root, ".", r)
	}
	if err == nil {
		v.mu.Lock()
		i.Folder, err = i.destination(i.Folder, true)
		v.mu.Unlock()
	}
	if err == nil {
		err = ctx.Err()
	}
	if err != nil {
		return nil, errors.Join(err, i.Discard())
	}
	return i, nil
}

// zipEntry also represents folders for which only the contents were listed.
type zipEntry struct {
	name     string
	file     *zip.File
	children map[string]*zipEntry
}

func (e *zipEntry) dir() bool { return e.file == nil || e.file.Mode().IsDir() }

func (e *zipEntry) hasFile(name string) bool {
	child := e.children[folded(name)]
	return child != nil && !child.dir()
}

// folded gives strings.EqualFold a map key, also for letters with more than
// two forms, like the Greek sigma.
func folded(s string) string {
	return strings.Map(func(r rune) rune {
		for next := unicode.SimpleFold(r); next > r; next = unicode.SimpleFold(r) {
			r = next
		}
		return r
	}, s)
}

func drive(name string) bool {
	return len(name) >= 2 && name[1] == ':' && (len(name) == 2 || name[2] != ' ') &&
		('A' <= name[0] && name[0] <= 'Z' || 'a' <= name[0] && name[0] <= 'z')
}

func zipPath(name string, mode fs.FileMode) (p string, skip bool, err error) {
	// bsdtar can include a ./ entry. With zero components it gets the
	// usual header and duplicate checks on the root of the tree.
	if name == "./" {
		return "", false, nil
	}
	p = strings.TrimSuffix(strings.TrimPrefix(name, "./"), "/")
	if !fs.ValidPath(p) || p == "." || drive(p) || len(p) > maxPath || strings.Count(p, "/") >= maxDepth {
		return "", false, ErrArchive
	}
	base := path.Base(p)
	skip = mode&fs.ModeSymlink != 0 || mode.IsRegular() &&
		(strings.EqualFold(base, "desktop.ini") || strings.EqualFold(base, "Thumbs.db"))
	for part := range strings.SplitSeq(p, "/") {
		if part[0] == '.' || strings.EqualFold(part, "__MACOSX") {
			skip = true
		} else if !validName(part) || strings.Contains(part, "\\") {
			return "", false, ErrArchive
		}
	}
	return p, skip, nil
}

// Check the whole directory before making any files. A file and a folder
// cannot share a name, even if a child comes before its folder in the ZIP.
func (i *Import) index(ctx context.Context, entries []*zip.File, size int64) (*zipEntry, error) {
	if len(entries) > maxEntries {
		return nil, ErrImportLarge
	}
	root := &zipEntry{}
	var stateFolders []*zipEntry
	var total, packed uint64
	count := 0
	for _, f := range entries {
		if err := ctx.Err(); err != nil {
			return nil, err
		}
		if f.UncompressedSize64 > maxZIP || f.CompressedSize64 > maxZIP || total+f.UncompressedSize64 > maxExpanded {
			return nil, ErrImportLarge
		}
		packed += f.CompressedSize64
		if packed > uint64(size) {
			return nil, ErrArchive
		}
		total += f.UncompressedSize64
		mode := f.Mode()
		p, skip, err := zipPath(f.Name, mode)
		if err != nil {
			return nil, err
		}
		if skip {
			if !mode.IsDir() {
				i.Skipped++
			}
			continue
		}
		if f.Flags&1 != 0 || f.Method != zip.Store && f.Method != zip.Deflate ||
			!mode.IsRegular() && mode.Type() != fs.ModeDir || mode.IsDir() && (f.UncompressedSize64 != 0 || f.CRC32 != 0) {
			return nil, ErrArchive
		}
		// Directories have local headers too, even though we never open them.
		offset, err := f.DataOffset()
		if err != nil || offset < 0 || offset > size-int64(f.CompressedSize64) {
			return nil, ErrArchive
		}
		entry := root
		for p != "" {
			name, rest, _ := strings.Cut(p, "/")
			if !entry.dir() {
				return nil, ErrArchive
			}
			if entry.children == nil {
				entry.children = make(map[string]*zipEntry)
			}
			key := folded(name)
			child := entry.children[key]
			if child == nil {
				count++
				if count > maxEntries+1 { // include implicit folders, allow one wrapper
					return nil, ErrImportLarge
				}
				child = &zipEntry{name: name}
				entry.children[key] = child
			} else if child.name != name {
				return nil, ErrArchive
			}
			if rest == "" && mode.IsRegular() && strings.EqualFold(name, "state.json") {
				stateFolders = append(stateFolders, entry)
			}
			entry, p = child, rest
		}
		if entry.file != nil || !mode.IsDir() && len(entry.children) != 0 {
			return nil, ErrArchive
		}
		entry.file = f
	}
	if len(root.children) == 0 {
		return nil, ErrArchive
	}
	// A backup can include both notes and private state. Look for the
	// server's files together, in either order in the ZIP.
	for _, dir := range stateFolders {
		if dir.hasFile("lock") || dir.hasFile("changes.json") {
			return nil, ErrImportState
		}
	}
	if float64(total) > i.v.free() {
		return nil, syscall.ENOSPC
	}
	if len(root.children) == 1 {
		for _, child := range root.children {
			if child.dir() && i.v.importFolder(child.name) {
				i.Folder, root = child.name, child
				count--
			}
		}
	}
	if count > maxEntries {
		return nil, ErrImportLarge
	}
	i.made = make([]staged, 0, count+1) // include the staging folder
	return root, nil
}

// Record children before their parent, after their final write. This lets
// Commit check the preview and Discard remove only what belongs to it.
func (i *Import) finish(f *os.File, p string, entry *zip.File, err error) error {
	// A ZIP need not give a time for a folder. Set it after making its children.
	if err == nil && entry != nil && entry.ModifiedDate != 0 {
		err = i.stage.Chtimes(strings.TrimSuffix(p, "/"), entry.Modified, entry.Modified)
	}
	if err == nil {
		err = f.Sync()
	}
	info, statErr := f.Stat()
	if statErr == nil {
		i.made = append(i.made, staged{name: p, file: stampOf(info)})
	}
	return errors.Join(err, statErr, f.Close())
}

func (i *Import) unpack(e *zipEntry, p string, r *importReader) (err error) {
	if err := r.ctx.Err(); err != nil {
		return err
	}
	if p != "." {
		if depth := strings.Count(p, "/") + 1; depth >= maxDepth || depth == maxDepth-1 && e.dir() || len(p)+1 >= maxPath {
			return ErrArchive
		}
		i.longest = max(i.longest, len(p)+1)
		if !e.dir() {
			return i.extract(e.file, p, r)
		}
		if err := i.stage.Mkdir(p, 0o700); err != nil {
			return err
		}
	}
	dir, err := i.stage.Open(asFolder(p))
	if err != nil {
		return err
	}
	defer func() { err = i.finish(dir, p+"/", e.file, err) }()
	if len(e.children) == 0 {
		i.Empty++
	}
	for _, child := range e.children {
		if err := i.unpack(child, path.Join(p, child.name), r); err != nil {
			return err
		}
	}
	return nil
}

func (i *Import) extract(f *zip.File, p string, r *importReader) error {
	src, err := f.Open()
	if err != nil {
		return ErrArchive
	}
	defer src.Close()
	out, err := i.stage.OpenFile(p, os.O_WRONLY|os.O_CREATE|os.O_EXCL, 0o600)
	if err != nil {
		return err
	}
	// File.Open checks the length and CRC at EOF, except that it can take
	// a zero CRC to mean no checksum. Check that one too.
	var dst io.Writer = writeOnly{out}
	sum := crc32.NewIEEE()
	if f.CRC32 == 0 {
		dst = io.MultiWriter(dst, sum)
	}
	note := isNote(p)
	if note && f.UncompressedSize64 <= MaxNote {
		r.text.Reset()
		dst = io.MultiWriter(dst, &r.text)
	}
	limit := min(maxZIP, maxExpanded-i.Bytes)
	r.src = io.LimitedReader{R: src, N: limit + 1}
	n, err := io.CopyBuffer(dst, r, r.data[:])
	if n > limit {
		err = ErrImportLarge
	} else if canceled := r.ctx.Err(); canceled != nil {
		err = canceled
	} else if err != nil || uint64(n) != f.UncompressedSize64 || f.CRC32 == 0 && sum.Sum32() != 0 {
		if _, system := errors.AsType[*os.PathError](err); !system {
			err = ErrArchive
		}
	}
	if err := i.finish(out, p, f, err); err != nil {
		return err
	}
	i.Bytes += n
	if note {
		i.Notes++
		if n > MaxNote || !utf8.Valid(r.text.Bytes()) {
			i.Unreadable++
		}
	} else {
		i.Files++
	}
	return nil
}

func (v *Vault) importFolder(name string) bool {
	logs, _, _ := strings.Cut(v.logs, "/")
	return IsFileName(name) && strings.TrimSpace(name) != "" && !drive(name) &&
		!strings.EqualFold(name, logs) && !strings.EqualFold(name, trashDir) && !strings.EqualFold(name, assetsDir)
}

// destination takes one look for all the names firstFree may try. A folder
// removed outside Logbook can still have a history. Leave that name alone.
func (i *Import) destination(name string, suggest bool) (string, error) {
	// Leave enough room to move the whole import to the trash.
	fits := func(folder string) bool {
		to, err := inBin(folder, binned)
		return err == nil && len(to)+len(binned)+i.longest <= maxPath
	}
	if !suggest && (!i.v.importFolder(name) || !fits(name)) {
		return "", ErrPath
	}
	if suggest && !fits(name) {
		name = "Imported"
	}
	taken := make(map[string]bool)
	for _, root := range []*os.Root{i.v.root, i.v.past.root} {
		entries, err := (tree{root}).ReadDir(".")
		if err != nil {
			return "", err
		}
		for _, entry := range entries {
			taken[folded(entry.Name())] = true
		}
	}
	check := func(folder string) error {
		if taken[folded(folder)] || !i.v.importFolder(folder) || i.v.taken(folder, "") || i.v.past.taken(folder, "") {
			return ErrName
		}
		if !fits(folder) {
			return ErrArchive
		}
		return nil
	}
	if suggest {
		return firstFree(name, "", check)
	}
	return name, check(name)
}

func (i *Import) here() error {
	info, err := i.stage.Stat(".")
	if err != nil {
		return err
	}
	at, err := i.v.root.Lstat(i.temp)
	if err != nil {
		return err
	}
	if !os.SameFile(info, at) {
		return errReplaced
	}
	return nil
}

// Commit asks the owner to authorize the rename under the state lock.
// Once published, even a sync error cannot make this safe to repeat.
func (i *Import) Commit(folder string, allow func(rename func() error) error) (published bool, err error) {
	if i.stage == nil {
		return false, fs.ErrClosed
	}
	v := i.v
	v.mu.Lock()
	defer v.mu.Unlock()
	if err := v.follow(); err != nil {
		return false, err
	}
	if _, err := i.destination(folder, false); err != nil {
		return false, err
	}
	err = allow(func() error {
		// The preview may have changed while waiting for the state lock.
		for _, m := range i.made {
			info, err := i.stage.Lstat(strings.TrimSuffix(m.name, "/"))
			if err != nil || stampOf(info) != m.file {
				return ErrArchive
			}
		}
		if err := i.here(); err != nil {
			return err
		}
		err := publish(v.root, i.temp, folder)
		published = err == nil
		return err
	})
	if !published {
		if errors.Is(err, fs.ErrExist) || errors.Is(err, syscall.ENOTEMPTY) || errors.Is(err, syscall.ENOTDIR) {
			return false, ErrName
		}
		return false, err
	}
	stage := i.stage
	i.Folder, i.stage, i.made = folder, nil, nil
	v.tell()
	return true, errors.Join(err, stage.Close(), v.syncDir("."))
}

// Discard only removes what this import wrote. A replacement, or a file
// someone added, stays. After a crash we have no such record, so leave the
// hidden folder alone rather than remove a tree by its name.
func (i *Import) Discard() error {
	if i.stage == nil {
		return nil
	}
	defer func() {
		i.stage.Close()
		i.stage, i.made = nil, nil
	}()
	if err := i.here(); err != nil {
		return err
	}
	var first error
	for _, m := range i.made {
		if m.name == "./" {
			continue
		}
		p, dir := strings.CutSuffix(m.name, "/")
		info, err := i.stage.Lstat(p)
		// Removing the children changes a directory's times.
		if err != nil || dir && numberOf(info) != m.file.number || !dir && stampOf(info) != m.file {
			continue
		}
		first = cmp.Or(first, i.stage.Remove(m.name))
	}
	return errors.Join(first, i.v.root.Remove(i.temp+"/"))
}
