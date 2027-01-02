// Package server is Logbook's HTTP side: the app's own files, sign-in, and a
// small JSON API over the vault. It never logs a path, a note or a key.
package server

import (
	"archive/zip"
	"bytes"
	"cmp"
	"compress/gzip"
	"crypto/rand"
	"encoding/json"
	"errors"
	"io"
	"io/fs"
	"log/slog"
	"mime"
	"net/http"
	"os"
	"path"
	"runtime/debug"
	"slices"
	"strconv"
	"strings"
	"sync"
	"sync/atomic"
	"syscall"
	"time"
	_ "time/tzdata" // a phone can say Asia/Calcutta, and few servers know all names

	"github.com/starbayhq/logbook/internal/vault"
)

// Release is the last release. About shows it, with the commit beside it.
const Release = "v0.4.0"

// Version is the tag or development version Go records in the program.
// The commit is available even when the version is a tag.
var Version, commit = buildVersion()

func buildVersion() (string, string) {
	info, ok := debug.ReadBuildInfo()
	if !ok {
		return "(devel)", ""
	}
	for _, setting := range info.Settings {
		if setting.Key == "vcs.revision" {
			return info.Main.Version, setting.Value
		}
	}
	return info.Main.Version, ""
}

const (
	// maxBody leaves room for a note of the largest size, escaped as JSON.
	maxBody = 2*vault.MaxNote + 64<<10
	// maxKey is for what anybody can send, without a session.
	maxKey = 4 << 10
	// maxFile is the largest picture or other file that can be added.
	maxFile = 50 << 20
	// A slow phone has this long to send one, but only while it keeps sending.
	fileTime, filePause = 30 * time.Minute, time.Minute
	// Everything the app needs is on this server, and it loads nothing else.
	// An installed app keeps this until something in web/ changes too.
	policy = "default-src 'none'; script-src 'self'; style-src 'self'; font-src 'self'; img-src 'self' blob:; " +
		"connect-src 'self'; frame-src 'self'; manifest-src 'self'; worker-src 'self'; base-uri 'none'; form-action 'none'; frame-ancestors 'none'"
	// A picture opened by itself runs nothing. A drawing may bring its own styles, letters and pictures.
	picturePolicy = "default-src 'none'; style-src 'unsafe-inline'; img-src data:; font-src data:; sandbox"
	// The browser's own viewer does not start in a sandbox. Chrome's needs nothing more, others may
	// need the plugin or the styles. Only the app may show it in a note.
	pdfPolicy = "default-src 'none'; object-src 'self'; style-src 'unsafe-inline'; base-uri 'none'; form-action 'none'; frame-ancestors 'self'"
)

type Server struct {
	http.Handler
	vault *vault.Vault
	state *State
	log   *slog.Logger
	now   func() time.Time

	mu      sync.Mutex
	guesses []time.Time
	tickets map[string]ticket
	used    map[string]int64 // challenges, until they end anyway
	seal    string           // makes them, until the server stops

	handovers map[string]handover  // by the hash of their secret
	spent     map[string]spent     // by the hash of the agent's key, until the server stops
	free      func() float64       // bytes on the disk
	turns     map[string]chan bool // by the hash of the agent's key, one for each call at work

	saving   sync.Mutex
	nextSave map[string]saveTurn // one turn per signed-in device
	moves    sync.Mutex          // held while a folder moves, until the limits of agents have followed
	links    sync.Mutex          // held while an agent moves something, until the links have followed
	waiting  waiting
	imports  imports
	zone     atomic.Pointer[time.Location] // where the owner is, as their device last said
}

// ticket is for one export by a session, until it ends.
type ticket struct {
	pass string
	end  time.Time
}

// New serves the app in web and the notes in v.
func New(v *vault.Vault, state *State, web fs.FS, log *slog.Logger) (*Server, error) {
	s := newServer(v, state, log)
	handler, err := s.handler(web)
	s.Handler = handler
	return s, err
}

func newServer(v *vault.Vault, state *State, log *slog.Logger) *Server {
	v.Leaving = state.leave
	if err := state.settle(v.Went); err != nil { // the last server may have stopped in the middle of a move
		log.Error("the state folder could not be read or written")
	}
	return &Server{vault: v, state: state, log: log, now: time.Now, tickets: map[string]ticket{}, used: map[string]int64{}, seal: rand.Text(), handovers: map[string]handover{},
		spent: map[string]spent{}, free: v.Free, turns: map[string]chan bool{}, nextSave: map[string]saveTurn{}}
}

