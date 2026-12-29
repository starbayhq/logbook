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
	pending *preview
	done    []receipt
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
func (s *Server) Close() { s.forgetImports("") }

func (s *Server) forgetImports(device string) {
	q := &s.imports
	q.Lock()
	defer q.Unlock()
	if p := q.pending; p != nil && (device == "" || p.device == device) {
		s.discard(p)
	}
	q.done = slices.DeleteFunc(q.done, func(d receipt) bool { return device == "" || d.device == device })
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

func (s *Server) previewImport(w http.ResponseWriter, r *http.Request, id string) {
	if r.ContentLength > maxFile {
		fail(w, http.StatusRequestEntityTooLarge, "large")
		return
	}
	q := &s.imports
	device := pass(secret(r))
	q.Lock()
	if old := q.pending; old != nil && (old.Import == nil || old.device != device) {
		q.Unlock()
		fail(w, http.StatusConflict, "busy")
		return
	}
	s.discard(q.pending)
	body := upload(w, r, maxFile)
	ctx, cancel := context.WithCancel(r.Context())
	defer cancel()
	p := &preview{ID: rand.Text(), device: device, vault: id, stop: cancel}
	q.pending = p
	q.Unlock()

	// A blocked body read would otherwise hold up sign-out or server shutdown.
	interrupted := make(chan struct{})
	interrupt := context.AfterFunc(ctx, func() {
		body.wire.SetReadDeadline(time.Now())
		close(interrupted)
	})
	plan, err := s.vault.PrepareImport(ctx, body)
	if !interrupt() {
		<-interrupted // the response writer belongs to this handler
	}
	q.Lock()
	defer q.Unlock()
	p.Import = plan
	if q.pending != p || ctx.Err() != nil {
		s.discard(p)
		fail(w, http.StatusUnauthorized, "session")
		return
	}
	if err != nil {
		s.discard(p)
		if _, large := errors.AsType[*http.MaxBytesError](err); large || errors.Is(err, vault.ErrImportLarge) {
			fail(w, http.StatusRequestEntityTooLarge, "large")
		} else if errors.Is(err, vault.ErrImportState) {
			fail(w, http.StatusBadRequest, "backup")
		} else if body.broken || errors.Is(err, vault.ErrArchive) {
			fail(w, http.StatusBadRequest, "archive")
		} else {
			s.problem(w, r, err)
		}
		return
	}
	if active := s.session(w, device); active != id {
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
