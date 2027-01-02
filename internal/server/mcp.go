package server

import (
	"bytes"
	"context"
	"encoding/base64"
	"encoding/json"
	"encoding/json/jsontext"
	"errors"
	"fmt"
	"io"
	"net/http"
	"regexp"
	"slices"
	"strings"
	"time"
)

// Agents talk to Logbook over MCP, at one address and without sessions. Two
// kinds of clients are in use: those that begin with initialize, and those of
// 2026-07-28 that name the version in every request.
const statelessVersion = "2026-07-28"

var initializeVersions = []string{"2025-11-25", "2025-06-18"}

type rpcError struct {
	Code    int    `json:"code"`
	Message string `json:"message"`
	Data    any    `json:"data,omitempty"`
	status  int
}

var integerID = regexp.MustCompile(`^-?[0-9]+(?:\.0+)?$`) // in JSON, 1.0 is a whole number too

type rpcRequest struct {
	JSONRPC string          `json:"jsonrpc"`
	ID      json.RawMessage `json:"id"`
	Method  string          `json:"method"`
	Params  struct {
		Meta struct {
			Version string    `json:"io.modelcontextprotocol/protocolVersion"`
			Can     *struct{} `json:"io.modelcontextprotocol/clientCapabilities"` // only whether it is there, as a long list takes much memory
		} `json:"_meta"`
		Version   string          `json:"protocolVersion"`
		Name      string          `json:"name"`
		Arguments json.RawMessage `json:"arguments"`
	} `json:"params"`
}

// known returns the agent that asks, or answers and returns nil.
func (s *Server) known(w http.ResponseWriter, r *http.Request) *Agent {
	agent, err := s.agent(digest(secret(r)))
	if err != nil {
		s.stateFailed(w)
		return nil
	}
	if agent == nil {
		w.Header().Set("WWW-Authenticate", "Bearer")
		fail(w, http.StatusUnauthorized, "key")
	}
	return agent
}

const (
	// atOnce is how many calls of one agent are at work at the same time. The others wait. An
	// agent that runs wild could keep the owner from saving otherwise, or fill the memory with
	// answers that it does not take.
	atOnce = 4
	// turnTime is how long one waits.
	turnTime = 30 * time.Second
)

// turn waits until the agent with this hash of a key may do one more thing, and returns what
// to call at the end, or nil if that took too long.
func (s *Server) turn(ctx context.Context, hash string) (end func()) {
	s.mu.Lock()
	turns := s.turns[hash]
	if turns == nil {
		turns = make(chan bool, atOnce)
		s.turns[hash] = turns
	}
	s.mu.Unlock()
	ctx, cancel := context.WithTimeout(ctx, turnTime)
	defer cancel()
	select {
	case turns <- true:
		return func() { <-turns }
	case <-ctx.Done():
		return nil
	}
}

