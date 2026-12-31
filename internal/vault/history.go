package vault

import (
	"bufio"
	"bytes"
	"cmp"
	"compress/gzip"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"io/fs"
	"os"
	"path"
	"slices"
	"strings"
	"sync"
	"time"
)

// The history is what notes said before they changed. It is not beside the notes but in the state
// folder. There each note has a folder of its own, with a gzip file for each version:
// Projects/Harbor.md/2026-12-26 10.15.30.123.gz. The name is when another text took its place, in
// UTC, and the head of the file says who wrote it. So there is no list that could be wrong, and
// every program can read them.

const (
	// While the owner types, a version is kept this often, and before this many bytes disappear at once.
	pause = 10 * time.Minute
	piece = 30

	versionName = "2006-01-02 15.04.05.000.gz"
	// No note can have a name with a dot in front. onItsWay has the two paths of what moves right now,
	// and orphan is with the history of a note that is gone, since then.
	onItsWay = ".moving"
	orphan   = ".orphan"

	day = 24 * time.Hour
)

// After this many versions, of those that agents wrote in a row only the newest of each agent is listed.
// Otherwise they could bury what the owner wrote.
var most = 500

// Writer is who wrote a text: the owner or an agent. If it is neither, nobody knows.
type Writer struct {
	Owner bool   `json:"owner,omitempty"`
	Agent string `json:"agent,omitempty"`
	Links bool   `json:"links,omitempty"` // after a move, and nothing else changed
}

// Version is what a note said until another text took its place.
type Version struct {
	Writer
	ID       string `json:"id,omitempty"`    // the name of its file
	Modified int64  `json:"modified"`        // when it was written, in Unix milliseconds
	Until    int64  `json:"until,omitempty"` // when another text took its place
	Lines    int    `json:"lines"`
	Hash     string `json:"hash,omitempty"` // empty if there was no note yet
	Next     string `json:"next,omitempty"` // the hash of what took its place
	NextBy   Writer `json:"nextBy,omitzero"`
}

// writer is who wrote the text with this hash, if the note says that now.
func (one Version) writer(hash string) Writer {
	switch {
	case hash == one.Hash: // it is still what it was
		return one.Writer
	case hash == one.Next, one.NextBy.Owner: // not every save of the owner leaves a version
		return one.NextBy
	}
	return Writer{} // another program changed it
}

// current is what the note says now, if this is its last version. A file keeps its time when only links change.
func (one Version) current(now *Content) Version {
	by, at := one.writer(now.Hash), now.Modified
	if by.Links {
		at = max(at, one.Until)
	}
	return Version{Writer: by, Modified: at, Lines: strings.Count(now.Text, "\n"), Hash: now.Hash}
}

// versions are the names of the files, the oldest first.
func (v *Vault) versions(p string) (all []string, err error) {
	entries, err := tree{v.past.root}.entries(p)
	for _, entry := range entries {
		if _, err := time.Parse(versionName, entry.Name()); err == nil && entry.Mode().IsRegular() {
			all = append(all, entry.Name())
		}
	}
	if errors.Is(err, fs.ErrNotExist) {
		err = nil
	}
	return all, err
}

// A sync can read thousands of version headers for the names of the writers.
// Even a header needs gzip's buffers.
type versionReader struct {
	in bufio.Reader
	z  gzip.Reader
}

var readers = sync.Pool{New: func() any { return new(versionReader) }}

// version reads one of them, or only its head if text is nil.
func (v *Vault) version(p, id string, text *string) (one Version, err error) {
	file, err := v.past.root.Open(path.Join(p, id))
	if err != nil {
		return one, err
	}
	defer file.Close()
	info, err := file.Stat()
	if err != nil {
		return one, err
	}
	return readVersion(file, info, id, text)
}

