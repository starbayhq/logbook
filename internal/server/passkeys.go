package server

import (
	"bytes"
	"crypto"
	"crypto/ecdsa"
	"crypto/elliptic"
	"crypto/hmac"
	"crypto/rand"
	"crypto/rsa"
	"crypto/sha256"
	"crypto/x509"
	"encoding/base64"
	"encoding/binary"
	"encoding/json"
	"net/http"
	"net/url"
	"slices"
	"strconv"
	"strings"
	"time"
	"unicode"
)

// Passkeys (WebAuthn): a device keeps a private key and signs a challenge with it
// after it has seen a finger, a face or a PIN. It opens a session and nothing else.

// Passkey is what the server knows of one. It works only at the address where it
// was made. The browser would also use it for another app at the same host name,
// and whoever sends a request chooses its Host, so neither says where it was used.
type Passkey struct {
	ID     []byte    `json:"id"`
	Public []byte    `json:"public,omitempty"`
	Origin string    `json:"origin"`
	Name   string    `json:"name"`
	Added  time.Time `json:"added"`
	Used   time.Time `json:"used,omitzero"`
	Count  uint32    `json:"count,omitempty"` // of signatures, if the device counts them
}

// challengeLife is also how long the browser waits for the finger.
const challengeLife = 5 * time.Minute

// challenge is random, and sealed with what it is for and when it ends. The server
// keeps only those that were used, so nobody can fill its memory by asking for many
// or push out the one that the owner has.
func (s *Server) challenge(purpose string) string {
	one := rand.Text() + "." + strconv.FormatInt(s.now().Add(challengeLife).Unix(), 10)
	return one + "." + s.sealed(purpose, one)
}

func (s *Server) sealed(purpose, one string) string {
	h := hmac.New(sha256.New, []byte(s.seal))
	h.Write([]byte(purpose + "\n" + one))
	return base64.RawURLEncoding.EncodeToString(h.Sum(nil))
}

// use says whether a challenge was good. It is not after that.
func (s *Server) use(challenge, purpose string) bool {
	at := max(0, strings.LastIndexByte(challenge, '.'))
	one, seal := challenge[:at], strings.TrimPrefix(challenge[at:], ".")
	if !hmac.Equal([]byte(seal), []byte(s.sealed(purpose, one))) {
		return false
	}
	_, unix, _ := strings.Cut(one, ".")
	end, _ := strconv.ParseInt(unix, 10, 64)
	now := s.now().Unix()
	s.mu.Lock()
	defer s.mu.Unlock()
	for old, end := range s.used {
		if end <= now {
			delete(s.used, old)
		}
	}
	if _, used := s.used[one]; used || end <= now {
		return false
	}
	s.used[one] = end
	return true
}

const toSignIn = "sign in"

func toAdd(r *http.Request) string { return "add a passkey in " + pass(secret(r)) }

// proof is what the browser gives after the device has said yes.
type proof struct{ ID, Client, Device, Signature []byte }

// challenge returns the one that was answered, or "" if this was not asked for by
// a page at origin, or the device did not check who is there.
func (p *proof) challenge(kind, origin string) string {
	var client struct {
		Type, Challenge, Origin string
		CrossOrigin             bool
	}
	at, err := url.Parse(origin)
	if err != nil || json.Unmarshal(p.Client, &client) != nil {
		return ""
	}
	const present, verified = 1, 4
	host := sha256.Sum256([]byte(at.Hostname()))
	if client.Type != kind || client.Origin != origin || client.CrossOrigin ||
		len(p.Device) < 37 || !bytes.Equal(p.Device[:32], host[:]) || p.Device[32]&(present|verified) != present|verified {
		return ""
	}
	challenge, _ := base64.RawURLEncoding.DecodeString(client.Challenge)
	return string(challenge)
}

// count is how often the device has signed, or 0 if it does not count.
func (p *proof) count() uint32 { return binary.BigEndian.Uint32(p.Device[33:]) }

// opens says whether this passkey signed the proof, and keeps the new count.
func (p *proof) opens(one *Passkey) bool {
	client := sha256.Sum256(p.Client)
	sum := sha256.Sum256(slices.Concat(p.Device, client[:]))
	good := false
	switch key := publicKey(one.Public).(type) {
	case *ecdsa.PublicKey:
		good = ecdsa.VerifyASN1(key, sum[:], p.Signature)
	case *rsa.PublicKey:
		good = rsa.VerifyPKCS1v15(key, crypto.SHA256, sum[:], p.Signature) == nil
	}
	if !good {
		return false
	}
	// A count that does not grow means that there is a copy of the passkey.
	before := one.Count
	one.Count = p.count()
	return one.Count > before || one.Count == 0 && before == 0
}

// publicKey returns nil for a kind that Logbook does not take. Most devices use
// P-256 (ES256). Some with Windows Hello have only RSA (RS256).
func publicKey(data []byte) any {
	key, _ := x509.ParsePKIXPublicKey(data)
	switch key := key.(type) {
	case *ecdsa.PublicKey:
		if key.Curve == elliptic.P256() {
			return key
		}
	case *rsa.PublicKey:
		return key
	}
	return nil
}

func (s *State) Passkeys() ([]Passkey, error) {
	f, err := s.load()
	return f.Passkeys, err
}

