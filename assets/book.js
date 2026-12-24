const W = 1080, H = 1460
const serif = '"Cormorant Garamond", "Times New Roman", serif'

function gradient(ctx, x1, y1, x2, y2, stops) {
  const g = ctx.createLinearGradient(x1, y1, x2, y2)
  for (const [at, color] of stops) g.addColorStop(at, color)
  return g
}

// All the cover artwork is drawn once with the site's own typefaces.
// The same canvas doubles as the cover of the non-WebGL version.
function printCover(canvas) {
  const ctx = canvas.getContext('2d')
  ctx.save()
  ctx.fillStyle = gradient(ctx, 10, 0, W, H, [
    [0, '#4b0d1b'], [.23, '#792436'], [.54, '#641628'], [1, '#3f0918']
  ])
  ctx.fillRect(0, 0, W, H)
  ctx.fillStyle = gradient(ctx, 0, 0, W, 0, [
    [0, '#110002bd'], [.006, '#fed7bc52'], [.015, '#ecb79f20'],
    [.034, '#43000b22'], [.051, '#26000a50'], [.058, '#120002ad'],
    [.061, '#2103098c'], [.068, '#ffd4ae2f'], [.083, '#ffb99800'],
    [.98, '#fff0d000'], [.994, '#ffd5b02c'], [1, '#1a000572']
  ])
  ctx.fillRect(0, 0, W, H)
  ctx.fillStyle = gradient(ctx, 0, 0, 0, H, [
    [0, '#26000355'], [.004, '#ffe6d53d'], [.011, '#ffe2cd00'],
    [.98, '#f59d6f00'], [.995, '#ffd6bd1c'], [1, '#270409b0']
  ])
  ctx.fillRect(0, 0, W, H)

  ctx.translate(566, 0)
  const gold = gradient(ctx, -380, 240, 460, 1060, [
    [0, '#cc995d'], [.18, '#ffe9b5'], [.37, '#d7a765'],
    [.55, '#ffe3a2'], [.75, '#dfa958'], [1, '#f3d9a0']
  ])
  ctx.fillStyle = ctx.strokeStyle = gold
  ctx.lineJoin = ctx.lineCap = 'round'
  const draw = (d, width = 3) => {
    const p = new Path2D(d)
    if (width === 0) ctx.fill(p)
    else { ctx.lineWidth = width; ctx.stroke(p) }
  }
  function dot(x, y, radius) {
    ctx.beginPath()
    ctx.arc(x, y, radius, 0, Math.PI * 2)
    ctx.fill()
  }
  function pair(fn) {
    for (const mirror of [1, -1]) {
      ctx.save()
      ctx.scale(mirror, 1)
      fn()
      ctx.restore()
    }
  }
  function leaf(x, y, angle, scale = 1) {
    ctx.save()
    ctx.translate(x, y)
    ctx.rotate(angle)
    ctx.scale(scale, scale)
    draw('M0 0 Q-38 -45 8 -103 Q37 -24 0 0Z', 3.2)
    draw('M0 0 Q-8 -40 8 -103 Q7 -39 0 0Z', 0)
    for (let i=0; i<5; i++) {
      const cy = -13 - i * 12
      draw('M'+(i-2)+' '+cy+' l'+(13-i)+' -21',1.7)
    }
    ctx.restore()
  }
  function blossom(x, y, radius) {
    ctx.save()
    ctx.translate(x, y)
    ctx.scale(radius/60, radius/60)
    for (let i=0; i<8; i++) {
      ctx.rotate(Math.PI/4)
      draw('M0 -7 C-8 -16 -37 -50 -7 -61 Q0 -53 7 -61 C37 -50 8 -16 0 -7Z',3)
      draw('M0 -8 L-2 -41 L4 -22Z',0)
    }
    dot(0,0,9)
    ctx.restore()
  }

  for (const inset of [0, 13]) {
    const x = 440 - inset, y = 73 + inset, r = 62 - inset
    draw(`M${-x+r} ${y} H${x-r} q0 ${r} ${r} ${r} V${H-y-r} q${-r} 0 ${-r} ${r} H${-x+r} q0 ${-r} ${-r} ${-r} V${y+r} q${r} 0 ${r} ${-r} Z`, inset ? 2 : 4)
  }
  pair(() => {
    for (const y of [87, H-87]) dot(425,y,8)
    draw('M0 531 C-28 451 -118 405 -119 319 M-36 475 Q-153 477 -225 389 M-119 319 Q-118 275 -98 259')
    leaf(-17,491,-.25,.84)
    leaf(-52,455,-1.23,.86)
    leaf(-95,401,-.92,.98)
    leaf(-112,354,.43,.75)
    leaf(-153,439,-.42,.76)
    leaf(-186,423,-1.43,.68)
    leaf(-117,304,-.38,.70)
    draw('M-97 403 Q-180 382 -192 304 M-88 468 Q-152 473 -178 506 M-28 436 Q-34 375 -72 343',2.8)
    for(const [x,y,r] of [[-98,258,8],[-192,304,8],[-199,322,5],[-178,506,8],[-72,343,7],[-239,318,6]]) dot(x,y,r)
    blossom(-242,366,29)
    draw('M-14 1024 H-132',2.6)
    dot(-147,1024,4.4)
    draw('M0 1298 C-185 1303 -366 1226 -367 1030 M-279 1207 Q-322 1130 -271 1045 M-197 1260 Q-167 1259 -138 1229',3.3)
    leaf(-362,1089,-.08,.87)
    leaf(-341,1144,.19,.74)
    leaf(-307,1189,-.93,.84)
    leaf(-291,1150,.78,.97)
    leaf(-279,1208,.98,.86)
    leaf(-204,1257,.11,.84)
    leaf(-207,1256,-2.14,.86)
    leaf(-96,1291,-1.90,.92)
    leaf(-48,1297,-1.05,.87)
    blossom(-138,1229,33)
    blossom(-271,1045,36)
    for(const [x,y] of [[-78,1222],[-238,1081],[-325,1017],[-365,974],[-158,1272]]) dot(x,y,6)
  })
  blossom(0,294,57)
  draw('M0 526 V351',3)
  draw('M-11 531 L0 516 L11 531 L0 546 Z M-11 1024 L0 1009 L11 1024 L0 1039Z M-10 1297 L0 1283 L10 1297 L0 1311Z',0)
  ctx.textAlign = 'center'
  ctx.shadowOffsetY = 3
  ctx.shadowBlur = 3
  ctx.shadowColor = '#28010ec9'
  ctx.font = '500 195px '+serif
  ctx.fillText('Гурман', 0, 760, 758)
  ctx.font = 'italic 500 79px '+serif
  ctx.fillText('Банкетное меню', 0, 902, 720)
  ctx.restore()

  // A small tile of mottled grain avoids a large embedded leather image.
  const tile = document.createElement('canvas')
  tile.width = tile.height = 256
  const ink = tile.getContext('2d')
  const fibers = ink.createImageData(256,256)
  let seed = 43
  for (let i=0; i<fibers.data.length; i+=4) {
    seed = (Math.imul(seed,1664525) + 1013904223) >>> 0
    fibers.data[i] = fibers.data[i+1] = fibers.data[i+2] = seed >>> 24
    fibers.data[i+3] = 255
  }
  ink.putImageData(fibers,0,0)
  ctx.save()
  ctx.fillStyle = ctx.createPattern(tile,'repeat')
  ctx.globalCompositeOperation = 'overlay'
  ctx.globalAlpha = .23
  ctx.fillRect(0,0,W,H)
  ctx.scale(3.2,3.8)
  ctx.globalAlpha = .135
  ctx.fillRect(0,0,W,H)
  ctx.restore()
}

