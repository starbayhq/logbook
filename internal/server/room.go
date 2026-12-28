package server

import (
	"errors"
	"fmt"
	"strings"
	"syscall"
	"time"

	"github.com/starbayhq/logbook/internal/vault"
)

// What agents may add. One that runs wild, or that a text in a note has talked into it,
// could fill the disk otherwise, and then nothing on that computer works any more. The
// owner has no such limit.

const (
	most    = 1 << 30  // bytes that one agent may add at once. The same comes back in a day
	reserve = 1 << 30  // bytes of the disk that agents leave free
	least   = 16 << 10 // for each file and folder, because a disk takes only so many
	deepest = 32       // folders that a path can have when agents make them
)

// spent is what an agent has added and what is not forgotten yet, which takes a day.
type spent struct {
	size int64
	at   time.Time
}

// charge comes before every change of an agent. It counts what is about to be put at p, and
// the folders on the way there, as they may be new. If that is too much, it counts nothing. If
// nothing came of it, back takes the reason and forgets it again, but not after an error of the
// system, because a part of it may be there then.
func (d *desk) charge(p string, size int64) (back func(error), err error) {
	if err := d.still(); err != nil {
		return nil, err
	}
	if d.owners(p) {
		return nil, onlyOwner
	}
	size += int64(1+min(strings.Count(p, "/"), deepest)) * least
	if d.free() < reserve+maxFile { // the same for every size, or an agent could find out how much is left
		d.log.Warn("the disk is nearly full, so agents can change nothing")
		return nil, advice("The server's disk is nearly full. Nothing was changed. Tell the owner.")
	}
	const day = float64(24 * time.Hour)
	d.mu.Lock()
	defer d.mu.Unlock()
	now, one := d.now(), d.spent[d.agent.Hash]
	one.size = max(0, one.size-int64(max(0, float64(now.Sub(one.at)))/day*most))
	one.at = now
	if over := one.size + size - most; over > 0 {
		d.log.Warn("an agent has added as much as it may for now", "agent", d.agent.Name)
		return nil, advice(fmt.Sprintf("Nothing was changed. You used up the room that one agent has for its changes, 1 GB. It comes back slowly, enough for this in %d min. If that is too late, tell the owner.",
			int(float64(over)/most*day/float64(time.Minute))+1))
	}
	one.size += size
	d.spent[d.agent.Hash] = one
	return func(why error) {
		if _, ok := errors.AsType[syscall.Errno](why); ok {
			return
		}
		d.mu.Lock()
		defer d.mu.Unlock()
		one := d.spent[d.agent.Hash]
		one.size = max(0, one.size-size)
		d.spent[d.agent.Hash] = one
	}, nil
}

// save counts all of the text, also if only a word is new.
func (d *desk) save(p, base, text string, links bool) (vault.Note, error) {
	back, err := d.charge(p, int64(len(text)))
	if err != nil {
		return vault.Note{}, err
	}
	saved, err := d.vault.SaveBy(vault.Writer{Agent: d.agent.Name, Links: links}, p, base, text)
	if saved.Step == "" { // it was refused, or is like this already
		back(err)
	}
	return saved, err
}
