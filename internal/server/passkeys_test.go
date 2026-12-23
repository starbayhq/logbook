package server

import (
	"crypto"
	"crypto/ecdsa"
	"crypto/ed25519"
	"crypto/elliptic"
	"crypto/rand"
	"crypto/rsa"
	"crypto/sha256"
	"crypto/x509"
	"encoding/base64"
	"encoding/binary"
	"encoding/json"
	"fmt"
	"io"
	"net"
	"net/url"
	"os"
	"path/filepath"
	"slices"
	"strings"
	"testing"
	"time"
)

// token is a made-up authenticator with one passkey, and the browser around it.
type token struct {
	id     []byte
	key    crypto.Signer
	count  uint32
	origin string
	host   string
	flags  byte
	cut    int // bytes missing at the end
	client m   // what the browser says in another way than usual
}

func newToken(f *fixture, key crypto.Signer) *token {
	return &token{id: []byte(rand.Text()), key: key, origin: f.url, host: "127.0.0.1", flags: 1 | 4}
}

func p256() crypto.Signer { return curve(elliptic.P256()) }

func curve(c elliptic.Curve) crypto.Signer {
	key, _ := ecdsa.GenerateKey(c, rand.Reader)
	return key
}

// answer is what the page sends after the finger.
func (k *token) answer(kind, challenge string) m {
	client := m{"type": kind, "challenge": base64.RawURLEncoding.EncodeToString([]byte(challenge)), "origin": k.origin, "crossOrigin": false}
	for name, value := range k.client {
		client[name] = value
	}
	said, _ := json.Marshal(client)
	host, hash := sha256.Sum256([]byte(k.host)), sha256.Sum256(said)
	device := binary.BigEndian.AppendUint32(append(host[:], k.flags), k.count)
	device = device[:len(device)-k.cut]
	signed := slices.Concat(device, hash[:])
	sum := sha256.Sum256(signed)
	signature, err := k.key.Sign(rand.Reader, sum[:], crypto.SHA256)
	if _, other := k.key.(ed25519.PrivateKey); other {
		signature, err = k.key.Sign(rand.Reader, signed, crypto.Hash(0))
	}
	if err != nil {
		panic(err)
	}
	public, _ := x509.MarshalPKIXPublicKey(k.key.Public())
	return m{"id": k.id, "client": said, "device": device, "signature": signature, "public": public, "name": "Chrome on Android"}
}

// allowed gives the access key and returns a challenge to add a passkey.
func (f *fixture) allowed() string {
	f.t.Helper()
	status, out, _ := f.do("POST", "/api/passkeys/allow", m{"key": f.key}, "Origin", f.url)
	if status != 200 {
		f.t.Fatal(status, out)
	}
	return out["challenge"].(string)
}

func (f *fixture) add(k *token) {
	f.t.Helper()
	if status, out, _ := f.do("POST", "/api/passkeys", k.answer("webauthn.create", f.allowed())); status != 200 {
		f.t.Fatal(status, out)
	}
}

func (f *fixture) asked() string {
	f.t.Helper()
	status, out, _ := f.do("GET", "/api/session/passkey", nil)
	if status != 200 || len(out) != 1 {
		f.t.Fatal(status, out)
	}
	return out["challenge"].(string)
}

// try signs in without the session of the fixture.
func (f *fixture) try(answer m, headers ...string) (int, map[string]any) {
	f.t.Helper()
	status, out, _ := f.do("POST", "/api/session/passkey", answer, append([]string{"Authorization", ""}, headers...)...)
	return status, out
}

func TestAPasskeySignsIn(t *testing.T) {
	small, _ := rsa.GenerateKey(rand.Reader, 2048)
	for name, key := range map[string]crypto.Signer{"ES256": p256(), "RS256": small} {
		t.Run(name, func(t *testing.T) {
			f := start(t, map[string]string{"A.md": "x"})
			f.signIn()
			if f.asked() != "" {
				t.Fatal("offered without a passkey")
			}
			k := newToken(f, key)
			f.add(k)
			for range 2 { // a device that does not count says 0 each time
				status, out := f.try(k.answer("webauthn.get", f.asked()))
				if status != 200 {
					t.Fatal(status, out)
				}
				f.secret, f.files = out["secret"].(string), out["files"].(string)
				if status, _, _ := f.do("GET", "/api/notes", nil); status != 200 {
					t.Fatal("the session is not good:", status)
				}
			}

			_, out, _ := f.do("GET", "/api/passkeys", nil)
			one := out["passkeys"].([]any)[0].(m)
			if one["name"] != "Chrome on Android" || one["origin"] != f.url || one["added"] == nil || one["used"] == nil || one["public"] != nil {
				t.Fatal(one)
			}
			if data, _ := os.ReadFile(f.state.path()); strings.Contains(string(data), f.secret) {
				t.Fatal("the secret was kept")
			}
			if info, _ := os.Stat(f.state.path()); info.Mode().Perm() != 0o600 {
				t.Fatal(info.Mode())
			}

			if status, out, _ := f.do("POST", "/api/passkeys/remove", m{"id": k.id}); status != 200 || len(out["passkeys"].([]any)) != 0 {
				t.Fatal(status, out)
			}
			if f.asked() != "" {
				t.Fatal("still offered")
			}
			if status, out := f.try(k.answer("webauthn.get", f.inner.challenge(toSignIn))); status != 403 || out["error"] != "passkey" {
				t.Fatal("a removed passkey got", status, out)
			}
		})
	}
}

