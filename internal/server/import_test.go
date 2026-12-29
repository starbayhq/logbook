package server

import (
	"archive/zip"
	"bytes"
	"io"
	"net/http"
	"os"
	"path/filepath"
	"slices"
	"strings"
	"testing"
	"time"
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
	device := f.secret
	f.signIn()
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

func TestSignOutDuringImport(t *testing.T) {
	f := start(t, nil)
	f.signIn()
	conn := f.dial("POST /api/import/preview HTTP/1.1\r\nExpect: 100-continue\r\nContent-Length: 10000\r\n")
	const ready = "HTTP/1.1 100 Continue\r\n\r\n"
	first := make([]byte, len(ready))
	if !reads(conn, first) || string(first) != ready {
		t.Fatalf("%q", first)
	}
	f.do("DELETE", "/api/session", nil)
	f.signIn()
	p := f.preview(bytes.NewReader(archive(t)), 200)
	if !reads(conn, first) || !strings.HasPrefix(string(first), "HTTP/1.1 401") {
		t.Fatalf("old upload = %q", first)
	}
	if status, _, _ := f.do("POST", "/api/import", m{"id": p["id"], "action": "confirm", "folder": "Port"}); status != 200 {
		t.Fatal(status)
	}
}
