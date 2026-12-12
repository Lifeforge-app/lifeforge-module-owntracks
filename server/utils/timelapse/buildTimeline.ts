const TZ = 'Asia/Kuala_Lumpur'
const SIMPLIFY_TOLERANCE = 8
const MAX_SPEED = 90

export interface TimelapsePoint {
  lat: number
  lon: number
  tst: number
  vel: number
}

interface Box {
  minX: number
  maxX: number
  minY: number
  maxY: number
  cx: number
  cy: number
}

interface PathData {
  points: TimelapsePoint[]
  cum: number[]
  dist: number
  speeds: number[]
}

export interface TimelapseDay {
  key: string
  label: string
  path: PathData
  dist: number
  box: Box
  firstTst: number
}

interface Framing {
  center: [number, number]
  zoom: number
  box: Box
}

export interface TimelapseFrame {
  dayIndex: number
  prevDayIndex: number | null
  prevAlpha: number
  nextDayIndex: number | null
  nextAlpha: number
  pointIndex: number
  cur: [number, number]
  tst: number
  dateLabel: string
  timeLabel: string
  distanceLabel: string
  speedLabel: string
  progress: number
  fade: number
  cam: {
    center: [number, number]
    zoom: number
  }
  camChanged: boolean
}

export interface TimelapseTimeline {
  frames: TimelapseFrame[]
  days: TimelapseDay[]
  framings: Framing[]
  overviewCenter: [number, number]
  overviewZoom: number
  totalDistance: number
}

const clamp = (value: number, min: number, max: number) =>
  Math.min(Math.max(value, min), max)

const lerp = (a: number, b: number, t: number) => a + (b - a) * t

const ease = (t: number) =>
  t < 0.5 ? 2 * t * t : 1 - Math.pow(-2 * t + 2, 2) / 2

function mercator(lat: number, lon: number) {
  const sin = Math.sin((lat * Math.PI) / 180)

  return {
    x: (lon + 180) / 360,
    y: 0.5 - Math.log((1 + sin) / (1 - sin)) / (4 * Math.PI)
  }
}

function inverseMercatorX(x: number) {
  return x * 360 - 180
}

function inverseMercatorY(y: number) {
  const n = Math.PI - 2 * Math.PI * y

  return (180 / Math.PI) * Math.atan(0.5 * (Math.exp(n) - Math.exp(-n)))
}

function haversine(a: TimelapsePoint, b: TimelapsePoint) {
  const radius = 6371000
  const lat1 = (a.lat * Math.PI) / 180
  const lat2 = (b.lat * Math.PI) / 180
  const dLat = ((b.lat - a.lat) * Math.PI) / 180
  const dLon = ((b.lon - a.lon) * Math.PI) / 180
  const h =
    Math.sin(dLat / 2) * Math.sin(dLat / 2) +
    Math.cos(lat1) * Math.cos(lat2) * Math.sin(dLon / 2) * Math.sin(dLon / 2)

  return 2 * radius * Math.asin(Math.sqrt(h))
}

function simplifyPath(points: TimelapsePoint[], tolerance: number) {
  if (points.length < 3) {
    return points.slice()
  }

  const projected = points.map(point => {
    const merc = mercator(point.lat, point.lon)

    return {
      x: merc.x * 2 * Math.PI * 6378137,
      y: merc.y * 2 * Math.PI * 6378137
    }
  })

  const keep = new Array<boolean>(points.length).fill(false)

  keep[0] = true
  keep[points.length - 1] = true

  const stack: Array<[number, number]> = [[0, points.length - 1]]

  while (stack.length) {
    const [start, end] = stack.pop()!

    let maxDistance = 0
    let index = -1

    const a = projected[start]!
    const b = projected[end]!
    const dx = b.x - a.x
    const dy = b.y - a.y
    const lengthSq = dx * dx + dy * dy

    for (let i = start + 1; i < end; i++) {
      const p = projected[i]!
      const t = clamp(
        lengthSq > 0 ? ((p.x - a.x) * dx + (p.y - a.y) * dy) / lengthSq : 0,
        0,
        1
      )
      const px = a.x + dx * t
      const py = a.y + dy * t
      const distance = Math.hypot(p.x - px, p.y - py)

      if (distance > maxDistance) {
        maxDistance = distance
        index = i
      }
    }

    if (maxDistance > tolerance && index !== -1) {
      keep[index] = true
      stack.push([start, index], [index, end])
    }
  }

  return points.filter((_, index) => keep[index])
}

