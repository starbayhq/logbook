package server

import (
	"archive/zip"
	"bufio"
	"bytes"
	"context"
	"encoding/json"
	"io"
	"net/http"
	"net/http/httptest"
	"os"
	"path/filepath"
	"slices"
	"strings"
	"testing"
	"testing/synctest"
	"time"

	"github.com/starbayhq/logbook/internal/vault"
)

func archive(t *testing.T) []byte {
	var b bytes.Buffer
	z := zip.NewWriter(&b)
	for name, text := range map[string]string{"Port/Map.md": "# Map\r\n", "Port/files/print.pdf": "%PDF-\x00", "Port/.obsidian/settings.json": "{}"} {
		w, err := z.Create(name)
		if err != nil {
			t.Fatal(err)
		}
		if _, err := io.WriteString(w, text); err != nil {
			t.Fatal(err)
		}
	}
	if err := z.Close(); err != nil {
		t.Fatal(err)
	}
	return b.Bytes()
}

func (f *fixture) preview(body io.Reader, want int, headers ...string) m {
	f.t.Helper()
	req, _ := http.NewRequest("POST", f.url+"/api/import/preview", body)
	req.Header.Set("X-Logbook-Vault", f.vault)
	req.Header.Set("Authorization", "Bearer "+f.secret)
	status, out, _ := f.send(req, headers...)
	if status != want {
		f.t.Fatalf("preview = %d %v, want %d", status, out, want)
	}
	return out
}

func TestImport(t *testing.T) {
	f := start(t, map[string]string{"Old.md": "old"})
	f.signIn()
	zip := archive(t)
	f.preview(bytes.NewReader(zip), 409, "X-Logbook-Vault", "another")
	f.preview(strings.NewReader("not an archive"), 400)
	p := f.preview(bytes.NewReader(zip), 200)
	if p["notes"] != 1.0 || p["files"] != 1.0 || p["skipped"] != 1.0 || p["folder"] != "Port" || p["id"] == nil {
		t.Fatal(p)
	}
	if _, err := os.Stat(filepath.Join(f.dir, "Port")); !os.IsNotExist(err) {
		t.Fatal("visible before confirmation")
	}
	commit := func(action, folder string, want int) m {
		t.Helper()
		status, out, _ := f.do("POST", "/api/import", m{"action": action, "id": p["id"], "folder": folder})
		if status != want {
			t.Fatalf("%s %s = %d %v, want %d", action, folder, status, out, want)
		}
		return out
	}
	// Asking before a large upload leaves the first preview usable.
	check := m{"action": "check"}
	if status, out, _ := f.do("POST", "/api/import", check, "X-Logbook-Vault", "another"); status != 409 || out["error"] != "vault" {
		t.Fatal(status, out)
	}
	if status, _, _ := f.do("POST", "/api/import", check); status != 204 {
		t.Fatal(status)
	}
	device := f.secret
	f.signIn()
	if status, out, _ := f.do("POST", "/api/import", check); status != 409 || out["error"] != "busy" {
		t.Fatal(status, out)
	}
	f.preview(bytes.NewReader(zip), 409)
	commit("confirm", "Port", 410)
	f.secret = device
	if out := commit("status", "", 200); out != nil {
		t.Fatal(out)
	}
	commit("", "Port", 400)
	commit("confirm", "Port/Again", 422)
	if _, err := f.state.AddAgent(Agent{Name: "Printer", Only: []string{"Port/photos"}}); err != nil {
		t.Fatal(err)
	}
	commit("confirm", "Port", 409)
	if err := os.Mkdir(filepath.Join(f.dir, "Other"), 0700); err != nil {
		t.Fatal(err)
	}
	commit("confirm", "Other", 409)
	for _, folder := range []string{"Chart", "Duplicate"} {
		if out := commit("confirm", folder, 200); out["folder"] != "Chart" {
			t.Fatal(out)
		}
	}
	if out := commit("status", "", 200); out["folder"] != "Chart" {
		t.Fatal(out)
	}
	if got := f.all(); !slices.Equal(got, []string{"Chart/Map.md", "Chart/files/print.pdf", "Old.md"}) {
		t.Fatal(got)
	}
	for _, path := range []string{"Port", "Chart", "Map.md"} {
		if strings.Contains(f.logs.String(), path) {
			t.Error("a name was logged")
		}
	}
}

