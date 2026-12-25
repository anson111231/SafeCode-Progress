// Generates the marketplace icon from vector paths. No external assets.
import AppKit
let width = 512
let bitmap = NSBitmapImageRep(bitmapDataPlanes: nil, pixelsWide: width, pixelsHigh: width, bitsPerSample: 8, samplesPerPixel: 4, hasAlpha: true, isPlanar: false, colorSpaceName: .deviceRGB, bytesPerRow: 0, bitsPerPixel: 0)!
NSGraphicsContext.current = NSGraphicsContext(bitmapImageRep: bitmap)
let context = NSGraphicsContext.current!.cgContext
context.setAllowsAntialiasing(true)
func color(_ rgb: Int) -> NSColor {
    NSColor(srgbRed: CGFloat((rgb >> 16) & 255) / 255, green: CGFloat((rgb >> 8) & 255) / 255, blue: CGFloat(rgb & 255) / 255, alpha: 1)
}
let back = NSBezierPath(roundedRect: .init(x: 0,y: 0,width: 512,height: 512), xRadius: 115,yRadius: 115)
NSGradient(starting: color(0x132B3B), ending: color(0x164F57))!.draw(in: back,angle: 45)
func line(_ points: [NSPoint], width: CGFloat, rgb: Int) {
    let p = NSBezierPath()
    p.move(to: points[0])
    for pt in points.dropFirst() {p.line(to: pt)}
    p.lineWidth = width
    p.lineCapStyle = .round
    p.lineJoinStyle = .round
    color(rgb).setStroke()
    p.stroke()
}
line([.init(x:112,y:356),.init(x:307,y:356)],width:39,rgb:0xECF7F7)
line([.init(x:112,y:255),.init(x:208,y:255)],width:39,rgb:0xECF7F7)
line([.init(x:112,y:154),.init(x:168,y:154)],width:39,rgb:0xECF7F7)
line([.init(x:251,y:182),.init(x:301,y:132),.init(x:409,y:269)],width:41,rgb:0x74E5BC)
color(0x74E5BC).setFill()
NSBezierPath(ovalIn: .init(x:379,y:330,width:52,height:52)).fill()
try bitmap.representation(using:.png, properties:[:])!.write(to: URL(fileURLWithPath: CommandLine.arguments[1]))
