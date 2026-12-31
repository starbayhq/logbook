package server

import (
	"archive/zip"
	"bytes"
	"compress/gzip"
	"crypto/sha256"
	"encoding/json"
	"fmt"
	"io"
	"io/fs"
	"log/slog"
	"mime"
	"net/http"
	"net/http/cookiejar"
	"net/http/httptest"
	"net/url"
	"os"
	"path/filepath"
	"strings"
	"testing"
	"testing/fstest"
	"testing/iotest"
	"time"

	"github.com/starbayhq/logbook/internal/vault"
)

type fixture struct {
	t      *testing.T
	url    string
	dir    string
	state  *State
	key    string
	secret string // of the session
	files  string // where its cookie goes
	client *http.Client
	logs   *bytes.Buffer
	vault  string
	notes  *vault.Vault
	server *httptest.Server
	inner  *Server
}

func start(t *testing.T, files map[string]string) *fixture {
	t.Helper()
	f := prepare(t, files)
	f.server.Start()
	f.url = f.server.URL
	return f
}

// prepare does everything but start the server.
func prepare(t *testing.T, files map[string]string) *fixture {
	t.Helper()
	dir := t.TempDir()
	for p, text := range files {
		full := filepath.Join(dir, p)
		os.MkdirAll(filepath.Dir(full), 0o755)
		if err := os.WriteFile(full, []byte(text), 0o644); err != nil {
			t.Fatal(err)
		}
	}
	private := filepath.Join(t.TempDir(), "state")
	v, err := vault.Open(dir, "Logs", filepath.Join(private, "history"))
	if err != nil {
		t.Fatal(err)
	}
	state, err := OpenState(private)
	if err != nil {
		t.Fatal(err)
	}
	key, err := state.NewKey()
	if err != nil {
		t.Fatal(err)
	}
	logs := &bytes.Buffer{}
	app := fstest.MapFS{
		"index.html":      {Data: []byte("<!doctype html><title>Logbook</title>" + strings.Repeat(" ", 2000))},
		"sw.js":           {Data: []byte("//")},
		"assets/app-1.js": {Data: []byte("//")},

		"desktop/quick-log.sh":      {Data: []byte("#!/bin/sh\n")},
		"desktop/extension/send.js": {Data: []byte("https://ADDRESS/share")},
	}
	inner, err := New(v, state, app, slog.New(slog.NewTextHandler(logs, nil)))
	if err != nil {
		t.Fatal(err)
	}
	srv := httptest.NewUnstartedServer(inner)
	t.Cleanup(func() { srv.Close(); inner.Close(); v.Close() })
	jar, _ := cookiejar.New(nil)
	f, _ := state.load()
	return &fixture{t, "", dir, state, key, "", "/api/file/none", &http.Client{Jar: jar}, logs, f.Vault, v, srv, inner}
}

func (f *fixture) do(method, p string, body any, headers ...string) (int, map[string]any, http.Header) {
	f.t.Helper()
	var in io.Reader
	if body != nil {
		data, _ := json.Marshal(body)
		in = bytes.NewReader(data)
	}
	req, _ := http.NewRequest(method, f.url+p, in)
	if body != nil {
		req.Header.Set("Content-Type", "application/json")
		req.Header.Set("X-Logbook-Vault", f.vault)
	}
	if f.secret != "" {
		req.Header.Set("Authorization", "Bearer "+f.secret)
	}
	return f.send(req, headers...)
}

func (f *fixture) send(req *http.Request, headers ...string) (int, m, http.Header) {
	f.t.Helper()
	for i := 0; i < len(headers); i += 2 {
		req.Header.Set(headers[i], headers[i+1])
	}
	res, err := f.client.Do(req)
	if err != nil {
		f.t.Fatal(err)
	}
	defer res.Body.Close()
	out := map[string]any{}
	json.NewDecoder(res.Body).Decode(&out)
	return res.StatusCode, out, res.Header
}

func (f *fixture) signIn() {
	f.t.Helper()
	status, session, _ := f.do("POST", "/api/session", map[string]string{"key": f.key})
	if status != 200 {
		f.t.Fatalf("sign-in: %d", status)
	}
	f.secret, f.files = session["secret"].(string), session["files"].(string)
}

type m = map[string]any

func TestNothingWithoutASession(t *testing.T) {
	f := start(t, map[string]string{"A.md": "secret"})
	for _, c := range []struct{ method, path string }{
		{"GET", "/api/notes"}, {"POST", "/api/read"}, {"POST", "/api/save"}, {"POST", "/api/history"}, {"POST", "/api/history/forget"}, {"POST", "/api/trash"}, {"POST", "/api/restore"}, {"POST", "/api/move"}, {"POST", "/api/folder"}, {"POST", "/api/folder/remove"}, {"GET", "/api/trashed"}, {"GET", "/api/file/none?name=A.md"},
		{"POST", "/api/file?path=assets/a.png"}, {"GET", "/api/files"}, {"GET", "/api/agents"}, {"POST", "/api/agents"}, {"POST", "/api/agents/remove"},
		{"POST", "/api/import/preview"}, {"POST", "/api/import"},
		{"GET", "/api/passkeys"}, {"POST", "/api/passkeys"}, {"POST", "/api/passkeys/allow"}, {"POST", "/api/passkeys/remove"},
	} {
		var body any
		if c.method == "POST" {
			body = m{"path": "A.md", "paths": []string{"A.md"}, "text": "x"}
		}
		if status, out, _ := f.do(c.method, c.path, body, "Authorization", "Bearer wrong", "Cookie", "logbook_files=wrong"); status != 401 || len(out) != 1 {
			t.Errorf("%s = %d %v", c.path, status, out)
		}
	}
	if status, _, _ := f.do("POST", "/api/session", m{"key": "wrong"}); status != 403 {
		t.Fatal("a wrong key worked")
	}
	if status, _, _ := f.do("POST", "/api/session", m{"key": ""}); status != 403 {
		t.Fatal("an empty key worked")
	}
	if got, _ := os.ReadFile(filepath.Join(f.dir, "A.md")); string(got) != "secret" {
		t.Fatal("changed")
	}
}

