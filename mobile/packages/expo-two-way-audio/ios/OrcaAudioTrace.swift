import AVFoundation
import Foundation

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