function buildPath(points: TimelapsePoint[]): PathData {
  const cum = [0]

  let dist = 0

  for (let i = 1; i < points.length; i++) {
    const dt = Math.max(1, points[i]!.tst - points[i - 1]!.tst)

    dist += Math.min(haversine(points[i - 1]!, points[i]!), dt * 40)
    cum.push(dist)
  }

  const speeds = points.map((point, i) => {
    const next = points[Math.min(i + 1, points.length - 1)]!
    const dt = Math.max(1, next.tst - point.tst)

    return clamp(haversine(point, next) / dt, 0, 80)
  })

  for (let i = 0; i < speeds.length; i++) {
    const from = Math.max(0, i - 3)
    const to = Math.min(speeds.length - 1, i + 3)

    let sum = 0

    for (let j = from; j <= to; j++) {
      sum += speeds[j]!
    }

    speeds[i] = sum / (to - from + 1)
  }

  return { points, cum, dist, speeds }
}

function splitTrips(points: TimelapsePoint[]) {
  const trips: TimelapsePoint[][] = []

  let current: TimelapsePoint[] = []
  let prev: TimelapsePoint | null = null

  for (const point of points) {
    if (!prev) {
      current.push(point)
      prev = point
      continue
    }

    const dt = Math.max(1, point.tst - prev.tst)
    const distance = haversine(prev, point)
    const teleport = distance / dt > 90
    const gap = dt > 900 && distance > 80

    if (gap || teleport) {
      if (current.length) {
        trips.push(current)
      }

      current = [point]
    } else {
      current.push(point)
    }

    prev = point
  }

  if (current.length) {
    trips.push(current)
  }

  return trips
}

const dayKey = (tst: number) =>
  new Date((tst + 8 * 3600) * 1000).toISOString().slice(0, 10)

export function buildDays(rows: Array<[number, number, number, number]>) {
  const groups = new Map<string, TimelapsePoint[]>()

  for (const [lat, lon, tst, vel] of rows) {
    const key = dayKey(tst)

    if (!groups.has(key)) {
      groups.set(key, [])
    }

    groups.get(key)!.push({
      lat,
      lon,
      tst,
      vel: Number.isFinite(vel) ? vel : 0
    })
  }

  const days: TimelapseDay[] = []

  for (const [key, points] of groups) {
    const trips = splitTrips(points).map(trip =>
      simplifyPath(trip, SIMPLIFY_TOLERANCE)
    )

    if (trips.length === 0) {
      continue
    }

    const all = trips.flat()
    const path = buildPath(all)

    let minX = Infinity
    let maxX = -Infinity
    let minY = Infinity
    let maxY = -Infinity

    for (const point of all) {
      const merc = mercator(point.lat, point.lon)

      if (merc.x < minX) minX = merc.x
      if (merc.x > maxX) maxX = merc.x
      if (merc.y < minY) minY = merc.y
      if (merc.y > maxY) maxY = merc.y
    }

    days.push({
      key,
      label: new Intl.DateTimeFormat('en-GB', {
        weekday: 'short',
        day: 'numeric',
        month: 'short',
        year: 'numeric',
        timeZone: TZ
      }).format(new Date(points[0]!.tst * 1000)),
      path,
      dist: path.dist,
      box: {
        minX,
        maxX,
        minY,
        maxY,
        cx: (minX + maxX) / 2,
        cy: (minY + maxY) / 2
      },
      firstTst: points[0]!.tst
    })
  }

  return days.sort((a, b) => a.firstTst - b.firstTst)
}

function fitZoomAt(box: Box, width: number, height: number, padding = 0.92) {
  const effectiveWidth = width - 96
  const effectiveHeight = height - 300 - 320
  const boxWidth = Math.max(box.maxX - box.minX, 1e-7)
  const boxHeight = Math.max(box.maxY - box.minY, 1e-7)

  return Math.min(
    Math.log2(effectiveWidth / (boxWidth * 512 * padding)),
    Math.log2(effectiveHeight / (boxHeight * 512 * padding))
  )
}