func TestImportExpires(t *testing.T) {
	waiters(t, func(t *testing.T, f *fixture) {
		start := f.all()
		data := archive(t)
		for _, how := range []string{"discard", "expire", "sign out", "shutdown"} {
			p := f.preview(bytes.NewReader(data), 200)
			switch how {
			case "discard":
				if status, _, _ := f.do("POST", "/api/import", m{"id": p["id"], "action": "discard"}); status != 200 {
					t.Fatal(status)
				}
			case "shutdown":
				f.inner.Close()
			case "expire":
				time.Sleep(16 * time.Minute)
			default:
				f.do("DELETE", "/api/session", nil)
				f.signIn()
			}
			if status, _, _ := f.do("POST", "/api/import", m{"id": p["id"], "action": "confirm", "folder": "Port"}); status != 410 {
				t.Fatal(how, status)
			}
			if !slices.Equal(start, f.all()) {
				t.Fatal(how, f.all())
			}
		}
	})
}

func TestImportReceipt(t *testing.T) {
	waiters(t, func(t *testing.T, f *fixture) {
		data := archive(t)
		p := f.preview(bytes.NewReader(data), 200)
		time.Sleep(14 * time.Minute)
		check := func(action string, want int) {
			t.Helper()
			status, out, _ := f.do("POST", "/api/import", m{"id": p["id"], "action": action, "folder": "Port"})
			if status != want || (want == 200 && out["folder"] != "Port") {
				t.Fatalf("%s = %d %v", action, status, out)
			}
		}
		check("confirm", 200)
		check("discard", 200)
		f.preview(strings.NewReader("invalid"), 400)
		f.preview(bytes.NewReader(data), 200)
		time.Sleep(2 * time.Minute)
		check("status", 200)
		check("confirm", 200)
		time.Sleep(14 * time.Minute)
		check("status", 410)
	})
}

func TestImportAfterKeyChange(t *testing.T) {
	f := start(t, nil)
	f.signIn()
	data := archive(t)
	f.preview(bytes.NewReader(data), 200)
	f.key, _ = f.state.NewKey()
	f.signIn()
	f.preview(bytes.NewReader(data), 200)
	f.inner.Close()
	if got := f.all(); len(got) != 0 {
		t.Fatal(got)
	}
}

func TestSignOutBeforeImport(t *testing.T) {
	f := start(t, nil)
	f.signIn()
	data := archive(t)
	body := bytes.NewReader(data)
	r := httptest.NewRequest("POST", "/api/import/preview", body)
	r.Header.Set("Authorization", "Bearer "+f.secret)
	// The request passed owner, but sign-out won the queue lock.
	f.do("DELETE", "/api/session", nil)
	w := httptest.NewRecorder()
	f.inner.previewImport(w, r, f.vault)
	if w.Code != 401 || body.Len() != len(data) {
		t.Fatalf("status %d, read %d bytes", w.Code, len(data)-body.Len())
	}
}

func TestSignOutDuringImport(t *testing.T) {
	t.Parallel()
	for _, how := range []string{"sign out", "new key"} {
		t.Run(how, func(t *testing.T) {
			f := start(t, nil)
			f.signIn()
			conn := f.dial("POST /api/import/preview HTTP/1.1\r\nExpect: 100-continue\r\nContent-Length: 10000\r\n")
			const ready = "HTTP/1.1 100 Continue\r\n\r\n"
			first := make([]byte, len(ready))
			if !reads(conn, first) || string(first) != ready {
				t.Fatalf("%q", first)
			}
			if how == "new key" {
				f.key, _ = f.state.NewKey()
			} else {
				f.do("DELETE", "/api/session", nil)
			}
			f.signIn()
			p := f.preview(bytes.NewReader(archive(t)), 200)
			if !reads(conn, first) || !strings.HasPrefix(string(first), "HTTP/1.1 401") {
				t.Fatalf("old upload = %q", first)
			}
			if status, _, _ := f.do("POST", "/api/import", m{"id": p["id"], "action": "confirm", "folder": "Port"}); status != 200 {
				t.Fatal(status)
			}
		})
	}
}

func TestCloseWaitsForCanceledImport(t *testing.T) {
	waiters(t, func(t *testing.T, f *fixture) {
		// Keep the old preparation in a read even after it loses its slot.
		in, out := io.Pipe()
		defer out.Close()
		r := httptest.NewRequest("POST", "/api/import/preview", in)
		r.Header.Set("Authorization", "Bearer "+f.secret)
		go f.inner.previewImport(httptest.NewRecorder(), r, f.vault)
		synctest.Wait()
		f.do("DELETE", "/api/session", nil)
		f.signIn()
		start := f.all()
		f.preview(bytes.NewReader(archive(t)), 200)

		done := make(chan struct{})
		go func() { f.inner.Close(); close(done) }()
		synctest.Wait()
		select {
		case <-done:
			t.Error("Close returned while the old import was still preparing")
		default:
		}
		f.preview(strings.NewReader("late"), 503)
		out.Close()
		<-done
		f.preview(bytes.NewReader(archive(t)), 503)
		if got := f.all(); !slices.Equal(start, got) {
			t.Fatal(got)
		}
	})
}

