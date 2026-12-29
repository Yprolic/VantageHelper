import Foundation
import Vision
import AppKit

guard CommandLine.arguments.count >= 3 else {
    fputs("Usage: vision_batch <manifest.json> <output.json> [concurrency=4]\n", stderr)
    exit(1)
}

let manifestPath = CommandLine.arguments[1]
let outputPath = CommandLine.arguments[2]
let maxConc = CommandLine.arguments.count >= 4 ? max(1, Int(CommandLine.arguments[3]) ?? 4) : 4

struct Job: Codable {
    let key: String
    let path: String
}

let manifestData = try Data(contentsOf: URL(fileURLWithPath: manifestPath))
let jobs = try JSONDecoder().decode([Job].self, from: manifestData)

let tStart = CFAbsoluteTimeGetCurrent()
let lock = NSLock()
let sem = DispatchSemaphore(value: maxConc)
let group = DispatchGroup()
let queue = DispatchQueue(label: "vision.batch", attributes: .concurrent)

var results: [String: Any] = [:]
var doneCount = 0

for job in jobs {
    sem.wait()
    group.enter()
    queue.async {
        defer {
            sem.signal()
            group.leave()
        }
        autoreleasepool {
            let t0 = CFAbsoluteTimeGetCurrent()
            guard let nsImage = NSImage(contentsOfFile: job.path),
                  let cgImage = nsImage.cgImage(forProposedRect: nil, context: nil, hints: nil) else {
                lock.lock()
                results[job.key] = ["error": "load_failed", "lines": []]
                doneCount += 1
                lock.unlock()
                return
            }
            let imgW = Double(cgImage.width)
            let imgH = Double(cgImage.height)
            let request = VNRecognizeTextRequest()
            request.recognitionLevel = .accurate
            request.recognitionLanguages = ["zh-Hans", "en-US"]
            request.usesLanguageCorrection = true
            request.revision = VNRecognizeTextRequestRevision3

            let handler = VNImageRequestHandler(cgImage: cgImage, options: [:])
            do {
                try handler.perform([request])
            } catch {
                lock.lock()
                results[job.key] = ["error": "\(error)", "lines": []]
                doneCount += 1
                lock.unlock()
                return
            }
            let elapsedMs = (CFAbsoluteTimeGetCurrent() - t0) * 1000.0
            var lines: [[String: Any]] = []
            for obs in request.results ?? [] {
                guard let top = obs.topCandidates(1).first else { continue }
                let bb = obs.boundingBox
                let x = bb.origin.x * imgW
                let y = (1.0 - bb.origin.y - bb.size.height) * imgH
                let w = bb.size.width * imgW
                let h = bb.size.height * imgH
                lines.append([
                    "text": top.string,
                    "confidence": round(Double(top.confidence) * 1000) / 1000,
                    "x": round(x * 10) / 10,
                    "y": round(y * 10) / 10,
                    "w": round(w * 10) / 10,
                    "h": round(h * 10) / 10,
                ])
            }
            lines.sort { a, b in
                let ay = a["y"] as! Double
                let by = b["y"] as! Double
                if abs(ay - by) > 14.0 { return ay < by }
                return (a["x"] as! Double) < (b["x"] as! Double)
            }
            lock.lock()
            results[job.key] = [
                "width": Int(imgW),
                "height": Int(imgH),
                "elapsed_ms": round(elapsedMs * 10) / 10,
                "lines": lines,
            ]
            doneCount += 1
            if doneCount % 60 == 0 || doneCount == jobs.count {
                let totalS = CFAbsoluteTimeGetCurrent() - tStart
                fputs(String(format: "[vision_batch] %d/%d done (%.1fs)\n", doneCount, jobs.count, totalS), stderr)
            }
            lock.unlock()
        }
    }
}

group.wait()
let totalElapsed = CFAbsoluteTimeGetCurrent() - tStart

let payload: [String: Any] = [
    "total_jobs": jobs.count,
    "concurrency": maxConc,
    "wall_elapsed_sec": round(totalElapsed * 100) / 100,
    "results": results,
]
let outData = try JSONSerialization.data(withJSONObject: payload, options: [])
try outData.write(to: URL(fileURLWithPath: outputPath))
fputs(String(format: "[vision_batch] DONE %d columns in %.2fs -> %@\n", jobs.count, totalElapsed, outputPath), stderr)