function allocate(total: number, weights: number[], minEach: number) {
  const count = weights.length
  const base = Math.min(minEach, Math.floor(total / count))
  const remaining = total - base * count
  const sum = weights.reduce((a, b) => a + b, 0) || 1
  const counts = weights.map(w => base + Math.round((remaining * w) / sum))
  const diff = total - counts.reduce((a, b) => a + b, 0)

  counts[counts.indexOf(Math.max(...counts))]! += diff

  return counts.map(value => Math.max(2, value))
}

function samplePath(path: PathData, progress: number) {
  const target = clamp(progress, 0, 1) * path.dist
  const cum = path.cum

  let low = 0
  let high = cum.length - 1

  while (low < high - 1) {
    const mid = (low + high) >> 1

    if (cum[mid]! <= target) {
      low = mid
    } else {
      high = mid
    }
  }

  const a = cum[low]!
  const b = cum[Math.min(low + 1, cum.length - 1)]!
  const t = b > a ? clamp((target - a) / (b - a), 0, 1) : 0
  const p1 = path.points[low]!
  const p2 = path.points[Math.min(low + 1, path.points.length - 1)]!

  return {
    pointIndex: low + t,
    lng: lerp(p1.lon, p2.lon, t),
    lat: lerp(p1.lat, p2.lat, t),
    tst: lerp(p1.tst, p2.tst, t),
    speed: lerp(
      path.speeds[low] || 0,
      path.speeds[Math.min(low + 1, path.speeds.length - 1)] || 0,
      t
    ),
    covered: clamp(a + (b - a) * t, 0, path.dist)
  }
}

function formatDistance(meters: number) {
  const kilometers = meters / 1000
  const decimals = kilometers >= 100 ? 0 : 1

  return `${kilometers.toLocaleString('en-GB', {
    minimumFractionDigits: decimals,
    maximumFractionDigits: decimals
  })} km`
}

const formatTime = (tst: number) =>
  new Intl.DateTimeFormat('en-GB', {
    hour: '2-digit',
    minute: '2-digit',
    hourCycle: 'h23',
    timeZone: TZ
  }).format(new Date(tst * 1000))

