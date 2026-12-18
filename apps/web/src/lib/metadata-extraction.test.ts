import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { Movie } from 'mp4box'
import { extractMetadataFromFile, extractMetadataFromUrl } from './metadata-extraction'

interface FakeMp4Box {
  onError?: (error: unknown) => void
  onReady?: (info: Movie) => void
  appendBuffer: ReturnType<typeof vi.fn>
  flush: ReturnType<typeof vi.fn>
}

const mocks = vi.hoisted(() => ({
  getIlstBox: vi.fn(),
  parseIlstMetadata: vi.fn(),
  extractStandardMetadata: vi.fn(),
  extractThumbnailFromFile: vi.fn(),
  createFile: vi.fn(),
}))

vi.mock('./mp4box-atoms', () => ({
  getIlstBox: mocks.getIlstBox,
  parseIlstMetadata: mocks.parseIlstMetadata,
  extractStandardMetadata: mocks.extractStandardMetadata,
  extractThumbnailFromFile: mocks.extractThumbnailFromFile,
}))

vi.mock('mp4box', () => ({ createFile: mocks.createFile }))

const ftypBytes = Uint8Array.from([0, 0, 0, 24, 0x66, 0x74, 0x79, 0x70])
const localTimestamp = (year: number, month = 1, day = 1) =>
  Math.floor(new Date(year, month - 1, day).getTime() / 1000)

const createdFiles: FakeMp4Box[] = []
const createFakeFile = (): FakeMp4Box => {
  const file: FakeMp4Box = {
    appendBuffer: vi.fn(),
    flush: vi.fn(),
  }
  file.flush.mockImplementation(() => file.onReady?.({} as Movie))
  createdFiles.push(file)
  return file
}

const extractWithRaw = async (
  raw: Record<string, unknown> | null,
  standard: Record<string, string> = {},
  thumbnail: unknown = null
) => {
  if (raw) {
    mocks.getIlstBox.mockReturnValue({})
    mocks.parseIlstMetadata.mockReturnValue(raw)
  } else {
    mocks.getIlstBox.mockReturnValue(null)
  }
  mocks.extractStandardMetadata.mockReturnValue(standard)
  mocks.extractThumbnailFromFile.mockReturnValue(thumbnail)
  return extractMetadataFromFile(new File([ftypBytes], 'clip.mp4'))
}

beforeEach(() => {
  for (const mock of Object.values(mocks)) mock.mockReset()
  mocks.createFile.mockImplementation(createFakeFile)
  createdFiles.length = 0
})

afterEach(() => {
  vi.unstubAllGlobals()
  vi.restoreAllMocks()
})

describe('extractMetadataFromFile', () => {
  it('maps iTunes metadata, dates, tags and thumbnails', async () => {
    const thumbnail = {
      type: 'jpeg' as const,
      data: new Uint8Array([1, 2]),
      dataUrl: 'data:image/jpeg;base64,AQI=',
      source: 'ilst' as const,
    }
    mocks.extractThumbnailFromFile.mockReturnValue(thumbnail)

    const result = await extractWithRaw(
      {
        '©nam': 'Video title',
        '©ART': 'Channel',
        '©day': '20170307',
        '©alb': 'Album',
        '©gen': 'Genre',
        '©cmt': 'Comment',
        ldes: 'Long description',
        desc: 'Short description',
        keyw: 'one, two; three ',
      },
      {},
      thumbnail
    )

    expect(result).toMatchObject({
      title: 'Video title',
      channel: 'Channel',
      publishAt: localTimestamp(2017, 3, 7),
      album: 'Album',
      genre: 'Genre',
      comment: 'Comment',
      description: 'Long description',
      tags: ['one', 'two', 'three'],
      thumbnail,
    })
  })

  it('parses alternate date formats and ignores unparseable dates', async () => {
    expect((await extractWithRaw({ '©day': '2017-03-07' })).publishAt).toBe(
      localTimestamp(2017, 3, 7)
    )
    expect((await extractWithRaw({ '©day': '2017' })).publishAt).toBe(localTimestamp(2017))
    expect((await extractWithRaw({ '©day': 'not a date' })).publishAt).toBeUndefined()
    expect((await extractWithRaw({ desc: 'Short only' })).description).toBe('Short only')
  })

  it('falls back to standard MP4 metadata without overriding iTunes fields', async () => {
    const result = await extractWithRaw(
      { '©nam': 'iTunes title' },
      {
        titl: 'Standard title',
        auth: 'Standard author',
        dscp: 'Standard description',
        cprt: 'Standard comment',
        yrrc: '2017',
        albm: 'Standard album',
      }
    )

    expect(result).toMatchObject({
      title: 'iTunes title',
      channel: 'Standard author',
      description: 'Standard description',
      comment: 'Standard comment',
      publishAt: localTimestamp(2017),
      album: 'Standard album',
    })
  })

  it('rejects files without an ftyp box before parsing', async () => {
    const result = await extractMetadataFromFile(
      new File([new TextEncoder().encode('not an mp4 file')], 'bad.mp4')
    )

    expect(result).toEqual({})
    expect(createdFiles[0].appendBuffer).not.toHaveBeenCalled()
  })

  it('resolves empty metadata on MP4Box errors and extraction exceptions', async () => {
    mocks.createFile.mockImplementationOnce(() => {
      const file = createFakeFile()
      file.flush.mockImplementation(() => file.onError?.(new Error('bad box')))
      return file
    })
    expect(await extractMetadataFromFile(new File([ftypBytes], 'clip.mp4'))).toEqual({})

    mocks.getIlstBox.mockReturnValue({})
    mocks.parseIlstMetadata.mockImplementation(() => {
      throw new Error('parse failed')
    })
    expect(await extractMetadataFromFile(new File([ftypBytes], 'clip.mp4'))).toEqual({})
  })
})