func readVersion(file io.Reader, info fs.FileInfo, id string, text *string) (one Version, err error) {
	r := readers.Get().(*versionReader)
	defer readers.Put(r)
	r.in.Reset(file)
	if err := r.z.Reset(&r.in); err != nil {
		return one, err
	}
	defer r.z.Close()
	if err := json.Unmarshal(r.z.Extra, &one); err != nil {
		return Version{}, err
	}
	one.ID, one.Until = id, info.ModTime().UnixMilli()
	if text != nil {
		var data []byte
		data, err = io.ReadAll(io.LimitReader(&r.z, MaxNote+1)) // up to the end, where gzip sees if something is damaged
		*text = string(data)
	}
	return one, err
}

// listedHeader reports whether it opened the file. A damaged header
// means the writer is unknown, even when this is the newest version.
func listedHeader(dir *os.File, id string) (Version, bool) {
	file, info := openListed(dir, id)
	if file == nil {
		return Version{}, false
	}
	defer file.Close()
	one, _ := readVersion(file, info, id, nil)
	return one, true
}

// A save or a sync needs only the last version. Check names from the end
// so a long history still takes just one file lookup in the usual case.
func (v *Vault) newest(p string) (last Version, err error) {
	dir, err := v.past.root.Open(asFolder(p))
	if errors.Is(err, fs.ErrNotExist) {
		return last, nil
	}
	if err != nil {
		return last, err
	}
	defer dir.Close()
	names, err := dir.Readdirnames(-1)
	if err != nil {
		return last, err
	}
	slices.Sort(names)
	for _, id := range slices.Backward(names) {
		if _, bad := time.Parse(versionName, id); bad != nil {
			continue
		}
		if one, ok := listedHeader(dir, id); ok {
			return one, nil
		}
		// Without openat2, check that this name belongs to an ordinary file.
		info, err := v.past.root.Lstat(path.Join(p, id))
		if errors.Is(err, fs.ErrNotExist) || err == nil && !info.Mode().IsRegular() {
			continue
		}
		if err != nil {
			return last, err
		}
		last, _ = v.version(p, id, nil)
		break
	}
	return last, nil
}

var writers = sync.Pool{New: func() any { return gzip.NewWriter(io.Discard) }}

// remember keeps what the note at p says now, before the text next with this hash takes its place.
// The history of a new note begins with a version that says nothing, and so tells who made it.
// If next is an earlier version that comes back, what it replaces is kept however little that is.
func (v *Vault) remember(p string, now *Content, hash, next string, by Writer, back bool) error {
	if err := v.follow(); err != nil { // what is still to come here would push this version aside
		return err
	}
	if now == nil {
		if err := v.shelve(p); err != nil {
			return err
		}
	}
	if by.Owner && !back && path.Dir(p) == v.logs { // a log changes all the time, so only what an agent replaces is kept
		return nil
	}
	last, err := v.newest(p)
	if err != nil {
		return err
	}
	if now == nil || strings.TrimSpace(strings.TrimPrefix(now.Text, "\ufeff")) == "" { // a blank note says nothing either
		now = &Content{}
	}
	since := time.Since(time.UnixMilli(last.Until))
	if !back && by.Owner && last.NextBy.Owner && since >= 0 && since < pause && (now.Hash == last.Hash || gone(now.Text, next) < piece) ||
		now.Hash == last.Hash && hash == last.Next && by == last.NextBy { // it is kept already, and then the note could not be written
		return nil
	}
	one := last.current(now)
	one.Next, one.NextBy = hash, by
	head, err := json.Marshal(one)
	if err != nil {
		return err
	}
	var data bytes.Buffer
	z := writers.Get().(*gzip.Writer)
	z.Reset(&data)
	z.Extra = head
	io.WriteString(z, now.Text)
	z.Close()
	z.Reset(io.Discard)
	writers.Put(z)
	at := time.Now().UTC().Truncate(time.Millisecond)
	if before, err := time.Parse(versionName, last.ID); err == nil && !at.After(before) {
		at = before.Add(time.Millisecond) // two at once, or the clock went back
	}
	v.past.root.Remove(path.Join(p, orphan)) // the note is back
	return cmp.Or(v.past.folders(p), v.past.write(path.Join(p, at.Format(versionName)), data.Bytes(), nil, false))
}