func TestAKeyCanBeTypedByHand(t *testing.T) {
	f := start(t, nil)
	f.key = " " + strings.ToUpper(strings.ReplaceAll(f.key, "-", " ")) + "\n"
	f.key = strings.ReplaceAll(strings.ReplaceAll(f.key, "0", "O"), "1", "l")
	f.signIn()
	if status, _, _ := f.do("GET", "/api/notes", nil); status != 200 {
		t.Fatal("not signed in")
	}
}

func TestALateSaveCannotUndoAnUndo(t *testing.T) {
	f := start(t, map[string]string{"Log.md": "original\n"})
	f.signIn()
	_, list, h := f.do("GET", "/api/notes", nil)
	base := list["notes"].([]any)[0].(map[string]any)["hash"]
	const header = "X-Logbook-Save"
	first := h.Get(header)
	save := func(turn, text string, want int) string {
		t.Helper()
		status, reply, h := f.do("POST", "/api/save", m{"path": "Log.md", "base": base, "text": text, "turn": turn})
		if status != want {
			t.Fatalf("save got %d, want %d", status, want)
		}
		if reply["saved"] != nil || reply["written"] != nil {
			t.Fatalf("unexpected receipt for %q: %v", text, reply)
		}
		return h.Get(header)
	}
	// The second window saved the original words. The base is still the same.
	next := save(first, "original\n", 200)
	save(first, "original\n", 200) // repeating a no-op cannot confirm a write
	if got := save(first, "a late edit\n", 412); first == "" || next == first || got != next {
		t.Fatal("the late save did not get the next turn")
	}
	if status, _, h := f.do("GET", "/api/notes", nil, "If-None-Match", h.Get("ETag")); status != 304 || h.Get(header) != next {
		t.Fatal("the list changed or did not give the next turn")
	}
	if got := save("", "a cold window\n", 412); got != next {
		t.Fatal("a window without a turn must ask again")
	}
	// A different device can save without taking this one's turn.
	device := f.secret
	f.signIn()
	other := save(next, "another device\n", 412)
	save(other, "original\n", 200)
	f.secret = device
	last := save(next, "a new edit\n", 200)
	if _, err := f.notes.Save("Log.md", digest("a new edit\n"), "another writer\n"); err != nil {
		t.Fatal(err)
	}
	repeat := m{"path": "Log.md", "base": base, "text": "a new edit\n", "turn": next}
	status, receipt, h := f.do("POST", "/api/save", repeat)
	if status != 200 || h.Get(header) != last || receipt["hash"] != digest("a new edit\n") || receipt["step"] != nil || receipt["written"] != true {
		t.Fatal("a retry should confirm the save without taking another turn or repeating the step")
	}
	if got, _ := os.ReadFile(filepath.Join(f.dir, "Log.md")); string(got) != "another writer\n" {
		t.Fatal("a retry overwrote a later change")
	}
	repeat["text"] = "a late edit\n"
	if status, reply, _ := f.do("POST", "/api/save", repeat); status != 412 || reply["saved"] != digest("a new edit\n") {
		t.Fatal("a different draft should learn which version this turn wrote")
	}
	base = digest("a new edit\n")
	save(next, "a new edit\n", 412) // same text, different request
	if save(last, "an old base\n", 409) != last {
		t.Fatal("a conflict must leave the turn unused")
	}
}

