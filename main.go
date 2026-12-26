// Logbook serves a folder of Markdown notes as a web app that works offline.
package main

import (
	"context"
	"errors"
	"flag"
	"fmt"
	"io/fs"
	"log/slog"
	"net"
	"net/http"
	"os"
	"os/signal"
	"path/filepath"
	"runtime/debug"
	"strings"
	"syscall"
	"time"

	"github.com/starbayhq/logbook/internal/server"
	"github.com/starbayhq/logbook/internal/vault"
	"github.com/starbayhq/logbook/web"
)

const usage = `Logbook, a notebook of plain Markdown files.

  logbook serve --vault DIR --state DIR   Serve the notes in a folder
  logbook key --state DIR                 Make a new access key, sign every device out and remove all passkeys
  logbook agent add NAME --state DIR      Let an AI agent read the notes, and print its key
  logbook agent remove NAME --state DIR   Take the key away
  logbook agent list --state DIR
  logbook version

Options for serve
  --listen ADDRESS   Where to listen (127.0.0.1:1248)
  --entries FOLDER   Folder for new entries, inside the vault (Logs). Use . for the vault itself

Options for agent add
  --only FOLDERS     Only these folders, like Projects,Logs
  --write            It can also change notes. Without this it can only read

More at https://logbook.starbayhq.com
`

func main() {
	if err := run(os.Args[1:]); err != nil {
		fmt.Fprintln(os.Stderr, "logbook:", err)
		os.Exit(1)
	}
}

func run(args []string) error {
	if len(args) == 0 {
		args = []string{"help"}
	}
	flags := flag.NewFlagSet("logbook "+args[0], flag.ContinueOnError)
	flags.Usage = func() { fmt.Fprint(os.Stderr, usage) }
	stateDir := flags.String("state", "", "")
	switch args[0] {
	case "serve":
		vaultDir := flags.String("vault", "", "")
		listen := flags.String("listen", "127.0.0.1:1248", "")
		logs := flags.String("entries", "Logs", "")
		if err := parse(flags, args[1:]); err != nil {
			return ignoreHelp(err)
		}
		if *vaultDir == "" || *stateDir == "" {
			return errors.New("serve needs --vault and --state")
		}
		return serve(*vaultDir, *stateDir, *listen, *logs)
	case "key":
		if err := parse(flags, args[1:]); err != nil {
			return ignoreHelp(err)
		}
		if *stateDir == "" {
			return errors.New("key needs --state")
		}
		state, err := server.OpenState(*stateDir)
		if err != nil {
			return err
		}
		passkeys, err := state.Passkeys()
		if err != nil {
			return err
		}
		key, err := state.NewKey()
		if err != nil {
			return err
		}
		fmt.Println(key)
		if len(passkeys) > 0 {
			fmt.Fprintln(os.Stderr, "The passkeys do not work any more. Sign in with this key, and add them again in Settings.")
		}
		return nil
	case "agent":
		return agent(args[1:])
	case "version", "--version":
		fmt.Println("logbook", version())
		return nil
	case "help", "--help", "-h":
		fmt.Print(usage)
		return nil
	}
	return fmt.Errorf("there is no command %q. Try logbook help", args[0])
}

// version is the tag or the commit it was built from. Go writes that into the program.
func version() string {
	info, _ := debug.ReadBuildInfo()
	return info.Main.Version
}

func agent(args []string) error {
	if len(args) == 0 {
		return errors.New("say what to do: agent add, agent remove or agent list")
	}
	do, name, rest := args[0], "", args[1:]
	if do != "list" && len(rest) > 0 && !strings.HasPrefix(rest[0], "-") {
		name, rest = rest[0], rest[1:]
	}
	flags := flag.NewFlagSet("logbook agent", flag.ContinueOnError)
	flags.Usage = func() { fmt.Fprint(os.Stderr, usage) }
	stateDir := flags.String("state", "", "")
	var only []string
	flags.Func("only", "", func(list string) error {
		for folder := range strings.SplitSeq(list, ",") {
			if folder = strings.Trim(folder, "/ "); folder != "" {
				only = append(only, folder)
			}
		}
		if only == nil {
			return errors.New("it needs at least one folder")
		}
		return nil
	})
	write := flags.Bool("write", false, "")
	old := flags.Bool("read-only", false, "")
	if err := parse(flags, rest); err != nil {
		return ignoreHelp(err)
	}
	if *old {
		return errors.New("there is no --read-only any more, because a new agent can only read. Leave it out, or use --write for an agent that also changes notes")
	}
	if *stateDir == "" || do != "list" && name == "" {
		return fmt.Errorf("agent %s needs --state, and a name unless it is list", do)
	}
	state, err := server.OpenState(*stateDir)
	if err != nil {
		return err
	}
	switch do {
	case "add":
		one := server.Agent{Name: name, Added: time.Now().UTC().Truncate(time.Second), ReadOnly: !*write, Only: only}
		key, err := state.AddAgent(one)
		if err != nil {
			return err
		}
		fmt.Println(key)
		hint := ""
		if one.ReadOnly {
			hint = " To let it change them too, run the same command again with --write."
		}
		fmt.Fprintf(os.Stderr, "%s.%s\n", may(one), hint) // apart from the key, for whoever hands that on
		return nil
	case "remove":
		return state.RemoveAgent(name)
	case "list":
		agents, err := state.Agents()
		for _, one := range agents {
			fmt.Printf("%s, since %s\n", may(one), one.Added.Format("2006-01-02"))
		}
		return err
	}
	return fmt.Errorf("there is no command agent %s", do)
}

