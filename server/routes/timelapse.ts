import { and, asc, gte, lte } from 'drizzle-orm'
import dayjs from 'dayjs'
import fs from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'
import z from 'zod'

import { ClientError, type CoreContext } from '@lifeforge/server-utils'

import forge from '../forge'
import { owntracksLocations } from '../schema.drizzle'
import { buildDays, buildTimeline } from '../utils/timelapse/buildTimeline'
import { renderTimelapse } from '../utils/timelapse/renderTimelapse'

type ForgeSocketServer = Parameters<CoreContext['tasks']['add']>[0]

const TIMELAPSE_FPS = 30
const TIMELAPSE_WIDTH = 1080
const TIMELAPSE_HEIGHT = 1920
const TIMELAPSE_STYLE_LIGHT = 'https://tiles.openfreemap.org/styles/positron'
const TIMELAPSE_STYLE_DARK = 'https://tiles.openfreemap.org/styles/dark'
const GOOGLE_TILES_API = 'https://tile.googleapis.com/v1'
const GOOGLE_AVAILABILITY_TTL = 5 * 60 * 1000
const JOB_TTL = 30 * 60 * 1000

type Provider = 'openfreemap' | 'google' | 'google-satellite'
type Theme = 'light' | 'dark'

interface TimelapseRow {
  lat: number
  lon: number
  tst: number
  vel: number
}

interface TimelapseJob {
  id: string
  status: 'running' | 'completed' | 'failed'
  taskId: string
  progress: number
  dir?: string
  filePath?: string
  error?: string
  createdAt: number
}

const jobs = new Map<string, TimelapseJob>()

const googleAvailability = {
  available: false,
  satelliteAvailable: false,
  checkedAt: 0
}

async function createGoogleTileSession(
  apiKey: string,
  mapType: 'roadmap' | 'satellite' = 'roadmap'
) {
  const response = await fetch(
    `${GOOGLE_TILES_API}/createSession?key=${encodeURIComponent(apiKey)}`,
    {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json'
      },
      body: JSON.stringify({
        mapType,
        language: 'en-US',
        region: 'US'
      })
    }
  )

  if (!response.ok) {
    throw new ClientError(
      'Google Map Tiles API is not available for the configured API key',
      400
    )
  }

  const data = (await response.json()) as { session?: string }

  if (!data.session) {
    throw new ClientError(
      'Google Map Tiles API did not return a tile session',
      400
    )
  }

  return data.session
}

async function resolveStyle(
  provider: Provider,
  theme: Theme,
  core: CoreContext
): Promise<{ style: string | Record<string, unknown>; attribution: string }> {
  if (provider === 'google' || provider === 'google-satellite') {
    let apiKey: string

    try {
      apiKey = await core.api.getAPIKey('gcloud')
    } catch {
      throw new ClientError(
        'Google Maps requires a configured gcloud API key',
        400
      )
    }

    let session: string

    try {
      session = await createGoogleTileSession(
        apiKey,
        provider === 'google-satellite' ? 'satellite' : 'roadmap'
      )
    } catch {
      throw new ClientError(
        'Google Map Tiles API is not available for the configured API key',
        400
      )
    }

    return {
      style: {
        version: 8,
        sources: {
          google: {
            type: 'raster',
            tiles: [
              `${GOOGLE_TILES_API}/2dtiles/{z}/{x}/{y}?session=${encodeURIComponent(session)}&key=${encodeURIComponent(apiKey)}`
            ],
            tileSize: 256,
            attribution: '© Google'
          }
        },
        layers: [
          {
            id: 'background',
            type: 'background',
            paint: {
              'background-color': theme === 'dark' ? '#09090b' : '#eef2f7'
            }
          },
          {
            id: 'google',
            type: 'raster',
            source: 'google'
          }
        ]
      },
      attribution: '© Google'
    }
  }

  return {
    style: theme === 'dark' ? TIMELAPSE_STYLE_DARK : TIMELAPSE_STYLE_LIGHT,
    attribution: '© OpenStreetMap contributors · OpenFreeMap'
  }
}