func TestASaveFromAnOlderWindowAfterUpdate(t *testing.T) {
	f := start(t, map[string]string{"Log.md": "original\n"})
	f.signIn()
	const header = "X-Logbook-Save"
	_, _, list := f.do("GET", "/api/notes", nil)
	first := list.Get(header)
	edit := m{"path": "Log.md", "base": digest("original\n"), "text": "intermediate\n"}
	status, saved, h := f.do("POST", "/api/save", edit)
	next := h.Get(header)
	if status != 200 || first == "" || next == "" || next == first {
		t.Fatal("the older window could not save")
	}

	// Its answer got lost. Update loads the new app, and Undo restores the same base.
	undo := m{"path": "Log.md", "base": saved["hash"], "text": "original\n", "turn": next}
	status, _, h = f.do("POST", "/api/save", undo)
	if status != 200 {
		t.Fatal("could not undo the edit")
	}
	// A request already on its way has the cookie from before, or none at all.
	late := *f
	late.client = &http.Client{}
	for _, cookie := range []string{"logbook_save=" + first, ""} {
		status, out, again := late.do("POST", "/api/save", edit, "Cookie", cookie)
		if status != 412 || out["error"] != "turn" || again.Get(header) != h.Get(header) {
			t.Fatalf("a late save got %d, want 412 and the current turn", status)
		}
	}
	if got, _ := os.ReadFile(filepath.Join(f.dir, "Log.md")); string(got) != "original\n" {
		t.Fatal("the late save undid the undo")
	}

	// The same edit is legitimate in a still-open older window, with the new cookie.
	status, saved, fresh := f.do("POST", "/api/save", edit)
	if status != 200 || saved["step"] == nil {
		t.Fatal("a fresh save from the older window did not write the note")
	}
	status, receipt, again := late.do("POST", "/api/save", edit, "Cookie", "logbook_save="+h.Get(header))
	if status != 200 || again.Get(header) != fresh.Get(header) || receipt["hash"] != saved["hash"] || receipt["step"] != nil {
		t.Fatal("the repeated save did not get the receipt")
	}
}

func TestAWholeRoundTrip(t *testing.T) {
	f := start(t, map[string]string{"Projects/Harbor.md": "# Harbor\r\n"})
	f.signIn()
	status, list, h := f.do("GET", "/api/notes", nil)
	if status != 200 || list["logs"] != "Logs" || list["vault"] != f.vault || len(list["notes"].([]any)) != 1 {
		t.Fatalf("%d %v", status, list)
	}
	if status, _, h := f.do("GET", "/api/notes", nil, "If-None-Match", h.Get("ETag")); status != 304 || h.Get("Set-Cookie") == "" {
		t.Fatalf("unchanged list = %d %v", status, h)
	}
	_, read, _ := f.do("POST", "/api/read", m{"paths": []string{"Projects/Harbor.md", "../x.md"}})
	note := read["notes"].([]any)[0].(m)
	if note["text"] != "# Harbor\r\n" || read["done"] != 2.0 {
		t.Fatalf("%v", read)
	}
	status, saved, _ := f.do("POST", "/api/save", m{"path": "Projects/Harbor.md", "base": note["hash"], "text": "# Harbor\r\nnew\r\n"})
	if status != 200 {
		t.Fatalf("%d %v", status, saved)
	}
	status, stale, _ := f.do("POST", "/api/save", m{"path": "Projects/Harbor.md", "base": note["hash"], "text": "other"})
	if status != 409 || stale["error"] != "conflict" || stale["current"].(m)["text"] != "# Harbor\r\nnew\r\n" {
		t.Fatalf("%d %v", status, stale)
	}
	status, gone, _ := f.do("POST", "/api/save", m{"path": "Gone.md", "base": note["hash"], "text": "x"})
	if status != 409 || gone["error"] != "conflict" || gone["current"] != nil {
		t.Fatalf("%d %v", status, gone)
	}
	status, trashed, _ := f.do("POST", "/api/trash", m{"path": "Projects/Harbor.md", "base": saved["hash"]})
	if status != 200 || trashed["path"] != "trash/Projects/Harbor.md" {
		t.Fatalf("%d %v", status, trashed)
	}
	status, back, _ := f.do("POST", "/api/restore", m{"from": trashed["path"], "to": "Projects/Harbor.md"})
	if status != 200 || back["path"] != "Projects/Harbor.md" || back["hash"] != saved["hash"] {
		t.Fatalf("%d %v", status, back)
	}
	if status, out, _ := f.do("POST", "/api/save", m{"path": "../x.md", "text": "x"}); status != 422 || out["error"] != "path" {
		t.Fatalf("%d %v", status, out)
	}
	for _, private := range []string{"Harbor", "new", f.key, "x.md"} {
		if strings.Contains(f.logs.String(), private) {
			t.Fatalf("%q is in the log:\n%s", private, f.logs)
		}
	}
}

