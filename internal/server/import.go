package server

import (
	"context"
	"crypto/rand"
	"errors"
	"net/http"
	"slices"
	"strings"
	"sync"
	"time"

	"github.com/starbayhq/logbook/internal/vault"
)

const importLife = 15 * time.Minute

// Only one ZIP can occupy space at a time. A fresh preview on the same
// device replaces the previous one. Confirmation receipts survive that.
type imports struct {
	sync.Mutex
	pending   *preview
	done      []receipt
	closed    bool
	preparing sync.WaitGroup // includes canceled uploads that no longer own the slot
}

type preview struct {
	*vault.Import
	ID            string `json:"id"`
	device, vault string
	stop          func()
}

// The server can answer again if a phone lost the reply after the rename.
type receipt struct {
	id, device, vault string
	until             time.Time
	Folder            string `json:"folder"`
	CheckDisk         bool   `json:"checkDisk,omitempty"`
}

// Close discards any unpublished import before the vault closes.
func (s *Server) Close() {
	q := &s.imports
	q.Lock()
	q.closed = true
	s.discard(q.pending)
	q.done = nil
	q.Unlock()
	q.preparing.Wait() // preparation may still need the vault to remove its files
}

func (s *Server) forgetImports(device string) {
	q := &s.imports
	q.Lock()
	defer q.Unlock()
	if p := q.pending; p != nil && p.device == device {
		s.discard(p)
	}
	q.done = slices.DeleteFunc(q.done, func(d receipt) bool { return d.device == device })
}

// Called with the lock. stop interrupts either the upload or the expiry timer.
func (s *Server) discard(p *preview) {
	if p == nil {
		return
	}
	p.stop()
	if p.Import != nil && p.Discard() != nil {
		s.log.Warn("temporary import files could not be removed")
	}
	if s.imports.pending == p {
		s.imports.pending = nil
	}
}

// Sign-out may have won the lock since owner checked this device. A new
// key, made outside the server, may have signed the previous one out too.
func (s *Server) beginImport(w http.ResponseWriter, p *preview, checkOnly bool) bool {
	q := &s.imports
	q.Lock()
	defer q.Unlock()
	if q.closed {
		fail(w, http.StatusServiceUnavailable, "server")
		return false
	}
	f, err := s.state.load()
	if err != nil {
		s.stateFailed(w)
		return false
	}
	now := s.now()
	if old := q.pending; old != nil && (old.vault != f.Vault || f.sessionAge(digest(old.device), now) >= sessionLife) {
		s.discard(old)
	}
	if f.sessionAge(digest(p.device), now) >= sessionLife {
		fail(w, http.StatusUnauthorized, "session")
		return false
	}
	if f.Vault != p.vault {
		fail(w, http.StatusConflict, "vault")
		return false
	}
	if old := q.pending; old != nil && (old.Import == nil || old.device != p.device) {
		fail(w, http.StatusConflict, "busy")
		return false
	}
	if checkOnly { // Only the upload can take the slot or replace a preview.
		w.WriteHeader(http.StatusNoContent)
		return false
	}
	s.discard(q.pending)
	q.pending = p
	q.preparing.Add(1)
	return true
}

