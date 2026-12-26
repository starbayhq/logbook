//go:build !linux && !darwin && !freebsd

package vault

import "math"

func (v *Vault) free() float64 { return math.Inf(1) }
