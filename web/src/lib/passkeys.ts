// How a browser asks the device for a passkey. The device wants a finger, a face
// or a PIN first, and never gives its private key away.
import { addPasskey, allowPasskey, askPasskey, signInPasskey, type Passkey } from './api.ts'

/** The device gave no passkey. The message says why. */
export class NoPasskey extends Error {}

/** A passkey belongs to a host name, so an address made of numbers has none. */
export const possible = () => isSecureContext && 'getPublicKey' in (window.AuthenticatorAttestationResponse?.prototype ?? {})
  && !/^\[|^[\d.]+$/.test(location.hostname)

const base64 = (data: ArrayBuffer) => btoa(String.fromCharCode(...new Uint8Array(data)))
const plain = (text: string) => Uint8Array.from(atob(text), letter => letter.charCodeAt(0))
const utf8 = (text: string) => new TextEncoder().encode(text)
const timeout = 5 * 60_000 // as long as a challenge lasts

async function prompt(asked: Promise<Credential | null>) {
  try { return await asked as PublicKeyCredential } catch (error) {
    throw new NoPasskey((error as Error).name === 'InvalidStateError' ? 'This device has a passkey for this address already.'
      : 'The device gave no passkey. Try again, or use the access key.')
  }
}

export async function usePasskey() {
  const challenge = utf8(await askPasskey())
  const { rawId, response } = await prompt(navigator.credentials.get({ publicKey: { challenge, timeout, userVerification: 'required' } }))
  const { clientDataJSON, authenticatorData, signature } = response as AuthenticatorAssertionResponse
  await signInPasskey({ id: base64(rawId), client: base64(clientDataJSON), device: base64(authenticatorData), signature: base64(signature) })
}

/** Gives all passkeys, with the new one. */
export async function makePasskey(vault: string, key: string, name: string, all: Passkey[]) {
  const challenge = utf8(await allowPasskey(vault, key))
  const { rawId, response } = await prompt(navigator.credentials.create({ publicKey: {
    challenge, timeout,
    rp: { name: 'Starbay Logbook' },
    user: { id: utf8(vault), name: 'Logbook', displayName: 'Logbook' }, // the notebook's ID is random
    pubKeyCredParams: [{ type: 'public-key', alg: -7 }, { type: 'public-key', alg: -257 }], // ES256 and RS256
    authenticatorSelection: { residentKey: 'required', userVerification: 'required' },
    excludeCredentials: all.filter(one => one.origin === location.origin).map(one => ({ type: 'public-key', id: plain(one.id) })),
  } }))
  const made = response as AuthenticatorAttestationResponse
  return addPasskey(vault, { id: base64(rawId), client: base64(made.clientDataJSON), device: base64(made.getAuthenticatorData()), public: base64(made.getPublicKey()!), name })
}

const BROWSERS = [['Edg', 'Edge'], ['OPR', 'Opera'], ['Samsung', 'Samsung Internet'], ['Firefox|FxiOS', 'Firefox'], ['Chrome|CriOS', 'Chrome'], ['Safari', 'Safari']]
const SYSTEMS = [['Android', 'Android'], ['iPhone', 'iPhone'], ['iPad', 'iPad'], ['Windows', 'Windows'], ['Mac', 'Mac'], ['CrOS', 'ChromeOS'], ['Linux', 'Linux']]

/** Such as "Chrome on Android". */
export function deviceName(agent = navigator.userAgent) {
  const [browser, system] = [BROWSERS, SYSTEMS].map(all => all.find(([mark]) => new RegExp(mark).test(agent))?.[1])
  return `${browser ?? 'Browser'}${system ? ' on ' + system : ''}`
}