func TestCloseRemovesStagedImport(t *testing.T) {
	f := start(t, map[string]string{"Keep/A.md": "one"})
	f.signIn()
	r := httptest.NewRequest("POST", "/api/import/preview", bytes.NewReader(archive(t)))
	r.Header.Set("Authorization", "Bearer "+f.secret)
	prepared, closed := make(chan struct{}), make(chan struct{})
	// Hold the vault lock so the import can unpack but cannot yet choose
	// its destination. As in main, close the vault as soon as Close returns.
	_, err := f.notes.TrashFolder("Keep", func(vault.Folder) bool {
		go func() {
			f.inner.previewImport(httptest.NewRecorder(), r, f.vault)
			close(prepared)
		}()
		wait(t, "the unpacked ZIP", func() bool { return len(f.all()) == 3 })
		go func() {
			f.inner.Close()
			f.notes.Close()
			close(closed)
		}()
		wait(t, "the import to be canceled", func() bool {
			q := &f.inner.imports
			q.Lock()
			defer q.Unlock()
			return q.pending == nil
		})
		return false
	})
	if err != vault.ErrFull {
		t.Fatal(err)
	}
	<-closed
	<-prepared
	if entries, err := os.ReadDir(f.dir); err != nil || len(entries) != 1 || entries[0].Name() != "Keep" {
		t.Fatalf("after shutdown = %v, %v", entries, err)
	}
}

type importDeadline struct {
	http.ResponseWriter
	set func(time.Time) error
}

func (w importDeadline) SetReadDeadline(at time.Time) error { return w.set(at) }

func TestInterruptedImportDeadline(t *testing.T) {
	var last time.Time
	w := importDeadline{httptest.NewRecorder(), func(at time.Time) error { last = at; return nil }}
	body := upload(w, httptest.NewRequest("POST", "/", nil), maxFile)
	// Cancellation won just after the vault checked the context.
	body.interrupt()
	body.Read(make([]byte, 1))
	if last.IsZero() || last.After(time.Now()) {
		t.Fatal("a late read extended the deadline after cancellation")
	}
}

func TestStalledImport(t *testing.T) {
	t.Parallel()
	f := prepare(t, nil)
	// Make the real network read time out without waiting a minute. This
	// cancels the request context as well as breaking the body.
	f.server.Config.Handler = http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		f.inner.ServeHTTP(importDeadline{w, func(time.Time) error {
			return http.NewResponseController(w).SetReadDeadline(time.Now())
		}}, r)
	})
	f.server.Start()
	f.url = f.server.URL
	f.signIn()
	conn := f.dial("POST /api/import/preview HTTP/1.1\r\nContent-Length: 10000\r\n")
	res, err := http.ReadResponse(bufio.NewReader(conn), nil)
	if err != nil {
		t.Fatal(err)
	}
	defer res.Body.Close()
	var out m
	if err := json.NewDecoder(res.Body).Decode(&out); err != nil || res.StatusCode != 400 || out["error"] != "body" {
		t.Fatalf("stalled upload = %d %v, %v", res.StatusCode, out, err)
	}
}

func TestCanceledImportConfirmation(t *testing.T) {
	waiters(t, func(t *testing.T, f *fixture) {
		p := f.preview(bytes.NewReader(archive(t)), 200)
		confirm := m{"id": p["id"], "action": "confirm", "folder": "Port"}
		data, _ := json.Marshal(confirm)
		ctx, cancel := context.WithCancel(t.Context())
		r := httptest.NewRequestWithContext(ctx, "POST", "/api/import", bytes.NewReader(data))
		r.Header.Set("Authorization", "Bearer "+f.secret)
		r.Header.Set("Content-Type", "application/json")
		w := httptest.NewRecorder()
		cancel()
		f.inner.finishImport(w, r, f.vault)
		if w.Code != 400 || strings.Contains(f.logs.String(), "could not") {
			t.Fatalf("canceled confirmation = %d, %s", w.Code, f.logs)
		}
		if _, err := os.Stat(filepath.Join(f.dir, "Port")); !os.IsNotExist(err) {
			t.Fatal("published after cancellation")
		}
		if status, _, _ := f.do("POST", "/api/import", confirm); status != 200 {
			t.Fatal(status)
		}
	})
}
