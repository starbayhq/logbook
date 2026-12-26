package server

import (
	"crypto/rand"
	"crypto/sha256"
	"crypto/subtle"
	"encoding/hex"
	"encoding/json"
	"errors"
	"fmt"
	"io/fs"
	"os"
	"path/filepath"
	"slices"
	"strings"
	"sync"
	"syscall"
	"time"
	"unicode"

	"github.com/starbayhq/logbook/internal/vault"
)

// sessionLife is how long a device stays signed in without being used. It is
// also the longest a browser keeps a cookie.
const (
	sessionLife  = 400 * 24 * time.Hour
	sessionRenew = 7 * 24 * time.Hour
)

// State is the little that Logbook keeps outside the notes: an ID for the
// vault, the hash of the access key and of each session, and the public half of each
// passkey. Beside that is the record of what agents changed. Losing it loses no notes.
// Sign in again with a new key, and add the agents and passkeys again.
type State struct {
	dir       string
	recording sync.Mutex
	updating  sync.Mutex // before the lock of the file, where everybody who waits takes a thread of the system
}

type stateFile struct {
	Vault    string    `json:"vault"`
	Key      string    `json:"key,omitempty"`
	Sessions []session `json:"sessions"`
	Agents   []Agent   `json:"agents,omitempty"`
	Passkeys []Passkey `json:"passkeys,omitempty"`
	Leaving  []leaving `json:"leaving,omitempty"`
}

// leaving is a folder on its way to another path, with limits of agents on it or in it.
// This is written down before it goes. Until somebody has looked where it is, nobody knows
// what the limits mean, and those agents have to wait. So a crash or a full disk in between
// never gives them another folder that gets the old name.
type leaving struct {
	From   string   `json:"from"`
	To     string   `json:"to"`
	Number uint64   `json:"number"` // of the folder, see vault.Went
	Agents []string `json:"agents"` // by name. One that is added later means the folder that has the name then.
}

// holds says if this limit of the agent is about that folder, or about one in it.
func (l leaving) holds(a Agent, dir string) bool {
	return within(dir, l.From) && slices.Contains(l.Agents, a.Name)
}

// takes says if this limit is about a folder that is no more, as an empty one is just removed,
// and that folder comes to its name. It was not given to the agent.
func (l leaving) takes(a Agent, dir string) bool {
	return within(dir, l.To) && slices.Contains(l.Agents, a.Name)
}

// noMore is what such a limit becomes: a folder in the trash with a time that none there has.
func (l leaving) noMore(dir string) string {
	return vault.Binned(l.To, time.Time{}) + dir[len(l.To):]
}

type session struct {
	Hash string    `json:"hash"`
	Used time.Time `json:"used"`
}

// Agent is a program that may use the notes, with a key of its own.
type Agent struct {
	Name     string    `json:"name"`
	Hash     string    `json:"hash,omitempty"`
	Added    time.Time `json:"added"`
	Used     time.Time `json:"used,omitzero"` // to the hour
	ReadOnly bool      `json:"readOnly,omitempty"`
	Only     []string  `json:"only,omitempty"` // the folders it may use, or all if empty
}

func OpenState(dir string) (*State, error) {
	if err := os.MkdirAll(dir, 0o700); err != nil {
		return nil, err
	}
	s := &State{dir: dir}
	return s, s.update(func(f *stateFile) error {
		if f.Vault == "" {
			f.Vault = rand.Text()
		}
		return nil
	})
}

func (s *State) path() string { return filepath.Join(s.dir, "state.json") }

func (s *State) load() (f stateFile, err error) {
	err = readJSON(s.path(), &f)
	return f, err
}

func readJSON(path string, into any) error {
	data, err := os.ReadFile(path)
	if errors.Is(err, fs.ErrNotExist) {
		return nil
	}
	if err != nil {
		return err
	}
	if err := json.Unmarshal(data, into); err != nil {
		return fmt.Errorf("%s is damaged: %w", path, err)
	}
	return nil
}

// write replaces a file in one step.
func (s *State) write(path string, value any) error {
	data, err := json.MarshalIndent(value, "", "  ")
	if err != nil {
		return err
	}
	temp, err := os.CreateTemp(s.dir, "state-*.tmp") // mode 0600
	if err != nil {
		return err
	}
	defer os.Remove(temp.Name())
	_, err = temp.Write(append(data, '\n'))
	if err = errors.Join(err, s.own(temp), temp.Sync(), temp.Close()); err != nil {
		return err
	}
	if err := os.Rename(temp.Name(), path); err != nil {
		return err
	}
	dir, err := os.Open(s.dir) // a crash must not bring the old file back
	if err != nil {
		return err
	}
	defer dir.Close()
	return dir.Sync()
}

