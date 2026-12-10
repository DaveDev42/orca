import AVFoundation
import ExpoModulesCore
import Foundation
import Speech
import UIKit

let ON_SPEECH_TEXT_EVENT_NAME = "onSpeechText"
let ON_SPEECH_ERROR_EVENT_NAME = "onSpeechError"
let ON_SPEECH_DOWNLOAD_PROGRESS_EVENT_NAME = "onSpeechDownloadProgress"

// Implements the on-device speech contract in src/speech.ts: one live session, fed PCM from JavaScript.
@available(iOS 26.0, *)
final class OnDeviceSpeechController: @unchecked Sendable {
    private let lock = NSLock()
    private var current: OnDeviceSpeechSession?
    // The session speechFinish is draining; speechCancel and a newer speechStart still stop it.
    private var finishing: OnDeviceSpeechSession?
    // Bumped whenever the live session changes so a stale session's events and start result are dropped.
    private var generation = 0
    // Rises across sessions too, per the contract, so a reader can drop a previous session's late text.
    private var revision = 0
    private let emit: @Sendable (String, [String: Any]) -> Void
    // The recognizer built ahead of a press (speechPrewarm), keyed by locale, rate and hints. Never holds audio.
    private var warm: (key: String, preparation: OnDeviceSpeechPreparation, born: Date)?
    // Bumped whenever warm changes, so a stale idle timer releases nothing.
    private var warmGeneration = 0
    private var observers: [NSObjectProtocol] = []

    // How long a prewarmed recognizer waits for a press before its model is let go.
    static let prewarmIdleSeconds: TimeInterval = 60

    init(emit: @escaping @Sendable (String, [String: Any]) -> Void) {
        self.emit = emit
        // A prewarmed model is only worth its memory while the app is in front.
        let center = NotificationCenter.default
        for name in [UIApplication.didEnterBackgroundNotification, UIApplication.didReceiveMemoryWarningNotification] {
            observers.append(center.addObserver(forName: name, object: nil, queue: nil) { [weak self] note in
                self?.releaseWarm(reason: note.name == UIApplication.didEnterBackgroundNotification ? "background" : "memory")
            })
        }
    }

    deinit {
        observers.forEach(NotificationCenter.default.removeObserver)
    }

    private static func warmKey(locale: String, sampleRate: Double, hints: [String]) -> String {
        // Kept in memory only, never logged: the hints are the user's vocabulary.
        "\(locale)|\(sampleRate)|\(hints.prefix(ON_DEVICE_SPEECH_HINT_CAP).joined(separator: "\u{1F}"))"
    }

    private static var engineName: String {
        SpeechTranscriber.isAvailable ? "speech" : "dictation"
    }

    // Builds (or keeps) the recognizer for this locale and vocabulary and loads its model. Resolves once it is ready or
    // known not to be.
    func prewarm(locale identifier: String, sampleRate: Double, hints: [String]) async -> [String: Any] {
        guard let format = AVAudioFormat(commonFormat: .pcmFormatInt16, sampleRate: sampleRate, channels: 1, interleaved: true) else {
            return ["state": "failed", "ms": 0, "hints": 0]
        }
        let began = Date()
        let key = Self.warmKey(locale: identifier, sampleRate: sampleRate, hints: hints)
        let (preparation, reused, replaced) = lock.withLock { () -> (OnDeviceSpeechPreparation, Bool, OnDeviceSpeechPreparation?) in
            if let warm, warm.key == key {
                return (warm.preparation, true, nil)
            }
            let replaced = warm?.preparation
            let next = OnDeviceSpeechPreparation(locale: identifier, inputFormat: format, hints: hints)
            warm = (key, next, Date())
            warmGeneration += 1
            return (next, false, replaced)
        }
        replaced?.cancel()
        scheduleIdleRelease()
        let state: String
        var accepted = 0
        do {
            accepted = try await preparation.analysis.value.hints
            state = "ready"
        } catch OnDeviceSpeechError.needsDownload {
            state = "needs-download"
        } catch OnDeviceSpeechError.unsupported {
            state = "unsupported"
        } catch {
            state = "failed"
        }
        let ms = Int(Date().timeIntervalSince(began) * 1000)
        if state != "ready" {
            lock.withLock {
                if warm?.preparation === preparation {
                    warm = nil
                    warmGeneration += 1
                }
            }
        }
        orcaAudioLogLine("speech prewarm state=\(state) ms=\(ms) reused=\(reused) replaced=\(replaced != nil) hints=\(accepted)/\(preparation.hintCount) cap=\(ON_DEVICE_SPEECH_HINT_CAP) engine=\(Self.engineName) idle=\(Int(Self.prewarmIdleSeconds))s")
        return ["state": state, "ms": ms, "hints": accepted]
    }

