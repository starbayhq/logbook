package server

import (
	"crypto/rand"
	"errors"
	"fmt"
	"io"
	"net/http"
	"path"
	"slices"
	"strings"
	"time"

	"github.com/starbayhq/logbook/internal/vault"
)

// A model cannot type a file, and some clients cannot give one to it. So a file can go
// between the notes and the agent's computer with a command that the agent runs there.
// The command has a secret for this one file, which works once and not for long. The
// agent's own key is not in it, because the model does not know that one. Only add and
// download answer with a command, and with nothing else, because a note could have a false one.

const (
	handoverTime = 10 * time.Minute // to begin
	maxHandovers = 20               // for one agent at a time
	maxCarried   = 4                // of those, on their way
)

// handover is one file that may come or go.
type handover struct {
	agent string // the hash of its key, which ends with the agent, also if a new one gets the name
	in    string // for one that comes: the folder that has the folder for files, or "" for the top
	path  string
	size  int64 // the most that may come
	end   time.Time
	begun bool // it is on its way
}

// hand returns what curl needs for one file: the secret, in a header, and the address.
// The method is a part of what is kept, so a secret for reading never adds anything.
func (d *desk) hand(method string, one handover) (string, error) {
	d.mu.Lock()
	defer d.mu.Unlock()
	open := 0
	for key, old := range d.handovers {
		if !old.begun && !d.now().Before(old.end) {
			delete(d.handovers, key)
		} else if old.agent == d.agent.Hash {
			open++
		}
	}
	if open >= maxHandovers {
		return "", advice(fmt.Sprintf("You have %d commands for files that did not end. Run those first, or wait 10 minutes.", open))
	}
	secret := rand.Text()
	one.agent, one.end = d.agent.Hash, d.now().Add(handoverTime)
	d.handovers[digest(method+" "+secret)] = one
	return "-H 'Authorization: Bearer " + secret + "' '" + d.address + "/mcp/file'", nil
}

// holder is the agent of a handover, or nil if it was removed or the file is not in its folders now.
func (s *Server) holder(one handover) *desk {
	agent, err := s.agent(one.agent)
	return s.holding(one, agent, err)
}

func (s *Server) holding(one handover, agent *Agent, err error) *desk {
	if err != nil && !errors.Is(err, errLeaving) {
		s.log.Error("the state folder could not be read or written")
	}
	if agent == nil {
		return nil
	}
	d := &desk{Server: s, agent: *agent}
	if !d.may(one.path) {
		return nil
	}
	return d
}

const usedUp = advice("This command does not work. Each one works once, within 10 minutes. Ask Logbook for a new one.")

// claim uses up the secret of a request and returns what to call at the end, or answers
// and returns nil.
func (s *Server) claim(w http.ResponseWriter, r *http.Request) (d *desk, one handover, end func()) {
	key := digest(r.Method + " " + secret(r))
	s.mu.Lock()
	one = s.handovers[key]
	good, carried := !one.begun && s.now().Before(one.end), 0
	for _, other := range s.handovers {
		if other.begun && other.agent == one.agent {
			carried++
		}
	}
	if good && carried < maxCarried {
		one.begun = true
		s.handovers[key] = one
	}
	s.mu.Unlock()
	if good && !one.begun {
		http.Error(w, fmt.Sprintf("%d files are on their way already. Run this again when one of them is there.", carried), http.StatusTooManyRequests)
		return nil, one, nil
	}
	if good {
		end = func() {
			s.mu.Lock()
			delete(s.handovers, key)
			s.mu.Unlock()
		}
		if d = s.holder(one); d != nil {
			return d, one, end
		}
		end()
	}
	http.Error(w, string(usedUp), http.StatusForbidden)
	return nil, one, nil
}

// watched is a file that ends early if the agent may not have it any more.
type watched struct {
	io.ReadSeeker
	still func() bool
	left  int // until it asks again
}

func (f *watched) Read(p []byte) (int, error) {
	if f.left <= 0 {
		if !f.still() {
			return 0, usedUp
		}
		f.left = 1 << 20
	}
	n, err := f.ReadSeeker.Read(p)
	f.left -= n
	return n, err
}

