import AVFoundation
import Foundation

// An in-memory ring of the last lines `orcaAudioLogLine` wrote, so JavaScript can ship the audio trace to the paired
// desktop without a cable (the device log is readable only from a Mac). Each entry carries the same process-wide
// step number the device log shows (`#12`), a wall-clock millisecond stamp, and the text. Nothing here holds audio
// or transcripts: only call/route/session state. The ring lives in memory only; the oldest lines are dropped.
struct OrcaAudioTraceEntry {
    let ms: Int
    let step: Int
    let text: String
}

final class OrcaAudioTrace {
    static let shared = OrcaAudioTrace()
    // Room for a car day between shipments: a recording adds about 15 lines plus one input-level line per second.
    static let capacity = 6000
    static let maxTextLength = 500

    // One app launch. Step numbers restart at 1 in a new boot, so the desktop file keys on (boot, step).
    let bootId: String = String(UUID().uuidString.replacingOccurrences(of: "-", with: "").prefix(10)).lowercased()

    private let lock = NSLock()
    private var entries: [OrcaAudioTraceEntry] = []
    private var step = 0
    private var observersStarted = false
    private var observers: [Any] = []
    private var volumeObservation: NSKeyValueObservation?
    // True while an AudioEngine owns the session observers; they already log route changes and interruptions with
    // their own counters, so the idle observers below stay quiet to avoid a double line for every event.
    private var engineAttached = false

    func setEngineAttached(_ attached: Bool) {
        lock.lock()
        engineAttached = attached
        lock.unlock()
    }

    private var isEngineAttached: Bool {
        lock.lock()
        defer { lock.unlock() }
        return engineAttached
    }

    // Assigns the next step and stores the line under one lock, so the ring is always in step order and a reader
    // that has seen step N can never miss a line numbered below it.
    func record(_ message: String) -> Int {
        let ms = Int((Date().timeIntervalSince1970 * 1000).rounded())
        let text = message.count > OrcaAudioTrace.maxTextLength
            ? String(message.prefix(OrcaAudioTrace.maxTextLength))
            : message
        lock.lock()
        defer { lock.unlock() }
        step += 1
        entries.append(OrcaAudioTraceEntry(ms: ms, step: step, text: text))
        if entries.count > OrcaAudioTrace.capacity {
            entries.removeFirst(entries.count - OrcaAudioTrace.capacity)
        }
        return step
    }

    // Lines with a step above `after`, oldest first, plus how many such lines the ring had already dropped.
    func snapshot(after: Int, limit: Int) -> [String: Any] {
        lock.lock()
        let all = entries
        let last = step
        lock.unlock()
        let fresh = all.filter { $0.step > after }
        let dropped = fresh.first.map { max(0, $0.step - after - 1) } ?? 0
        let page = limit > 0 ? Array(fresh.prefix(limit)) : fresh
        return [
            "boot": bootId,
            "lastStep": last,
            "dropped": dropped,
            "lines": page.map { ["ms": $0.ms, "step": $0.step, "text": $0.text] as [String: Any] },
        ]
    }

    // Idle-time observers: the session changes while no engine exists too (the car connects, another app takes the
    // route, the volume moves), and those lines explain the state the next dictation starts from. Idempotent.
    func startObserving() {
        lock.lock()
        if observersStarted {
            lock.unlock()
            return
        }
        observersStarted = true
        lock.unlock()

        let session = AVAudioSession.sharedInstance()
        let center = NotificationCenter.default
        orcaAudioLogLine("trace start boot=\(bootId) \(orcaAudioSessionSummary())")

        observers.append(center.addObserver(
            forName: AVAudioSession.routeChangeNotification, object: session, queue: .main) { [weak self] notification in
                guard let self = self, !self.isEngineAttached else { return }
                let reason = (notification.userInfo?[AVAudioSessionRouteChangeReasonKey] as? UInt) ?? 0
                var previous = ""
                if let prev = notification.userInfo?[AVAudioSessionRouteChangePreviousRouteKey] as? AVAudioSessionRouteDescription {
                    previous = " prev-in=[\(orcaAudioPortList(prev.inputs))] prev-out=[\(orcaAudioPortList(prev.outputs))]"
                }
                orcaAudioLogLine("idle route change reason=\(orcaRouteChangeReasonName(reason)) \(orcaAudioSessionSummary())\(previous)")
            })
        observers.append(center.addObserver(
            forName: AVAudioSession.interruptionNotification, object: session, queue: .main) { [weak self] notification in
                guard let self = self, !self.isEngineAttached else { return }
                orcaAudioLogLine("idle interruption \(orcaInterruptionDescription(notification)) \(orcaAudioSessionSummary())")
            })
        observers.append(center.addObserver(
            forName: AVAudioSession.mediaServicesWereLostNotification, object: session, queue: .main) { _ in
                orcaAudioLogLine("media services were lost")
            })
        observers.append(center.addObserver(
            forName: AVAudioSession.mediaServicesWereResetNotification, object: session, queue: .main) { [weak self] _ in
                guard let self = self, !self.isEngineAttached else { return }
                orcaAudioLogLine("idle media services were reset \(orcaAudioSessionSummary())")
            })
        observers.append(center.addObserver(
            forName: AVAudioSession.silenceSecondaryAudioHintNotification, object: session, queue: .main) { notification in
                let type = (notification.userInfo?[AVAudioSessionSilenceSecondaryAudioHintTypeKey] as? UInt) ?? 0
                orcaAudioLogLine("silence secondary audio hint type=\(type == 1 ? "begin" : type == 0 ? "end" : String(type))")
            })
        // Cheap: fires only when the output volume really moves (the hardware keys, or the car's own control).
        volumeObservation = session.observe(\.outputVolume, options: [.new]) { _, change in
            if let volume = change.newValue {
                orcaAudioLogLine("output volume \(String(format: "%.2f", volume))")
            }
        }
    }
}

