import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { Movie } from 'mp4box'
import { getCodecsFromFile, getCodecsFromUrl, probeTranscodeSource } from './codec-detection'

interface FakeMp4Box {
  onError?: (error: unknown) => void
  onReady?: (info: Movie) => void
  appendBuffer: ReturnType<typeof vi.fn>
  flush: ReturnType<typeof vi.fn>
}

interface TrackLike {
  type?: string
  codec?: string
  bitrate?: number
}

const mocks = vi.hoisted(() => ({
  createFile: vi.fn(),
  getEncodableVideoCodecs: vi.fn(),
}))

vi.mock('mp4box', () => ({ createFile: mocks.createFile }))
vi.mock('mediabunny', () => ({
  getEncodableVideoCodecs: mocks.getEncodableVideoCodecs,
}))

const ftypBytes = Uint8Array.from([0, 0, 0, 24, 0x66, 0x74, 0x79, 0x70])
const mp4File = () => new File([ftypBytes], 'clip.mp4', { type: 'video/mp4' })

const createFakeFile = (tracks: TrackLike[] = []): FakeMp4Box => {
  const file: FakeMp4Box = {
    appendBuffer: vi.fn(),
    flush: vi.fn(),
  }
  file.flush.mockImplementation(() => file.onReady?.({ tracks } as unknown as Movie))
  return file
}

const headerMap = (headers: Record<string, string> = {}) => ({
  get: (name: string) => headers[name.toLowerCase()] ?? null,
})

const headResponse = (contentLength?: number) => ({
  ok: true,
  headers: headerMap(
    contentLength === undefined ? {} : { 'content-length': String(contentLength) }
  ),
})

const rangeResponse = (status: number, buffer: ArrayBuffer) => ({
  ok: status >= 200 && status < 300,
  status,
  arrayBuffer: async () => buffer,
})

const streamResponse = (chunks: Uint8Array[]) => {
  let index = 0
  const cancel = vi.fn()
  return {
    response: {
      ok: true,
      status: 200,
      headers: headerMap(),
      body: {
        getReader: () => ({
          read: vi.fn(async () => {
            if (index < chunks.length) return { done: false, value: chunks[index++] }
            return { done: true }
          }),
          cancel,
        }),
      },
    },
    cancel,
  }
}

const buffer = ftypBytes.buffer.slice(0)

beforeEach(() => {
  mocks.createFile.mockReset()
  mocks.getEncodableVideoCodecs.mockReset()
  mocks.createFile.mockImplementation(() => createFakeFile())
  vi.stubGlobal('fetch', vi.fn())
  Object.defineProperty(URL, 'createObjectURL', {
    configurable: true,
    value: vi.fn().mockReturnValue('blob:test'),
  })
  Object.defineProperty(URL, 'revokeObjectURL', {
    configurable: true,
    value: vi.fn(),
  })
})

afterEach(() => {
  Object.defineProperty(document, 'createElement', {
    configurable: true,
    value: originalCreateElement,
  })
  vi.unstubAllGlobals()
  vi.restoreAllMocks()
})

describe('getCodecsFromFile', () => {
  it('extracts video and audio codecs and sums their bitrates', async () => {
    mocks.createFile.mockImplementationOnce(() =>
      createFakeFile([
        { type: 'video', codec: 'avc1.640028', bitrate: 2_500_000.7 },
        { type: 'audio', codec: 'mp4a.40.2', bitrate: 192_000.2 },
        { type: 'subtitle', codec: 'wvtt', bitrate: 9_999 },
      ])
    )

    const result = await getCodecsFromFile(mp4File())

    expect(result).toEqual({
      videoCodec: 'avc1.640028',
      audioCodec: 'mp4a.40.2',
      bitrate: 2_692_000,
    })
  })

  it('returns undefined fields when tracks have no codec or bitrate', async () => {
    expect(await getCodecsFromFile(mp4File())).toEqual({
      videoCodec: undefined,
      audioCodec: undefined,
      bitrate: undefined,
    })
  })

  it('rejects invalid files and MP4Box errors', async () => {
    await expect(
      getCodecsFromFile(new File([new TextEncoder().encode('not mp4 data')], 'bad.mp4'))
    ).rejects.toThrow('missing ftyp box')

    mocks.createFile.mockImplementationOnce(() => {
      const file = createFakeFile()
      file.flush.mockImplementation(() => file.onError?.(new Error('box failed')))
      return file
    })
    await expect(getCodecsFromFile(mp4File())).rejects.toThrow('box failed')
  })
})