func (s *Server) handler(web fs.FS) (http.Handler, error) {
	app, err := newAssets(web)
	if err != nil {
		return nil, err
	}
	mux := http.NewServeMux()
	mux.HandleFunc("GET /healthz", func(w http.ResponseWriter, r *http.Request) { io.WriteString(w, "ok\n") })
	mux.HandleFunc("POST /api/session", s.signIn)
	mux.HandleFunc("DELETE /api/session", s.signOut)
	mux.HandleFunc("GET /api/session/passkey", s.askPasskey)
	mux.HandleFunc("POST /api/session/passkey", s.signInPasskey)
	mux.HandleFunc("GET /api/notes", s.owner(s.list))
	mux.HandleFunc("GET /api/wait", s.owner(s.wait))
	mux.HandleFunc("POST /api/read", post(s, s.read))
	mux.HandleFunc("POST /api/save", s.owner(s.save))
	mux.HandleFunc("POST /api/history", post(s, s.history))
	mux.HandleFunc("POST /api/history/forget", post(s, s.forget))
	mux.HandleFunc("POST /api/trash", post(s, s.trash))
	mux.HandleFunc("POST /api/move", post(s, s.move))
	mux.HandleFunc("POST /api/folder", s.folder(s.vault.MakeFolder))
	mux.HandleFunc("POST /api/folder/remove", s.folder(s.vault.RemoveFolder))
	mux.HandleFunc("POST /api/folder/trash", post(s, s.trashFolder))
	mux.HandleFunc("POST /api/folder/restore", post(s, s.restoreFolder))
	mux.HandleFunc("POST /api/file", s.owner(s.addFile))
	mux.HandleFunc("GET /api/files", s.owner(s.files))
	mux.HandleFunc("GET /api/trashed", s.owner(s.trashed))
	mux.HandleFunc("POST /api/restore", post(s, s.restore))
	mux.HandleFunc("GET /api/agents", s.owner(s.agents))
	mux.HandleFunc("POST /api/agents", s.owner(s.addAgent))
	mux.HandleFunc("POST /api/agents/remove", s.owner(s.removeAgent))
	mux.HandleFunc("GET /api/passkeys", s.owner(s.passkeys))
	mux.HandleFunc("POST /api/passkeys", s.owner(s.addPasskey))
	mux.HandleFunc("POST /api/passkeys/allow", s.owner(s.allowPasskey))
	mux.HandleFunc("POST /api/passkeys/remove", s.owner(s.removePasskey))
	mux.HandleFunc("GET /api/file/{place}", s.viewer(s.file))
	mux.HandleFunc("POST /api/import/preview", s.owner(s.previewImport))
	mux.HandleFunc("POST /api/import", s.owner(s.finishImport))
	mux.HandleFunc("POST /api/export", s.owner(s.ticket))
	mux.HandleFunc("GET /api/export/{ticket}", s.export)
	mux.HandleFunc("POST /mcp", s.mcp)
	mux.HandleFunc("GET /mcp/file", s.give)
	mux.HandleFunc("PUT /mcp/file", s.take)
	mux.HandleFunc("GET /mcp", func(w http.ResponseWriter, r *http.Request) { fail(w, http.StatusMethodNotAllowed, "method") })
	// The app's service worker takes what another site or app shares. Where it is not
	// there yet, the app opens without it.
	mux.HandleFunc("POST /share", func(w http.ResponseWriter, r *http.Request) { http.Redirect(w, r, "/share", http.StatusSeeOther) })
	mux.HandleFunc("GET /api/", func(w http.ResponseWriter, r *http.Request) { fail(w, http.StatusNotFound, "unknown") })
	mux.HandleFunc("GET /desktop/extension.zip", app.extension)
	mux.Handle("GET /", app)
	// No other site may even try, nor another port of this host name.
	guard := http.NewCrossOriginProtection()
	guard.AddInsecureBypassPattern("POST /share") // it does nothing
	guarded := guard.Handler(mux)
	return http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		h := w.Header()
		h.Set("Content-Security-Policy", policy)
		h.Set("X-Content-Type-Options", "nosniff")
		h.Set("Referrer-Policy", "no-referrer")
		h.Set("Cross-Origin-Opener-Policy", "same-origin")
		h.Set("Cross-Origin-Resource-Policy", "same-origin")
		if strings.HasPrefix(r.URL.Path, "/api/") || r.URL.Path == "/mcp" || r.URL.Path == "/mcp/file" {
			h.Set("Cache-Control", "no-store")
			limit := int64(maxBody)
			switch r.URL.Path {
			case "/api/file", "/mcp/file", "/api/import/preview":
				limit = maxFile
			case "/api/session", "/api/session/passkey":
				limit = maxKey
			}
			r.Body = http.MaxBytesReader(w, r.Body, limit)
		}
		guarded.ServeHTTP(w, r)
	}), nil
}

func fail(w http.ResponseWriter, status int, reason string) {
	w.Header().Set("Content-Type", "application/json")
	w.WriteHeader(status)
	json.NewEncoder(w).Encode(map[string]string{"error": reason})
}

// During a sync, reuse the compressor for one batch of notes after another.
var compressors = sync.Pool{New: func() any {
	z, _ := gzip.NewWriterLevel(io.Discard, gzip.BestSpeed)
	return z
}}

// send writes JSON, compressed if it is long enough to matter on a phone.
func send(w http.ResponseWriter, r *http.Request, status int, value any) {
	data, err := json.Marshal(value)
	if err != nil {
		fail(w, http.StatusInternalServerError, "server")
		return
	}
	w.Header().Set("Content-Type", "application/json")
	w.Header().Add("Vary", "Accept-Encoding")
	if len(data) < 1024 || compression(r, false) == "" {
		w.WriteHeader(status)
		w.Write(data)
		return
	}
	w.Header().Set("Content-Encoding", "gzip")
	w.WriteHeader(status)
	z := compressors.Get().(*gzip.Writer)
	z.Reset(w)
	z.Write(data)
	z.Close()
	z.Reset(io.Discard) // release the response
	compressors.Put(z)
}