// The owner sees what a note said before and who wrote it. An agent only learns who wrote what it reads.
func TestTheHistoryIsForTheOwner(t *testing.T) {
	f := start(t, map[string]string{"P/a.md": "old\n"})
	f.signIn()
	pilot, claude := f.agent(Agent{Name: "pilot"}), f.agent(Agent{Name: "claude", ReadOnly: true})
	reads := func(c *client, want string) {
		t.Helper()
		if text := c.do("read", m{"paths": []string{"P/a.md"}}); !strings.Contains(text, want+", 1 line)") {
			t.Fatal(text)
		}
	}
	history := func(more m) m {
		t.Helper()
		more["path"] = "P/a.md"
		status, out, _ := f.do("POST", "/api/history", more)
		if status != 200 {
			t.Fatal(status, out)
		}
		return out
	}
	if status, out, _ := f.do("POST", "/api/save", m{"path": "P/a.md", "base": digest("old\n"), "text": "my secret\n"}); status != 200 {
		t.Fatal(status, out)
	}
	reads(claude, ", last changed by the owner")
	pilot.do("edit", m{"path": "P/a.md", "edits": []m{{"find": "my secret", "replace": "a plan"}}})
	reads(claude, ", last changed by agent pilot")
	reads(pilot, ", last changed by you")
	_, read, _ := f.do("POST", "/api/read", m{"paths": []string{"P/a.md"}})
	_, stale, _ := f.do("POST", "/api/save", m{"path": "P/a.md", "base": digest("old\n"), "text": "mine\n"})
	_, gone, _ := f.do("POST", "/api/trash", m{"path": "P/a.md", "base": digest("a plan\n")})
	_, back, _ := f.do("POST", "/api/restore", m{"from": gone["path"], "to": "P/a.md"})
	if read["notes"].([]any)[0].(m)["agent"] != "pilot" || stale["current"].(m)["agent"] != "pilot" || back["agent"] != "pilot" {
		t.Fatal(read, stale, back)
	}
	versions := history(m{})["versions"].([]any)
	if len(versions) != 3 || versions[0].(m)["agent"] != "pilot" || versions[0].(m)["id"] != nil || versions[1].(m)["owner"] != true || versions[2].(m)["owner"] != nil {
		t.Fatal(versions)
	}
	id := versions[1].(m)["id"]
	if out := history(m{"id": id}); out["text"] != "my secret\n" {
		t.Fatal(out)
	}
	if status, out, _ := f.do("POST", "/api/history/forget", m{"path": "P/a.md", "id": id}); status != 200 || len(history(m{})["versions"].([]any)) != 1 {
		t.Fatal(status, out)
	}
	reads(claude, f.inner.day(vault.Note{Modified: int64(back["modified"].(float64))}))
}

func (f *fixture) checkPost(path string, body m, want int, reason any) {
	f.t.Helper()
	if status, out, _ := f.do("POST", path, body); status != want || out["error"] != reason {
		f.t.Errorf("%s %v = %d %v, want %d %v", path, body, status, out, want, reason)
	}
}

func TestMoveAndTrashed(t *testing.T) {
	f := start(t, map[string]string{"A.md": "one", "B.md": "two", "trash/P/old.md": "x", "Logs/trash/entry.md": "x"})
	f.signIn()
	if status, out, _ := f.do("POST", "/api/move", m{"from": "A.md", "to": "P/A.md"}); status != 200 || out["path"] != "P/A.md" {
		t.Fatalf("%d %v", status, out)
	}
	f.checkPost("/api/move", m{"from": "B.md", "to": "P/A.md"}, 409, "name")
	f.checkPost("/api/move", m{"from": "A.md", "to": "C.md"}, 409, "conflict")
	f.checkPost("/api/move", m{"from": "B.md", "to": "trash/B.md"}, 422, "path")
	if status, _, _ := f.do("POST", "/api/move", m{"from": "B.md", "to": "C.md"}, "X-Logbook-Vault", "OTHER"); status != 409 {
		t.Fatalf("a move meant for another vault = %d", status)
	}
	status, out, _ := f.do("GET", "/api/trashed", nil)
	from := map[any]any{}
	for _, one := range out["notes"].([]any) {
		if from[one.(m)["path"]] = one.(m)["from"]; one.(m)["modified"].(float64) == 0 {
			t.Error("no time")
		}
	}
	if status != 200 || len(from) != 2 || from["trash/P/old.md"] != "P/old.md" || from["Logs/trash/entry.md"] != "Logs/entry.md" {
		t.Fatalf("%d %v", status, out)
	}
}

func TestFolders(t *testing.T) {
	f := start(t, map[string]string{"P/A.md": "one", "P/a.png": "png", "Q/B.md": "two"})
	f.signIn()
	f.checkPost("/api/folder", m{"path": "New/Trips"}, 200, nil)
	f.checkPost("/api/folder", m{"path": "New/Trips"}, 409, "name")
	f.checkPost("/api/folder", m{"path": "../x"}, 422, "path")
	f.checkPost("/api/folder", m{"path": "x.md"}, 422, "folder")
	f.checkPost("/api/move", m{"from": "P", "to": "Q"}, 409, "name")
	f.checkPost("/api/move", m{"from": "P", "to": "P/x"}, 422, "folder")
	f.checkPost("/api/move", m{"from": "P", "to": "New/P"}, 200, nil)
	f.checkPost("/api/move", m{"from": "P", "to": "Z"}, 409, "conflict")
	f.checkPost("/api/folder/remove", m{"path": "New"}, 409, "inside")
	f.checkPost("/api/folder/remove", m{"path": "Gone"}, 409, "conflict")
	f.checkPost("/api/folder/remove", m{"path": ".."}, 422, "path")
	_, list, _ := f.do("GET", "/api/notes", nil)
	if fmt.Sprint(list["empty"]) != "[New/Trips]" || list["notes"].([]any)[0].(m)["path"] != "New/P/A.md" {
		t.Fatal(list)
	}
	// Other devices hear of a folder with nothing in it too.
	tag := f.tag()
	if f.do("POST", "/api/folder/remove", m{"path": "New/Trips"}); f.tag() == tag {
		t.Fatal("the tag is the same")
	}
	if strings.Contains(f.logs.String(), "Trips") {
		t.Fatal("a path is in the log")
	}
}