// may says what an agent can do, in the words of the app.
func may(one server.Agent) string {
	can, notes := "read and change", "all notes"
	if one.ReadOnly {
		can = "only read"
	}
	if one.Only != nil {
		notes = strings.Join(one.Only, ", ")
	}
	return one.Name + " can " + can + " " + notes
}

func parse(flags *flag.FlagSet, args []string) error {
	if err := flags.Parse(args); err != nil {
		return err
	}
	if flags.NArg() > 0 {
		return fmt.Errorf("unexpected %q", flags.Arg(0))
	}
	return nil
}

func ignoreHelp(err error) error {
	if errors.Is(err, flag.ErrHelp) {
		return nil
	}
	return err
}

func serve(vaultDir, stateDir, listen, logs string) error {
	log := slog.New(slog.NewTextHandler(os.Stderr, nil))
	notes, err := vault.Open(vaultDir, logs, filepath.Join(stateDir, "history"))
	if err != nil {
		return err
	}
	defer notes.Close()
	state, err := server.OpenState(stateDir)
	if err != nil {
		return err
	}
	if _, err := fs.Stat(web.Files(), "index.html"); err != nil {
		return errors.New("this build has no app in it. Run pnpm build in web/ first")
	}
	app, err := server.New(notes, state, web.Files(), log)
	if err != nil {
		return err
	}
	listener, err := net.Listen("tcp", listen)
	if err != nil {
		return err
	}
	hasKey, err := state.HasKey()
	if err != nil {
		return err
	}
	if !hasKey {
		// A service's output is kept in a log, where a key does not belong.
		if info, err := os.Stderr.Stat(); err == nil && info.Mode()&os.ModeCharDevice != 0 {
			key, err := state.NewKey()
			if err != nil {
				return err
			}
			fmt.Fprintf(os.Stderr, "\n  Access key: %s\n  Keep it in your password manager. It is not shown again.\n\n", key)
		} else {
			log.Warn("there is no access key yet. Run logbook key with the same --state")
		}
	}
	if at, ok := listener.Addr().(*net.TCPAddr); ok && !at.IP.IsLoopback() {
		log.Warn("other machines can reach this address, and nothing encrypts what they send. See docs/server.md")
	}
	log.Info("Logbook is ready", "address", "http://"+listener.Addr().String(), "version", version())
	go func() {
		for ; ; time.Sleep(24 * time.Hour) {
			if err := notes.Sweep(time.Now()); err != nil {
				reason, _ := errors.AsType[syscall.Errno](err) // without the path it was about
				log.Error("the history of the notes could not be tidied up", "reason", reason.Error())
			}
		}
	}()

	ctx, stop := signal.NotifyContext(context.Background(), os.Interrupt, syscall.SIGTERM)
	defer stop()
	srv := &http.Server{
		BaseContext:       func(net.Listener) context.Context { return ctx }, // so nobody waits when it stops
		Handler:           app,
		ReadHeaderTimeout: 10 * time.Second,
		ReadTimeout:       2 * time.Minute,
		WriteTimeout:      2 * time.Minute,
		IdleTimeout:       2 * time.Minute,
		MaxHeaderBytes:    32 << 10,
		ErrorLog:          slog.NewLogLogger(log.Handler(), slog.LevelWarn),
	}
	done := make(chan error, 1)
	go func() { done <- srv.Serve(listener) }()
	select {
	case err := <-done:
		return err
	case <-ctx.Done():
	}
	// Let a save that has started finish.
	last, cancel := context.WithTimeout(context.Background(), 10*time.Second)
	defer cancel()
	return srv.Shutdown(last)
}