func TestWhatAPasskeyMustProve(t *testing.T) {
	f := start(t, nil)
	f.signIn()
	k := newToken(f, p256())
	k.count = 7
	f.add(k)
	other := newToken(f, p256())
	port := "http://127.0.0.1:9000"
	for name, spoil := range map[string]func(k *token, challenge *string){
		"another port of the host": func(k *token, _ *string) { k.origin = port },
		"another scheme":           func(k *token, _ *string) { k.origin = "https" + strings.TrimPrefix(f.url, "http") },
		"another host":             func(k *token, _ *string) { k.origin = "http://example.com" },
		"a longer origin":          func(k *token, _ *string) { k.origin += "/" },
		"no origin":                func(k *token, _ *string) { k.origin = "" },
		"inside another page":      func(k *token, _ *string) { k.client = m{"crossOrigin": true} },
		"another host in the hash": func(k *token, _ *string) { k.host = "example.com" },
		"nobody present":           func(k *token, _ *string) { k.flags = 4 },
		"nobody verified":          func(k *token, _ *string) { k.flags = 1 },
		"made, not used":           func(k *token, _ *string) { k.client = m{"type": "webauthn.create"} },
		"another key":              func(k *token, _ *string) { k.key = other.key },
		"an unknown passkey":       func(k *token, _ *string) { k.id = other.id },
		"half a count":             func(k *token, _ *string) { k.cut = 2 },
		"the same count":           func(k *token, _ *string) { k.count = 7 },
		"no count any more":        func(k *token, _ *string) { k.count = 0 },
		"no challenge":             func(_ *token, c *string) { *c = "" },
		"a made-up challenge":      func(_ *token, c *string) { *c = "A.99999999999.B" },
		"a challenge for later": func(_ *token, c *string) {
			parts := strings.Split(*c, ".")
			*c = parts[0] + ".99999999999." + parts[2]
		},
		"a challenge to add one": func(_ *token, c *string) { *c = f.allowed() },
	} {
		bad, challenge := *k, f.asked()
		bad.count = 8
		spoil(&bad, &challenge)
		// Whoever sends the request also chooses the address in it.
		for _, headers := range [][]string{nil, {"X-Forwarded-Proto", "https"}} {
			f.inner.guesses = nil
			if status, out := f.try(bad.answer("webauthn.get", challenge), headers...); status != 403 || out["error"] != "passkey" {
				t.Errorf("%s: %d %v", name, status, out)
			}
		}
	}

	f.inner.guesses = nil
	good := k.with(8).answer("webauthn.get", f.asked())
	for _, part := range []string{"id", "client", "device", "signature"} {
		for _, value := range []any{nil, []byte{}, append([]byte{}, good[part].([]byte)[1:]...)} {
			bad := m{}
			for name, one := range good {
				bad[name] = one
			}
			bad[part] = value
			if status, _ := f.try(bad); status != 403 {
				t.Errorf("%s %v: %d", part, value, status)
			}
		}
	}
	// None of that has used up the challenge or changed the count. Then it works once.
	if status, out := f.try(good); status != 200 {
		t.Fatal(status, out)
	}
	if status, _ := f.try(good); status != 403 {
		t.Fatal("sent again:", status)
	}
	if status, _ := f.try(k.with(8).answer("webauthn.get", f.asked())); status != 403 {
		t.Fatal("a copy that is behind:", status)
	}
	if status, _ := f.try(k.with(9).answer("webauthn.get", f.asked())); status != 200 {
		t.Fatal("the next count:", status)
	}
}

func (k token) with(count uint32) *token { k.count = count; return &k }