func TestAFolderInTheTrash(t *testing.T) {
	f := start(t, map[string]string{"P/A.md": "one", "P/a.png": "png", "P/.x": "x", "Logs/e.md": "e"})
	f.signIn()
	if status, _, _ := f.do("POST", "/api/folder/trash", m{"path": "P"}, "X-Logbook-Vault", "OTHER"); status != 409 {
		t.Fatal(status)
	}
	// A different note, even with the same count. Older clients send no list.
	f.checkPost("/api/folder/trash", m{"path": "P", "seen": fmt.Sprintf("%x", sha256.Sum256([]byte("B.md")))}, 409, "inside")
	status, gone, _ := f.do("POST", "/api/folder/trash", m{"path": "P"})
	if status != 200 || gone["from"] != "P" || gone["notes"] != 1.0 || gone["files"] != 2.0 {
		t.Fatal(status, gone)
	}
	_, all, _ := f.do("GET", "/api/trashed", nil)
	if fmt.Sprint(all["folders"].([]any)[0]) != fmt.Sprint(gone) || len(all["notes"].([]any)) != 2 || all["notes"].([]any)[0].(m)["from"] != "P/A.md" {
		t.Fatal(all)
	}
	f.checkPost("/api/folder/trash", m{"path": "P"}, 409, "conflict")
	f.checkPost("/api/folder/trash", m{"path": "Logs"}, 422, "folder")
	f.checkPost("/api/folder/trash", m{"path": ".."}, 422, "path")
	f.checkPost("/api/folder/restore", m{"from": "Logs", "to": "x"}, 422, "path")
	f.checkPost("/api/folder/restore", m{"from": gone["path"], "to": "P"}, 200, nil)
	f.checkPost("/api/folder/restore", m{"from": gone["path"], "to": "P"}, 409, "conflict")
	f.do("POST", "/api/folder", m{"path": "New"})
	if status, gone, _ = f.do("POST", "/api/folder/trash", m{"path": "New"}); status != 200 || gone["path"] != "" {
		t.Fatal(status, gone)
	}
}

func TestNotesMeantForAnotherVault(t *testing.T) {
	f := start(t, nil)
	f.signIn()
	for _, id := range []string{"", "SOMETHINGELSE"} {
		status, out, _ := f.do("POST", "/api/save", m{"path": "A.md", "text": "x"}, "X-Logbook-Vault", id)
		if status != 409 || out["error"] != "vault" {
			t.Fatalf("%d %v", status, out)
		}
	}
	if entries, _ := os.ReadDir(f.dir); len(entries) != 0 {
		t.Fatal("wrote to the wrong vault")
	}
}

func TestOtherSitesCannotUseTheSession(t *testing.T) {
	f := start(t, nil)
	f.signIn()
	for _, site := range []string{"cross-site", "same-site"} { // another port is the same site
		status, _, _ := f.do("POST", "/api/save", m{"path": "A.md", "text": "x"}, "Sec-Fetch-Site", site, "Origin", "https://evil.example")
		if status != 403 {
			t.Fatalf("%s = %d", site, status)
		}
	}
	if status, _, _ := f.do("POST", "/api/save", m{"path": "A.md", "text": "x"}, "Content-Type", "text/plain"); status != 415 {
		t.Fatal("a form could post a note")
	}
}

// Without the app's service worker, a page that is shared comes here.
func TestSharingLeavesNothingOnTheServer(t *testing.T) {
	f := start(t, nil)
	f.client.CheckRedirect = func(*http.Request, []*http.Request) error { return http.ErrUseLastResponse }
	post := func(p string) (int, http.Header) {
		req, _ := http.NewRequest("POST", f.url+p, strings.NewReader("title=Secret&text=whale&url=https://example.com/"))
		req.Header.Set("Content-Type", "application/x-www-form-urlencoded")
		req.Header.Set("Sec-Fetch-Site", "cross-site")
		req.Header.Set("Origin", "https://example.com")
		res, err := f.client.Do(req)
		if err != nil {
			t.Fatal(err)
		}
		res.Body.Close()
		return res.StatusCode, res.Header
	}
	if status, h := post("/share?text=whale"); status != 303 || h.Get("Location") != "/share" || len(h["Set-Cookie"]) != 0 {
		t.Fatal(status, h)
	}
	if left, _ := os.ReadDir(f.dir); len(left) != 0 || f.logs.Len() != 0 {
		t.Fatal("something was kept:", left, f.logs)
	}
	body := strings.NewReader("text=whale")
	req := httptest.NewRequest("POST", "/share", body)
	req.Header.Set("Content-Type", "application/x-www-form-urlencoded")
	f.server.Config.Handler.ServeHTTP(httptest.NewRecorder(), req)
	if body.Len() != len("text=whale") {
		t.Fatal("it was read")
	}
	for _, p := range []string{"/share/", "/share/x", "//share", "/", "/log/new", "/api/save", "/api/session", "/mcp"} {
		if status, _ := post(p); status != 403 {
			t.Errorf("another site could post to %s: %d", p, status)
		}
	}
}

