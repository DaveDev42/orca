import Foundation

// Decides, once per recording, whether the input delivered nothing but exact-zero samples (or no buffers at all)
// for its first `windowSeconds`. A Bluetooth hands-free link that came back from a car's reconnect can open, route
// and run normally while the car sends pure digital silence; the recording then carries no speech and nothing says
// why. Real microphones, even in a quiet room, never produce a full second of exact 0.0 samples, so exact zero is
// the test and no level threshold is involved. Pure logic, no AVFoundation: swift-tests/main.swift runs it.
struct SilentInputDetector {
    enum Verdict: Equatable {
        case pending
        // At least one non-zero sample arrived inside the window.
        case heard
        // The window passed with only zero samples, or with no buffers.
        case silent(buffers: Int, frames: Int)
    }

    let windowSeconds: TimeInterval
    private var startedAt: TimeInterval?
    private var buffers = 0
    private var frames = 0
    private(set) var verdict: Verdict = .pending

    init(windowSeconds: TimeInterval = 1.0) {
        self.windowSeconds = windowSeconds
    }

    /// Starts watching a new recording.
    mutating func begin(at now: TimeInterval) {
        startedAt = now
        buffers = 0
        frames = 0
        verdict = .pending
    }

    /// Stops watching (recording ended); later calls report `.pending` until the next `begin`.
    mutating func end() {
        startedAt = nil
        verdict = .pending
    }

    /// One delivered buffer. Returns the verdict only on the call that decides it, `.pending` otherwise, so a
    /// caller acts once.
    mutating func feed<S: Sequence>(_ samples: S, at now: TimeInterval) -> Verdict where S.Element == Float {
        guard let started = startedAt, verdict == .pending else { return .pending }
        buffers += 1
        for sample in samples {
            if sample != 0 {
                verdict = .heard
                return verdict
            }
            frames += 1
        }
        return decideIfWindowPassed(started: started, now: now)
    }

    /// A clock tick with no buffer (the tap may deliver none at all). Same once-only return as `feed`.
    mutating func tick(at now: TimeInterval) -> Verdict {
        guard let started = startedAt, verdict == .pending else { return .pending }
        return decideIfWindowPassed(started: started, now: now)
    }

    private mutating func decideIfWindowPassed(started: TimeInterval, now: TimeInterval) -> Verdict {
        guard now - started >= windowSeconds else { return .pending }
        verdict = .silent(buffers: buffers, frames: frames)
        return verdict
    }
}