func receive(w http.ResponseWriter, r *http.Request, into any) bool {
	kind, _, _ := mime.ParseMediaType(r.Header.Get("Content-Type"))
	if kind != "application/json" {
		fail(w, http.StatusUnsupportedMediaType, "json")
		return false
	}
	body, err := io.ReadAll(r.Body) // limited by handler, including the end of the request
	if _, ok := errors.AsType[*http.MaxBytesError](err); ok {
		fail(w, http.StatusRequestEntityTooLarge, "text")
		return false
	}
	if err != nil || json.Unmarshal(body, into) != nil {
		fail(w, http.StatusBadRequest, "json")
		return false
	}
	return true
}

// problem turns an error from the vault into an answer the app understands.
func (s *Server) problem(w http.ResponseWriter, r *http.Request, err error) {
	var conflict *vault.Conflict
	switch {
	case errors.Is(err, vault.ErrInventory):
		// An older window would describe "conflict" as a file already moved.
		fail(w, http.StatusConflict, "inventory")
	case errors.As(err, &conflict):
		if conflict.Current != nil {
			s.sign(conflict.Current)
		}
		send(w, r, http.StatusConflict, map[string]any{"error": "conflict", "current": conflict.Current})
	case errors.Is(err, vault.ErrName):
		fail(w, http.StatusConflict, "name")
	case errors.Is(err, vault.ErrPath):
		fail(w, http.StatusUnprocessableEntity, "path")
	case errors.Is(err, vault.ErrFolder):
		fail(w, http.StatusUnprocessableEntity, "folder")
	case errors.Is(err, vault.ErrFull):
		fail(w, http.StatusConflict, "inside")
	case errors.Is(err, vault.ErrText):
		fail(w, http.StatusUnprocessableEntity, "text")
	case errors.Is(err, syscall.ENOSPC) || errors.Is(err, syscall.EDQUOT):
		s.log.Error("the disk is full")
		fail(w, http.StatusInsufficientStorage, "full")
	default:
		// The system's reason, without the path it was about.
		system, _ := errors.AsType[syscall.Errno](err)
		s.log.Error("a note could not be read or written", "reason", system.Error())
		fail(w, http.StatusInternalServerError, "server")
	}
}

func secure(r *http.Request) bool {
	return r.TLS != nil || r.Header.Get("X-Forwarded-Proto") == "https"
}

// A signed-in device has a secret, which the app keeps in the browser's storage
// and sends by itself. It is not a cookie, because browsers send those to every
// port of a host name. Any other app there could read the notes with it.
func secret(r *http.Request) string {
	key, _ := strings.CutPrefix(r.Header.Get("Authorization"), "Bearer ")
	return key
}

// The browser itself asks for pictures and other files, and it can only send a
// cookie. This one only reads a file, or a note, by its name. It does not tell the
// secret, and goes to a path that no other app knows.
const cookieName = "logbook_files"

func pass(secret string) string  { return digest(secret) }
func place(secret string) string { return "/api/file/" + digest("files " + secret)[:32] }

func (s *Server) setCookies(w http.ResponseWriter, r *http.Request, secret string, life time.Duration) {
	device := pass(secret)
	http.SetCookie(w, &http.Cookie{
		Name: cookieName, Value: device, Path: place(secret), MaxAge: int(life.Seconds()),
		HttpOnly: true, SameSite: http.SameSiteStrictMode, Secure: secure(r),
	})
	var next string
	if life > 0 {
		s.saving.Lock()
		next = s.saveTurn(device).next
		s.saving.Unlock()
	}
	setSaveTurn(w, r, next)
}

// owner lets a request through if it has the secret of a good session.
func (s *Server) owner(next func(http.ResponseWriter, *http.Request, string)) http.HandlerFunc {
	return func(w http.ResponseWriter, r *http.Request) { s.let(w, r, pass(secret(r)), next) }
}

// viewer does so if it has the cookie.
func (s *Server) viewer(next func(http.ResponseWriter, *http.Request, string)) http.HandlerFunc {
	return func(w http.ResponseWriter, r *http.Request) {
		cookie, err := r.Cookie(cookieName)
		if err != nil {
			cookie = &http.Cookie{}
		}
		s.let(w, r, cookie.Value, next)
	}
}

// let checks the session. A request that changes something also names the vault
// it is meant for, so notes written for one vault never land in another at the
// same address.
func (s *Server) let(w http.ResponseWriter, r *http.Request, pass string, next func(http.ResponseWriter, *http.Request, string)) {
	id := s.session(w, pass)
	if id == "" {
		return
	}
	release := Release
	if strings.HasSuffix(Version, "+dirty") {
		release += "+dirty"
	}
	w.Header().Set("X-Logbook-Version", release)
	if commit != "" {
		w.Header().Set("X-Logbook-Commit", commit)
	}
	if r.Method == http.MethodPost && r.Header.Get("X-Logbook-Vault") != id {
		fail(w, http.StatusConflict, "vault")
		return
	}
	if name := r.Header.Get("X-Logbook-Zone"); name != "" {
		if zone, err := time.LoadLocation(name); err == nil {
			s.zone.Store(zone)
		}
	}
	next(w, r, id)
}

