import { spawn } from 'node:child_process'
import { once } from 'node:events'
import fs from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'

import puppeteer from 'puppeteer-core'

import type { TimelapseFrame, TimelapseTimeline } from './buildTimeline'
import { generateTimelapseHTML } from './generateTimelapseHTML'

export interface TimelapseRendererState {
  frames: TimelapseFrame[]
  days: Array<{ points: Array<[number, number]> }>
  framings: TimelapseTimeline['framings']
  style: string | Record<string, unknown>
  attribution: string
  provider: 'openfreemap' | 'google' | 'google-satellite'
  theme: 'light' | 'dark'
  accent: string
}

export interface TimelapseRendererOptions {
  fps: number
  width: number
  height: number
  ffmpegPath: string
  chromePath?: string
  isAborted?: () => boolean
  onProgress?: (completed: number, total: number) => void
}

type TimelapseRendererWindow = typeof globalThis & {
  init: (state: TimelapseRendererState) => Promise<boolean>
  warmup: (cam: TimelapseTimeline['framings'][number]) => Promise<void>
  renderFrame: (index: number) => Promise<string>
}

const FFMPEG_ARGS = (fps: number, outputPath: string) => [
  '-y',
  '-loglevel',
  'error',
  '-f',
  'image2pipe',
  '-vcodec',
  'mjpeg',
  '-framerate',
  String(fps),
  '-i',
  '-',
  '-c:v',
  'libx264',
  '-preset',
  'veryfast',
  '-crf',
  '21',
  '-pix_fmt',
  'yuv420p',
  '-movflags',
  '+faststart',
  outputPath
]

/**
 * Renders a MapLibre flyover inside headless Chrome and pipes the frames into
 * ffmpeg. Returns `null` when the client disconnects mid-render.
 */
export async function renderTimelapse(
  state: TimelapseRendererState,
  options: TimelapseRendererOptions
): Promise<Buffer | null> {
  const {
    fps,
    width,
    height,
    ffmpegPath,
    chromePath,
    isAborted = () => false,
    onProgress
  } = options

  const tempDir = await fs.mkdtemp(
    path.join(os.tmpdir(), 'lifeforge-owntracks-timelapse-')
  )
  const outputPath = path.join(tempDir, 'timelapse.mp4')

  const browser = await puppeteer.launch({
    executablePath: chromePath,
    headless: true,
    protocolTimeout: 600_000,
    args: [
      '--no-sandbox',
      '--disable-setuid-sandbox',
      '--enable-webgl',
      '--ignore-gpu-blocklist'
    ]
  })

  const ffmpeg = spawn(ffmpegPath, FFMPEG_ARGS(fps, outputPath))

  let ffmpegError = ''

  const ffmpegState: { error: Error | null } = { error: null }

  ffmpeg.stderr.on('data', (chunk: Buffer) => {
    ffmpegError += chunk.toString()
  })

  // EPIPE when ffmpeg exits early must never crash the process.
  ffmpeg.stdin.on('error', error => {
    ffmpegState.error = error
  })

  ffmpeg.on('error', error => {
    ffmpegState.error = error
  })

  try {
    const page = await browser.newPage()

    await page.setViewport({ width, height, deviceScaleFactor: 1 })
    await page.setContent(generateTimelapseHTML(), {
      waitUntil: 'load',
      timeout: 120_000
    })

    await page.evaluate(
      rendererState =>
        (globalThis as unknown as TimelapseRendererWindow).init(rendererState),
      state
    )

    for (const framing of state.framings) {
      await page.evaluate(
        cam => (globalThis as unknown as TimelapseRendererWindow).warmup(cam),
        framing
      )
    }

    for (let i = 0; i < state.frames.length; i++) {
      if (isAborted()) {
        return null
      }

      if (ffmpegState.error) {
        throw new Error(
          `ffmpeg became unavailable: ${ffmpegState.error.message}${ffmpegError ? ` (${ffmpegError})` : ''}`
        )
      }

      const dataUrl = await page.evaluate(
        index =>
          (globalThis as unknown as TimelapseRendererWindow).renderFrame(index),
        i
      )

      const buffer = Buffer.from(
        dataUrl.slice(dataUrl.indexOf(',') + 1),
        'base64'
      )

      try {
        if (!ffmpeg.stdin.write(buffer)) {
          await once(ffmpeg.stdin, 'drain')
        }
      } catch (error) {
        throw new Error(
          `Failed to send frames to ffmpeg: ${
            error instanceof Error ? error.message : String(error)
          }${ffmpegError ? ` (${ffmpegError})` : ''}`,
          { cause: error }
        )
      }

      if (onProgress && (i % 10 === 0 || i === state.frames.length - 1)) {
        onProgress(i + 1, state.frames.length)
      }
    }

    ffmpeg.stdin.end()

    const [code] = await once(ffmpeg, 'close')

    if (code !== 0) {
      throw new Error(
        `ffmpeg exited with code ${code}${ffmpegError ? `: ${ffmpegError}` : ''}`
      )
    }

    return await fs.readFile(outputPath)
  } finally {
    if (!ffmpeg.killed) {
      ffmpeg.kill()
    }

    await browser.close()
    await fs.rm(tempDir, { recursive: true, force: true })
  }
}