function scheduleJobCleanup(jobId: string) {
  const timer = setTimeout(async () => {
    const job = jobs.get(jobId)

    if (!job) {
      return
    }

    if (job.dir) {
      await fs.rm(job.dir, { recursive: true, force: true }).catch(() => {})
    }

    jobs.delete(jobId)
  }, JOB_TTL)

  timer.unref()
}

async function runTimelapseJob({
  jobId,
  taskId,
  rows,
  duration,
  provider,
  theme,
  accent,
  io,
  core
}: {
  jobId: string
  taskId: string
  rows: TimelapseRow[]
  duration: number
  provider: Provider
  theme: Theme
  accent: string
  io: ForgeSocketServer
  core: CoreContext
}) {
  const job = jobs.get(jobId)

  if (!job) {
    return
  }

  try {
    const days = buildDays(
      rows.map(row => [row.lat, row.lon, row.tst, row.vel])
    )

    if (days.length === 0) {
      throw new Error('Not enough location data to render a timelapse')
    }

    const timeline = buildTimeline(days, {
      duration,
      fps: TIMELAPSE_FPS,
      width: TIMELAPSE_WIDTH,
      height: TIMELAPSE_HEIGHT
    })

    const { style, attribution } = await resolveStyle(provider, theme, core)

    const buffer = await renderTimelapse(
      {
        frames: timeline.frames,
        days: days.map(day => ({
          points: day.path.points.map(
            point => [point.lon, point.lat] as [number, number]
          )
        })),
        framings: timeline.framings,
        style,
        attribution,
        provider,
        theme,
        accent
      },
      {
        fps: TIMELAPSE_FPS,
        width: TIMELAPSE_WIDTH,
        height: TIMELAPSE_HEIGHT,
        ffmpegPath: process.env.FFMPEG_EXECUTABLE_PATH || 'ffmpeg',
        chromePath: process.env.PUPPETEER_EXECUTABLE_PATH,
        onProgress: (completed, total) => {
          const progress = Math.round((completed / total) * 100)

          job.progress = progress

          core.tasks.update(io, taskId, {
            status: 'running',
            progress,
            data: { jobId }
          })
        }
      }
    )

    if (!buffer) {
      throw new Error('Render was interrupted before completion')
    }

    const dir = await fs.mkdtemp(
      path.join(os.tmpdir(), 'lifeforge-owntracks-timelapse-')
    )
    const filePath = path.join(dir, 'timelapse.mp4')

    await fs.writeFile(filePath, buffer)

    job.status = 'completed'
    job.progress = 100
    job.dir = dir
    job.filePath = filePath

    core.tasks.update(io, taskId, {
      status: 'completed',
      progress: 100,
      data: { jobId }
    })
  } catch (error) {
    job.status = 'failed'
    job.error = error instanceof Error ? error.message : String(error)

    core.tasks.update(io, taskId, {
      status: 'failed',
      error: job.error,
      data: { jobId }
    })
  } finally {
    scheduleJobCleanup(jobId)
  }
}

export const googleTilesAvailable = forge
  .query({
    description:
      'Check whether the Google Map Tiles API can be used with the configured gcloud API key',
    output: {
      OK: z.object({
        available: z.boolean(),
        satelliteAvailable: z.boolean()
      })
    }
  })
  .callback(async ({ core, response }) => {
    const now = Date.now()

    if (now - googleAvailability.checkedAt < GOOGLE_AVAILABILITY_TTL) {
      return response.ok({
        available: googleAvailability.available,
        satelliteAvailable: googleAvailability.satelliteAvailable
      })
    }

    let available = false
    let satelliteAvailable = false

    try {
      const apiKey = await core.api.getAPIKey('gcloud')
      const [roadmap, satellite] = await Promise.allSettled([
        createGoogleTileSession(apiKey, 'roadmap'),
        createGoogleTileSession(apiKey, 'satellite')
      ])

      available = roadmap.status === 'fulfilled'
      satelliteAvailable = satellite.status === 'fulfilled'
    } catch {
      // Missing key or request failure: keep both unavailable.
    }

    googleAvailability.available = available
    googleAvailability.satelliteAvailable = satelliteAvailable
    googleAvailability.checkedAt = now

    return response.ok({ available, satelliteAvailable })
  })