// update changes the file under a lock, because `logbook key` can run while
// the server does. A request gets here only after it has shown that it may, so that
// strangers cannot hold up everybody else.
func (s *State) update(change func(*stateFile) error) error {
	s.updating.Lock()
	defer s.updating.Unlock()
	// No link is followed, because root gives the file away below.
	lock, err := os.OpenFile(filepath.Join(s.dir, "lock"), os.O_RDWR|os.O_CREATE|syscall.O_NOFOLLOW, 0o600)
	if err != nil {
		return err
	}
	defer lock.Close()
	if err := s.own(lock); err != nil {
		return err
	}
	if err := syscall.Flock(int(lock.Fd()), syscall.LOCK_EX); err != nil {
		return err
	}
	f, err := s.load()
	if err != nil {
		return err
	}
	before, _ := json.Marshal(f)
	if err := change(&f); err != nil {
		return err
	}
	if after, _ := json.Marshal(f); string(after) == string(before) {
		return nil
	}
	return s.write(s.path(), f)
}

// own gives a file to the owner of the folder. Otherwise a key made with sudo
// would leave a file that the server cannot read.
func (s *State) own(file *os.File) error {
	if os.Geteuid() != 0 {
		return nil
	}
	info, err := os.Stat(s.dir)
	if err != nil {
		return err
	}
	owner := info.Sys().(*syscall.Stat_t)
	return file.Chown(int(owner.Uid), int(owner.Gid))
}

func digest(secret string) string {
	sum := sha256.Sum256([]byte(secret))
	return hex.EncodeToString(sum[:])
}

// The key has no letters that look like digits, so it can be read out loud.
const keyLetters = "0123456789abcdefghjkmnpqrstvwxyz"

// NewKey replaces the access key, signs every device out and removes every passkey.
// It is what the owner does when somebody else may have got in.
func (s *State) NewKey() (string, error) {
	random := make([]byte, 20)
	rand.Read(random)
	var b strings.Builder
	for i, r := range random {
		if i > 0 && i%5 == 0 {
			b.WriteByte('-')
		}
		b.WriteByte(keyLetters[r%32])
	}
	key := b.String()
	return key, s.update(func(f *stateFile) error {
		f.Key, f.Sessions, f.Passkeys = digest(plainKey(key)), nil, nil
		return nil
	})
}

func (s *State) HasKey() (bool, error) {
	f, err := s.load()
	return f.Key != "", err
}

// plainKey forgives how a key was typed.
func plainKey(key string) string {
	return strings.Map(func(r rune) rune {
		switch {
		case r == 'o':
			return '0'
		case r == 'i' || r == 'l':
			return '1'
		case strings.ContainsRune(keyLetters, r):
			return r
		}
		return -1
	}, strings.ToLower(key))
}

func (f *stateFile) isKey(key string) bool {
	return f.Key != "" && subtle.ConstantTimeCompare([]byte(f.Key), []byte(digest(plainKey(key)))) == 1
}

func (s *State) isKey(key string) (bool, error) {
	f, err := s.load()
	return f.isKey(key), err
}

// signIn returns the secret of a new session if key is right, and "" if it is not.
func (s *State) signIn(key string, now time.Time) (secret string, err error) {
	if good, err := s.isKey(key); err != nil || !good {
		return "", err
	}
	err = s.update(func(f *stateFile) error {
		if !f.isKey(key) {
			return nil
		}
		secret = f.begin(now)
		return nil
	})
	return secret, err
}

// begin adds a session and returns its secret.
func (f *stateFile) begin(now time.Time) string {
	secret := rand.Text() + rand.Text()
	kept := []session{{digest(pass(secret)), now}}
	for _, old := range f.Sessions {
		if now.Sub(old.Used) < sessionLife {
			kept = append(kept, old)
		}
	}
	f.Sessions = kept
	return secret
}

// check returns the vault's ID if the session is good, and "" if it is not.
func (s *State) check(pass string, now time.Time) (vault string, err error) {
	f, err := s.load()
	if err != nil {
		return "", err
	}
	hash := digest(pass)
	for _, one := range f.Sessions {
		if subtle.ConstantTimeCompare([]byte(one.Hash), []byte(hash)) != 1 {
			continue
		}
		age := now.Sub(one.Used)
		if age >= sessionLife {
			return "", nil
		}
		if age < sessionRenew {
			return f.Vault, nil
		}
		s.update(func(f *stateFile) error { // a full disk must not keep the owner out
			for i := range f.Sessions {
				if f.Sessions[i].Hash == hash {
					f.Sessions[i].Used = now
				}
			}
			return nil
		})
		return f.Vault, nil
	}
	return "", nil
}

func (s *State) signOut(pass string) error {
	hash := digest(pass)
	f, err := s.load()
	if err != nil || !slices.ContainsFunc(f.Sessions, func(one session) bool { return one.Hash == hash }) {
		return err
	}
	return s.update(func(f *stateFile) error {
		kept := []session{}
		for _, one := range f.Sessions {
			if one.Hash != hash {
				kept = append(kept, one)
			}
		}
		f.Sessions = kept
		return nil
	})
}