// gone is how many bytes of the old text are not in the new one, if it changed in one place.
func gone(old, fresh string) int {
	for old != "" && fresh != "" && old[0] == fresh[0] {
		old, fresh = old[1:], fresh[1:]
	}
	for old != "" && fresh != "" && old[len(old)-1] == fresh[len(fresh)-1] {
		old, fresh = old[:len(old)-1], fresh[:len(fresh)-1]
	}
	return len(old)
}

// depart writes down what is about to move, so that its history can follow also after a crash.
func (v *Vault) depart(from, to string) error {
	if err := v.follow(); err != nil {
		return err
	}
	none := func(p string) bool { _, err := v.past.root.Lstat(p); return errors.Is(err, fs.ErrNotExist) }
	if none(from) && (none(to) || v.Same(from, to)) { // one file with both names: the server stopped in the middle, and the history is there already
		return nil
	}
	// A note without a history must not get that of another one that had its new name.
	info, err := v.root.Lstat(from)
	if err := cmp.Or(err, v.past.folders(from)); err != nil {
		return err
	}
	return v.past.write(onItsWay, fmt.Appendf(nil, "%s\n%s\n%d", from, to, numberOf(info)), nil, false)
}

// shelve puts the history aside that another note with this name had, see Sweep.
func (v *Vault) shelve(p string) error {
	if err := v.past.root.Rename(p, hidden(path.Dir(p), "")); !errors.Is(err, fs.ErrNotExist) {
		return err
	}
	return nil
}

// follow takes the history to where its note or folder is now, if that has moved.
func (v *Vault) follow() error {
	var moving bytes.Buffer
	_, err := v.past.loadInto(nil, onItsWay, &moving)
	if errors.Is(err, fs.ErrNotExist) {
		return nil
	}
	if err != nil {
		return err
	}
	from, to, _ := strings.Cut(moving.String(), "\n")
	to, number, _ := strings.Cut(to, "\n")
	_, left := v.root.Lstat(from)
	info, there := v.root.Lstat(to)
	_, kept := v.past.root.Lstat(from)
	if there == nil && kept == nil && (errors.Is(left, fs.ErrNotExist) || number == fmt.Sprint(numberOf(info))) {
		if !v.past.Same(from, to) { // on a Mac, other capitals
			v.shelve(to)
		}
		if err := cmp.Or(v.past.folders(path.Dir(to)), v.past.root.Rename(from, to), v.past.syncDir(path.Dir(to)), v.past.syncDir(path.Dir(from))); err != nil {
			return err
		}
	}
	return v.past.root.Remove(onItsWay)
}

// WrittenBy is who wrote the text with this hash, which the note at p has now.
func (v *Vault) WrittenBy(p, hash string) Writer {
	last, _ := v.newest(p)
	return last.writer(hash)
}

// History is what the note at p says now, without an ID, and what it said before, the newest first.
func (v *Vault) History(p string) ([]Version, error) {
	if !validNote(p) {
		return nil, ErrPath
	}
	v.mu.Lock()
	now, err := v.read(p)
	if err == nil && now == nil {
		err = &Conflict{}
	}
	behind := v.follow()
	ids, bad := v.versions(p)
	var dir *os.File
	if len(ids) > 1 { // Open the folder once for all the older versions.
		dir, _ = v.past.root.Open(asFolder(p))
		if dir != nil {
			defer dir.Close()
		}
	}
	var last Version
	if len(ids) > 0 {
		last, _ = v.version(p, ids[len(ids)-1], nil)
	}
	v.mu.Unlock() // a version never changes, and thousands of them take a while
	if err := cmp.Or(err, behind, bad); err != nil {
		return nil, err
	}
	all := []Version{last.current(now)}
	agents := map[string]bool{all[0].Agent: true} // those with a row since anybody else wrote
	for i, id := range slices.Backward(ids) {
		one := last
		if i != len(ids)-1 {
			var ok bool
			if one, ok = listedHeader(dir, id); !ok {
				one, _ = v.version(p, id, nil)
			}
		}
		if one.Hash != "" && one.Hash != all[len(all)-1].Hash && // it came back by hand, or a crash was faster
			(len(all) < most || one.Agent == "" || !agents[one.Agent]) {
			if one.Agent == "" {
				clear(agents)
			}
			agents[one.Agent] = true
			all = append(all, one)
		}
	}
	return all, nil
}

