package server

import (
	"encoding/base64"
	"encoding/json"
	"errors"
	"fmt"
	"net/http"
	"regexp"
	"slices"
	"strings"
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

type rpcRequest struct {
	ID     json.RawMessage `json:"id"`
	Method string          `json:"method"`
	Params struct {
		Meta struct {
			Version string `json:"io.modelcontextprotocol/protocolVersion"`
		} `json:"_meta"`
		Version   string          `json:"protocolVersion"`
		Name      string          `json:"name"`
		Arguments json.RawMessage `json:"arguments"`
	} `json:"params"`
}

// known returns the agent that asks, or answers and returns nil.
func (s *Server) known(w http.ResponseWriter, r *http.Request) *Agent {
	agent, err := s.state.agent(secret(r), s.now())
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

func (s *Server) mcp(w http.ResponseWriter, r *http.Request) {
	if s.known(w, r) == nil {
		return
	}
	if !plainHost.MatchString(r.Host) {
		fail(w, http.StatusBadRequest, "host")
		return
	}
	var req rpcRequest
	if err := json.NewDecoder(r.Body).Decode(&req); err != nil {
		problem := &rpcError{Code: -32700, Message: "This is not one JSON-RPC request", status: http.StatusBadRequest}
		var tooLarge *http.MaxBytesError
		var kind *json.UnmarshalTypeError
		if errors.As(err, &tooLarge) {
			problem = &rpcError{Code: -32600, Message: "The request is too large. A note can have 2 MB", status: http.StatusRequestEntityTooLarge}
		} else if errors.As(err, &kind) && kind.Value == "array" && kind.Field == "" {
			problem = &rpcError{Code: -32600, Message: "Batches are not supported. Send one request at a time", status: http.StatusBadRequest}
		}
		reply(w, nil, nil, problem)
		return
	}
	agent := s.known(w, r) // it may have been removed while the request came in
	if agent == nil {
		return
	}
	if len(req.ID) == 0 { // a notification
		w.WriteHeader(http.StatusAccepted)
		return
	}
	stateless := req.Params.Meta.Version != "" || r.Header.Get("MCP-Protocol-Version") == statelessVersion
	if stateless {
		if problem := req.disagrees(r.Header); problem != nil {
			reply(w, req.ID, nil, problem)
			return
		}
	}
	d := &desk{Server: s, agent: *agent, room: maxPictures, address: address(r)}
	// Codex gives its model the letters of a PDF's base64, as many as fit.
	d.noPDF = strings.HasPrefix(r.Header.Get("User-Agent"), "codex-mcp-client/")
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

// disagrees checks that the headers say what the body does.
func (req *rpcRequest) disagrees(h http.Header) *rpcError {
	name := h.Get("Mcp-Name")
	if coded, ok := strings.CutPrefix(name, "=?base64?"); ok {
		plain, _ := base64.StdEncoding.DecodeString(strings.TrimSuffix(coded, "?="))
		name = string(plain)
	}
	version := req.Params.Meta.Version
	switch {
	case h.Get("MCP-Protocol-Version") != version, h.Get("Mcp-Method") != req.Method,
		req.Method == "tools/call" && name != req.Params.Name:
		return &rpcError{Code: -32020, Message: "The headers do not match the request", status: http.StatusBadRequest}
	case version != statelessVersion:
		return &rpcError{Code: -32022, Message: "Unsupported protocol version", status: http.StatusBadRequest,
			Data: map[string]any{"supported": append([]string{statelessVersion}, initializeVersions...), "requested": version}}
	}
	return nil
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
		for _, one := range d.tools() {
			if one.Name != req.Params.Name {
				continue
			}
			text, err := one.run(d, req.Params.Arguments)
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
