export function generateTimelapseHTML(): string {
  return `<!doctype html>
<html>
  <head>
    <meta charset="utf-8" />
    <link href="https://unpkg.com/maplibre-gl@4.7.1/dist/maplibre-gl.css" rel="stylesheet" />
    <script src="https://unpkg.com/maplibre-gl@4.7.1/dist/maplibre-gl.js"></script>
    <link href="https://fonts.googleapis.com/css2?family=Onest:wght@400;500;600;700;800&display=swap" rel="stylesheet" />
    <style>
      html, body { margin: 0; padding: 0; overflow: hidden; background: #eef2f7; }
      #map { width: 1080px; height: 1920px; }
      #out { display: none; }
    </style>
  </head>
  <body>
    <div id="map"></div>
    <canvas id="out" width="1080" height="1920"></canvas>
    <script>
      const W = 1080
      const H = 1920
      let ACCENT = '#2563eb'
      let COLORS = {
        bg: '#eef2f7',
        card: 'rgba(255, 255, 255, 0.93)',
        text: '#0f172a',
        muted: '#64748b',
        track: 'rgba(15, 23, 42, 0.12)',
        shadow: 'rgba(15, 23, 42, 0.14)',
        markerShadow: 'rgba(15, 23, 42, 0.35)',
        routeShadow: 'rgba(15, 23, 42, 0.12)',
        attribution: 'rgba(15, 23, 42, 0.5)'
      }
      let MAP_FILTER = 'none'
      const EARTH = 40075016.686

      function hexToRgba(hex, alpha) {
        const value = String(hex || '#2563eb').replace('#', '')
        const r = parseInt(value.slice(0, 2), 16)
        const g = parseInt(value.slice(2, 4), 16)
        const b = parseInt(value.slice(4, 6), 16)

        return 'rgba(' + r + ', ' + g + ', ' + b + ', ' + alpha + ')'
      }

      const mapCanvas = () => document.querySelector('#map canvas')
      const out = document.getElementById('out')
      const ctx = out.getContext('2d')

      let MAP = null
      let STATE = null

      function mercX(lng) { return (lng + 180) / 360 }
      function mercY(lat) {
        const s = Math.sin((lat * Math.PI) / 180)
        return 0.5 - Math.log((1 + s) / (1 - s)) / (4 * Math.PI)
      }
      function invMercX(x) { return x * 360 - 180 }
      function invMercY(y) {
        const n = Math.PI - 2 * Math.PI * y
        return (180 / Math.PI) * Math.atan(0.5 * (Math.exp(n) - Math.exp(-n)))
      }

      window.init = async state => {
        STATE = state
        ACCENT = state.accent || '#2563eb'

        const dark = state.theme === 'dark'

        COLORS = {
          bg: dark ? '#09090b' : '#eef2f7',
          card: dark ? 'rgba(24, 24, 27, 0.9)' : 'rgba(255, 255, 255, 0.93)',
          text: dark ? '#f8fafc' : '#0f172a',
          muted: dark ? '#94a3b8' : '#64748b',
          track: dark ? 'rgba(255, 255, 255, 0.16)' : 'rgba(15, 23, 42, 0.12)',
          shadow: dark ? 'rgba(0, 0, 0, 0.55)' : 'rgba(15, 23, 42, 0.14)',
          markerShadow: dark ? 'rgba(0, 0, 0, 0.6)' : 'rgba(15, 23, 42, 0.35)',
          routeShadow: dark ? 'rgba(0, 0, 0, 0.35)' : 'rgba(15, 23, 42, 0.12)',
          attribution: dark ? 'rgba(248, 250, 252, 0.55)' : 'rgba(15, 23, 42, 0.5)'
        }

        MAP_FILTER = dark
          ? state.provider === 'google-satellite'
            ? 'none'
            : state.provider === 'google'
              ? 'invert(1) hue-rotate(180deg) brightness(0.9) contrast(1.05)'
              : 'brightness(1.5) contrast(1.15) saturate(1.1)'
          : 'none'

        document.body.style.background = COLORS.bg

        const mapElement = document.getElementById('map')

        if (mapElement) mapElement.style.background = COLORS.bg

        MAP = new maplibregl.Map({
          container: 'map',
          style: state.style,
          center: state.frames[0].cam.center,
          zoom: state.frames[0].cam.zoom,
          pitch: 0,
          bearing: 0,
          interactive: false,
          attributionControl: false,
          preserveDrawingBuffer: true,
          fadeDuration: 0
        })

        await new Promise((resolve, reject) => {
          MAP.on('load', resolve)
          MAP.on('error', e => reject(String(e && e.error)))
        })

        await document.fonts.ready

        return true
      }

      function project(lng, lat, cam) {
        const world = 512 * Math.pow(2, cam.zoom)
        const x = mercX(lng) * world
        const y = mercY(lat) * world
        const cx = mercX(cam.center[0]) * world
        const cy = mercY(cam.center[1]) * world

        return [x - cx + W / 2, y - cy + H / 2]
      }

      function strokePath(points, cam, from, to, closeTo) {
        if (!points || points.length < 2) return false

        ctx.beginPath()
        let started = false
        const end = Math.min(to, points.length - 1)

        for (let i = from; i <= end; i++) {
          const [sx, sy] = project(points[i][0], points[i][1], cam)
          if (!started) { ctx.moveTo(sx, sy); started = true }
          else ctx.lineTo(sx, sy)
        }

        if (closeTo) {
          const [sx, sy] = project(closeTo[0], closeTo[1], cam)
          if (!started) ctx.moveTo(sx, sy)
          else ctx.lineTo(sx, sy)
        }

        return started
      }

      function drawDayRoutes(frame) {
        const day = STATE.days[frame.dayIndex]
        const cam = frame.cam
        const points = day.points

        ctx.lineCap = 'round'
        ctx.lineJoin = 'round'

        if (frame.nextDayIndex !== null && frame.nextDayIndex !== undefined && frame.nextAlpha > 0) {
          const next = STATE.days[frame.nextDayIndex]
          ctx.globalAlpha = 0.3 * frame.nextAlpha

          if (strokePath(next.points, cam, 0, next.points.length - 1, null)) {
            ctx.strokeStyle = ACCENT
            ctx.lineWidth = 5
            ctx.stroke()
          }

          ctx.globalAlpha = 1
        }

        if (frame.prevDayIndex !== null && frame.prevDayIndex !== undefined && frame.prevAlpha > 0) {
          const prev = STATE.days[frame.prevDayIndex]
          ctx.globalAlpha = 0.3 * frame.prevAlpha

          if (strokePath(prev.points, cam, 0, prev.points.length - 1, null)) {
            ctx.strokeStyle = ACCENT
            ctx.lineWidth = 5
            ctx.stroke()
          }

          ctx.globalAlpha = 1
        }

        if (!points || points.length < 2) return

        // Whole day, faint
        if (strokePath(points, cam, 0, points.length - 1, null)) {
          ctx.strokeStyle = hexToRgba(ACCENT, 0.3)
          ctx.lineWidth = 5
          ctx.stroke()
        }

        // Traveled part of the day, strong
        const drawTo = Math.min(points.length - 1, Math.floor(frame.pointIndex))
        const closeTo = drawTo < points.length - 1 && frame.cur ? frame.cur : null

        if (strokePath(points, cam, 0, drawTo, closeTo)) {
          ctx.strokeStyle = COLORS.routeShadow
          ctx.lineWidth = 15
          ctx.stroke()
          ctx.strokeStyle = ACCENT
          ctx.lineWidth = 9
          ctx.stroke()
        }
      }

      function drawMarker(frame) {
        if (!frame.cur) return
        const [mx, my] = project(frame.cur[0], frame.cur[1], frame.cam)
        const pulse = (Math.sin(frame.tst * 3.2) + 1) / 2

        ctx.beginPath()
        ctx.fillStyle = hexToRgba(ACCENT, 0.16 - pulse * 0.07)
        ctx.arc(mx, my, 36 + pulse * 12, 0, Math.PI * 2)
        ctx.fill()

        ctx.save()
        ctx.beginPath()
        ctx.arc(mx, my, 20, 0, Math.PI * 2)
        ctx.fillStyle = '#ffffff'
        ctx.shadowColor = COLORS.markerShadow
        ctx.shadowBlur = 16
        ctx.shadowOffsetY = 4
        ctx.fill()
        ctx.restore()

        ctx.beginPath()
        ctx.arc(mx, my, 13, 0, Math.PI * 2)
        ctx.fillStyle = ACCENT
        ctx.fill()
      }

      function roundRect(x, y, w, h, r) {
        ctx.beginPath()
        ctx.moveTo(x + r, y)
        ctx.arcTo(x + w, y, x + w, y + h, r)
        ctx.arcTo(x + w, y + h, x, y + h, r)
        ctx.arcTo(x, y + h, x, y, r)
        ctx.arcTo(x, y, x + w, y, r)
        ctx.closePath()
      }

      function card(x, y, w, h, r) {
        ctx.save()
        ctx.shadowColor = COLORS.shadow
        ctx.shadowBlur = 32
        ctx.shadowOffsetY = 10
        ctx.fillStyle = COLORS.card
        roundRect(x, y, w, h, r)
        ctx.fill()
        ctx.restore()
      }

      function drawHud(frame) {
        const pad = 44

        card(pad, pad, W - pad * 2, 226, 30)

        ctx.textBaseline = 'top'
        ctx.textAlign = 'left'
        ctx.fillStyle = COLORS.muted
        ctx.font = '600 26px Onest, system-ui, sans-serif'
        ctx.fillText(frame.dateLabel.toUpperCase(), pad + 34, pad + 28)

        ctx.fillStyle = COLORS.text
        ctx.font = '800 104px Onest, system-ui, sans-serif'
        ctx.fillText(frame.timeLabel, pad + 30, pad + 66)

        ctx.textAlign = 'right'
        ctx.fillStyle = ACCENT
        ctx.font = '700 26px Onest, system-ui, sans-serif'
        ctx.fillText('OWTRACKS', W - pad - 34, pad + 28)
        ctx.fillStyle = COLORS.muted
        ctx.font = '500 24px Onest, system-ui, sans-serif'
        ctx.fillText('LIFEFORGE', W - pad - 34, pad + 64)
        ctx.textAlign = 'left'

        const cardH = 196
        const cardY = H - pad - cardH
        card(pad, cardY, W - pad * 2, cardH, 30)

        ctx.fillStyle = COLORS.muted
        ctx.font = '700 21px Onest, system-ui, sans-serif'
        ctx.fillText('DISTANCE TRAVELED', pad + 34, cardY + 28)
        ctx.fillText('SPEED', pad + 540, cardY + 28)

        const [dValue, dUnit] = frame.distanceLabel.split(' ')

        ctx.fillStyle = COLORS.text
        ctx.font = '800 72px Onest, system-ui, sans-serif'
        ctx.fillText(dValue, pad + 30, cardY + 58)
        const dWidth = ctx.measureText(dValue).width

        ctx.fillStyle = COLORS.muted
        ctx.font = '700 32px Onest, system-ui, sans-serif'
        ctx.fillText(' ' + dUnit, pad + 30 + dWidth, cardY + 96)

        ctx.fillStyle = COLORS.text
        ctx.font = '800 72px Onest, system-ui, sans-serif'
        ctx.fillText(frame.speedLabel, pad + 540, cardY + 58)

        const barY = H - pad - 16
        ctx.fillStyle = COLORS.track
        roundRect(pad, barY, W - pad * 2, 8, 4)
        ctx.fill()
        ctx.fillStyle = ACCENT
        roundRect(pad, barY, Math.max(8, (W - pad * 2) * frame.progress), 8, 4)
        ctx.fill()

        ctx.textAlign = 'right'
        ctx.textBaseline = 'alphabetic'
        ctx.font = '500 18px Onest, system-ui, sans-serif'
        ctx.fillStyle = COLORS.attribution
        ctx.fillText(STATE.attribution, W - 24, H - 24)
        ctx.textAlign = 'left'
      }

      window.renderFrame = async i => {
        const frame = STATE.frames[i]

        if (frame.camChanged) {
          MAP.jumpTo({ center: frame.cam.center, zoom: frame.cam.zoom })
          await Promise.race([
            new Promise(resolve => MAP.once('idle', resolve)),
            new Promise(resolve => setTimeout(resolve, 900))
          ])
        }

        ctx.setTransform(1, 0, 0, 1, 0, 0)
        ctx.clearRect(0, 0, W, H)
        ctx.filter = MAP_FILTER
        ctx.drawImage(mapCanvas(), 0, 0, W, H)
        ctx.filter = 'none'

        drawDayRoutes(frame)
        drawMarker(frame)
        drawHud(frame)

        if (frame.fade > 0) {
          ctx.fillStyle = hexToRgba(COLORS.bg, frame.fade)
          ctx.fillRect(0, 0, W, H)
        }

        return out.toDataURL('image/jpeg', 0.9)
      }

      window.warmup = async cam => {
        MAP.jumpTo({ center: cam.center, zoom: cam.zoom })
        await Promise.race([
          new Promise(resolve => MAP.once('idle', resolve)),
          new Promise(resolve => setTimeout(resolve, 1500))
        ])
      }
    </script>
  </body>
</html>
`
}