// addPasskey replaces the one with the same ID. The session is looked at once more,
// so that a slow request cannot bring a passkey in after `logbook key` has ended it.
func (s *State) addPasskey(one Passkey, pass string) (added bool, err error) {
	err = s.update(func(f *stateFile) error {
		added = slices.ContainsFunc(f.Sessions, func(open session) bool { return open.Hash == digest(pass) })
		if added {
			f.Passkeys = append(without(f.Passkeys, one.ID), one)
		}
		return nil
	})
	return added, err
}

func (s *State) removePasskey(id []byte) error {
	return s.update(func(f *stateFile) error {
		f.Passkeys = without(f.Passkeys, id)
		return nil
	})
}

func without(all []Passkey, id []byte) []Passkey {
	return slices.DeleteFunc(all, func(one Passkey) bool { return bytes.Equal(one.ID, id) })
}

// signInWith returns the secret of a new session if good says yes to the passkey
// with this ID, and "" if not.
func (s *State) signInWith(id []byte, good func(*Passkey) bool, now time.Time) (secret string, err error) {
	this := func(one Passkey) bool { return bytes.Equal(one.ID, id) }
	if all, err := s.Passkeys(); err != nil || !slices.ContainsFunc(all, this) {
		return "", err
	}
	err = s.update(func(f *stateFile) error {
		at := slices.IndexFunc(f.Passkeys, this)
		if at < 0 {
			return nil
		}
		one := f.Passkeys[at]
		if good(&one) {
			one.Used = now.UTC().Truncate(time.Second)
			f.Passkeys[at] = one
			secret = f.begin(now)
		}
		return nil
	})
	return secret, err
}

// askPasskey gives a challenge to anybody, or none if no passkey works here.
func (s *Server) askPasskey(w http.ResponseWriter, r *http.Request) {
	all, err := s.state.Passkeys()
	if err != nil {
		s.stateFailed(w)
		return
	}
	challenge := ""
	if slices.ContainsFunc(all, func(one Passkey) bool { return one.Origin == address(r) }) {
		challenge = s.challenge(toSignIn)
	}
	send(w, r, http.StatusOK, map[string]string{"challenge": challenge})
}

func (s *Server) signInPasskey(w http.ResponseWriter, r *http.Request) {
	var body proof
	if !receive(w, r, &body) {
		return
	}
	session, err := s.state.signInWith(body.ID, func(one *Passkey) bool {
		challenge := body.challenge("webauthn.get", one.Origin)
		return challenge != "" && body.opens(one) && s.use(challenge, toSignIn)
	}, s.now())
	s.begin(w, r, session, err, "passkey")
}

func (s *Server) passkeys(w http.ResponseWriter, r *http.Request, _ string) {
	all, err := s.state.Passkeys()
	if err != nil {
		s.stateFailed(w)
		return
	}
	for i := range all {
		all[i].Public, all[i].Count = nil, 0
	}
	send(w, r, http.StatusOK, map[string]any{"passkeys": append([]Passkey{}, all...)})
}

// allowPasskey asks for the access key, as for an agent: a stolen session must not
// become a way in that lasts. The challenge it gives works for this session only.
func (s *Server) allowPasskey(w http.ResponseWriter, r *http.Request, _ string) {
	var body struct{ Key string }
	if !s.receive(w, r, &body) {
		return
	}
	good, err := s.state.isKey(body.Key)
	switch {
	case err != nil:
		s.stateFailed(w)
	case !good:
		s.refuse(w, "key")
	case r.Header.Get("Origin") != address(r): // before the device makes one that would never work
		s.log.Error("no passkey can be added, because the proxy does not pass on the address. See docs/server.md")
		fail(w, http.StatusUnprocessableEntity, "address")
	default:
		send(w, r, http.StatusOK, map[string]string{"challenge": s.challenge(toAdd(r))})
	}
}

func (s *Server) addPasskey(w http.ResponseWriter, r *http.Request, id string) {
	var body struct {
		proof
		Public []byte
		Name   string
	}
	if !s.receive(w, r, &body) {
		return
	}
	strange := func(r rune) bool { return !unicode.IsPrint(r) }
	if len(body.ID) == 0 || body.Name == "" || len([]rune(body.Name)) > 64 || strings.ContainsFunc(body.Name, strange) ||
		publicKey(body.Public) == nil || !s.use(body.challenge("webauthn.create", address(r)), toAdd(r)) {
		s.refuse(w, "passkey")
		return
	}
	one := Passkey{ID: body.ID, Public: body.Public, Origin: address(r), Name: body.Name, Added: s.now().UTC().Truncate(time.Second), Count: body.count()}
	added, err := s.state.addPasskey(one, pass(secret(r)))
	if err != nil {
		s.stateFailed(w)
		return
	}
	if !added {
		fail(w, http.StatusUnauthorized, "session")
		return
	}
	s.log.Info("a passkey was added")
	s.passkeys(w, r, id)
}

// removePasskey answers with those that are left.
func (s *Server) removePasskey(w http.ResponseWriter, r *http.Request, id string) {
	var body struct{ ID []byte }
	if !s.receive(w, r, &body) {
		return
	}
	if err := s.state.removePasskey(body.ID); err != nil {
		s.stateFailed(w)
		return
	}
	s.log.Info("a passkey was removed")
	s.passkeys(w, r, id)
}
