package server

import (
	"encoding/json"
	"errors"
	"net/http"
	"path/filepath"
	"slices"
	"time"

	"github.com/starbayhq/logbook/internal/vault"
)

// What the owner does with agents in the app, and the record of what agents
// changed. No tool reads that record, so an agent never learns from it.

// change is one thing that an agent did. It says which note, not what is in it.
type change struct {
	Agent string    `json:"agent"`
	Did   string    `json:"did"` // wrote, edited, moved, trashed or restored, for other files added, and only for folders made, removed or "trashed folder"
	Path  string    `json:"path"`
	From  string    `json:"from,omitempty"` // where it was before a move
	At    time.Time `json:"at"`
	// Before is where the trash has what was there before.
	Before string `json:"before,omitempty"`
}

const maxChanges = 100

func (s *State) changesPath() string { return filepath.Join(s.dir, "changes.json") }

// changes are the latest ones, the newest first.
func (s *State) changes() ([]change, error) {
	all := []change{}
	return all, readJSON(s.changesPath(), &all)
}

func (s *State) record(one change) error {
	s.recording.Lock()
	defer s.recording.Unlock()
	all, _ := s.changes() // a damaged record starts again
	all = slices.Insert(all, 0, one)
	return s.write(s.changesPath(), all[:min(len(all), maxChanges)])
}

// changed records what the agent has done. The note is safe by then, so if this
// fails, the agent still hears that its change worked.
func (d *desk) changed(did, path string) { d.record(change{Did: did, Path: path}) }

// saved is changed for a note that has another text now.
func (d *desk) saved(did string, note vault.Note) {
	d.record(change{Did: did, Path: note.Path, Before: note.Before})
}

func (d *desk) record(one change) {
	one.Agent, one.At = d.agent.Name, d.now()
	if err := d.state.record(one); err != nil {
		d.log.Error("a change by an agent could not be recorded")
	}
}

func (s *Server) stateFailed(w http.ResponseWriter) {
	s.log.Error("the state folder could not be read or written")
	fail(w, http.StatusInternalServerError, "server")
}

func (s *Server) agents(w http.ResponseWriter, r *http.Request, _ string) {
	agents, err := s.state.Agents()
	if err != nil {
		s.stateFailed(w)
		return
	}
	for i := range agents {
		agents[i].Hash = ""
	}
	changes, err := s.state.changes()
	if err != nil { // the owner must still be able to remove an agent
		s.log.Error("the record of what agents changed could not be read")
	}
	send(w, r, http.StatusOK, map[string]any{"agents": append([]Agent{}, agents...), "changes": changes})
}

// addAgent asks for the access key again. A stolen session ends when the owner
// makes a new key, but an agent stays, so a session is not enough to add one.
func (s *Server) addAgent(w http.ResponseWriter, r *http.Request, _ string) {
	var body struct {
		Key, Name string
		ReadOnly  *bool
		Only      json.RawMessage // null for all notes
	}
	if !s.receive(w, r, &body) {
		return
	}
	good, err := s.state.isKey(body.Key)
	if err != nil {
		s.stateFailed(w)
		return
	}
	if !good {
		s.refuse(w, "key")
		return
	}
	// What was forgotten must not come to mean that the agent may do more.
	if body.ReadOnly == nil || body.Only == nil {
		fail(w, http.StatusUnprocessableEntity, map[bool]string{true: "readOnly", false: "only"}[body.ReadOnly == nil])
		return
	}
	agent := Agent{Name: body.Name, Added: s.now().UTC().Truncate(time.Second), ReadOnly: *body.ReadOnly}
	if json.Unmarshal(body.Only, &agent.Only) != nil {
		fail(w, http.StatusBadRequest, "json")
		return
	}
	key, err := s.state.AddAgent(agent)
	if errors.Is(err, errAgent) {
		fail(w, http.StatusUnprocessableEntity, "agent")
		return
	}
	if err != nil {
		s.stateFailed(w)
		return
	}
	s.log.Info("an agent was added", "agent", body.Name)
	send(w, r, http.StatusOK, map[string]string{"key": key})
}

// removeAgent answers with those that are left.
func (s *Server) removeAgent(w http.ResponseWriter, r *http.Request, id string) {
	var body struct{ Name string }
	if !s.receive(w, r, &body) {
		return
	}
	err := s.state.RemoveAgent(body.Name)
	if err != nil && !errors.Is(err, errNoAgent) {
		s.stateFailed(w)
		return
	}
	if err == nil {
		s.log.Info("an agent was removed", "agent", body.Name)
	}
	s.agents(w, r, id)
}