// local is the time that the owner sees, so that an agent says the same hour.
func (s *Server) local(at time.Time) time.Time { return at.In(cmp.Or(s.zone.Load(), time.Local)) }

// session returns the vault of a good session, or says no.
func (s *Server) session(w http.ResponseWriter, pass string) string {
	id, err := s.state.check(pass, s.now())
	if err != nil {
		s.stateFailed(w)
	} else if id == "" {
		fail(w, http.StatusUnauthorized, "session")
	}
	return id
}

// receive is for the owner. A body can take minutes to come, and the owner may have
// signed the device out meanwhile, so this checks the session again.
func (s *Server) receive(w http.ResponseWriter, r *http.Request, into any) bool {
	return receive(w, r, into) && s.session(w, pass(secret(r))) != ""
}

// tooMany allows 20 wrong keys and passkeys a minute, from everyone together. The
// key is far too long to guess. This only keeps a broken client from filling the
// log. The right one always works, so nobody can keep the owner out.
func (s *Server) tooMany() bool {
	s.mu.Lock()
	defer s.mu.Unlock()
	now := s.now()
	s.guesses = slices.DeleteFunc(s.guesses, func(at time.Time) bool { return now.Sub(at) >= time.Minute })
	if len(s.guesses) >= 20 {
		return true
	}
	s.guesses = append(s.guesses, now)
	return false
}

// refuse says no to a wrong key or passkey.
func (s *Server) refuse(w http.ResponseWriter, what string) {
	if s.tooMany() {
		w.Header().Set("Retry-After", "60")
		fail(w, http.StatusTooManyRequests, "wait")
		return
	}
	s.log.Warn("a wrong " + what + " was refused")
	fail(w, http.StatusForbidden, what)
}

func (s *Server) signIn(w http.ResponseWriter, r *http.Request) {
	var body struct{ Key string }
	if !receive(w, r, &body) {
		return
	}
	session, err := s.state.signIn(body.Key, s.now())
	s.begin(w, r, session, err, "key")
}

// begin gives a new session to the device, or refuses what it tried to sign in with.
func (s *Server) begin(w http.ResponseWriter, r *http.Request, session string, err error, with string) {
	if err != nil {
		s.stateFailed(w)
		return
	}
	if session == "" {
		s.refuse(w, with)
		return
	}
	s.log.Info("a device signed in")
	s.setCookies(w, r, session, sessionLife)
	send(w, r, http.StatusOK, map[string]string{"secret": session, "files": place(session)})
}

func (s *Server) signOut(w http.ResponseWriter, r *http.Request) {
	if err := s.state.signOut(pass(secret(r))); err != nil {
		fail(w, http.StatusInternalServerError, "server")
		return
	}
	s.forgetImports(pass(secret(r)))
	s.setCookies(w, r, secret(r), -time.Second)
	w.Header().Set("Clear-Site-Data", `"cache"`) // it has pictures from the notes
	w.WriteHeader(http.StatusNoContent)
}

func (s *Server) list(w http.ResponseWriter, r *http.Request, id string) {
	now, err := s.look(true)
	if err != nil {
		s.problem(w, r, err)
		return
	}
	s.setCookies(w, r, secret(r), sessionLife) // renew the one for files and replace any lost cookies
	tag := now.tag(id)
	w.Header().Set("ETag", tag)
	if has(r, tag) {
		w.WriteHeader(http.StatusNotModified)
		return
	}
	list := map[string]any{"vault": id, "folder": s.vault.Dir(), "logs": s.vault.Logs(), "notes": now.notes, "skipped": now.skipped, "empty": now.empty, "hasFiles": now.files, "name": now.name}
	if notes, gone, known := s.waiting.since(r.Header.Get("X-Logbook-List"), now); known {
		list["notes"], list["gone"], list["sum"] = notes, gone, now.summary.Sum
	}
	send(w, r, http.StatusOK, list)
}

// post handles the owner's JSON requests to the vault.
func post[In, Out any](s *Server, run func(In) (Out, error)) http.HandlerFunc {
	return s.owner(func(w http.ResponseWriter, r *http.Request, _ string) {
		var body In
		if !s.receive(w, r, &body) {
			return
		}
		value, err := run(body)
		if err != nil {
			s.problem(w, r, err)
			return
		}
		send(w, r, http.StatusOK, value)
	})
}

func (s *Server) read(body struct{ Paths []string }) (map[string]any, error) {
	notes, done, err := s.vault.Read(body.Paths)
	if err != nil {
		return nil, err
	}
	for i := range notes {
		s.sign(&notes[i])
	}
	return map[string]any{"notes": notes, "done": done}, nil
}

