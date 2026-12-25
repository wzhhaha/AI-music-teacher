// 给同步服务器做一张自签的证书。手机不看它是谁发的，只看指纹和配对时二维码里的是不是同一个。
import { createHash, createSign, generateKeyPairSync, randomBytes } from 'node:crypto'

const der = (tag: number, ...parts: Buffer[]) => {
  const body = Buffer.concat(parts)
  const n = body.length
  return Buffer.concat([Buffer.from([tag, ...(n < 128 ? [n] : n < 256 ? [0x81, n] : [0x82, n >> 8, n & 255])]), body])
}
const seq = (...parts: Buffer[]) => der(0x30, ...parts)
const oid = (hex: string) => der(6, Buffer.from(hex, 'hex'))
const time = (s: string) => der(0x17, Buffer.from(s))

/** 返回私钥和证书（都是 PEM），以及证书的 SHA-256 指纹。 */
export function makeCert(name: string) {
  const { publicKey, privateKey } = generateKeyPairSync('ec', { namedCurve: 'prime256v1' })
  const sha256 = seq(oid('2a8648ce3d040302')) // ecdsa-with-SHA256
  const who = seq(der(0x31, seq(oid('550403'), der(0x0c, Buffer.from(name)))))
  const serial = der(2, Buffer.concat([Buffer.from([1]), randomBytes(8)]))
  const body = seq(der(0xa0, der(2, Buffer.from([2]))), serial, sha256, who, seq(time('250101000000Z'), time('491231235959Z')), who, publicKey.export({ type: 'spki', format: 'der' }))
  const cert = seq(body, sha256, der(3, Buffer.from([0]), createSign('SHA256').update(body).sign(privateKey)))
  return {
    key: privateKey.export({ type: 'pkcs8', format: 'pem' }) as string,
    cert: `-----BEGIN CERTIFICATE-----\n${cert.toString('base64').replace(/.{64}(?=.)/g, '$&\n')}\n-----END CERTIFICATE-----\n`,
    pin: createHash('sha256').update(cert).digest('hex'),
  }
}
