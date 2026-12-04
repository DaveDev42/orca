// Pure-logic tests for SilentInputDetector and OrcaAudioTunables (no simulator, no AVFoundation). Outside ios/ so the podspec's
// source glob never compiles it into the app. Run on a Mac:
//   swiftc -o /tmp/audio-tests ios/SilentInputDetector.swift ios/OrcaAudioTunables.swift swift-tests/main.swift && /tmp/audio-tests
import Foundation

var failures = 0
func check(_ condition: Bool, _ name: String) {
    if condition {
        print("ok   \(name)")
    } else {
        failures += 1
        print("FAIL \(name)")
    }
}

let zeros = [Float](repeating: 0, count: 2048)

do {
    var d = SilentInputDetector(windowSeconds: 1.0)
    d.begin(at: 10.0)
    check(d.feed(zeros, at: 10.1) == .pending, "zero buffers inside the window stay pending")
    check(d.feed(zeros, at: 10.5) == .pending, "still pending at half the window")
    check(d.feed(zeros, at: 11.0) == .silent(buffers: 3, frames: 3 * 2048), "a full window of exact zeros is silent")
    check(d.feed(zeros, at: 11.5) == .pending, "the verdict is returned once")
    check(d.verdict == .silent(buffers: 3, frames: 3 * 2048), "the verdict stays readable")
}

do {
    var d = SilentInputDetector(windowSeconds: 1.0)
    d.begin(at: 0)
    var quiet = zeros
    quiet[1000] = 0.00003 // one tiny non-zero sample, a real but very quiet mic
    check(d.feed(zeros, at: 0.2) == .pending, "zeros first")
    check(d.feed(quiet, at: 0.3) == .heard, "a single non-zero sample is input")
    check(d.feed(zeros, at: 2.0) == .pending, "after heard, later zeros never flip it to silent")
    check(d.verdict == .heard, "heard sticks")
}

do {
    var d = SilentInputDetector(windowSeconds: 1.0)
    d.begin(at: 5)
    check(d.tick(at: 5.9) == .pending, "no buffers before the window is pending")
    check(d.tick(at: 6.0) == .silent(buffers: 0, frames: 0), "no buffers for the whole window is silent")
}

do {
    var d = SilentInputDetector(windowSeconds: 1.0)
    check(d.feed(zeros, at: 100) == .pending, "not begun: nothing is judged")
    check(d.tick(at: 100) == .pending, "not begun: ticks judge nothing")
    d.begin(at: 0)
    d.end()
    check(d.tick(at: 5) == .pending, "ended: nothing is judged")
    d.begin(at: 10)
    check(d.verdict == .pending, "begin resets the verdict for the next recording")
    check(d.feed([0.5], at: 10.1) == .heard, "the next recording is judged on its own")
}

do {
    let suite = "orca-audio-tunables-test-\(ProcessInfo.processInfo.processIdentifier)"
    let defaults = UserDefaults(suiteName: suite)!
    defaults.removePersistentDomain(forName: suite)
    let fresh = OrcaAudioTunables.load(from: defaults)
    check(fresh == OrcaAudioTunables(), "nothing saved: build 1035 defaults")
    check(!fresh.voiceProcessingOnHandsFree && fresh.voiceProcessingOnOtherInputs, "defaults: no voice processing on HFP, on elsewhere")
    check(!fresh.enableVoiceProcessingBeforeActivation && !fresh.phoneMicWhileHandsFreeConnected && !fresh.zeroInputFallbackToPhoneMic, "defaults: after settle, Bluetooth mic, no fallback")
    check(fresh.traceDescription == "vpOnHandsFree=off vpOnOtherInputs=on vpBeforeActivation=off phoneMicWithHandsFree=off zeroInputFallback=off", "trace lists every switch in order")
    check(OrcaAudioTunables.save("vpOnHandsFree", true, to: defaults), "a known switch saves")
    check(OrcaAudioTunables.save("vpOnOtherInputs", false, to: defaults), "a default-on switch saves off")
    check(!OrcaAudioTunables.save("bogus", true, to: defaults), "an unknown name is refused")
    let saved = OrcaAudioTunables.load(from: defaults)
    check(saved.voiceProcessingOnHandsFree && !saved.voiceProcessingOnOtherInputs, "saved values load")
    check(!saved.zeroInputFallbackToPhoneMic, "a switch never saved keeps its default")
    check(saved.dictionary.count == 5 && saved.dictionary["vpOnHandsFree"] == true, "dictionary carries all five")
    defaults.removePersistentDomain(forName: suite)
}

if failures > 0 {
    print("\(failures) failed")
    exit(1)
}
print("all passed")