    func release() {
        releaseWarm(reason: "released")
    }

    private func releaseWarm(reason: String) {
        let released = lock.withLock { () -> (OnDeviceSpeechPreparation, Date)? in
            guard let warm else { return nil }
            self.warm = nil
            warmGeneration += 1
            return (warm.preparation, warm.born)
        }
        guard let (preparation, born) = released else { return }
        preparation.cancel()
        orcaAudioLogLine("speech prewarm released reason=\(reason) age=\(Int(Date().timeIntervalSince(born)))s")
    }

    private func scheduleIdleRelease() {
        let mine = lock.withLock { warmGeneration }
        DispatchQueue.main.asyncAfter(deadline: .now() + Self.prewarmIdleSeconds) { [weak self] in
            guard let self, self.lock.withLock({ self.warmGeneration == mine }) else { return }
            self.releaseWarm(reason: "idle")
        }
    }

    static func availability(locale identifier: String) async -> [String: Any] {
        guard let locale = await OnDeviceTranscriber.supportedLocale(for: identifier) else {
            return ["status": "unsupported", "locale": NSNull()]
        }
        switch await OnDeviceSpeechAssets.readiness(for: locale) {
        case .ready:
            return ["status": "ready", "locale": locale.identifier(.bcp47)]
        case .needsDownload:
            return ["status": "needs-download", "locale": locale.identifier(.bcp47)]
        case .unsupported:
            return ["status": "unsupported", "locale": NSNull()]
        }
    }

    func download(locale identifier: String) async -> Bool {
        guard let locale = await OnDeviceTranscriber.supportedLocale(for: identifier) else {
            return false
        }
        let resolved = locale.identifier(.bcp47)
        do {
            try await OnDeviceSpeechAssets.install(locale) { [emit] fraction in
                emit(ON_SPEECH_DOWNLOAD_PROGRESS_EVENT_NAME, ["locale": resolved, "fraction": fraction])
            }
            return await OnDeviceSpeechAssets.readiness(for: locale) == .ready
        } catch {
            print("Could not install on-device speech assets for \(resolved): \(error)")
            return false
        }
    }