// sign adds the name of the agent that wrote the note last, if it was one.
func (s *Server) sign(note *vault.Content) {
	note.Agent = s.vault.WrittenBy(note.Path, note.Hash).Agent
}

// The browser can repeat a POST after losing the reply. Remember one receipt per
// device so it can recover the answer, even after somebody else edited the note.
type saveTurn struct {
	next, used, base string
	links            bool
	note             vault.Note
}

// With saving held. A restart or a forgotten turn makes the device ask again.
func (s *Server) saveTurn(device string) saveTurn {
	if turn, ok := s.nextSave[device]; ok {
		return turn
	}
	if len(s.nextSave) >= 1024 {
		clear(s.nextSave)
	}
	turn := saveTurn{next: rand.Text()}
	s.nextSave[device] = turn
	return turn
}

// Older windows send no turn in the body. Their browser can send it with
// the request, so a late copy still has the old turn after Update. The
// cookie grants no access. An empty turn clears it on sign-out.
const saveCookie = "logbook_save"

func setSaveTurn(w http.ResponseWriter, r *http.Request, next string) {
	cookie := &http.Cookie{Name: saveCookie, Value: next, Path: "/api/save",
		HttpOnly: true, SameSite: http.SameSiteStrictMode, Secure: secure(r)}
	if next == "" {
		cookie.MaxAge = -1
	} else {
		w.Header().Set("X-Logbook-Save", next)
	}
	http.SetCookie(w, cookie)
}

// A small save can arrive after its window closes. Another window may have
// already saved an undo. The text then has the same hash, so even a save that
// changes nothing must end the previous window's turn.
func (s *Server) save(w http.ResponseWriter, r *http.Request, _ string) {
	var body struct {
		Path, Base, Text string
		Links            bool
		Turn             *string // absent in older apps
	}
	if !s.receive(w, r, &body) {
		return
	}
	var used string
	if body.Turn != nil {
		used = *body.Turn // even an empty turn belongs to this window
	} else if cookie, err := r.Cookie(saveCookie); err == nil {
		used = cookie.Value
	}
	device := pass(secret(r))
	s.saving.Lock()
	turn := s.saveTurn(device)
	if used != turn.next {
		s.saving.Unlock()
		setSaveTurn(w, r, turn.next)
		same := turn.used != "" && used == turn.used && body.Path == turn.note.Path && digest(body.Base) == turn.base
		if same && body.Links == turn.links && digest(body.Text) == turn.note.Hash {
			written := turn.note.Step != ""
			turn.note.Step = "" // ask for the list again, the change may already be in it
			send(w, r, http.StatusOK, struct {
				vault.Note
				Written bool `json:"written,omitempty"`
			}{turn.note, written})
			return
		}
		// A later draft can be an undo. Confirm only a save that changed the file.
		if same && turn.note.Step != "" {
			send(w, r, http.StatusPreconditionFailed, map[string]string{"error": "turn", "saved": turn.note.Hash})
			return
		}
		fail(w, http.StatusPreconditionFailed, "turn")
		return
	}
	note, err := s.vault.SaveBy(vault.Writer{Owner: true, Links: body.Links}, body.Path, body.Base, body.Text)
	if err == nil {
		receipt := saveTurn{next: rand.Text(), used: used, base: digest(body.Base), links: body.Links, note: note}
		s.nextSave[device] = receipt
		setSaveTurn(w, r, receipt.next)
	} else {
		// A conflict on this turn proves that an earlier copy of the request did not save.
		w.Header().Set("X-Logbook-Save", turn.next)
	}
	s.saving.Unlock()
	if err != nil {
		s.problem(w, r, err)
		return
	}
	send(w, r, http.StatusOK, note)
}

// history answers with the versions of a note, or with the text of the one with this ID. With a base,
// that comes back.
func (s *Server) history(body struct{ Path, ID, Base string }) (map[string]any, error) {
	var versions []vault.Version
	var text string
	var err error
	if body.ID == "" {
		versions, err = s.vault.History(body.Path)
	} else {
		text, err = s.vault.Said(body.Path, body.ID, body.Base)
	}
	return map[string]any{"versions": versions, "text": text}, err
}

func (s *Server) forget(body struct{ Path, ID string }) (struct{}, error) {
	return struct{}{}, s.vault.Forget(body.Path, body.ID)
}

func (s *Server) trash(body struct{ Path, Base string }) (map[string]string, error) {
	where, next, err := s.vault.TrashFrom(body.Path, body.Base)
	out := map[string]string{"path": where}
	if next != "" {
		out["base"] = next
	}
	return out, err
}

// carry does what moves a folder, and lets the limits of agents go along. The vault tells the
// state before the folder goes, see leave. Nothing that holds the vault may wait for this.
func (s *Server) carry(move func() error) error {
	s.moves.Lock()
	defer s.moves.Unlock()
	if err := s.state.settle(s.vault.Went); err != nil { // one before this may have no end yet
		return err
	}
	err := move()
	if bad := s.state.settle(s.vault.Went); bad != nil {
		return errors.Join(err, bad)
	}
	return err
}