// An app on another port can get a proof from the browser for the same host name,
// and then send it here itself, with any Host.
func TestAProofForAnotherPortIsUseless(t *testing.T) {
	f := start(t, nil)
	f.signIn()
	k := newToken(f, p256())
	f.add(k)
	k.origin = "http://127.0.0.1:9000"
	answer, _ := json.Marshal(k.answer("webauthn.get", f.asked()))
	raw := fmt.Sprintf("POST /api/session/passkey HTTP/1.1\r\nHost: 127.0.0.1:9000\r\nOrigin: %s\r\nContent-Type: application/json\r\nContent-Length: %d\r\nConnection: close\r\n\r\n%s", k.origin, len(answer), answer)
	at, _ := url.Parse(f.url)
	conn, err := net.Dial("tcp", at.Host)
	if err != nil {
		t.Fatal(err)
	}
	defer conn.Close()
	io.WriteString(conn, raw)
	data, _ := io.ReadAll(conn)
	if got := string(data); !strings.HasPrefix(got, "HTTP/1.1 403") || !strings.Contains(got, "passkey") {
		t.Fatal(got)
	}
}

func TestAChallengeEnds(t *testing.T) {
	f := start(t, nil)
	f.signIn()
	k := newToken(f, p256())
	f.add(k)
	s := f.inner
	s.now = func() time.Time { return time.Now().Add(-challengeLife - time.Second) }
	old := f.asked()
	s.now = time.Now
	if status, _ := f.try(k.answer("webauthn.get", old)); status != 403 {
		t.Fatal(status)
	}
	// Asking costs no memory, and what was used is forgotten when it has ended.
	for range 1000 {
		s.challenge(toSignIn)
	}
	if len(s.used) != 1 { // the one that added the passkey
		t.Fatal(len(s.used))
	}
	s.now = func() time.Time { return time.Now().Add(2 * challengeLife) }
	if status, _ := f.try(k.answer("webauthn.get", f.asked())); status != 200 || len(s.used) != 1 {
		t.Fatal(status, len(s.used))
	}
}

func TestAddingAPasskeyNeedsTheAccessKey(t *testing.T) {
	f := start(t, nil)
	f.signIn()
	k := newToken(f, p256())
	f.add(k)
	for _, wrong := range []string{"", "x", f.secret, digest(plainKey(f.key))} {
		if status, out, _ := f.do("POST", "/api/passkeys/allow", m{"key": wrong}, "Origin", f.url); status != 403 || out["error"] != "key" || out["challenge"] != nil {
			t.Fatal(wrong, status, out)
		}
	}

	next := newToken(f, p256())
	add := func(challenge string) (int, m) {
		status, out, _ := f.do("POST", "/api/passkeys", next.answer("webauthn.create", challenge))
		return status, out
	}
	// The challenge that anybody gets does not add one, and neither does a proof to sign in.
	if status, out := add(f.asked()); status != 403 {
		t.Fatal(status, out)
	}
	if status, out, _ := f.do("POST", "/api/passkeys", k.answer("webauthn.get", f.allowed())); status != 403 {
		t.Fatal(status, out)
	}
	// A challenge is for the session that asked for it, and for one passkey.
	challenge, first := f.allowed(), f.secret
	_, out := f.try(k.answer("webauthn.get", f.asked()))
	f.secret = out["secret"].(string)
	if status, out := add(challenge); status != 403 {
		t.Fatal("in another session:", status, out)
	}
	f.secret = first
	if status, out := add(challenge); status != 200 {
		t.Fatal(status, out)
	}
	if status, out := add(challenge); status != 403 {
		t.Fatal("twice:", status, out)
	}

	f.inner.guesses = nil
	_, edwards, _ := ed25519.GenerateKey(rand.Reader)
	for name, spoil := range map[string]func(k *token, answer m){
		"another kind of key": func(k *token, _ m) { k.key = edwards },
		"another curve":       func(k *token, _ m) { k.key = curve(elliptic.P384()) },
		"another port":        func(k *token, _ m) { k.origin = "http://127.0.0.1:9000" },
		"nobody verified":     func(k *token, _ m) { k.flags = 1 },
		"no key":              func(_ *token, answer m) { answer["public"] = nil },
		"no ID":               func(_ *token, answer m) { answer["id"] = nil },
		"no name":             func(_ *token, answer m) { answer["name"] = "" },
		"a long name":         func(_ *token, answer m) { answer["name"] = strings.Repeat("a", 65) },
		"a strange name":      func(_ *token, answer m) { answer["name"] = "a\nb" },
	} {
		bad, changes := *newToken(f, p256()), m{}
		spoil(&bad, changes)
		answer := bad.answer("webauthn.create", f.allowed())
		for part, value := range changes {
			answer[part] = value
		}
		if status, out, _ := f.do("POST", "/api/passkeys", answer); status != 403 {
			t.Errorf("%s: %d %v", name, status, out)
		}
	}
	if all, _ := f.state.Passkeys(); len(all) != 2 {
		t.Fatal("added all the same:", len(all))
	}
}

