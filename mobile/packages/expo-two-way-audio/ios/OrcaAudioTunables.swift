import Foundation

// Dictation audio variants the phone's Voice settings can switch without a new build (Dave 2026-12-04: try the
// combinations in the car, keep the one that works). Stored in UserDefaults; every engine reads them when it is
// built, so a change applies from the next recording. The defaults are build 1035's behaviour. Pure Foundation so
// swift-tests/main.swift can run it.
struct OrcaAudioTunables: Equatable {
    // Voice processing on a Bluetooth hands-free input (lets the system mic mode apply in the car; builds 1017 and
    // 1020 flapped a Tesla with it on).
    var voiceProcessingOnHandsFree = false
    // Voice processing on every other input (built-in, wired).
    var voiceProcessingOnOtherInputs = true
    // With voice processing on a hands-free input: enable it before the one setActive(true), so everything is
    // declared before activation and nothing is reconfigured after; otherwise after the route has settled.
    var enableVoiceProcessingBeforeActivation = false
    // While a hands-free device is connected, record from the phone: no allowBluetooth (no call mode, music keeps
    // its A2DP route), the built-in mic, and that input's voice-processing switch.
    var phoneMicWhileHandsFreeConnected = false
    // On a hands-free input that delivers only exact zeros for its first second, move this recording to the
    // built-in mic. Detection is traced either way.
    var zeroInputFallbackToPhoneMic = false

    static let keys: [(name: String, path: WritableKeyPath<OrcaAudioTunables, Bool>)] = [
        ("vpOnHandsFree", \.voiceProcessingOnHandsFree),
        ("vpOnOtherInputs", \.voiceProcessingOnOtherInputs),
        ("vpBeforeActivation", \.enableVoiceProcessingBeforeActivation),
        ("phoneMicWithHandsFree", \.phoneMicWhileHandsFreeConnected),
        ("zeroInputFallback", \.zeroInputFallbackToPhoneMic),
    ]

    static let defaultsPrefix = "orca.audio.tunable."

    /// Saved values over the defaults; a key never saved keeps its default.
    static func load(from defaults: UserDefaults) -> OrcaAudioTunables {
        var tunables = OrcaAudioTunables()
        for key in keys where defaults.object(forKey: defaultsPrefix + key.name) != nil {
            tunables[keyPath: key.path] = defaults.bool(forKey: defaultsPrefix + key.name)
        }
        return tunables
    }

    /// Saves one switch by its short name; false for an unknown name.
    @discardableResult
    static func save(_ name: String, _ value: Bool, to defaults: UserDefaults) -> Bool {
        guard keys.contains(where: { $0.name == name }) else { return false }
        defaults.set(value, forKey: defaultsPrefix + name)
        return true
    }

    var dictionary: [String: Bool] {
        Dictionary(uniqueKeysWithValues: OrcaAudioTunables.keys.map { ($0.name, self[keyPath: $0.path]) })
    }

    /// One trace fragment with every value, in a fixed order.
    var traceDescription: String {
        OrcaAudioTunables.keys.map { "\($0.name)=\(self[keyPath: $0.path] ? "on" : "off")" }.joined(separator: " ")
    }
}