    func start(locale identifier: String, sampleRate: Double, hints: [String] = [], usePrewarm: Bool = true) async -> [String: Any] {
        guard let format = AVAudioFormat(commonFormat: .pcmFormatInt16, sampleRate: sampleRate, channels: 1, interleaved: true) else {
            return ["started": false, "reason": "failed"]
        }
        let key = Self.warmKey(locale: identifier, sampleRate: sampleRate, hints: hints)
        let (session, mine, stale, use, dropped, preparation) = lock.withLock {
            () -> (OnDeviceSpeechSession, Int, [OnDeviceSpeechSession], String, OnDeviceSpeechPreparation?, OnDeviceSpeechPreparation) in
            let stale = detachAll()
            let mine = generation
            var use = usePrewarm ? "miss" : "off"
            var dropped: OnDeviceSpeechPreparation?
            var preparation: OnDeviceSpeechPreparation
            if usePrewarm, let warm, warm.key == key {
                preparation = warm.preparation
                use = warm.preparation.isSettled ? "hit" : "warming"
            } else {
                dropped = warm?.preparation
                preparation = OnDeviceSpeechPreparation(locale: identifier, inputFormat: format, hints: hints)
            }
            // The prewarmed recognizer serves one session; the next press warms again.
            if warm != nil {
                warm = nil
                warmGeneration += 1
            }
            let session = OnDeviceSpeechSession(
                preparation: preparation,
                inputFormat: format,
                onText: { [weak self] committed, tentative in
                    self?.emitTextIfCurrent(mine, committed: committed, tentative: tentative)
                },
                onFailure: { [weak self] error in
                    self?.fail(mine, error)
                })
            current = session
            return (session, mine, stale, use, dropped, preparation)
        }
        stale.forEach { $0.cancel() }
        dropped?.cancel()
        // The recognizer only reads PCM that JavaScript feeds it; it opens no audio session, engine or input node.
        orcaAudioLogLine("speech start locale=\(identifier) rate=\(sampleRate) replaced=\(stale.count) prewarm=\(use) hints=\(preparation.hintCount) engine=\(Self.engineName)")

        do {
            let locale = try await session.ready.value
            guard isCurrent(mine) else {
                return ["started": false, "reason": "busy"]
            }
            return [
                "started": true,
                "locale": locale.identifier(.bcp47),
                "prewarm": use,
                "hints": preparation.hintCount,
                "hintsSupported": true,
                "engine": Self.engineName,
            ]
        } catch {
            if take(mine) != nil {
                session.cancel()
            }
            return ["started": false, "reason": Self.reason(for: error)]
        }
    }

    func feed(_ pcm: Data) {
        lock.withLock { current }?.append(pcm: pcm)
    }

    func finish() async throws -> String {
        let session = lock.withLock { () -> OnDeviceSpeechSession? in
            let session = current
            current = nil
            finishing = session
            generation += 1
            return session
        }
        orcaAudioLogLine("speech finish running=\(session != nil)")
        guard let session else {
            throw Self.speechException("No on-device speech session is running")
        }
        defer {
            lock.withLock {
                if finishing === session {
                    finishing = nil
                }
            }
        }
        do {
            return try await session.finish()
        } catch {
            throw Self.speechException("On-device speech recognition failed: \(error)")
        }
    }

    func cancel() {
        let stale = lock.withLock { detachAll() }
        orcaAudioLogLine("speech cancel sessions=\(stale.count)")
        stale.forEach { $0.cancel() }
    }

    private func fail(_ generation: Int, _ error: Error) {
        guard let session = take(generation) else { return }
        session.cancel()
        orcaAudioLogLine("speech failed: \(error)")
        emit(ON_SPEECH_ERROR_EVENT_NAME, ["code": Self.reason(for: error)])
    }

    // Emits under the lock (sendEvent only schedules) so a cancel or start can't slip in after the check.
    private func emitTextIfCurrent(_ generation: Int, committed: String, tentative: String) {
        lock.withLock {
            guard self.generation == generation else { return }
            revision += 1
            emit(ON_SPEECH_TEXT_EVENT_NAME, ["revision": revision, "committed": committed, "tentative": tentative])
        }
    }

    private func isCurrent(_ generation: Int) -> Bool {
        lock.withLock { self.generation == generation }
    }

    // Detaches the live session if it is still the one from `generation`.
    private func take(_ generation: Int) -> OnDeviceSpeechSession? {
        lock.withLock {
            guard let session = current, generation == self.generation else {
                return nil
            }
            current = nil
            self.generation += 1
            return session
        }
    }


    // Call inside `lock.withLock`; the caller cancels the returned sessions after unlocking.
    private func detachAll() -> [OnDeviceSpeechSession] {
        let stale = [current, finishing].compactMap { $0 }
        current = nil
        finishing = nil
        generation += 1
        return stale
    }

    private static func speechException(_ description: String) -> Exception {
        Exception(name: "OnDeviceSpeechException", description: description)
    }

    private static func reason(for error: Error) -> String {
        switch error as? OnDeviceSpeechError {
        case .unsupported:
            return "unsupported"
        case .needsDownload:
            return "needs-download"
        case .audioFormat, .none:
            return "failed"
        }
    }
}