describe('extractMetadataFromUrl', () => {
  it('parses metadata from a 206 range response', async () => {
    const arrayBuffer = ftypBytes.buffer.slice(0)
    vi.stubGlobal(
      'fetch',
      vi.fn().mockResolvedValue({
        ok: true,
        status: 206,
        arrayBuffer: async () => arrayBuffer,
      })
    )
    mocks.getIlstBox.mockReturnValue({})
    mocks.parseIlstMetadata.mockReturnValue({ '©nam': 'Remote title', '©day': '2017' })
    mocks.extractStandardMetadata.mockReturnValue({})
    mocks.extractThumbnailFromFile.mockReturnValue(null)

    const result = await extractMetadataFromUrl('https://cdn.example/clip.mp4')

    expect(result).toMatchObject({
      title: 'Remote title',
      publishAt: localTimestamp(2017),
    })
    expect(fetch).toHaveBeenCalledWith(
      'https://cdn.example/clip.mp4',
      expect.objectContaining({
        headers: { Range: `bytes=0-${5 * 1024 * 1024}` },
        signal: expect.anything(),
      })
    )
    expect(createdFiles[0].appendBuffer).toHaveBeenCalledWith(
      expect.objectContaining({ fileStart: 0 })
    )
  })

  it('streams a 200 response when the server ignores Range requests', async () => {
    const reader = {
      read: vi
        .fn()
        .mockResolvedValueOnce({ done: false, value: Uint8Array.from([1, 2]) })
        .mockResolvedValueOnce({ done: false, value: Uint8Array.from([3, 4]) })
        .mockResolvedValueOnce({ done: true }),
      cancel: vi.fn(),
    }
    vi.stubGlobal(
      'fetch',
      vi.fn().mockResolvedValue({
        ok: true,
        status: 200,
        body: { getReader: () => reader },
      })
    )
    mocks.getIlstBox.mockReturnValue({})
    mocks.parseIlstMetadata.mockReturnValue({ '©nam': 'Streamed title' })
    mocks.extractStandardMetadata.mockReturnValue({})
    mocks.extractThumbnailFromFile.mockReturnValue(null)

    const result = await extractMetadataFromUrl('https://cdn.example/clip.mp4')

    expect(result.title).toBe('Streamed title')
    expect(reader.cancel).toHaveBeenCalled()
    const buffered = createdFiles[0].appendBuffer.mock.calls[0][0] as ArrayBuffer
    expect(Array.from(new Uint8Array(buffered))).toEqual([1, 2, 3, 4])
  })

  it('returns empty metadata for failed responses, missing bodies and fetch errors', async () => {
    vi.stubGlobal('fetch', vi.fn().mockResolvedValueOnce({ ok: false, status: 404 }))
    expect(await extractMetadataFromUrl('https://cdn.example/missing.mp4')).toEqual({})

    vi.stubGlobal('fetch', vi.fn().mockResolvedValueOnce({ ok: true, status: 200, body: null }))
    expect(await extractMetadataFromUrl('https://cdn.example/no-body.mp4')).toEqual({})

    vi.stubGlobal('fetch', vi.fn().mockRejectedValue(new Error('network down')))
    expect(await extractMetadataFromUrl('https://cdn.example/offline.mp4')).toEqual({})

    vi.stubGlobal(
      'fetch',
      vi.fn().mockResolvedValueOnce({
        ok: true,
        status: 200,
        body: {
          getReader: () => ({
            read: vi.fn().mockRejectedValue(new Error('stream failed')),
            cancel: vi.fn(),
          }),
        },
      })
    )
    expect(await extractMetadataFromUrl('https://cdn.example/broken-stream.mp4')).toEqual({})
  })
})