// Keep the cover available without WebGL. Only load Three.js for pointer interaction.
const box = document.querySelector('.book')
const paper = box.querySelector('.paper')
const canvas = box.querySelector('.model')
const motion = matchMedia('(prefers-reduced-motion: reduce)')
let frame, book, previous, loading = false
let x = 0, y = 0, toX = 0, toY = 0

function schedule() {
  if (!frame && book) frame = requestAnimationFrame(draw)
}

function draw(now) {
  frame = 0
  if (!book) return
  const ease = 1 - Math.exp(-Math.min((now - previous) || 16, 38) / 115)
  previous = now
  x += (toX - x) * ease
  y += (toY - y) * ease
  book.paint(x, y, box.clientWidth)
  if (Math.abs(toX - x) + Math.abs(toY - y) > .002) schedule()
}

function staticView() {
  box.classList.remove('interactive')
  book?.dispose()
  book = null
}

async function start() {
  if (loading || motion.matches || navigator.connection?.saveData) return
  loading = true
  try {
    const {makeBook} = await import('./book-3d.js')
    if (motion.matches) return
    book = makeBook(canvas, paper)
    if (!book) return
    book.paint(0, 0, box.clientWidth)
    box.classList.add('interactive')
    schedule()
  } catch {
    staticView()
  }
}

async function setup() {
  await document.fonts.ready
  printCover(paper)
  box.classList.add('printed')
  if (!matchMedia('(any-hover: hover)').matches || !window.WebGL2RenderingContext) return
  box.addEventListener('pointermove', event => {
    if (event.pointerType === 'touch' || motion.matches) return
    if (!book) start()
    const bounds = box.getBoundingClientRect()
    toX = 2 * (event.clientX - bounds.left) / bounds.width - 1
    toY = 1 - 2 * (event.clientY - bounds.top) / bounds.height
    schedule()
  })
  box.addEventListener('pointerleave', () => { toX = toY = 0; schedule() })
  new ResizeObserver(schedule).observe(box)
  motion.addEventListener('change', () => { if (motion.matches) staticView() })
  canvas.addEventListener('webglcontextlost', staticView)
}

const observer = new IntersectionObserver(([entry]) => {
  if (!entry.isIntersecting) return
  observer.disconnect()
  setup()
}, {rootMargin: '320px'})
observer.observe(box)