// give sends a file to the agent's computer.
func (s *Server) give(w http.ResponseWriter, r *http.Request) {
	d, one, end := s.claim(w, r)
	if d == nil {
		return
	}
	defer end()
	file, info, err := s.vault.Open(one.path)
	if err != nil {
		http.Error(w, "This file is not there any more.", http.StatusNotFound)
		return
	}
	defer file.Close()
	s.log.Info("an agent gets a file", "agent", d.agent.Name)
	w.Header().Set("Content-Type", "application/octet-stream")
	http.NewResponseController(w).SetWriteDeadline(time.Now().Add(fileTime))
	http.ServeContent(w, r, "", info.ModTime(), &watched{ReadSeeker: file, still: func() bool { return s.holder(one) != nil }})
}

// take adds a file from there, and answers with what goes into a note.
func (s *Server) take(w http.ResponseWriter, r *http.Request) {
	d, one, end := s.claim(w, r)
	if d == nil {
		return
	}
	defer end()
	back, err := d.charge(one.path, one.size)
	if err != nil {
		http.Error(w, s.explain(err), http.StatusInsufficientStorage)
		return
	}
	added, err := s.store(w, r, one.in, one.path, one.size, func(p string) error {
		one.path = p
		// The vault is held until this ends, so this never waits for a folder on its way.
		agent, err := s.state.agentWith(one.agent, s.now())
		if s.holding(one, agent, err) == nil { // it was removed while the file came in
			return usedUp
		}
		return nil
	})
	if err != nil {
		back(err)
	}
	s.log.Info("an agent adds a file", "agent", d.agent.Name, "worked", err == nil)
	switch {
	case errors.Is(err, errLarge):
		http.Error(w, fmt.Sprintf("Nothing was added. The file has more than %d bytes. Use add again with its size.", one.size), http.StatusRequestEntityTooLarge)
	case errors.Is(err, errBroken):
		http.Error(w, "Nothing was added. The file did not come through. Use add again.", http.StatusBadRequest)
	case err != nil:
		http.Error(w, "Nothing was added. "+s.explain(err), http.StatusUnprocessableEntity)
	default:
		d.changed("added", added.Path)
		fmt.Fprintf(w, "Added %s. Put this in a note, on a line of its own to show a picture or a PDF there:\n[[%s]]\n", added.Path, path.Base(added.Path))
	}
}

// add lets a file come. An agent that is limited to some folders does not get at the folder
// for files that all notes share: it could not see there what it added, and a name that is
// taken would tell of others. Its files go to such a folder in the first of its own. Notes
// find a file by its name, wherever it is.
func (d *desk) add(in struct {
	Name string
	Size int64
}) (string, error) {
	end := path.Ext(in.Name)
	name := strings.TrimSuffix(in.Name, end) + "-" + strings.ToLower(rand.Text()[:4]) + end
	if strings.TrimSpace(in.Name) != in.Name || strings.ContainsAny(in.Name, "[]|#^:*?\"<>%`") || !vault.IsFileName(in.Name) || !vault.IsFileName(name) {
		return "", advice("Give a plain name such as Pier.png, without a folder and without signs that break a link. For a note, use write.")
	}
	if in.Size < 1 || in.Size > maxFile {
		return "", advice("Give the size of the file in bytes. It can have up to 50 MB.")
	}
	one := handover{path: vault.AssetsIn("") + "/" + name, size: in.Size}
	if !d.may(one.path) {
		at := slices.IndexFunc(d.agent.Only, func(dir string) bool { return d.vault.Origin(dir+"/") == dir+"/" })
		if at < 0 {
			return "", advice("Your folders are in the trash. Tell the owner.")
		}
		one.in = d.agent.Only[at]
		one.path = vault.AssetsIn(one.in) + "/" + name
	}
	back, err := d.charge(one.path, one.size) // it counts when it comes, but the agent hears it now
	if err != nil {
		return "", err
	}
	back(nil)
	command, err := d.hand(http.MethodPut, one)
	if err != nil {
		return "", err
	}
	return "Run this on the computer that has the file, with the file's path for FILE. It works once, within 10 minutes. The answer has the Markdown for the note.\n" +
		"curl --fail-with-body -sSg -T 'FILE' " + command, nil
}

// download lets a file go, one that read shows or would show if it could.
func (d *desk) download(in struct{ Name string }) (string, error) {
	p, _, err := d.picture(in.Name)
	if err != nil {
		return "", err
	}
	command, err := d.hand(http.MethodGet, handover{path: p})
	if err != nil {
		return "", err
	}
	return "Run this on your computer, with a path for FILE. It works once, within 10 minutes.\ncurl -fsS -o 'FILE' " + command, nil
}
