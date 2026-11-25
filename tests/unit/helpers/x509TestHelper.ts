import crypto from 'node:crypto'

function derLength(len: number): Buffer {
  if (len < 0x80) return Buffer.from([len])
  const bytes: number[] = []
  let v = len
  while (v > 0) {
    bytes.unshift(v & 0xff)
    v >>= 8
  }
  return Buffer.from([0x80 | bytes.length, ...bytes])
}

function derTag(tag: number, content: Buffer): Buffer {
  return Buffer.concat([Buffer.from([tag]), derLength(content.length), content])
}

function derSeq(items: Buffer[]): Buffer {
  return derTag(0x30, Buffer.concat(items))
}

function derSet(items: Buffer[]): Buffer {
  return derTag(0x31, Buffer.concat(items))
}

function derInt(value: number | Buffer): Buffer {
  let buf = typeof value === 'number' ? Buffer.from([value]) : Buffer.from(value)
  if (buf[0] & 0x80) {
    buf = Buffer.concat([Buffer.from([0x00]), buf])
  }
  return derTag(0x02, buf)
}

function derOid(oid: string): Buffer {
  const parts = oid.split('.').map(Number)
  const out: number[] = [parts[0] * 40 + parts[1]]
  for (let i = 2; i < parts.length; i++) {
    let v = parts[i]
    const enc: number[] = [v & 0x7f]
    v >>= 7
    while (v > 0) {
      enc.unshift((v & 0x7f) | 0x80)
      v >>= 7
    }
    out.push(...enc)
  }
  return derTag(0x06, Buffer.from(out))
}

function derUtf8(text: string): Buffer {
  return derTag(0x0c, Buffer.from(text, 'utf8'))
}

function derUtcTime(date: Date): Buffer {
  const pad = (n: number) => String(n).padStart(2, '0')
  const yy = pad(date.getUTCFullYear() % 100)
  const mm = pad(date.getUTCMonth() + 1)
  const dd = pad(date.getUTCDate())
  const hh = pad(date.getUTCHours())
  const mi = pad(date.getUTCMinutes())
  const ss = pad(date.getUTCSeconds())
  return derTag(0x17, Buffer.from(`${yy}${mm}${dd}${hh}${mi}${ss}Z`, 'ascii'))
}

function derBitString(bytes: Buffer): Buffer {
  return derTag(0x03, Buffer.concat([Buffer.from([0x00]), bytes]))
}

function derNameCN(cn: string): Buffer {
  return derSeq([derSet([derSeq([derOid('2.5.4.3'), derUtf8(cn)])])])
}

const SHA256_WITH_RSA_ALG = derSeq([derOid('1.2.840.113549.1.1.11'), Buffer.from([0x05, 0x00])])

export interface SyntheticCertOptions {
  commonName: string
  issuerName: string
  issuerPrivateKey: crypto.KeyObject
  subjectPublicKey: crypto.KeyObject
  notBefore: Date
  notAfter: Date
  isCa?: boolean
  sanDnsNames?: string[]
  serial?: number
}

export function buildSyntheticX509Pem(opts: SyntheticCertOptions): string {
  const spkiDer = opts.subjectPublicKey.export({ type: 'spki', format: 'der' })
  const extensions: Buffer[] = []

  if (opts.isCa) {
    extensions.push(
      derSeq([
        derOid('2.5.29.19'), // basicConstraints
        Buffer.from([0x01, 0x01, 0xff]), // critical = true
        derTag(0x04, derSeq([Buffer.from([0x01, 0x01, 0xff])])), // cA = true
      ]),
    )
  }

  if (opts.sanDnsNames && opts.sanDnsNames.length > 0) {
    const sanEntries = opts.sanDnsNames.map((dns) => derTag(0x82, Buffer.from(dns, 'ascii')))
    extensions.push(
      derSeq([
        derOid('2.5.29.17'), // subjectAltName
        derTag(0x04, derSeq(sanEntries)),
      ]),
    )
  }

  const tbsItems: Buffer[] = [
    derTag(0xa0, derInt(2)), // v3
    derInt(opts.serial ?? 1),
    SHA256_WITH_RSA_ALG,
    derNameCN(opts.issuerName),
    derSeq([derUtcTime(opts.notBefore), derUtcTime(opts.notAfter)]),
    derNameCN(opts.commonName),
    Buffer.from(spkiDer),
  ]

  if (extensions.length > 0) {
    tbsItems.push(derTag(0xa3, derSeq(extensions)))
  }

  const tbs = derSeq(tbsItems)
  const signature = crypto.sign('sha256', tbs, opts.issuerPrivateKey)
  const certDer = derSeq([tbs, SHA256_WITH_RSA_ALG, derBitString(signature)])
  const b64 = certDer.toString('base64').match(/.{1,64}/g)?.join('\n') ?? ''
  return `-----BEGIN CERTIFICATE-----\n${b64}\n-----END CERTIFICATE-----\n`
}
