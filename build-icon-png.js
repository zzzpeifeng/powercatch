// build-icon-png.js - 生成 PowerCatch 应用图标
const { createCanvas } = require('canvas')
const fs = require('fs')
const path = require('path')

const S = 1024
const OUT = path.join(__dirname, 'resources', 'icon.png')

function draw(ctx, w) {
  const f = w / 1024

  ctx.clearRect(0, 0, w, w)

  ctx.save()
  ctx.beginPath()
  ctx.roundRect(0, 0, w, w, w * 0.223)
  ctx.clip()

  const bg = ctx.createLinearGradient(0, 0, 0, w)
  bg.addColorStop(0, '#3D7AF2')
  bg.addColorStop(1, '#1D4FB8')
  ctx.fillStyle = bg
  ctx.fillRect(0, 0, w, w)

  const glow = ctx.createRadialGradient(300 * f, 160 * f, 10 * f, 300 * f, 160 * f, 560 * f)
  glow.addColorStop(0, 'rgba(255,255,255,0.18)')
  glow.addColorStop(1, 'rgba(255,255,255,0)')
  ctx.fillStyle = glow
  ctx.fillRect(0, 0, w, w)

  // 捕获框：加粗，小尺寸仍能看出
  const inset = 168 * f
  const arm = 132 * f
  ctx.strokeStyle = '#FFFFFF'
  ctx.lineWidth = 42 * f
  ctx.lineCap = 'round'
  ctx.lineJoin = 'round'
  const corners = [
    [inset, inset, 1, 1],
    [w - inset, inset, -1, 1],
    [inset, w - inset, 1, -1],
    [w - inset, w - inset, -1, -1],
  ]
  for (const [x, y, sx, sy] of corners) {
    ctx.beginPath()
    ctx.moveTo(x + sx * arm, y)
    ctx.lineTo(x, y)
    ctx.lineTo(x, y + sy * arm)
    ctx.stroke()
  }

  const cardW = 430 * f
  const cardH = 500 * f
  const cardX = (w - cardW) / 2
  const cardY = (w - cardH) / 2
  const cardR = 58 * f

  ctx.fillStyle = '#FFFFFF'
  ctx.beginPath()
  ctx.roundRect(cardX, cardY, cardW, cardH, cardR)
  ctx.fill()

  ctx.save()
  ctx.beginPath()
  ctx.roundRect(cardX, cardY, cardW, cardH, cardR)
  ctx.clip()
  ctx.fillStyle = '#1D4FB8'
  ctx.fillRect(cardX, cardY, cardW, 118 * f)
  ctx.restore()

  const lines = [
    [cardX + 64 * f, cardY + 196 * f, 302 * f],
    [cardX + 64 * f, cardY + 276 * f, 236 * f],
  ]
  ctx.fillStyle = '#C9DAFB'
  for (const [x, y, len] of lines) {
    ctx.beginPath()
    ctx.roundRect(x, y, len, 36 * f, 18 * f)
    ctx.fill()
  }

  ctx.fillStyle = '#2F6FED'
  ctx.beginPath()
  ctx.roundRect(cardX + 64 * f, cardY + 372 * f, 148 * f, 36 * f, 18 * f)
  ctx.fill()

  ctx.restore()
}

const canvas = createCanvas(S, S)
draw(canvas.getContext('2d'), S)
fs.mkdirSync(path.dirname(OUT), { recursive: true })
fs.writeFileSync(OUT, canvas.toBuffer('image/png'))
console.log('已生成:', OUT)
