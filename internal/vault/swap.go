//go:build !linux || !(amd64 || arm64)

package vault

import (
	"errors"
	"os"
)

func exchange(*os.File, string, string) error { return errors.ErrUnsupported }