// Browsers send a cookie to every port of a host name, so another app there may
// get the one for files, if it can guess the path.
func TestCookieOpensOnlyFiles(t *testing.T) {
	f := start(t, map[string]string{"a.png": "a pier"})
	_, session, h := f.do("POST", "/api/session", m{"key": f.key}, "X-Forwarded-Proto", "https")
	secret, files, cookie := session["secret"].(string), session["files"].(string), h.Get("Set-Cookie")
	for _, want := range []string{"HttpOnly", "Secure", "SameSite=Strict", "Path=" + files + ";", "Max-Age=34560000"} {
		if !strings.Contains(cookie, want) {
			t.Errorf("%q has no %s", cookie, want)
		}
	}
	if len(files) < len("/api/file/")+32 || strings.Contains(cookie, secret) {
		t.Fatalf("too much is in %q", cookie)
	}
	value, _, _ := strings.Cut(strings.TrimPrefix(cookie, "logbook_files="), ";")
	data, _ := os.ReadFile(f.state.path())
	for _, one := range []string{secret, value, files, f.key} {
		if strings.Contains(string(data), one) {
			t.Fatal("a secret is stored as it is")
		}
	}
	f.client.Jar = nil
	if status, _, _ := f.do("GET", files+"?name=a.png", nil, "Cookie", "logbook_files="+value); status != 200 {
		t.Fatal("no picture:", status)
	}
	for _, headers := range [][]string{{"Cookie", "logbook_files=" + value}, {"Authorization", "Bearer " + value}, {"Cookie", "logbook_files=" + secret}} {
		if status, _, _ := f.do("GET", "/api/notes", nil, headers...); status != 401 {
			t.Fatalf("%s opened the notes: %d", headers, status)
		}
	}
	for _, headers := range [][]string{{"Authorization", "Bearer " + secret}, {"Cookie", "logbook_files=" + secret}} {
		if status, _, _ := f.do("GET", files+"?name=a.png", nil, headers...); status != 401 {
			t.Fatalf("%s opened a file: %d", headers, status)
		}
	}
	info, _ := os.Stat(f.state.path())
	if info.Mode().Perm() != 0o600 {
		t.Fatalf("mode %v", info.Mode())
	}
}

func TestTheLockFollowsNoLink(t *testing.T) {
	state, other := t.TempDir(), filepath.Join(t.TempDir(), "other")
	os.Symlink(other, filepath.Join(state, "lock"))
	if _, err := OpenState(state); err == nil {
		t.Fatal("root would give away the file behind the link")
	}
	if _, err := os.Stat(other); err == nil {
		t.Fatal("made a file outside the state folder")
	}
}

func TestSessionsEnd(t *testing.T) {
	f := start(t, nil)
	f.signIn()
	if status, _, _ := f.do("DELETE", "/api/session", nil); status != 204 {
		t.Fatal("sign-out failed")
	}
	if status, _, _ := f.do("GET", "/api/notes", nil); status != 401 {
		t.Fatal("still signed in")
	}
	f.signIn()
	if _, err := f.state.NewKey(); err != nil {
		t.Fatal(err)
	}
	if status, _, _ := f.do("GET", "/api/notes", nil); status != 401 {
		t.Fatal("a new key left the old session")
	}

	now := time.Now()
	key, _ := f.state.NewKey()
	secret, _ := f.state.signIn(key, now)
	for _, c := range []struct {
		after time.Duration
		good  bool
	}{{time.Hour, true}, {sessionLife - time.Hour, true}, {sessionLife + time.Hour, true}, {3 * sessionLife, false}} { // each use makes it last longer
		if id, err := f.state.check(pass(secret), now.Add(c.after)); err != nil || (id != "") != c.good {
			t.Fatalf("after %s: %q %v", c.after, id, err)
		}
	}
}

func TestTheOwnerIsLetInWithAFullDisk(t *testing.T) {
	if os.Geteuid() == 0 {
		t.Skip("root can write anywhere")
	}
	f := start(t, map[string]string{"A.md": "a"})
	f.signIn()
	later := time.Now().Add(sessionRenew + time.Hour)
	f.inner.now = func() time.Time { return later }
	dir := filepath.Dir(f.state.path())
	os.Chmod(dir, 0o500)
	defer os.Chmod(dir, 0o700)
	if status, answer, _ := f.do("GET", "/api/notes", nil); status != 200 {
		t.Fatal(status, answer)
	}
	if status, answer, _ := f.do("POST", "/api/read", m{"paths": []string{"A.md"}}); status != 200 {
		t.Fatal(status, answer)
	}
	// Once there is room again, the next request makes the session last longer.
	os.Chmod(dir, 0o700)
	f.do("GET", "/api/notes", nil)
	if state, err := f.state.load(); err != nil || !state.Sessions[0].Used.Equal(later) {
		t.Fatal(state.Sessions, err)
	}
}

func TestTooManyGuesses(t *testing.T) {
	f := start(t, nil)
	for range 20 {
		f.do("POST", "/api/session", m{"key": "x"})
	}
	if status, _, h := f.do("POST", "/api/session", m{"key": "x"}); status != 429 || h.Get("Retry-After") == "" {
		t.Fatalf("%d", status)
	}
	f.signIn() // nobody can keep the owner out this way
}

func TestReceiveWaitsForTheWholeBody(t *testing.T) {
	// A phone can disconnect just after the closing brace, before the
	// promised length or the last chunk arrives.
	for _, body := range []io.Reader{
		io.MultiReader(strings.NewReader("{}"), iotest.ErrReader(io.ErrUnexpectedEOF)),
		strings.NewReader("{} {}"),
	} {
		r := httptest.NewRequest("POST", "/api/import", body)
		r.Header.Set("Content-Type", "application/json")
		w := httptest.NewRecorder()
		if receive(w, r, &struct{}{}) || w.Code != 400 {
			t.Fatalf("incomplete or extra input = %d", w.Code)
		}
	}
}