func (s *Server) mcp(w http.ResponseWriter, r *http.Request) {
	first := s.known(w, r)
	if first == nil {
		return
	}
	end := s.turn(r.Context(), first.Hash) // before the body, which can be large too
	if end == nil {
		w.Header().Set("Retry-After", "10")
		fail(w, http.StatusTooManyRequests, "wait")
		return
	}
	defer end()
	if !plainHost.MatchString(r.Host) {
		fail(w, http.StatusBadRequest, "host")
		return
	}
	var req rpcRequest
	decoder := json.NewDecoder(r.Body)
	if err := decoder.Decode(&req); err != nil {
		problem := &rpcError{Code: -32700, Message: "This is not one JSON-RPC request", status: http.StatusBadRequest}
		if _, ok := errors.AsType[*http.MaxBytesError](err); ok {
			problem = &rpcError{Code: -32600, Message: "The request is too large. A note can have 2 MB", status: http.StatusRequestEntityTooLarge}
		} else if kind, ok := errors.AsType[*json.UnmarshalTypeError](err); ok && kind.Value == "array" && kind.Field == "" {
			problem = &rpcError{Code: -32600, Message: "Batches are not supported. Send one request at a time", status: http.StatusBadRequest}
		}
		reply(w, nil, nil, problem)
		return
	}
	// Check the whole request before a tool changes a note.
	if decoder.Decode(&struct{}{}) != io.EOF {
		reply(w, nil, nil, &rpcError{Code: -32700, Message: "Send one JSON-RPC request at a time", status: http.StatusBadRequest})
		return
	}
	if req.JSONRPC != "2.0" || req.Method == "" || len(req.ID) > 0 && req.ID[0] != '"' && !integerID.Match(req.ID) {
		reply(w, nil, nil, &rpcError{Code: -32600, Message: "Use JSON-RPC 2.0 with a method and a string or integer id for requests", status: http.StatusBadRequest})
		return
	}
	agent := s.known(w, r) // it may have been removed while the request came in
	if agent == nil {
		return
	}
	version := r.Header.Get("MCP-Protocol-Version")
	stateless := req.Params.Meta.Version != "" || version == statelessVersion
	if stateless {
		if problem := req.disagrees(r.Header); problem != nil {
			reply(w, req.ID, nil, problem)
			return
		}
	} else if version != "" && !slices.Contains(initializeVersions, version) {
		reply(w, req.ID, nil, unsupported(version))
		return
	}
	if len(req.ID) == 0 { // a notification
		w.WriteHeader(http.StatusAccepted)
		return
	}
	d := &desk{Server: s, agent: *agent, room: maxPictures, address: address(r)}
	// Codex gives its model the letters of a PDF's base64, as many as fit.
	d.noPDF = strings.HasPrefix(r.Header.Get("User-Agent"), "codex-mcp-client/")
	d.anew = d.noPDF || strings.HasPrefix(r.Header.Get("User-Agent"), "claude-code/")
	result, problem := s.answer(d, &req)
	if stateless && problem == nil {
		result["resultType"] = "complete"
		result["_meta"] = map[string]any{"io.modelcontextprotocol/serverInfo": about}
	}
	if stateless && problem != nil && problem.Code == -32601 {
		problem.status = http.StatusNotFound
	}
	reply(w, req.ID, result, problem)
}

// disagrees checks that the headers say what the body does, and that it has what each request needs.
func (req *rpcRequest) disagrees(h http.Header) *rpcError {
	name := h.Get("Mcp-Name")
	if strings.HasPrefix(name, "=?base64?") && name == "=?base64?"+base64.StdEncoding.EncodeToString([]byte(req.Params.Name))+"?=" {
		name = req.Params.Name
	}
	version := req.Params.Meta.Version
	switch {
	case version != "" && h.Get("MCP-Protocol-Version") != version, h.Get("Mcp-Method") != req.Method,
		req.Method == "tools/call" && (name == "" || name != req.Params.Name):
		return &rpcError{Code: -32020, Message: "The headers do not match the request", status: http.StatusBadRequest}
	case version != "" && version != statelessVersion:
		return unsupported(version)
	case version == "" || req.Params.Meta.Can == nil:
		return &rpcError{Code: -32602, Message: "The _meta of a request needs the protocol version and the capabilities of the client", status: http.StatusBadRequest}
	}
	return nil
}

func unsupported(version string) *rpcError {
	return &rpcError{Code: -32022, Message: "Unsupported protocol version", status: http.StatusBadRequest,
		Data: map[string]any{"supported": append([]string{statelessVersion}, initializeVersions...), "requested": version}}
}

