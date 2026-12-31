//go:build !linux || !(amd64 || arm64)

package vault

import "os"

func openListed(*os.File, string) (*os.File, os.FileInfo) { return nil, nil }