func TestLimits(t *testing.T) {
	t.Parallel()
	f := start(t, nil)
	if status, _, _ := f.do("POST", "/api/session", m{"key": strings.Repeat("a", maxKey)}); status != 413 {
		t.Fatalf("a huge key = %d", status)
	}
	f.signIn()
	if status, _, _ := f.do("POST", "/api/save", m{"path": "A.md", "text": strings.Repeat("a", vault.MaxNote+1)}); status != 422 {
		t.Fatalf("a large note = %d", status)
	}
	if status, _, _ := f.do("POST", "/api/save", m{"path": "A.md", "text": strings.Repeat("a", maxBody)}); status != 413 {
		t.Fatalf("a huge body = %d", status)
	}
	if status, _, _ := f.do("POST", "/api/save", m{"path": "A.md", "text": strings.Repeat("\n", vault.MaxNote)}); status != 200 {
		t.Fatalf("the largest note, escaped = %d", status)
	}
}

func TestCompressedBatches(t *testing.T) {
	r := httptest.NewRequest("POST", "/api/read", nil)
	r.Header.Set("Accept-Encoding", "gzip")
	for _, text := range []string{strings.Repeat("first\n", 10000), strings.Repeat("ü", 600)} {
		w := httptest.NewRecorder()
		send(w, r, http.StatusOK, text)
		z, err := gzip.NewReader(w.Body)
		if err != nil {
			t.Fatal(err)
		}
		got, err := io.ReadAll(z)
		z.Close()
		want, _ := json.Marshal(text)
		if err != nil || w.Header().Get("Content-Encoding") != "gzip" || !bytes.Equal(got, want) {
			t.Fatalf("bad response for %d bytes: %v", len(text), err)
		}
	}
}

func TestAppCompression(t *testing.T) {
	code := strings.Repeat("let x = 1;\n", 80)
	app, err := newAssets(fstest.MapFS{
		"assets/app.js":     {Data: []byte(code)},
		"assets/app.js.br":  {Data: []byte("from the build")},
		"sw.js":             {Data: []byte(code)},
		"assets/tiny.js":    {Data: []byte("x")},
		"assets/tiny.js.br": {Data: []byte("too big")},
	})
	if err != nil {
		t.Fatal(err)
	}
	if _, ok := app.files["/assets/app.js.br"]; ok {
		t.Fatal("the compressed copy has its own address")
	}
	if tiny := app.files["/assets/tiny.js"]; tiny.br != nil || tiny.gzip() != nil {
		t.Fatal("compressed a file that was already smaller")
	}
	for _, test := range []struct{ file, accept, want string }{
		{"assets/app.js", "gzip, deflate, br, zstd", "br"},
		{"assets/app.js", "BR", "br"},
		{"assets/app.js", "gzip, br;q=0.4", "gzip"},
		{"assets/app.js", "br;q=0, *;q=1", "gzip"},
		{"assets/app.js", "gzip;q=0, br;q=0", ""},
		{"assets/app.js", "identity, gzip;q=0.5", ""},
		{"assets/app.js", "", ""},
		{"sw.js", "br, gzip", "gzip"},
		{"sw.js", "br", ""},
	} {
		r := httptest.NewRequest("GET", "/"+test.file, nil)
		r.Header.Set("Accept-Encoding", test.accept)
		w := httptest.NewRecorder()
		app.ServeHTTP(w, r)
		if got := w.Header().Get("Content-Encoding"); got != test.want || w.Header().Get("Vary") != "Accept-Encoding" {
			t.Errorf("%s for %q got %q, want %q", test.file, test.accept, got, test.want)
		}
		if test.want == "br" && w.Body.String() != "from the build" || test.want == "" && w.Body.String() != code {
			t.Errorf("wrong body for %q", test.accept)
		}
		if test.want == "gzip" {
			z, err := gzip.NewReader(w.Body)
			if err != nil {
				t.Fatal(err)
			}
			got, err := io.ReadAll(z)
			z.Close()
			if err != nil || string(got) != code {
				t.Errorf("wrong gzip body for %q: %v", test.accept, err)
			}
		}
	}
}