// Said is what the note at p said in the version with this ID. With a base, the note says it again, if
// it still has that hash.
func (v *Vault) Said(p, id, base string) (text string, err error) {
	if _, bad := time.Parse(versionName, id); bad != nil || !validNote(p) {
		return "", ErrPath
	}
	v.mu.Lock()
	defer v.mu.Unlock()
	if err := v.follow(); err != nil { // this could be what another note said, which was here before
		return "", err
	}
	_, err = v.version(p, id, &text)
	if errors.Is(err, fs.ErrNotExist) {
		err = &Conflict{}
	}
	if base != "" && err == nil {
		_, err = v.save(p, base, text, Writer{Owner: true}, true)
	}
	return text, err
}

// Forget removes the version with this ID and all before it, also from the disk. The note stays.
func (v *Vault) Forget(p, id string) error {
	if !validNote(p) {
		return ErrPath
	}
	v.mu.Lock()
	defer v.mu.Unlock()
	ids, err := v.versions(p)
	if err != nil {
		return err
	}
	last, found := slices.BinarySearch(ids, id)
	if !found {
		return &Conflict{} // another note has this name now
	}
	for _, id := range ids[:last+1] {
		err = cmp.Or(err, v.past.root.Remove(path.Join(p, id)))
	}
	return err
}

// Sweep thins the history out. Everything of the last 7 days stays, then the last version of each
// day, and after 30 days the last one of each month, for each writer. What an agent replaced and
// no agent wrote stays for good. The history of a note that another program removed stays for 30 days.
func (v *Vault) Sweep(now time.Time) (first error) {
	fs.WalkDir(tree{v.past.root}, ".", func(p string, d fs.DirEntry, err error) error {
		if err == nil && d.IsDir() && p != "." {
			err = v.sweep(p, now)
		}
		if !errors.Is(err, fs.ErrNotExist) { // it moved in the meantime, or was removed right here
			first = cmp.Or(first, err)
		}
		return nil
	})
	return first
}

func (v *Vault) sweep(p string, now time.Time) error {
	v.mu.Lock()
	defer v.mu.Unlock()
	ids, err := v.versions(p)
	if err != nil {
		return err
	}
	if len(ids) == 0 {
		v.past.root.Remove(p) // this fails if there is something in it
		return nil
	}
	mark := path.Join(p, orphan)
	if _, err := v.root.Lstat(p); !errors.Is(err, fs.ErrNotExist) {
		v.past.root.Remove(mark)
	} else if info, err := v.past.root.Lstat(mark); err != nil {
		return v.past.write(mark, nil, nil, false)
	} else if now.Sub(info.ModTime()) > 30*day {
		return v.past.root.RemoveAll(p)
	}
	last, whole := map[string]string{}, map[string]bool{} // the version that stays for each day or month, and those that nothing has damaged
	for _, id := range slices.Backward(ids) {
		one, bad := v.version(p, id, nil)
		if bad != nil {
			continue
		}
		at, span := time.UnixMilli(one.Modified), "2006-01-02"
		if now.Sub(at) > 30*day {
			span = "2006-01"
		}
		span = at.Format(span) + fmt.Sprint(one.Owner, one.Agent)
		if last[span] != "" && now.Sub(time.UnixMilli(one.Until)) > 7*day && (one.Agent != "" || one.NextBy.Agent == "") {
			if !whole[last[span]] {
				_, bad = v.version(p, last[span], new(string))
			}
			if bad == nil { // or this one has to stay in its place
				whole[last[span]] = true
				err = cmp.Or(err, v.past.root.Remove(path.Join(p, id)))
				continue
			}
		}
		last[span] = id
	}
	return err
}