// MARK: - Readable descriptions

func orcaAudioPortList(_ ports: [AVAudioSessionPortDescription]) -> String {
    return ports.map { "\($0.portType.rawValue)(\($0.portName))" }.joined(separator: ",")
}

func orcaRouteChangeReasonName(_ raw: UInt) -> String {
    let name: String
    switch raw {
    case 0: name = "unknown"
    case 1: name = "newDeviceAvailable"
    case 2: name = "oldDeviceUnavailable"
    case 3: name = "categoryChange"
    case 4: name = "override"
    case 5: name = "wakeFromSleep"
    case 6: name = "noSuitableRouteForCategory"
    case 7: name = "routeConfigurationChange"
    default: name = "?"
    }
    return "\(raw)(\(name))"
}

func orcaInterruptionDescription(_ notification: Notification) -> String {
    let info = notification.userInfo
    let typeRaw = (info?[AVAudioSessionInterruptionTypeKey] as? UInt) ?? 0
    var text = typeRaw == AVAudioSession.InterruptionType.began.rawValue ? "began" : "ended"
    if typeRaw == AVAudioSession.InterruptionType.ended.rawValue {
        let options = (info?[AVAudioSessionInterruptionOptionKey] as? UInt) ?? 0
        text += " shouldResume=\(AVAudioSession.InterruptionOptions(rawValue: options).contains(.shouldResume))"
    }
    if let reason = info?[AVAudioSessionInterruptionReasonKey] as? UInt {
        // default 0, appWasSuspended 1, builtInMicMuted 2, routeDisconnected 4
        let name = reason == 0 ? "default" : reason == 1 ? "appWasSuspended" : reason == 2 ? "builtInMicMuted" : reason == 4 ? "routeDisconnected" : "?"
        text += " reason=\(reason)(\(name))"
    }
    return text
}

func orcaCategoryOptionsDescription(_ options: AVAudioSession.CategoryOptions) -> String {
    var names: [String] = []
    if options.contains(.mixWithOthers) { names.append("mixWithOthers") }
    if options.contains(.duckOthers) { names.append("duckOthers") }
    if options.contains(.allowBluetooth) { names.append("allowBluetooth") }
    if options.contains(.defaultToSpeaker) { names.append("defaultToSpeaker") }
    if options.contains(.interruptSpokenAudioAndMixWithOthers) { names.append("interruptSpokenAudioAndMixWithOthers") }
    if options.contains(.allowBluetoothA2DP) { names.append("allowBluetoothA2DP") }
    if options.contains(.allowAirPlay) { names.append("allowAirPlay") }
    return "[\(names.joined(separator: ","))]"
}

// The whole session state in one line: category, mode, options, route (port types and names), sample rates, buffer,
// volume. Used by the idle observers and by every snapshot the phone asks for.
func orcaAudioSessionSummary() -> String {
    let session = AVAudioSession.sharedInstance()
    let route = session.currentRoute
    return "cat=\(session.category.rawValue) mode=\(session.mode.rawValue) opts=\(orcaCategoryOptionsDescription(session.categoryOptions)) "
        + "in=[\(orcaAudioPortList(route.inputs))] out=[\(orcaAudioPortList(route.outputs))] "
        + "hw-rate=\(session.sampleRate) pref-rate=\(session.preferredSampleRate) io-buf=\(String(format: "%.4f", session.ioBufferDuration)) "
        + "vol=\(String(format: "%.2f", session.outputVolume)) other-audio=\(session.isOtherAudioPlaying)"
}