// agent returns the agent with this hash of a key, or nil if there is none. If a folder of
// its own is on its way, this waits for that, or finds out how it ended.
func (s *Server) agent(hash string) (*Agent, error) {
	agent, err := s.state.agentWith(hash, s.now())
	if errors.Is(err, errLeaving) {
		if err := s.carry(func() error { return nil }); err != nil {
			return nil, err
		}
		if agent, err = s.state.agentWith(hash, s.now()); errors.Is(err, errLeaving) {
			s.log.Error("a folder of an agent was moved, and it is not clear where it is, so the agent has to be added again")
		}
	}
	return agent, err
}

// relocate moves a note or a folder.
func (s *Server) relocate(from, to string) error {
	return s.carry(func() error { return s.vault.Move(from, to) })
}

func (s *Server) move(body struct{ From, To string }) (map[string]string, error) {
	return map[string]string{"path": body.To}, s.relocate(body.From, body.To)
}

// folder makes an empty folder or removes one.
func (s *Server) folder(change func(string) error) http.HandlerFunc {
	return post(s, func(body struct{ Path string }) (map[string]string, error) {
		return map[string]string{"path": body.Path}, change(body.Path)
	})
}

func (s *Server) trashFolder(body struct{ Path, Seen string }) (vault.Folder, error) {
	// A note may have arrived between the last look and this request. Older apps send only the folder.
	return s.bin(body.Path, func(all vault.Folder) bool { return body.Seen == "" || all.Names == body.Seen })
}

func (s *Server) restoreFolder(body struct{ From, To string }) (map[string]string, error) {
	where, err := s.unbin(body.From, body.To)
	return map[string]string{"path": where}, err
}

// bin moves a folder to the trash.
func (s *Server) bin(p string, sure func(vault.Folder) bool) (gone vault.Folder, err error) {
	err = s.carry(func() error {
		gone, err = s.vault.TrashFolder(p, sure)
		return err
	})
	return gone, err
}

// unbin takes it back.
func (s *Server) unbin(from, to string) (where string, err error) {
	err = s.carry(func() error {
		where, err = s.vault.RestoreFolder(from, to)
		return err
	})
	return where, err
}

// addFile takes the bytes of one file as they are. The app gives it a name that
// nothing else has.
func (s *Server) addFile(w http.ResponseWriter, r *http.Request, _ string) {
	added, err := s.store(w, r, "", r.URL.Query().Get("path"), maxFile, func(string) error {
		id, err := s.state.check(pass(secret(r)), s.now()) // again, as in receive
		if err == nil && id == "" {
			err = errSession
		}
		return err
	})
	switch {
	case errors.Is(err, errSession):
		fail(w, http.StatusUnauthorized, "session")
	case errors.Is(err, errLarge):
		fail(w, http.StatusRequestEntityTooLarge, "large")
	case errors.Is(err, errBroken):
		fail(w, http.StatusBadRequest, "body") // most likely nobody is there to read this
	case err != nil:
		s.problem(w, r, err)
	default:
		send(w, r, http.StatusOK, map[string]int64{"size": added.Size})
	}
}

var (
	errLarge   = errors.New("the file is too large")
	errBroken  = errors.New("the file did not come through")
	errSession = errors.New("the session has ended")
)

// store adds the body as a file, if it has no more than size bytes. For sure, see AddFile.
func (s *Server) store(w http.ResponseWriter, r *http.Request, in, p string, size int64, sure func(p string) error) (vault.File, error) {
	if r.ContentLength > size {
		return vault.File{}, errLarge
	}
	body := upload(w, r, size)
	added, err := s.vault.AddFile(in, p, body, sure)
	if _, ok := errors.AsType[*http.MaxBytesError](err); ok {
		return added, errLarge
	}
	if body.broken {
		return added, errBroken
	}
	return added, err
}

func upload(w http.ResponseWriter, r *http.Request, size int64) *slowly {
	body := &slowly{body: http.MaxBytesReader(w, r.Body, size), wire: http.NewResponseController(w), end: time.Now().Add(fileTime), pause: filePause}
	body.wire.SetWriteDeadline(body.end.Add(filePause))
	return body
}

// slowly reads a body that may take longer than the server allows for others.
// It gives up at the end, and earlier if nothing comes for the length of pause.
type slowly struct {
	body   io.Reader
	wire   *http.ResponseController
	mu     sync.Mutex // keep a racing Read from extending an interrupted upload
	end    time.Time
	pause  time.Duration
	broken bool
}

func (s *slowly) interrupt() {
	s.mu.Lock()
	defer s.mu.Unlock()
	s.end = time.Now()
	s.wire.SetReadDeadline(s.end)
}

func (s *slowly) Read(p []byte) (int, error) {
	s.mu.Lock()
	next := time.Now().Add(s.pause)
	if next.After(s.end) {
		next = s.end
	}
	s.wire.SetReadDeadline(next)
	s.mu.Unlock()
	n, err := s.body.Read(p)
	s.broken = err != nil && err != io.EOF
	return n, err
}

