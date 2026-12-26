package server

import (
	"context"
	"net/http"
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
)

// waiting is what the windows that wait for a change have in common.
type waiting struct {
	windows atomic.Int32
	mu      sync.Mutex
	last    look
}

// look is the list as it was at one time.
type look struct {
	at      time.Time
	took    time.Duration
	changed <-chan struct{} // closed when a note has changed here since
	notes   []vault.Note
	skipped []vault.Skipped
	empty   []string
	mark    string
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
	notes, skipped, empty, err := s.vault.List()
	if err != nil {
		return look{}, err
	}
	s.waiting.last = look{time.Now(), time.Since(begun), changed, notes, skipped, empty, vault.Fingerprint(s.vault.Logs(), notes, skipped, empty)}
	return s.waiting.last, nil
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
