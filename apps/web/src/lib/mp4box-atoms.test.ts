import { describe, expect, it } from 'vitest'
import type { ISOFile } from 'mp4box'
import {
  extractStandardMetadata,
  extractThumbnailFromFile,
  getIlstBox,
  parseIlstMetadata,
} from './mp4box-atoms'

const atomKey = (code: string) =>
  Array.from(code).reduce((value, char) => (value << 8) | char.charCodeAt(0), 0)

const dataAtom = (type: number, payload: Uint8Array) => {
  const data = new Uint8Array(8 + payload.length)
  const view = new DataView(data.buffer)
  view.setUint32(0, type)
  data.set(payload, 8)
  return data
}

const textDataAtom = (type: number, text: string) => dataAtom(type, new TextEncoder().encode(text))

const header = (value: string) => {
  const bytes = new TextEncoder().encode(value)
  const data = new Uint8Array(4 + bytes.length)
  data.set(bytes, 4)
  return data
}

const jpegBytes = () => Uint8Array.from([0xff, 0xd8, 0xff, 0xe0, 1, 2, 3, 4])
const pngBytes = () => Uint8Array.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 1, 2, 3, 4])

describe('parseIlstMetadata', () => {
  it('reads decoded values from ilst.list and skips empty ones', () => {
    const metadata = parseIlstMetadata({
      list: {
        [atomKey('©nam')]: { value: 'Title' },
        [atomKey('©ART')]: { value: 'Artist' },
        [atomKey('©gen')]: { value: '' },
      },
    })

    expect(metadata).toEqual({ '©nam': 'Title', '©ART': 'Artist' })
  })

  it('extracts values from ilst.boxes using all supported box shapes', () => {
    const metadata = parseIlstMetadata({
      boxes: [
        { type: 'desc', value: 'Decoded value' },
        {
          type: 'ldes',
          boxes: [{ type: 'data', data: textDataAtom(1, 'Long description') }],
        },
        { type: 'keyw', data: textDataAtom(1, 'one, two') },
        { type: 'catg', data: new TextEncoder().encode('raw') },
        { type: 'desc', value: 'ignored duplicate' },
        { type: 'empty' },
      ],
    })

    expect(metadata).toEqual({
      desc: 'Decoded value',
      ldes: 'Long description',
      keyw: 'one, two',
      catg: 'raw',
    })
  })

  it('decodes UTF-16 and unknown data types through fallbacks', () => {
    const utf16 = Uint8Array.from([0x41, 0x00, 0x42, 0x00])
    const metadata = parseIlstMetadata({
      boxes: [
        { type: 'utf16', data: dataAtom(2, utf16) },
        { type: 'unknown', data: textDataAtom(99, 'fallback') },
      ],
    })

    expect(metadata).toEqual({ utf16: 'AB', unknown: 'fallback' })
  })

  it('parses custom iTunes keys with and without a namespace', () => {
    const metadata = parseIlstMetadata({
      boxes: [
        {
          type: '----',
          boxes: [
            { type: 'mean', data: header('com.apple.iTunes') },
            { type: 'name', data: header('youtube_id') },
            { type: 'data', data: textDataAtom(1, 'yt-123') },
          ],
        },
        {
          type: '----',
          boxes: [
            { type: 'name', data: header('source') },
            { type: 'data', data: textDataAtom(1, 'custom-source') },
          ],
        },
        {
          type: '----',
          boxes: [{ type: 'name', data: header('empty') }],
        },
        { type: '----' },
      ],
    })

    expect(metadata._custom).toEqual({
      'com.apple.iTunes:youtube_id': 'yt-123',
      source: 'custom-source',
    })
  })

  it('returns an empty object for missing or invalid input', () => {
    expect(parseIlstMetadata(null)).toEqual({})
    expect(parseIlstMetadata({ boxes: [{ type: 'empty' }] })).toEqual({})
  })
})