func (s *State) Agents() ([]Agent, error) {
	f, err := s.load()
	return f.Agents, err
}

var (
	errAgent   = errors.New("an agent needs a name of up to 64 letters that does not start with -, and at least one folder if it is limited")
	errNoAgent = errors.New("there is no agent")
)

// AddAgent returns the agent's key. Adding a name again replaces it.
func (s *State) AddAgent(a Agent) (string, error) {
	strange := func(r rune) bool { return !unicode.IsPrint(r) }
	if a.Name == "" || len([]rune(a.Name)) > 64 || a.Name[0] == '-' || strings.ContainsFunc(a.Name, strange) ||
		a.Only != nil && (len(a.Only) == 0 || slices.Contains(a.Only, "")) { // no folders must not come to mean all of them
		return "", errAgent
	}
	key := "logbook_" + rand.Text()
	a.Hash = digest(key)
	return key, s.update(func(f *stateFile) error {
		f.remove(a.Name)
		f.Agents = append(f.Agents, a)
		return nil
	})
}

func (s *State) RemoveAgent(name string) error {
	return s.update(func(f *stateFile) error {
		if !f.remove(name) {
			return fmt.Errorf("%w %q", errNoAgent, name)
		}
		return nil
	})
}

// remove also forgets what the folders on their way have to do with this agent.
func (f *stateFile) remove(name string) bool {
	before := len(f.Agents)
	f.Agents = slices.DeleteFunc(f.Agents, func(a Agent) bool { return a.Name == name })
	for i := range f.Leaving {
		f.Leaving[i].Agents = slices.DeleteFunc(f.Leaving[i].Agents, func(one string) bool { return one == name })
	}
	f.Leaving = slices.DeleteFunc(f.Leaving, func(l leaving) bool { return len(l.Agents) == 0 })
	return len(f.Agents) < before
}

// leave writes down that a folder is about to go, if agents have a limit there. If a name
// turns out to be taken, this comes again with the next one. The folder is still at from
// then, so what was written before does not count.
func (s *State) leave(from, to string, number uint64) (limited bool, err error) {
	err = s.update(func(f *stateFile) error {
		f.Leaving = slices.DeleteFunc(f.Leaving, func(l leaving) bool { return l.From == from && l.Number == number })
		one := leaving{From: from, To: to, Number: number}
		for _, a := range f.Agents {
			if slices.ContainsFunc(a.Only, func(dir string) bool { return within(dir, from) || within(dir, to) }) {
				one.Agents = append(one.Agents, a.Name)
			}
		}
		if limited = one.Agents != nil; limited {
			f.Leaving = append(f.Leaving, one)
		}
		return nil
	})
	return limited, err
}

// settle lets the limits of agents go along with the folders that went. Another folder may
// get the old name now, and that is not theirs. If nobody knows whether one went, its
// agents go on waiting, and what has the old name now is not theirs, wherever it goes.
func (s *State) settle(went func(from, to string, number uint64) (yes, sure bool)) error {
	return s.update(func(f *stateFile) error {
		var open []leaving
		for _, l := range f.Leaving {
			yes, sure := went(l.From, l.To, l.Number)
			if !sure {
				open = append(open, l)
				continue
			}
			for _, a := range f.Agents {
				for i, dir := range a.Only {
					switch {
					case !yes || slices.ContainsFunc(open, func(old leaving) bool { return old.holds(a, dir) }):
					case l.holds(a, dir):
						a.Only[i] = l.To + dir[len(l.From):]
					case l.takes(a, dir):
						a.Only[i] = l.noMore(dir)
					}
				}
			}
		}
		f.Leaving = open
		return nil
	})
}

// agent returns nil if key belongs to no agent.
func (s *State) agent(key string, now time.Time) (*Agent, error) {
	return s.agentWith(digest(key), now)
}

// errLeaving is for an agent while a folder of its own is on its way.
var errLeaving = errors.New("nobody knows yet where a folder of this agent is")

// agentWith is agent for the hash of a key.
func (s *State) agentWith(hash string, now time.Time) (*Agent, error) {
	f, err := s.load()
	if err != nil {
		return nil, err
	}
	for _, one := range f.Agents {
		if subtle.ConstantTimeCompare([]byte(one.Hash), []byte(hash)) != 1 {
			continue
		}
		if slices.ContainsFunc(f.Leaving, func(l leaving) bool { return slices.Contains(l.Agents, one.Name) }) {
			return nil, errLeaving
		}
		if now.Sub(one.Used) >= time.Hour {
			s.update(func(f *stateFile) error { // a full disk must not keep the agent out
				for i := range f.Agents {
					if f.Agents[i].Hash == hash {
						f.Agents[i].Used = now.UTC().Truncate(time.Second)
					}
				}
				return nil
			})
		}
		return &one, nil
	}
	return nil, nil
}