func (s *Server) files(w http.ResponseWriter, r *http.Request, _ string) {
	if r.Header.Get("X-Logbook-Inventory") == "1" {
		files, base, err := s.vault.Inventory()
		if err != nil {
			s.problem(w, r, err)
			return
		}
		send(w, r, http.StatusOK, map[string]any{"files": files, "base": base})
		return
	}
	files, err := s.vault.Files()
	if err != nil {
		s.problem(w, r, err)
		return
	}
	send(w, r, http.StatusOK, map[string]any{"files": files})
}

func (s *Server) trashed(w http.ResponseWriter, r *http.Request, _ string) {
	notes, err := s.vault.Trashed(true)
	if err != nil {
		s.problem(w, r, err)
		return
	}
	folders, err := s.vault.TrashedFolders()
	if err != nil {
		s.problem(w, r, err)
		return
	}
	type trashed struct {
		Path     string `json:"path"`
		From     string `json:"from"`
		Modified int64  `json:"modified"`
	}
	all := make([]trashed, len(notes))
	for i, n := range notes {
		all[i] = trashed{n.Path, s.vault.Origin(n.Path), n.Modified}
	}
	send(w, r, http.StatusOK, map[string]any{"notes": all, "folders": folders})
}

func (s *Server) restore(body struct{ From, To string }) (vault.Content, error) {
	note, err := s.vault.Restore(body.From, body.To)
	if err == nil {
		s.sign(&note)
	}
	return note, err
}

// The files that the browser may show. Any other could be a page that runs in
// the name of Logbook, so it is only ever downloaded.
var shown = map[string]string{
	".png": "image/png", ".jpg": "image/jpeg", ".jpeg": "image/jpeg", ".gif": "image/gif",
	".webp": "image/webp", ".avif": "image/avif", ".svg": "image/svg+xml", ".pdf": "application/pdf",
}

// file sends a file that a note names, such as a picture.
func (s *Server) file(w http.ResponseWriter, r *http.Request, _ string) {
	asked := r.URL.Query()
	p, err := s.vault.Find(asked.Get("name"), asked.Get("from"), func(string) bool { return true })
	var file *os.File
	var info fs.FileInfo
	if err == nil {
		file, info, err = s.vault.Open(p)
	}
	if errors.Is(err, fs.ErrNotExist) {
		http.Error(w, "This file is not in the notebook.", http.StatusNotFound)
		return
	}
	if err != nil {
		s.problem(w, r, err)
		return
	}
	defer file.Close()
	h := w.Header()
	h.Set("Content-Security-Policy", picturePolicy)
	kind, how := kindOf(info.Name()), "inline"
	if kind == "application/pdf" {
		h.Set("Content-Security-Policy", pdfPolicy)
	}
	if kind != "" {
		// The browser keeps it, and asks each time whether it is still the same.
		h.Set("Cache-Control", "private, no-cache")
		h.Set("ETag", `"`+vault.Tag(info)+`"`)
	} else {
		kind, how = "application/octet-stream", "attachment"
	}
	h.Set("Content-Type", kind)
	h.Set("Content-Disposition", mime.FormatMediaType(how, map[string]string{"filename": info.Name()})) // for "Save as"
	// A film takes longer than the other answers.
	http.NewResponseController(w).SetWriteDeadline(time.Now().Add(time.Hour))
	http.ServeContent(w, r, "", info.ModTime(), file)
}

// ticket gives out an address that works once and only for a minute. The browser
// saves the export from there by itself, however large it is, and it cannot
// send the secret of the session.
func (s *Server) ticket(w http.ResponseWriter, r *http.Request, _ string) {
	s.mu.Lock()
	defer s.mu.Unlock()
	for one, old := range s.tickets {
		if s.now().After(old.end) {
			delete(s.tickets, one)
		}
	}
	one := rand.Text()
	s.tickets[one] = ticket{pass(secret(r)), s.now().Add(time.Minute)}
	send(w, r, http.StatusOK, map[string]string{"address": "/api/export/" + one})
}

func (s *Server) export(w http.ResponseWriter, r *http.Request) {
	s.mu.Lock()
	one := s.tickets[r.PathValue("ticket")]
	delete(s.tickets, r.PathValue("ticket"))
	s.mu.Unlock()
	if !s.now().Before(one.end) {
		http.Error(w, "This address worked only once. Export again in Settings.", http.StatusNotFound)
		return
	}
	s.let(w, r, one.pass, s.pack) // it may have signed out since
}

func (s *Server) pack(w http.ResponseWriter, _ *http.Request, _ string) {
	s.log.Info("a device exports the notes")
	w.Header().Set("Content-Type", "application/zip")
	w.Header().Set("Content-Disposition", "attachment") // the app names it, by the clock of the device
	http.NewResponseController(w).SetWriteDeadline(time.Now().Add(6 * time.Hour))
	if err := s.vault.Export(w); err != nil {
		reason := err
		if !errors.Is(err, vault.ErrExport) { // without the path it was about
			reason, _ = errors.AsType[syscall.Errno](err)
		}
		s.log.Warn("an export stopped", "reason", reason.Error())
		panic(http.ErrAbortHandler) // the browser says that it failed
	}
}