func TestAProxyThatChangesTheAddress(t *testing.T) {
	f := start(t, nil)
	f.signIn()
	// The browser says that it is the same site, so everything else works.
	status, out, _ := f.do("POST", "/api/passkeys/allow", m{"key": f.key}, "Origin", "https://notes.example.com", "Sec-Fetch-Site", "same-origin")
	if status != 422 || out["error"] != "address" {
		t.Fatal(status, out)
	}
	k := newToken(f, p256())
	k.origin = "https://notes.example.com"
	if status, _, _ := f.do("POST", "/api/passkeys", k.answer("webauthn.create", f.allowed())); status != 403 {
		t.Fatal(status)
	}
}

func TestAPasskeyOpensOnlyASession(t *testing.T) {
	f := start(t, nil)
	f.signIn()
	k := newToken(f, p256())
	f.add(k)
	f.secret = ""
	for _, one := range []struct{ method, path string }{
		{"GET", "/api/passkeys"}, {"POST", "/api/passkeys"}, {"POST", "/api/passkeys/allow"}, {"POST", "/api/passkeys/remove"}, {"POST", "/api/agents"}, {"POST", "/mcp"},
	} {
		var body any
		if one.method == "POST" {
			body = k.answer("webauthn.get", f.asked())
		}
		if status, _, _ := f.do(one.method, one.path, body); status != 401 {
			t.Error(one.path, status)
		}
	}
	// The session it opens is like any other: adding an agent or a passkey still needs the key.
	_, out := f.try(k.answer("webauthn.get", f.asked()))
	f.secret = out["secret"].(string)
	for _, path := range []string{"/api/agents", "/api/passkeys/allow"} {
		body := k.answer("webauthn.get", f.asked())
		body["name"] = "pilot"
		if status, out, _ := f.do("POST", path, body, "Origin", f.url); status != 403 || out["error"] != "key" {
			t.Error(path, status, out)
		}
	}
}

func TestWrongPasskeysDoNotKeepTheOwnerOut(t *testing.T) {
	f := start(t, nil)
	f.signIn()
	k := newToken(f, p256())
	f.add(k)
	mine := f.asked()
	stranger := newToken(f, p256())
	last := 0
	for range 25 {
		last, _ = f.try(stranger.answer("webauthn.get", f.asked()))
	}
	if last != 429 {
		t.Fatal(last)
	}
	if status, _, _ := f.do("POST", "/api/session", m{"key": "x"}); status != 429 {
		t.Fatal("wrong keys count apart:", status)
	}
	if status, out := f.try(k.answer("webauthn.get", mine)); status != 200 {
		t.Fatal(status, out)
	}
	f.signIn()
}

func TestANewKeyRemovesPasskeys(t *testing.T) {
	f := start(t, nil)
	f.signIn()
	k := newToken(f, p256())
	f.add(k)
	mine := f.asked()
	f.key, _ = f.state.NewKey()
	// A request that was let in just before the new key comes too late.
	if added, err := f.state.addPasskey(Passkey{ID: k.id}, pass(f.secret)); added || err != nil {
		t.Fatal(added, err)
	}
	if status, _ := f.try(k.answer("webauthn.get", mine)); status != 403 {
		t.Fatal(status)
	}
	if all, err := f.state.Passkeys(); len(all) != 0 || err != nil {
		t.Fatal(all, err)
	}
}

func TestAnOldStateFile(t *testing.T) {
	dir := t.TempDir()
	os.WriteFile(filepath.Join(dir, "state.json"), []byte(`{"vault":"V","key":"K","sessions":[]}`), 0o600)
	state, err := OpenState(dir)
	if err != nil {
		t.Fatal(err)
	}
	if all, err := state.Passkeys(); len(all) != 0 || err != nil {
		t.Fatal(all, err)
	}
	state.update(func(f *stateFile) error { f.Passkeys = []Passkey{{ID: []byte("a")}}; return nil })
	if f, _ := state.load(); f.Vault != "V" || f.Key != "K" || len(f.Passkeys) != 1 {
		t.Fatal(f)
	}
}
