// Ring annotator: draws numbered rings on a copy of an image, so a squiggle can point at parts of it.
// annotate <in> <out.png> <n,x,y>...   x,y are fractions of the width and height from the top left.
// Writes a PNG and prints {"path","width","height","rings"}; errors are JSON on stderr. Needs no macOS permission.
import CoreGraphics
import CoreText
import Foundation
import ImageIO
import UniformTypeIdentifiers

func fail(_ msg: String) -> Never {
  FileHandle.standardError.write(try! JSONSerialization.data(withJSONObject: ["error": msg]) + Data("\n".utf8))
  exit(1)
}

let args = Array(CommandLine.arguments.dropFirst())
guard args.count >= 3 else { fail("annotate <in> <out.png> <n,x,y>...") }
let rings: [(String, CGFloat, CGFloat)] = args.dropFirst(2).map { r in
  let p = r.split(separator: ",").map(String.init)
  guard p.count == 3, let x = Double(p[1]), let y = Double(p[2]), (0...1).contains(x), (0...1).contains(y), !p[0].isEmpty else { fail("a ring is n,x,y with x and y from 0 to 1, got \(r)") }
  return (p[0], CGFloat(x), CGFloat(y))
}
guard let src = CGImageSourceCreateWithURL(URL(fileURLWithPath: args[0]) as CFURL, nil),
      let img = CGImageSourceCreateImageAtIndex(src, 0, nil) else { fail("not an image: \(args[0])") }

let w = img.width, h = img.height, W = CGFloat(w), H = CGFloat(h)
guard let ctx = CGContext(data: nil, width: w, height: h, bitsPerComponent: 8, bytesPerRow: 0, space: CGColorSpace(name: CGColorSpace.sRGB)!,
                          bitmapInfo: CGImageAlphaInfo.premultipliedLast.rawValue) else { fail("could not draw") }
ctx.draw(img, in: CGRect(x: 0, y: 0, width: W, height: H))

// Sized to the picture, so rings read the same on a phone whatever the capture's resolution.
let m = min(W, H), radius = max(14, m * 0.045), line = max(3, m * 0.008), badge = max(11, m * 0.022)
// Blue (#3b82f6), so a squiggle's rings never read as the owner's red pins.
let blue = CGColor(srgbRed: 0.231, green: 0.510, blue: 0.965, alpha: 1), white = CGColor(srgbRed: 1, green: 1, blue: 1, alpha: 1)
let font = CTFontCreateWithName("Helvetica-Bold" as CFString, badge * 1.15, nil)

for (n, fx, fy) in rings {
  let c = CGPoint(x: fx * W, y: (1 - fy) * H) // CoreGraphics counts y from the bottom
  let ring = CGRect(x: c.x - radius, y: c.y - radius, width: radius * 2, height: radius * 2)
  ctx.setStrokeColor(white); ctx.setLineWidth(line + 3); ctx.strokeEllipse(in: ring) // white halo keeps it visible on any background
  ctx.setStrokeColor(blue); ctx.setLineWidth(line); ctx.strokeEllipse(in: ring)
  // Number badge on the ring's upper left, pulled inside the picture at the edges.
  var b = CGPoint(x: c.x - radius * 0.75, y: c.y + radius * 0.75)
  b.x = min(max(b.x, badge + 2), W - badge - 2); b.y = min(max(b.y, badge + 2), H - badge - 2)
  let disc = CGRect(x: b.x - badge, y: b.y - badge, width: badge * 2, height: badge * 2)
  ctx.setFillColor(blue); ctx.fillEllipse(in: disc)
  ctx.setStrokeColor(white); ctx.setLineWidth(max(2, line * 0.6)); ctx.strokeEllipse(in: disc)
  let s = NSAttributedString(string: n, attributes: [kCTFontAttributeName as NSAttributedString.Key: font, kCTForegroundColorAttributeName as NSAttributedString.Key: white])
  let tl = CTLineCreateWithAttributedString(s), tb = CTLineGetBoundsWithOptions(tl, .useGlyphPathBounds)
  ctx.textPosition = CGPoint(x: b.x - tb.midX, y: b.y - tb.midY)
  CTLineDraw(tl, ctx)
}

guard let outImg = ctx.makeImage(),
      let dst = CGImageDestinationCreateWithURL(URL(fileURLWithPath: args[1]) as CFURL, UTType.png.identifier as CFString, 1, nil) else { fail("could not write \(args[1])") }
CGImageDestinationAddImage(dst, outImg, nil)
guard CGImageDestinationFinalize(dst) else { fail("could not write \(args[1])") }
let o = try! JSONSerialization.data(withJSONObject: ["path": args[1], "width": w, "height": h, "rings": rings.count], options: [.sortedKeys])
FileHandle.standardOutput.write(o + Data("\n".utf8))