// assets serves the built app from memory. The app has one page, which the
// addresses in appRoutes share.
type assets struct{ files map[string]asset }

type asset struct {
	kind, cache string
	data, br    []byte
	gzip        func() []byte
}

func appRoute(p string) bool {
	return p == "/" || p == "/log" || p == "/log/new" || p == "/share" || strings.HasPrefix(p, "/note/")
}

func newAssets(web fs.FS) (*assets, error) {
	a := &assets{map[string]asset{}}
	err := fs.WalkDir(web, ".", func(p string, d fs.DirEntry, err error) error {
		if err != nil || d.IsDir() || strings.HasPrefix(d.Name(), ".") || strings.HasSuffix(p, ".br") {
			return err
		}
		data, err := fs.ReadFile(web, p)
		if err != nil {
			return err
		}
		one := asset{kind: kinds[path.Ext(p)], cache: "no-cache", data: data}
		if one.kind == "" {
			one.kind = "application/octet-stream"
		}
		if strings.HasPrefix(p, "assets/") { // the name changes with the contents
			one.cache = "public, max-age=31536000, immutable"
		}
		if strings.HasPrefix(one.kind, "text/") || strings.Contains(one.kind, "json") || strings.Contains(one.kind, "svg") {
			// Most browsers take the build's Brotli copy. Make gzip only on first use.
			if br, err := fs.ReadFile(web, p+".br"); err == nil && len(br) > 0 && len(br) < len(data) {
				one.br = br
			}
			one.gzip = sync.OnceValue(func() []byte {
				var b bytes.Buffer
				z, _ := gzip.NewWriterLevel(&b, gzip.BestCompression)
				z.Write(data)
				z.Close()
				if b.Len() >= len(data) {
					return nil
				}
				return b.Bytes()
			})
		}
		a.files["/"+p] = one
		return nil
	})
	return a, err
}

// extension packs what saves pages from Chrome. It knows the address that it came from, so nobody has to type that.
func (a *assets) extension(w http.ResponseWriter, r *http.Request) {
	if !plainHost.MatchString(r.Host) {
		http.NotFound(w, r)
		return
	}
	w.Header().Set("Content-Type", "application/zip")
	w.Header().Set("Cache-Control", "no-store") // a proxy could keep one with the address that somebody else asked for
	out := zip.NewWriter(w)
	defer out.Close()
	for name, one := range a.files {
		if name, ok := strings.CutPrefix(name, "/desktop/extension/"); ok {
			file, err := out.Create(name)
			if err != nil {
				return
			}
			file.Write(bytes.ReplaceAll(one.data, []byte("https://ADDRESS"), []byte(address(r))))
		}
	}
}

var kinds = map[string]string{
	".html": "text/html; charset=utf-8", ".js": "text/javascript; charset=utf-8", ".css": "text/css; charset=utf-8",
	".svg": "image/svg+xml", ".png": "image/png", ".ico": "image/x-icon", ".woff2": "font/woff2",
	".webmanifest": "application/manifest+json", ".txt": "text/plain; charset=utf-8", ".sh": "text/plain; charset=utf-8",
}

// Prefer Brotli when the browser asks for both. Only the built app has it.
func compression(r *http.Request, brotli bool) string {
	q := map[string]float64{}
	for _, line := range r.Header.Values("Accept-Encoding") {
		for item := range strings.SplitSeq(line, ",") {
			name, params, weighted := strings.Cut(item, ";")
			name = strings.ToLower(strings.TrimSpace(name))
			if name != "br" && name != "gzip" && name != "identity" && name != "*" {
				continue
			}
			weight := 1.0
			if weighted {
				key, value, _ := strings.Cut(params, "=")
				n, err := strconv.ParseFloat(strings.TrimSpace(value), 64)
				if !strings.EqualFold(strings.TrimSpace(key), "q") || err != nil || !(n >= 0 && n <= 1) {
					continue
				}
				weight = n
			}
			q[name] = weight
		}
	}
	for _, name := range []string{"gzip", "br"} {
		if _, explicit := q[name]; !explicit {
			q[name] = q["*"]
		}
	}
	if brotli && q["br"] > 0 && q["br"] >= max(q["gzip"], q["identity"]) {
		return "br"
	}
	if q["gzip"] > 0 && q["gzip"] >= q["identity"] {
		return "gzip"
	}
	return ""
}

func (a *assets) ServeHTTP(w http.ResponseWriter, r *http.Request) {
	name := r.URL.Path
	if appRoute(name) {
		name = "/index.html"
	}
	one, ok := a.files[name]
	if !ok {
		http.NotFound(w, r)
		return
	}
	h := w.Header()
	h.Set("Content-Type", one.kind)
	h.Set("Cache-Control", one.cache)
	data := one.data
	if one.gzip != nil {
		h.Add("Vary", "Accept-Encoding")
		switch compression(r, one.br != nil) {
		case "br":
			h.Set("Content-Encoding", "br")
			data = one.br
		case "gzip":
			if small := one.gzip(); small != nil {
				h.Set("Content-Encoding", "gzip")
				data = small
			}
		}
	}
	w.Write(data)
}
