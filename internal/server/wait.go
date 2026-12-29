package server

import (
	"cmp"
	"context"
	"crypto/rand"
	"net/http"
	"slices"
	"strconv"
	"strings"
	"sync"
	"sync/atomic"
	"time"

	"github.com/starbayhq/logbook/internal/vault"
)

const (
	// waitTime is less than proxies allow for an answer, and than the app does.
	waitTime = 25 * time.Second
	// lookEvery is how soon a change by another program is seen, see next.
	lookEvery = 3 * time.Second
	// maxWaiting is for all devices together. The others look now and then.
	maxWaiting = 64
	// maxNews is how many notes are remembered as changed. After more, every device gets the whole list once.
	maxNews = 5000
)

// waiting is what the windows that wait for a change have in common.
type waiting struct {
	windows atomic.Int32
	mu      sync.Mutex
	last    look
	// news has the path of every note that changed or went away, with the number of the last look that
	// saw this. The numbers only mean something together with the beginning, which is another one after
	// each start of the server.
	news      map[string]int
	beginning string
}

// look is the list as it was at one time.
type look struct {
	at      time.Time
	took    time.Duration
	changed <-chan struct{} // closed when a note has changed here since
	notes   []vault.Note
	skipped []vault.Skipped
	empty   []string
	files   bool
	mark    string
	number  int
	name    string // of the list, for a device that wants to know what is different later, see since
}

func (l look) tag(id string) string { return `"` + id[:8] + l.mark + `"` }

// next is how old this look may get before somebody who waits wants a new one. With very many
// notes one takes long, and then there are fewer, so that an open window never keeps the server busy.
func (l look) next() time.Duration { return min(max(lookEvery, 30*l.took), waitTime) }

// look returns the last look at the notes. It takes a new one if a note has
// changed here since, or if the last one is too old, because other programs
// change files too. So one look is enough for everybody who waits. For
// somebody who asks for the list now, any is too old.
func (s *Server) look(now bool) (look, error) {
	s.waiting.mu.Lock()
	defer s.waiting.mu.Unlock()
	changed := s.vault.Changed()
	if !now && changed == s.waiting.last.changed && time.Since(s.waiting.last.at) < s.waiting.last.next() {
		return s.waiting.last, nil
	}
	begun := time.Now()
	notes, skipped, empty, hasFiles, err := s.vault.List()
	if err != nil {
		return look{}, err
	}
	next := look{at: time.Now(), took: time.Since(begun), changed: changed, notes: notes, skipped: skipped, empty: empty,
		mark: vault.Fingerprint(s.vault.Logs(), notes, skipped, empty)}
	// The first and last file change the hint on an empty note list.
	// Keep it separate from the last 32 digits, which a note save updates.
	if hasFiles {
		next.files = true
		next.mark = "f" + next.mark
	}
	s.waiting.add(&next)
	return next, nil
}

// add makes this the last look, and remembers which notes are not as they were at the one before.
// Both are sorted by path.
func (w *waiting) add(next *look) {
	next.number = w.last.number + 1
	old := w.last.notes
	if w.news == nil { // this is the first one
		old = next.notes
	}
	for _, one := range next.notes {
		for len(old) > 0 && old[0].Path < one.Path {
			w.news[old[0].Path], old = next.number, old[1:]
		}
		if len(old) > 0 && old[0] == one {
			old = old[1:]
		} else {
			w.news[one.Path] = next.number
		}
	}
	for _, one := range old {
		w.news[one.Path] = next.number
	}
	if w.news == nil || len(w.news) > maxNews {
		w.beginning, w.news = rand.Text(), map[string]int{}
	}
	next.name = w.beginning + strconv.Itoa(next.number)
	w.last = *next
}

// since tells what is different now from the list with this name: notes that are new or changed, and
// paths where none is any more. If the server does not know that list, known is false.
func (w *waiting) since(name string, now look) (notes []vault.Note, gone []string, known bool) {
	w.mu.Lock()
	defer w.mu.Unlock()
	digits, same := strings.CutPrefix(name, w.beginning)
	number, err := strconv.Atoi(digits)
	if !same || err != nil {
		return nil, nil, false
	}
	notes, gone = []vault.Note{}, []string{}
	for p, at := range w.news {
		if at <= number {
			continue
		}
		if i, there := slices.BinarySearchFunc(now.notes, p, func(n vault.Note, p string) int { return cmp.Compare(n.Path, p) }); there {
			notes = append(notes, now.notes[i])
		} else {
			gone = append(gone, p)
		}
	}
	return notes, gone, true
}

// sum adds up the first digits of all hashes. A device that puts the list together from an older one
// and what is different can tell with it whether that is the list.
func (l look) sum() (sum uint64) {
	for _, one := range l.notes {
		first, _ := strconv.ParseUint(one.Hash[:8], 16, 64)
		sum += first
	}
	return sum
}

// has tells whether the app has the list with this tag. A proxy may have marked it as weak.
func has(r *http.Request, tag string) bool {
	return strings.TrimPrefix(r.Header.Get("If-None-Match"), "W/") == tag
}

// wait answers as soon as the list is not the one that the app has, and
// otherwise after a while. It does not send the list, because the app must not
// take one over that was made before its own last save.
func (s *Server) wait(w http.ResponseWriter, r *http.Request, id string) {
	defer s.waiting.windows.Add(-1)
	if s.waiting.windows.Add(1) > maxWaiting {
		fail(w, http.StatusTooManyRequests, "wait")
		return
	}
	// It also ends when the window goes away and when the server stops.
	ctx, cancel := context.WithTimeout(r.Context(), waitTime)
	defer cancel()
	for {
		last, err := s.look(false)
		if err != nil {
			s.problem(w, r, err)
			return
		}
		if tag := last.tag(id); !has(r, tag) {
			w.Header().Set("ETag", tag)
			w.WriteHeader(http.StatusNoContent)
			return
		}
		select {
		case <-last.changed:
		case <-time.After(time.Until(last.at.Add(last.next()))):
		case <-ctx.Done():
			w.WriteHeader(http.StatusNotModified)
			return
		}
		if id, err = s.state.check(pass(secret(r)), s.now()); err != nil || id == "" {
			fail(w, http.StatusUnauthorized, "session") // it ended meanwhile
			return
		}
	}
}