describe('getCodecsFromUrl', () => {
  it('parses the first range and falls back to HEAD content length', async () => {
    mocks.createFile.mockImplementationOnce(() =>
      createFakeFile([
        { type: 'video', codec: 'avc1', bitrate: 1_000_000 },
        { type: 'audio', codec: 'mp4a', bitrate: 128_000 },
      ])
    )
    vi.mocked(fetch)
      .mockResolvedValueOnce(headResponse(10_000) as Response)
      .mockResolvedValueOnce(rangeResponse(206, buffer) as Response)

    const result = await getCodecsFromUrl('https://cdn.example/clip.mp4')

    expect(result).toEqual({ videoCodec: 'avc1', audioCodec: 'mp4a', bitrate: 1_128_000 })
    expect(fetch).toHaveBeenNthCalledWith(1, 'https://cdn.example/clip.mp4', { method: 'HEAD' })
    expect(fetch).toHaveBeenNthCalledWith(
      2,
      'https://cdn.example/clip.mp4',
      expect.objectContaining({
        headers: { Range: `bytes=0-${2 * 1024 * 1024}` },
        signal: expect.anything(),
      })
    )
  })

  it('tries the end of the file when the first chunk has no codecs', async () => {
    const fileSize = 5 * 1024 * 1024
    const start = fileSize - 2 * 1024 * 1024
    vi.mocked(fetch)
      .mockResolvedValueOnce(headResponse(fileSize) as Response)
      .mockResolvedValueOnce(rangeResponse(206, buffer) as Response)
      .mockResolvedValueOnce(rangeResponse(206, buffer) as Response)
    mocks.createFile
      .mockImplementationOnce(() => createFakeFile([]))
      .mockImplementationOnce(() =>
        createFakeFile([{ type: 'video', codec: 'hvc1', bitrate: 4_000_000 }])
      )

    const result = await getCodecsFromUrl('https://cdn.example/clip.mp4')

    expect(result).toEqual({ videoCodec: 'hvc1', audioCodec: undefined, bitrate: 4_000_000 })
    expect(fetch).toHaveBeenNthCalledWith(
      3,
      'https://cdn.example/clip.mp4',
      expect.objectContaining({
        headers: { Range: `bytes=${start}-${fileSize - 1}` },
      })
    )
    expect(mocks.createFile.mock.results[1].value.appendBuffer).toHaveBeenCalledWith(
      expect.objectContaining({ fileStart: start })
    )
  })

  it('streams a 200 response when range requests are ignored', async () => {
    const { response, cancel } = streamResponse([Uint8Array.from([1, 2]), Uint8Array.from([3, 4])])
    vi.mocked(fetch)
      .mockRejectedValueOnce(new Error('head failed'))
      .mockResolvedValueOnce(response as unknown as Response)
    mocks.createFile.mockImplementationOnce(() =>
      createFakeFile([{ type: 'video', codec: 'vp9', bitrate: 1_500_000 }])
    )

    const result = await getCodecsFromUrl('https://cdn.example/clip.mp4')

    expect(result).toEqual({ videoCodec: 'vp9', audioCodec: undefined, bitrate: 1_500_000 })
    expect(cancel).toHaveBeenCalled()
    const appended = mocks.createFile.mock.results[0].value.appendBuffer.mock
      .calls[0][0] as ArrayBuffer
    expect(Array.from(new Uint8Array(appended))).toEqual([1, 2, 3, 4])
  })

  it('returns empty metadata when fetches fail, respond non-ok or have no body', async () => {
    vi.mocked(fetch)
      .mockResolvedValueOnce(headResponse() as Response)
      .mockResolvedValueOnce({ ok: false, status: 404 } as Response)
    expect(await getCodecsFromUrl('https://cdn.example/missing.mp4')).toEqual({})

    vi.mocked(fetch)
      .mockResolvedValueOnce(headResponse() as Response)
      .mockResolvedValueOnce({ ok: true, status: 200, body: null } as Response)
    expect(await getCodecsFromUrl('https://cdn.example/no-body.mp4')).toEqual({})

    vi.mocked(fetch).mockRejectedValue(new Error('network down'))
    expect(await getCodecsFromUrl('https://cdn.example/offline.mp4')).toEqual({})
  })
})