describe('getIlstBox', () => {
  const ilst = { list: {} }

  it('navigates moov → udta → meta → ilst', () => {
    expect(getIlstBox({ moov: { udta: { meta: { ilst } } } } as unknown as ISOFile)).toBe(ilst)
  })

  it('returns null when any box in the path is missing', () => {
    expect(getIlstBox({} as ISOFile)).toBeNull()
    expect(getIlstBox({ moov: {} } as unknown as ISOFile)).toBeNull()
    expect(getIlstBox({ moov: { udta: {} } } as unknown as ISOFile)).toBeNull()
    expect(getIlstBox({ moov: { udta: { meta: {} } } } as unknown as ISOFile)).toBeNull()
  })

  it('returns null when navigating throws', () => {
    const file = {
      get moov() {
        throw new Error('bad box')
      },
    } as unknown as ISOFile
    expect(getIlstBox(file)).toBeNull()
  })
})

describe('extractStandardMetadata', () => {
  it('reads text boxes and direct udta properties', () => {
    const withLanguagePrefix = (text: string) =>
      Uint8Array.from([0, 0, ...new TextEncoder().encode(text)])

    const metadata = extractStandardMetadata({
      moov: {
        udta: {
          boxes: [
            { type: 'titl', size: 10, data: withLanguagePrefix('Title') },
            { type: 'auth', size: 10, data: new Uint8Array([0]) },
            { type: 'dscp', size: 10 },
          ],
          titl: 'Direct title',
          yrrc: '2017',
          ignored: 'nope',
        },
      },
    } as unknown as ISOFile)

    expect(metadata).toEqual({
      titl: 'Direct title',
      yrrc: '2017',
    })
  })

  it('returns empty metadata without moov or udta', () => {
    expect(extractStandardMetadata({} as ISOFile)).toEqual({})
    expect(extractStandardMetadata({ moov: {} } as unknown as ISOFile)).toEqual({})
  })
})

describe('extractThumbnailFromFile', () => {
  it('extracts a JPEG cover from ilst.list', () => {
    const image = jpegBytes()
    const thumbnail = extractThumbnailFromFile({
      moov: {
        udta: {
          meta: {
            ilst: {
              list: {
                [atomKey('covr')]: { data: dataAtom(13, image) },
              },
            },
          },
        },
      },
    } as unknown as ISOFile)

    expect(thumbnail).toMatchObject({
      type: 'jpeg',
      source: 'ilst',
      data: image,
    })
    expect(thumbnail?.dataUrl).toBe(`data:image/jpeg;base64,${btoa(String.fromCharCode(...image))}`)
  })

  it('detects PNG covers in ilst.boxes when the data type is unknown', () => {
    const image = pngBytes()
    const thumbnail = extractThumbnailFromFile({
      moov: {
        udta: {
          meta: {
            ilst: {
              boxes: [{ type: 'covr', data: dataAtom(0, image) }],
            },
          },
        },
      },
    } as unknown as ISOFile)

    expect(thumbnail).toMatchObject({ type: 'png', source: 'ilst', data: image })
    expect(thumbnail?.dataUrl.startsWith('data:image/png;base64,')).toBe(true)
  })

  it('falls back to free and skip boxes with image data', () => {
    const image = new Uint8Array(120)
    image.set(jpegBytes(), 0)
    const thumbnail = extractThumbnailFromFile({
      boxes: [
        { type: 'free', data: new Uint8Array(20) },
        { type: 'skip', data: image },
      ],
    } as unknown as ISOFile)

    expect(thumbnail).toMatchObject({ type: 'jpeg', source: 'skip', data: image })
  })

  it('returns null for missing, tiny or non-image data', () => {
    expect(extractThumbnailFromFile({} as ISOFile)).toBeNull()
    expect(
      extractThumbnailFromFile({
        boxes: [
          { type: 'free', data: new Uint8Array(120).fill(1) },
          { type: 'skip', data: new Uint8Array(10) },
        ],
      } as unknown as ISOFile)
    ).toBeNull()
    expect(
      extractThumbnailFromFile({
        moov: { udta: { meta: { ilst: { boxes: [{ type: 'covr', data: new Uint8Array(4) }] } } } },
      } as unknown as ISOFile)
    ).toBeNull()
  })
})