export const start = forge
  .mutation({
    encrypted: false,
    description:
      'Start a background timelapse render job and return immediately with 202',
    input: {
      body: z.object({
        from: z.string(),
        to: z.string(),
        jobId: z.string().min(1),
        provider: z
          .enum(['openfreemap', 'google', 'google-satellite'])
          .optional(),
        theme: z.enum(['light', 'dark']).optional(),
        color: z
          .string()
          .regex(/^#[0-9a-fA-F]{6}$/)
          .optional()
      })
    },
    output: 'custom'
  })
  .callback(async ({ db, body, res, socket, core }) => {
    const from = dayjs(body.from)
    const to = dayjs(body.to)

    if (!from.isValid() || !to.isValid() || !to.isAfter(from)) {
      throw new ClientError('The end time must be after the start time', 400)
    }

    if (jobs.has(body.jobId)) {
      throw new ClientError(
        'A timelapse job with this id already exists',
        409
      )
    }

    const rows = await db
      .select({
        lat: owntracksLocations.lat,
        lon: owntracksLocations.lon,
        tst: owntracksLocations.tst,
        vel: owntracksLocations.vel
      })
      .from(owntracksLocations)
      .where(
        and(
          gte(owntracksLocations.tst, from.unix()),
          lte(owntracksLocations.tst, to.unix())
        )
      )
      .orderBy(asc(owntracksLocations.tst))

    if (rows.length < 2) {
      throw new ClientError(
        'Not enough location data in the selected range to render a timelapse',
        400
      )
    }

    const spanDays = Math.max(1, Math.round(to.diff(from, 'day', true)))
    const duration = Math.min(
      300,
      Math.max(10, Math.round((spanDays / 30) * 60))
    )
    const provider = body.provider ?? 'openfreemap'
    const theme = body.theme ?? 'light'
    const accent = body.color ?? '#2563eb'

    const taskId = core.tasks.add(socket.internal, {
      module: 'owntracks',
      description: 'Rendering timelapse video',
      status: 'running',
      progress: 0,
      data: { jobId: body.jobId }
    })

    jobs.set(body.jobId, {
      id: body.jobId,
      status: 'running',
      taskId,
      progress: 0,
      createdAt: Date.now()
    })

    res.status(202).json({
      state: 'success',
      data: { jobId: body.jobId }
    })

    void runTimelapseJob({
      jobId: body.jobId,
      taskId,
      rows,
      duration,
      provider,
      theme,
      accent,
      io: socket.internal,
      core
    })

    return res
  })

export const status = forge
  .query({
    description: 'Get the status and progress of a timelapse render job',
    input: {
      query: z.object({
        jobId: z.string().min(1)
      })
    },
    output: {
      OK: z.object({
        status: z.enum(['running', 'completed', 'failed']),
        progress: z.number(),
        error: z.string().optional()
      })
    }
  })
  .callback(async ({ query, response }) => {
    const job = jobs.get(query.jobId)

    if (!job) {
      throw new ClientError('Timelapse job not found', 404)
    }

    return response.ok({
      status: job.status,
      progress: job.progress,
      error: job.error
    })
  })

export const result = forge
  .query({
    encrypted: false,
    isDownloadable: true,
    description: 'Download the rendered timelapse video for a completed job',
    input: {
      query: z.object({
        jobId: z.string().min(1)
      })
    },
    output: 'custom'
  })
  .callback(async ({ query, res }) => {
    const job = jobs.get(query.jobId)

    if (!job) {
      throw new ClientError('Timelapse job not found', 404)
    }

    if (job.status !== 'completed' || !job.filePath) {
      throw new ClientError('Timelapse job is not ready yet', 409)
    }

    res.set('Cache-Control', 'no-cache, no-store, must-revalidate')
    res.set('Content-Type', 'video/mp4')
    res.set('x-lifeforge-downloadable', 'true')

    res.on('finish', () => {
      void fs
        .rm(job.dir!, { recursive: true, force: true })
        .catch(() => {})
        .finally(() => {
          jobs.delete(query.jobId)
        })
    })

    return res.sendFile(job.filePath)
  })