export function buildTimeline(
  days: TimelapseDay[],
  options: {
    duration: number
    fps: number
    width: number
    height: number
  }
): TimelapseTimeline {
  const { duration, fps, width, height } = options
  const totalFrames = Math.round(fps * duration)
  const outroFrames = Math.min(60, Math.round(totalFrames * 0.06))
  const movementFrames = Math.max(totalFrames - outroFrames, days.length * 14)

  const framings: Framing[] = days.map(day => ({
    center: [inverseMercatorX(day.box.cx), inverseMercatorY(day.box.cy)],
    zoom: clamp(fitZoomAt(day.box, width, height), 3, 16.8),
    box: day.box
  }))

  const dayCounts = allocate(
    movementFrames,
    days.map(day => Math.sqrt(day.dist + 80)),
    14
  )

  const frames: TimelapseFrame[] = []
  const dayBounds: number[] = []

  let totalDistance = 0

  days.forEach((day, dayIndex) => {
    const framing = framings[dayIndex]!
    const dayFrameCount = dayCounts[dayIndex]!

    dayBounds.push(frames.length)

    for (let i = 0; i < dayFrameCount; i++) {
      const sample = samplePath(day.path, i / Math.max(1, dayFrameCount - 1))
      const speed = clamp(sample.speed, 0, MAX_SPEED)

      frames.push({
        dayIndex,
        prevDayIndex: null,
        prevAlpha: 0,
        nextDayIndex: null,
        nextAlpha: 0,
        pointIndex: sample.pointIndex,
        cur: [sample.lng, sample.lat],
        tst: sample.tst,
        dateLabel: day.label,
        timeLabel: formatTime(sample.tst),
        distanceLabel: formatDistance(totalDistance + sample.covered),
        speedLabel: `${Math.round(speed * 3.6)} km/h`,
        progress: 0,
        fade: 0,
        cam: {
          center: framing.center,
          zoom: framing.zoom
        },
        camChanged: false
      })
    }

    totalDistance += day.dist
  })

  // Two-phase transition around each day boundary: zoom out until both days
  // fit before the boundary, then zoom into the next day while it starts moving.
  for (let d = 1; d < days.length; d++) {
    const boundary = dayBounds[d]!
    const prevCount = boundary - dayBounds[d - 1]!
    const nextCount =
      (d + 1 < days.length ? dayBounds[d + 1]! : frames.length) - boundary
    const pre = Math.min(45, Math.max(10, Math.round(prevCount * 0.35)))
    const post = Math.min(45, Math.max(10, Math.round(nextCount * 0.35)))
    const preStart = Math.max(dayBounds[d - 1]!, boundary - pre)
    const preEnd = boundary - 1
    const postStart = boundary
    const postEnd = Math.min(frames.length - 1, boundary + post - 1)
    const before = framings[d - 1]!
    const after = framings[d]!
    const union = {
      minX: Math.min(before.box.minX, after.box.minX),
      maxX: Math.max(before.box.maxX, after.box.maxX),
      minY: Math.min(before.box.minY, after.box.minY),
      maxY: Math.max(before.box.maxY, after.box.maxY)
    }
    const mid = {
      center: [
        inverseMercatorX((union.minX + union.maxX) / 2),
        inverseMercatorY((union.minY + union.maxY) / 2)
      ] as [number, number],
      zoom: clamp(fitZoomAt({ ...union, cx: 0, cy: 0 }, width, height), 2, 16.8)
    }

    if (preEnd >= preStart) {
      const count = preEnd - preStart + 1

      for (let i = preStart; i <= preEnd; i++) {
        const t = ease((i - preStart + 1) / count)

        frames[i]!.cam = {
          center: [
            lerp(before.center[0], mid.center[0], t),
            lerp(before.center[1], mid.center[1], t)
          ],
          zoom: lerp(before.zoom, mid.zoom, t)
        }
        frames[i]!.nextDayIndex = d
        frames[i]!.nextAlpha = t
      }
    }

    if (postEnd >= postStart) {
      const count = postEnd - postStart + 1

      for (let i = postStart; i <= postEnd; i++) {
        const t = ease((i - postStart + 1) / count)

        frames[i]!.cam = {
          center: [
            lerp(mid.center[0], after.center[0], t),
            lerp(mid.center[1], after.center[1], t)
          ],
          zoom: lerp(mid.zoom, after.zoom, t)
        }
        frames[i]!.prevDayIndex = d - 1
        frames[i]!.prevAlpha = 1 - t
      }
    }
  }

  for (let i = 0; i < Math.min(10, frames.length); i++) {
    frames[i]!.fade = 1 - i / 10
  }

  const last = frames[frames.length - 1]!
  const overview = {
    minX: Math.min(...days.map(day => day.box.minX)),
    maxX: Math.max(...days.map(day => day.box.maxX)),
    minY: Math.min(...days.map(day => day.box.minY)),
    maxY: Math.max(...days.map(day => day.box.maxY))
  }
  const overviewZoom = clamp(
    fitZoomAt({ ...overview, cx: 0, cy: 0 }, width, height, 1.05),
    2,
    16
  )
  const overviewCenter: [number, number] = [
    inverseMercatorX((overview.minX + overview.maxX) / 2),
    inverseMercatorY((overview.minY + overview.maxY) / 2)
  ]

  for (let j = 0; j < outroFrames; j++) {
    const t = ease(j / Math.max(1, outroFrames - 1))

    frames.push({
      dayIndex: last.dayIndex,
      prevDayIndex: null,
      prevAlpha: 0,
      nextDayIndex: null,
      nextAlpha: 0,
      pointIndex: last.pointIndex,
      cur: last.cur,
      tst: last.tst,
      dateLabel: last.dateLabel,
      timeLabel: last.timeLabel,
      distanceLabel: last.distanceLabel,
      speedLabel: '0 km/h',
      progress: 1,
      fade: j >= outroFrames - 10 ? (j - (outroFrames - 10)) / 10 : 0,
      cam: {
        center: [
          lerp(last.cam.center[0], overviewCenter[0], t),
          lerp(last.cam.center[1], overviewCenter[1], t)
        ],
        zoom: lerp(last.cam.zoom, overviewZoom, t)
      },
      camChanged: false
    })
  }

  frames.forEach((frame, index) => {
    frame.progress = index / (frames.length - 1)

    const prev = frames[index - 1]

    frame.camChanged =
      !prev ||
      Math.abs(prev.cam.zoom - frame.cam.zoom) > 0.002 ||
      Math.abs(prev.cam.center[0] - frame.cam.center[0]) > 1e-7 ||
      Math.abs(prev.cam.center[1] - frame.cam.center[1]) > 1e-7
  })

  return {
    frames,
    days,
    framings,
    overviewCenter,
    overviewZoom,
    totalDistance
  }
}
