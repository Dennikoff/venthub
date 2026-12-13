// Renders the app icon (1024×1024, opaque) and the splash mark.
//   swift scripts/make-icon.swift
import AppKit
import CoreGraphics

func color(_ hex: UInt32, _ a: CGFloat = 1) -> CGColor {
  CGColor(red: CGFloat((hex >> 16) & 0xff) / 255, green: CGFloat((hex >> 8) & 0xff) / 255,
          blue: CGFloat(hex & 0xff) / 255, alpha: a)
}

func render(size: Int, background: Bool, to path: String) {
  let s = CGFloat(size)
  let cs = CGColorSpaceCreateDeviceRGB()
  let ctx = CGContext(data: nil, width: size, height: size, bitsPerComponent: 8, bytesPerRow: 0, space: cs,
                      bitmapInfo: background ? CGImageAlphaInfo.noneSkipLast.rawValue : CGImageAlphaInfo.premultipliedLast.rawValue)!
  if background {
    let g = CGGradient(colorsSpace: cs, colors: [color(0x1E293B), color(0x0B1120)] as CFArray, locations: [0, 1])!
    ctx.drawLinearGradient(g, start: CGPoint(x: 0, y: s), end: CGPoint(x: s, y: 0), options: [])
  }
  let c = CGPoint(x: s / 2, y: s / 2)

  // Airflow arcs behind the fan
  ctx.setLineCap(.round)
  for (i, r) in [0.40, 0.33].enumerated() {
    ctx.setStrokeColor(color(0x22C55E, i == 0 ? 0.22 : 0.4))
    ctx.setLineWidth(s * 0.028)
    ctx.addArc(center: c, radius: s * r, startAngle: .pi * 0.15, endAngle: .pi * 0.85, clockwise: false)
    ctx.strokePath()
    ctx.addArc(center: c, radius: s * r, startAngle: .pi * 1.15, endAngle: .pi * 1.85, clockwise: false)
    ctx.strokePath()
  }

  // Three curved blades
  ctx.setFillColor(color(0x22C55E))
  for k in 0..<3 {
    ctx.saveGState()
    ctx.translateBy(x: c.x, y: c.y)
    ctx.rotate(by: CGFloat(k) * 2 * .pi / 3)
    let p = CGMutablePath()
    p.move(to: CGPoint(x: 0, y: s * 0.035))
    p.addCurve(to: CGPoint(x: s * 0.07, y: s * 0.255),
               control1: CGPoint(x: -s * 0.10, y: s * 0.10), control2: CGPoint(x: -s * 0.06, y: s * 0.25))
    p.addCurve(to: CGPoint(x: s * 0.04, y: s * 0.03),
               control1: CGPoint(x: s * 0.17, y: s * 0.255), control2: CGPoint(x: s * 0.13, y: s * 0.09))
    p.closeSubpath()
    ctx.addPath(p)
    ctx.fillPath()
    ctx.restoreGState()
  }
  // Hub
  ctx.setFillColor(color(0xF8FAFC))
  ctx.fillEllipse(in: CGRect(x: c.x - s * 0.055, y: c.y - s * 0.055, width: s * 0.11, height: s * 0.11))
  ctx.setFillColor(color(0x22C55E))
  ctx.fillEllipse(in: CGRect(x: c.x - s * 0.022, y: c.y - s * 0.022, width: s * 0.044, height: s * 0.044))

  let img = ctx.makeImage()!
  let rep = NSBitmapImageRep(cgImage: img)
  try! rep.representation(using: .png, properties: [:])!.write(to: URL(fileURLWithPath: path))
  print("wrote \(path)")
}

render(size: 1024, background: true, to: "assets/icon.png")
render(size: 1024, background: false, to: "assets/splash-icon.png")