func (s *Server) previewImport(w http.ResponseWriter, r *http.Request, id string) {
	if r.ContentLength > maxFile {
		fail(w, http.StatusRequestEntityTooLarge, "large")
		return
	}
	q := &s.imports
	ctx, cancel := context.WithCancel(r.Context())
	defer cancel()
	p := &preview{ID: rand.Text(), device: pass(secret(r)), vault: id, stop: cancel}
	if !s.beginImport(w, p, false) {
		return
	}
	defer q.preparing.Done()

	// A blocked body read would otherwise hold up sign-out or server shutdown.
	body := upload(w, r, maxFile)
	interrupted := make(chan struct{})
	interrupt := context.AfterFunc(ctx, func() {
		body.interrupt()
		close(interrupted)
	})
	plan, err := s.vault.PrepareImport(ctx, body)
	if !interrupt() {
		<-interrupted // the response writer belongs to this handler
	}
	q.Lock()
	defer q.Unlock()
	p.Import = plan
	// A read timeout cancels the request too. Only losing the slot to
	// sign-out means this device needs to sign in again.
	lost, canceled := q.pending != p, ctx.Err() != nil
	if lost || canceled || err != nil {
		s.discard(p)
		_, large := errors.AsType[*http.MaxBytesError](err)
		switch {
		case q.closed:
			fail(w, http.StatusServiceUnavailable, "server")
		case lost:
			fail(w, http.StatusUnauthorized, "session")
		case large || errors.Is(err, vault.ErrImportLarge):
			fail(w, http.StatusRequestEntityTooLarge, "large")
		case body.broken || canceled:
			fail(w, http.StatusBadRequest, "body")
		case errors.Is(err, vault.ErrImportState):
			fail(w, http.StatusBadRequest, "backup")
		case errors.Is(err, vault.ErrArchive):
			fail(w, http.StatusBadRequest, "archive")
		default:
			s.problem(w, r, err)
		}
		return
	}
	if active := s.session(w, p.device); active != id {
		s.discard(p)
		if active != "" {
			fail(w, http.StatusConflict, "vault")
		}
		return
	}
	expire := time.AfterFunc(importLife, func() {
		q.Lock()
		defer q.Unlock()
		if q.pending == p {
			s.discard(p)
		}
	})
	p.stop = func() { expire.Stop() }
	send(w, r, http.StatusOK, p)
}

func (s *Server) finishImport(w http.ResponseWriter, r *http.Request, id string) {
	var body struct{ ID, Action, Folder string }
	if !s.receive(w, r, &body) {
		return
	}
	device := pass(secret(r))
	if body.Action == "check" && body.ID == "" {
		s.beginImport(w, &preview{device: device, vault: id}, true)
		return
	}
	q := &s.imports
	q.Lock()
	defer q.Unlock()
	now := s.now()
	q.done = slices.DeleteFunc(q.done, func(d receipt) bool { return !d.until.After(now) })
	for _, d := range q.done {
		if d.id == body.ID && d.device == device && d.vault == id {
			send(w, r, http.StatusOK, d)
			return
		}
	}
	p := q.pending
	switch {
	case p == nil || p.Import == nil || p.ID != body.ID || p.device != device || p.vault != id:
		fail(w, http.StatusGone, "expired")
	case body.Action == "status":
		send(w, r, http.StatusOK, nil)
	case body.Action == "discard":
		s.discard(p)
		send(w, r, http.StatusOK, struct{}{})
	case body.Action != "confirm" || body.Folder == "":
		fail(w, http.StatusBadRequest, "folder")
	default:
		var published bool
		// Settle folder moves first, then authorize the rename while holding
		// both the vault and the state file, in that order.
		err := s.carry(func() error {
			var err error
			published, err = p.Commit(body.Folder, s.authorizeImport(r.Context(), p, body.Folder))
			return err
		})
		switch {
		case published:
			s.discard(p)
			d := receipt{p.ID, device, id, s.now().Add(importLife), p.Folder, err != nil}
			q.done = append(q.done, d)
			send(w, r, http.StatusOK, d)
		case errors.Is(err, vault.ErrArchive):
			s.discard(p)
			fail(w, http.StatusGone, "expired")
		case errors.Is(err, errSession):
			s.discard(p)
			fail(w, http.StatusUnauthorized, "session")
		case errors.Is(err, context.Canceled), errors.Is(err, context.DeadlineExceeded):
			fail(w, http.StatusBadRequest, "body")
		default:
			s.problem(w, r, err)
		}
	}
}

// Check the session and reserved folders under the same lock the CLI uses
// to change them. Neither can change between this decision and the rename.
func (s *Server) authorizeImport(ctx context.Context, p *preview, folder string) func(func() error) error {
	return func(rename func() error) error {
		return s.state.update(func(f *stateFile) error {
			if f.Vault != p.vault || f.sessionAge(digest(p.device), s.now()) >= sessionLife {
				return errSession
			}
			for _, a := range f.Agents {
				for _, dir := range a.Only {
					if root, _, _ := strings.Cut(dir, "/"); strings.EqualFold(root, folder) {
						return vault.ErrName
					}
				}
			}
			if err := ctx.Err(); err != nil {
				return err
			}
			return rename()
		})
	}
}
