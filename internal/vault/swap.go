//go:build !linux || !(amd64 || arm64)

package vault

import (
	"errors"
	"os"
)

func exchange(*os.File, string, string) error { return errors.ErrUnsupported }

// As with moveFolder, Root.Rename checks for an existing directory. On
// these systems an outside program can still make an empty one in between.
func publish(root *os.Root, from, to string) error { return root.Rename(from, to) }