describe('encodableVideoCodecs', () => {
  it('returns WebCodecs results and caches the promise', async () => {
    mocks.getEncodableVideoCodecs.mockResolvedValue(['hevc'])
    const { encodableVideoCodecs: fresh } = await import('./codec-detection')

    await expect(fresh()).resolves.toEqual(['hevc'])
    await expect(fresh()).resolves.toEqual(['hevc'])
    expect(mocks.getEncodableVideoCodecs).toHaveBeenCalledWith(['hevc', 'avc'])
    expect(mocks.getEncodableVideoCodecs).toHaveBeenCalledTimes(1)
  })

  it('falls back to avc for empty or failed detection', async () => {
    vi.resetModules()
    mocks.getEncodableVideoCodecs.mockResolvedValueOnce([])
    const { encodableVideoCodecs: empty } = await import('./codec-detection')
    await expect(empty()).resolves.toEqual(['avc'])

    vi.resetModules()
    mocks.getEncodableVideoCodecs.mockRejectedValueOnce(new Error('unsupported'))
    const { encodableVideoCodecs: failed } = await import('./codec-detection')
    await expect(failed()).resolves.toEqual(['avc'])
  })
})

const fakeVideoElement = (options: {
  width: number
  height: number
  duration: number
  fail?: boolean
}) => {
  const video: Record<string, unknown> = {
    muted: false,
    preload: '',
    src: '',
    videoWidth: options.width,
    videoHeight: options.height,
    duration: options.duration,
    onerror: null,
  }
  Object.defineProperty(video, 'onloadedmetadata', {
    configurable: true,
    set(handler: (() => void) | null) {
      if (!handler) return
      queueMicrotask(() => {
        if (options.fail) {
          ;(video.onerror as (() => void) | null)?.()
        } else {
          handler()
        }
      })
    },
  })
  return video as unknown as HTMLVideoElement
}

type CreateElement = (tag: string, options?: ElementCreationOptions) => HTMLElement
const originalCreateElement = Reflect.get(document, 'createElement') as CreateElement

const stubVideoElement = (video: HTMLVideoElement) => {
  Object.defineProperty(document, 'createElement', {
    configurable: true,
    value: (tag: string, options?: ElementCreationOptions) =>
      tag === 'video' ? video : originalCreateElement.call(document, tag, options),
  })
}

describe('probeTranscodeSource', () => {
  it('combines video dimensions with probed codecs and bitrate', async () => {
    stubVideoElement(fakeVideoElement({ width: 1280, height: 720, duration: 10 }))
    mocks.createFile.mockImplementationOnce(() =>
      createFakeFile([{ type: 'video', codec: 'avc1', bitrate: 3_000_000 }])
    )
    const file = new File([ftypBytes], 'clip.mp4', { type: 'video/mp4' })

    const result = await probeTranscodeSource(file)

    expect(result).toMatchObject({
      width: 1280,
      height: 720,
      duration: 10,
      bitrateMbps: 3,
      videoCodec: 'avc1',
      mimeType: 'video/mp4',
    })
    expect(URL.revokeObjectURL).toHaveBeenCalledWith('blob:test')
  })

  it('falls back to file size bitrate when codec probing fails', async () => {
    stubVideoElement(fakeVideoElement({ width: 640, height: 360, duration: 10 }))
    const bytes = new Uint8Array(1024 * 100)
    const file = new File([bytes], 'clip.mp4', { type: 'video/mp4' })

    const result = await probeTranscodeSource(file)

    expect(result.videoCodec).toBeUndefined()
    expect(result.bitrateMbps).toBeCloseTo((bytes.length * 8) / (10 * 1_000_000))
  })

  it('rejects when the video element cannot read metadata', async () => {
    stubVideoElement(fakeVideoElement({ width: 0, height: 0, duration: 0, fail: true }))

    await expect(probeTranscodeSource(mp4File())).rejects.toThrow('Failed to read video metadata')
    expect(URL.revokeObjectURL).toHaveBeenCalledWith('blob:test')
  })
})
