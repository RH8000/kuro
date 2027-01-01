/** Makes a certificate for this computer on the spot, so that there is no private key lying around in the repository. */

import { generateKeyPairSync, randomBytes, sign } from 'node:crypto'

/** One element of the format certificates are written in: what it is, how long it is, and what is in it. */
function element(tag: number, ...parts: Buffer[]): Buffer {
  const body = Buffer.concat(parts)
  const length = body.length < 128 ? [body.length] : body.length < 256 ? [0x81, body.length] : [0x82, body.length >> 8, body.length & 255]
  return Buffer.concat([Buffer.from([tag, ...length]), body])
}

const SEQUENCE = 0x30
const name = (hex: string) => element(0x06, Buffer.from(hex, 'hex'))
const date = (at: number) => element(0x17, Buffer.from(`${new Date(at).toISOString().replace(/\D/g, '').slice(2, 14)}Z`))

export function makeCertificate(): { cert: string; key: string } {
  const { publicKey, privateKey } = generateKeyPairSync('ec', { namedCurve: 'P-256' })
  // ECDSA with SHA-256, the common name, and the other names it is good for.
  const algorithm = element(SEQUENCE, name('2a8648ce3d040302'))
  const owner = element(SEQUENCE, element(0x31, element(SEQUENCE, name('550403'), element(0x0c, Buffer.from('localhost')))))
  const names = element(SEQUENCE, element(0x82, Buffer.from('localhost')), element(0x87, Buffer.from([127, 0, 0, 1])))
  const day = 86_400_000
  const content = element(
    SEQUENCE,
    element(0xa0, element(0x02, Buffer.from([2]))),
    element(0x02, Buffer.concat([Buffer.from([1]), randomBytes(8)])),
    algorithm,
    owner,
    element(SEQUENCE, date(Date.now() - day), date(Date.now() + day)),
    owner,
    publicKey.export({ type: 'spki', format: 'der' }),
    element(0xa3, element(SEQUENCE, element(SEQUENCE, name('551d11'), element(0x04, names))))
  )
  const whole = element(SEQUENCE, content, algorithm, element(0x03, Buffer.from([0]), sign('sha256', content, privateKey)))
  return {
    cert: `-----BEGIN CERTIFICATE-----\n${whole.toString('base64').match(/.{1,64}/g)!.join('\n')}\n-----END CERTIFICATE-----\n`,
    key: privateKey.export({ type: 'pkcs8', format: 'pem' }) as string
  }
}
