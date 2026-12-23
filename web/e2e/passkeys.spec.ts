import type { Page } from '@playwright/test'
import { createServer, request } from 'node:http'
import type { AddressInfo } from 'node:net'
import { expect, safari, test, type Device, type Harbor } from './harbor.ts'
import { writeSample } from './sample.ts'

test.skip(safari, 'WebKit has no made-up authenticator for tests')

/** Passkeys need a host name, and an address made of numbers has none. */
const named = (harbor: Harbor) => harbor.url.replace('127.0.0.1', 'localhost')

/** A device with a finger that is always right, until it is told otherwise. */
async function finger({ context, page }: Device) {
  const chrome = await context.newCDPSession(page)
  await chrome.send('WebAuthn.enable')
  const { authenticatorId } = await chrome.send('WebAuthn.addVirtualAuthenticator', { options: {
    protocol: 'ctap2', transport: 'internal', hasResidentKey: true, hasUserVerification: true, isUserVerified: true, automaticPresenceSimulation: true,
  } })
  return (right: boolean) => chrome.send('WebAuthn.setUserVerified', { authenticatorId, isUserVerified: right })
}

const panel = (page: Page) => page.getByRole('dialog')
async function open(page: Page) {
  await page.getByRole('button', { name: 'Settings' }).first().click()
  await page.getByRole('tab', { name: 'Passkeys' }).click()
  await expect(panel(page).getByRole('listitem')).not.toHaveCount(0)
}
async function add(page: Page, key: string) {
  await panel(page).getByRole('button', { name: 'Add a passkey…' }).click()
  await panel(page).getByLabel('Your access key').fill(key)
  await page.keyboard.press('Enter')
}
async function signOut(page: Page) {
  await page.getByRole('button', { name: 'Settings' }).first().click()
  await page.getByRole('button', { name: 'Sign out…' }).click()
  await page.getByRole('button', { name: 'Sign out', exact: true }).click()
  await expect(page.getByLabel('Access key')).toBeVisible()
}
const withPasskey = (page: Page) => page.getByRole('button', { name: 'Sign in with a passkey' })

test('a passkey is added, signs in, and is removed', async ({ harbor }) => {
  writeSample(harbor.notes)
  const laptop = await harbor.device()
  const right = await finger(laptop)
  const asked = laptop.page.waitForResponse('**/api/session/passkey')
  await laptop.page.goto(named(harbor))
  await asked
  await expect(withPasskey(laptop.page)).toHaveCount(0) // there is none yet
  const page = await laptop.signIn(named(harbor) + '/log')

  await open(page)
  await expect(panel(page)).toContainText('There is no passkey yet.')
  await add(page, 'wrong')
  await expect(panel(page).getByRole('alert')).toHaveText('That is not the access key.')
  await right(false)
  await panel(page).getByLabel('Your access key').fill(harbor.key)
  await page.keyboard.press('Enter')
  await expect(panel(page).getByRole('alert')).toContainText('The device gave no passkey.')
  await right(true)
  await page.keyboard.press('Enter')
  await expect(panel(page).getByRole('listitem')).toContainText(/Chrome on \w+.*Not used yet/)
  await add(page, harbor.key)
  await expect(panel(page).getByRole('alert')).toHaveText('This device has a passkey for this address already.')
  await panel(page).getByRole('button', { name: 'Close' }).click()

  await signOut(page)
  await right(false)
  await withPasskey(page).click()
  await expect(page.getByRole('alert')).toContainText('The device gave no passkey.')
  await right(true)
  await withPasskey(page).click()
  await expect(page.locator('.sync')).toHaveText('Synced')

  const old = await (await laptop.context.newPage()).goto(named(harbor) + '/api/session/passkey').then(answer => answer!.json())
  expect(old.challenge).not.toBe('')
  await open(page)
  await expect(panel(page).getByRole('listitem')).toContainText('Last used')
  await panel(page).getByRole('button', { name: /^Remove Chrome/ }).click()
  await panel(page).getByRole('button', { name: 'Remove', exact: true }).click()
  await expect(panel(page)).toContainText('There is no passkey yet.')
  await panel(page).getByRole('button', { name: 'Close' }).click()
  await signOut(page)
  await expect(withPasskey(page)).toHaveCount(0)
  // A page that was open before still has the button, and gets nothing with it.
  await page.route('**/api/session/passkey', (route, ask) => ask.method() === 'GET' ? route.fulfill({ json: old }) : route.fallback())
  await page.reload()
  await withPasskey(page).click()
  await expect(page.getByRole('alert')).toContainText('It may have been removed')
  expect(laptop.problems).toEqual([])
})

test('an app on another port cannot use the passkey', async ({ harbor }) => {
  writeSample(harbor.notes)
  const laptop = await harbor.device()
  await finger(laptop)
  const page = await laptop.signIn(named(harbor) + '/log')
  await open(page)
  await add(page, harbor.key)
  await expect(panel(page)).toContainText('Not used yet')

  const other = createServer((_, answer) => { answer.setHeader('Content-Type', 'text/html'); answer.end('<!doctype html>hello') })
  await new Promise<void>(resolve => other.listen(0, '127.0.0.1', resolve))
  const host = `localhost:${(other.address() as AddressInfo).port}`
  const { challenge } = await (await fetch(named(harbor) + '/api/session/passkey')).json()
  await page.goto(`http://${host}/`)
  // The browser gives it the passkey, because the host name is the same.
  const proof = await page.evaluate(async challenge => {
    const base64 = (data: ArrayBuffer) => btoa(String.fromCharCode(...new Uint8Array(data)))
    const got = await navigator.credentials.get({ publicKey: { challenge: new TextEncoder().encode(challenge), userVerification: 'required' } }) as PublicKeyCredential
    const { clientDataJSON, authenticatorData, signature } = got.response as AuthenticatorAssertionResponse
    return JSON.stringify({ id: base64(got.rawId), client: base64(clientDataJSON), device: base64(authenticatorData), signature: base64(signature) })
  }, challenge)
  other.close()
  for (const pretended of [host, new URL(named(harbor)).host]) {
    const status = await new Promise(resolve => {
      request(harbor.url + '/api/session/passkey', { method: 'POST', headers: { Host: pretended, 'Content-Type': 'application/json' } }, answer => resolve(answer.resume().statusCode)).end(proof)
    })
    expect(status).toBe(403)
  }
})

test('an address made of numbers has no passkeys', async ({ harbor }) => {
  writeSample(harbor.notes)
  const page = await (await harbor.device()).signIn()
  await open(page)
  await expect(panel(page)).toContainText('You cannot add one here.')
  await expect(panel(page).getByRole('button', { name: 'Add a passkey…' })).toHaveCount(0)
})