func (s *Server) answer(d *desk, req *rpcRequest) (map[string]any, *rpcError) {
	can := map[string]any{"tools": map[string]any{}}
	switch req.Method {
	case "initialize":
		version := req.Params.Version
		if !slices.Contains(initializeVersions, version) {
			version = initializeVersions[0]
		}
		return map[string]any{"protocolVersion": version, "capabilities": can, "serverInfo": about, "instructions": d.instructions()}, nil
	case "server/discover":
		return map[string]any{"supportedVersions": append([]string{statelessVersion}, initializeVersions...), "capabilities": can,
			"instructions": d.instructions(), "ttlMs": 300_000, "cacheScope": "private"}, nil
	case "ping":
		return map[string]any{}, nil
	case "tools/list":
		return map[string]any{"tools": d.tools(), "ttlMs": 300_000, "cacheScope": "private"}, nil
	case "tools/call":
		for _, one := range tools {
			if one.Name != req.Params.Name || d.agent.ReadOnly && !one.Hints.ReadOnly {
				continue
			}
			text, err := one.run(d, req.Params.Arguments)
			if one.Hints.ReadOnly || err != nil { // the others look before they change something, in charge
				if bad := d.still(); bad != nil {
					err, d.attached = bad, nil // an error can have words of a note in it too
				}
			}
			s.log.Info("an agent used a tool", "agent", d.agent.Name, "tool", one.Name, "worked", err == nil)
			if err != nil {
				text = s.explain(err)
			}
			content := append([]any{map[string]string{"type": "text", "text": text}}, d.attached...)
			return map[string]any{"content": content, "isError": err != nil}, nil
		}
		return nil, &rpcError{Code: -32602, Message: "There is no tool with this name"}
	}
	return nil, &rpcError{Code: -32601, Message: "Unknown method"}
}

func reply(w http.ResponseWriter, id json.RawMessage, result map[string]any, problem *rpcError) {
	answer := map[string]any{"jsonrpc": "2.0", "id": id}
	w.Header().Set("Content-Type", "application/json")
	if problem != nil {
		answer["error"] = problem
		if problem.status != 0 {
			w.WriteHeader(problem.status)
		}
	} else {
		answer["result"] = result
	}
	out := json.NewEncoder(w)
	out.SetEscapeHTML(false)
	out.Encode(answer)
}

// plainHost is a host with nothing that means more to a shell or to a model, because
// answers have the address.
var plainHost = regexp.MustCompile(`^[\w.:\[\]-]+$`)

// address is where the owner opens Logbook, as this request reached it.
func address(r *http.Request) string {
	if secure(r) {
		return "https://" + r.Host
	}
	return "http://" + r.Host
}

// schema is the part of a tool's JSON schema that says what it takes.
type schema struct {
	Required   []string
	Properties map[string]schema
	Items      *schema
}

// fault names an argument that is unknown or missing, or returns "".
func (s schema) fault(value any) string {
	switch value := value.(type) {
	case map[string]any:
		for name, one := range value {
			part, known := s.Properties[name]
			if !known {
				return "unknown argument " + name
			}
			if fault := part.fault(one); fault != "" {
				return fault + " of " + name
			}
		}
		for _, name := range s.Required {
			if value[name] == nil {
				return "missing argument " + name
			}
		}
	case []any:
		for i, one := range value {
			if fault := s.Items.fault(one); fault != "" {
				return fmt.Sprintf("%s in item %d", fault, i+1)
			}
		}
	}
	return ""
}

// arguments reads what an agent sent, and names what it got wrong.
func arguments(data json.RawMessage, takes schema, into any) error {
	if len(data) == 0 || string(data) == "null" {
		data = json.RawMessage("{}")
	}
	// A long text takes little more room after decoding. A long list
	// takes much more, twice below. Count first, straight from the bytes.
	// Even 100 edits with every field take only 611 JSON tokens.
	const maxParts = 1024
	if len(data) > maxParts {
		scan := jsontext.NewDecoder(bytes.NewBuffer(data), jsontext.AllowDuplicateNames(true), jsontext.AllowInvalidUTF8(true))
		for i := 0; ; i++ {
			if _, err := scan.ReadToken(); err == io.EOF {
				break
			} else if err != nil {
				return advice("The arguments do not fit this tool.")
			}
			if i == maxParts {
				return advice("Too many arguments. Give at most 50 paths or 100 edits at once.")
			}
		}
	}
	if err := json.Unmarshal(data, into); err != nil {
		return advice("The arguments do not fit this tool: " + strings.TrimPrefix(err.Error(), "json: "))
	}
	var given any
	json.Unmarshal(data, &given)
	if fault := takes.fault(given); fault != "" {
		return advice("Nothing was done: " + fault + ".")
	}
	return nil
}