func TestAppFiles(t *testing.T) {
	f := start(t, nil)
	for p, want := range map[string]int{
		"/": 200, "/log": 200, "/log/new": 200, "/share": 200, "/note/Projects/Harbor.md": 200, "/sw.js": 200, "/assets/app-1.js": 200,
		"/healthz": 200, "/nope": 404, "/index.html/": 404, "/../state.json": 404, "/api/nope": 404,
	} {
		status, _, h := f.do("GET", p, nil)
		if status != want {
			t.Errorf("%s = %d", p, status)
		}
		if h.Get("Content-Security-Policy") == "" || h.Get("Cross-Origin-Opener-Policy") != "same-origin" {
			t.Errorf("%s has no policy", p)
		}
	}
	_, _, h := f.do("GET", "/assets/app-1.js", nil)
	if !strings.Contains(h.Get("Cache-Control"), "immutable") {
		t.Fatal("hashed files should be kept")
	}
	if _, _, h = f.do("GET", "/sw.js", nil); h.Get("Cache-Control") != "no-cache" {
		t.Fatal("the service worker should be checked every time")
	}
	// A terminal has no session, and a browser shows it instead of saving it.
	if status, _, h := f.do("GET", "/desktop/quick-log.sh", nil); status != 200 || h.Get("Content-Type") != "text/plain; charset=utf-8" || h.Get("Cache-Control") != "no-cache" {
		t.Fatal(status, h)
	}
	// The extension has the address of this server.
	answer, err := http.Get(f.url + "/desktop/extension.zip")
	if err != nil {
		t.Fatal(err)
	}
	defer answer.Body.Close()
	data, _ := io.ReadAll(answer.Body)
	files, err := zip.NewReader(bytes.NewReader(data), int64(len(data)))
	if err != nil {
		t.Fatal(err)
	}
	if got, _ := fs.ReadFile(files, "send.js"); string(got) != f.url+"/share" || answer.Header.Get("Cache-Control") != "no-store" {
		t.Fatalf("the extension sends to %s", got)
	}
}

func TestFilesFromTheNotes(t *testing.T) {
	f := start(t, map[string]string{
		"Plans/Harbor.md": "x", "img/pier.png": "picture", "img/map.svg": "<svg/>", "plan.PDF": "%PDF", "page.html": "<script>", "über \"1\".zip": "zip", ".secret.png": "no",
	})
	f.signIn()
	get := func(name string, headers ...string) (int, string, http.Header) {
		t.Helper()
		req, _ := http.NewRequest("GET", f.url+f.files+"?"+url.Values{"name": {name}, "from": {"Plans/Harbor.md"}}.Encode(), nil)
		for i := 0; i < len(headers); i += 2 {
			req.Header.Set(headers[i], headers[i+1])
		}
		res, err := f.client.Do(req)
		if err != nil {
			t.Fatal(err)
		}
		defer res.Body.Close()
		body, _ := io.ReadAll(res.Body)
		if res.Header.Get("X-Content-Type-Options") != "nosniff" {
			t.Errorf("%s: no nosniff", name)
		}
		return res.StatusCode, string(body), res.Header
	}

	for name, kind := range map[string]string{"pier.png": "image/png", "map.svg": "image/svg+xml"} {
		status, body, h := get(name)
		policy := h.Get("Content-Security-Policy")
		if status != 200 || body == "" || h.Get("Content-Type") != kind || h.Get("Content-Disposition") != "inline; filename="+name ||
			!strings.HasPrefix(policy, "default-src 'none'") || !strings.HasSuffix(policy, "sandbox") || strings.Contains(policy, "script-src") {
			t.Errorf("%s: %d %q %v", name, status, body, h)
		}
		if h.Get("Cache-Control") != "private, no-cache" {
			t.Errorf("%s: %s", name, h.Get("Cache-Control"))
		}
		if status, body, _ := get(name, "If-None-Match", h.Get("ETag")); status != 304 || body != "" {
			t.Errorf("%s was sent again: %d", name, status)
		}
		// Another picture with the size and the time of this one.
		p := filepath.Join(f.dir, "img", name)
		info, _ := os.Stat(p)
		other := strings.ToUpper(body)
		os.WriteFile(p, []byte(other), 0o644)
		os.Chtimes(p, info.ModTime(), info.ModTime())
		if status, now, _ := get(name, "If-None-Match", h.Get("ETag")); status != 200 || now != other {
			t.Errorf("the old %s is still shown: %d", name, status)
		}
		os.WriteFile(p, []byte(body), 0o644)
	}
	if status, body, h := get("pier.png", "Range", "bytes=0-2"); status != 206 || body != "pic" {
		t.Errorf("a part: %d %q %v", status, body, h)
	}
	if _, _, h := get("plan.pdf"); h.Get("Content-Type") != "application/pdf" || !strings.Contains(h.Get("Content-Security-Policy"), "frame-ancestors 'self'") {
		t.Errorf("pdf: %v", h)
	}
	for name, file := range map[string]string{"page.html": "page.html", "über \"1\".zip": "über \"1\".zip", "Harbor.md": "Harbor.md"} {
		status, _, h := get(name)
		how, about, _ := mime.ParseMediaType(h.Get("Content-Disposition"))
		if status != 200 || h.Get("Content-Type") != "application/octet-stream" || how != "attachment" || about["filename"] != file || h.Get("Cache-Control") != "no-store" {
			t.Errorf("%s: %d %v", name, status, h)
		}
	}
	for _, name := range []string{"none.png", ".secret.png", "../../etc/passwd", ""} {
		if status, body, h := get(name); status != 404 || h.Get("Cache-Control") != "no-store" || strings.Contains(body, name) && name != "" {
			t.Errorf("%s: %d %q", name, status, body)
		}
	}
	if f.logs.Len() > 0 && strings.Contains(f.logs.String(), "pier") {
		t.Error("the log has a name")
	}
	if _, _, h := f.do("DELETE", "/api/session", nil); h.Get("Clear-Site-Data") != `"cache"` {
		t.Error("signing out leaves the pictures")
	}
}
