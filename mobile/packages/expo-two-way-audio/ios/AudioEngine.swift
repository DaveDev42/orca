import AVFoundation
import Foundation
import os.log

// Every AVAudioSession call, engine start/stop and route notification is logged with the [orca-audio] prefix and a
// process-wide step number (`#12`) that only ever grows, so native and JavaScript lines (`js: ...`) interleave in
// the order they really ran (Console.app, process filter on the app). Mutations log a `->` line before the call and
// a `<-` line after it with the route and hardware rate. A clean cold dictation start in a Bluetooth car is:
// setCategory, setActive(true), ONE `route change n=1` into BluetoothHFP, route settled, setVoiceProcessingEnabled,
// `input flags`, mic tap installed, engine start, cue start, recording started, `mic mode`. A second `route change
// n=`, an `engine configuration change running=false`, an `interruption began` or a `secondary audio hint` during
// one press is the flap, and its step number says which call it followed.
private let orcaAudioLog = OSLog(subsystem: "com.davedev42.orca.mobile", category: "orca-audio")

// The last session/engine step this process took (a `-> ` call, a cue, a tap install) and when, so every route
// change line can say which step it followed and how long after: one press in the car then shows which step makes
// the link renegotiate.
private let orcaAudioStepLock = NSLock()
private var orcaAudioLastStep: (name: String, at: TimeInterval)?

func orcaAudioLastStepDescription() -> String {
    orcaAudioStepLock.lock()
    defer { orcaAudioStepLock.unlock() }
    guard let last = orcaAudioLastStep else { return "after=none" }
    let ms = Int((ProcessInfo.processInfo.systemUptime - last.at) * 1000)
    return "after=\"\(last.name)\" +\(ms)ms"
}

private func orcaAudioNoteStep(_ message: String) {
    let name: String
    if message.hasPrefix("-> ") {
        name = String(message.dropFirst(3).split(separator: " ").prefix(3).joined(separator: " "))
    } else if message.hasPrefix("cue ") || message.hasPrefix("mic tap installed") {
        name = String(message.split(separator: " ").prefix(3).joined(separator: " "))
    } else {
        return
    }
    orcaAudioStepLock.lock()
    orcaAudioLastStep = (name, ProcessInfo.processInfo.systemUptime)
    orcaAudioStepLock.unlock()
}

func orcaAudioLogLine(_ message: String) {
    orcaAudioNoteStep(message)
    // The trace assigns the step under its own lock, so device-log numbers and the shipped trace always agree.
    let step = OrcaAudioTrace.shared.record(message)
    os_log("[orca-audio] #%{public}d %{public}@", log: orcaAudioLog, type: .default, step, message)
    NSLog("[orca-audio] #%d %@", step, message)
}

// Current route and hardware rate in one short string for the `<-` lines.
func orcaAudioRouteSummary() -> String {
    let session = AVAudioSession.sharedInstance()
    let route = session.currentRoute
    let inputs = orcaAudioPortList(route.inputs)
    let outputs = orcaAudioPortList(route.outputs)
    return "in=[\(inputs)] out=[\(outputs)] hw-rate=\(session.sampleRate) cat=\(session.category.rawValue)/\(session.mode.rawValue) opts=\(orcaCategoryOptionsDescription(session.categoryOptions)) vol=\(String(format: "%.2f", session.outputVolume))"
}

class AudioEngine {
    private var avAudioEngine = AVAudioEngine()
    // The node that carries the mic tap, so a removal never has to create an input node (upstream #97409).
    private var tappedInput: AVAudioInputNode?
    private var engineConfigChangeObserver: Any?
    private var sessionInterruptionObserver: Any?
    private var mediaServicesResetObserver: Any?
    private var routeChangeObserver: Any?
    private var silenceHintObserver: Any?
    private var pendingEngineRestart: DispatchWorkItem?

    // Whether this engine runs Apple's voice-processing I/O, decided per route in setup() from the tunables.
    // The phone's Voice settings switches (OrcaAudioTunables), read once per engine: a change applies from the next
    // recording, since every recording builds a new engine.
    private let tunables = OrcaAudioTunables.load(from: .standard)
    private var usesVoiceProcessing = false
    // The format the mic tap was installed with. Without voice processing the tap runs at the input's hardware
    // format (an input node cannot be tapped at another rate) and a converter brings it to voiceIOFormat.
    private var micTapFormat: AVAudioFormat?

    public private(set) var voiceIOFormat: AVAudioFormat
    public var isRecording: Bool { activeRecording != nil }
    private var interruptionIntent = RecordingInterruptionIntent()
    // Upstream #81137: only one thread at a time may stop, re-tap or start the engine. Starts run on the JS thread,
    // configuration changes, media resets and the silent-input fallback on main; two of them at once install a second
    // tap, which raises. A change that arrives during an update runs after it, and a tearDown waits for it.
    private var tornDown = false
    private var isTornDown: Bool { recordingLock.withLock { tornDown } }
    private enum EngineChange { case configuration, mediaReset }
    private var updatingInput = true // Initialization owns the first tap install.
    private var updateScheduled = false
    private var pendingEngineChange: EngineChange?
    private static let stopping = DispatchGroup()
    // Upstream #100191: which engine may deactivate the shared session. A release that failed (busy I/O) is retried
    // once, and only while no newer activation owns the session. The coordinator's CarPlay route choice is not used:
    // the recording route policy here is sessionCategoryOptions.
    private static let sessionLock = NSLock()
    private static var sessionCoordinator = RecordingSessionCoordinator()
    private var sessionOwner: UInt64?
    // The graph or its tap could not be rebuilt; the next recording start rebuilds it (upstream #97409).
    private var rebuildOnStart = false
    // True once this engine activated the session; cleared whenever something may have deactivated it behind our back.
    private var sessionActive = false

    public var onMicDataCallback: ((Data) -> Void)?
    public var onInputVolumeCallback: ((Float) -> Void)?
    public var onAudioInterruptionCallback: ((String) -> Void)?

    // Start/stop cues: played through the engine's own output (the active route, so over a car's HFP link too) once the
    // session is active and the engine runs, on every start, warm or cold. The mic tap drops buffers until the cue has
    // finished so the tone never reaches the recognizer.
    private let cuePlayer = AVAudioPlayerNode()
    private lazy var startCueBuffer = AudioEngine.makeCueBuffer(format: voiceIOFormat, frequency: 880, seconds: 0.15, gain: 0.12)
    private lazy var stopCueBuffer = AudioEngine.makeCueBuffer(format: voiceIOFormat, frequency: 660, seconds: 0.08, gain: 0.06)
    private var micMutedUntil: TimeInterval = 0
    private static let cueTailSeconds: TimeInterval = 0.08

    // Upstream #77240: the mic tap (audio thread) and a stop race on the sample ring and the level window, so the
    // recording flag, its tap generation and both buffers sit behind one lock, and a tap that finished resampling
    // after its recording ended drops its work. Expo event handlers are called after the lock is released.
    private let recordingLock = NSLock()
    private var recording = false
    private var tapGeneration: UInt64 = 0
    private var inputBuffer = [Float](repeating: 0, count: 2048)
    private var inputBufferIndex = 0

    private var activeRecording: UInt64? {
        recordingLock.withLock { recording ? tapGeneration : nil }
    }

    // Silent-input watchdog (2026-12-04: car recordings of 8-15 s of exact-zero samples while the session, route,
    // tap and engine all reported ok). Each recording is watched for its first second; a silent second is traced
    // with the input flags. With the zero-input fallback switch on, a silent hands-free input moves this recording to
    // the phone mic; otherwise any app-wide input mute is cleared and the route is left alone. The tap feeds it on
    // the audio thread, so it sits behind a lock.
    private let silentInputLock = NSLock()
    private var silentInput = SilentInputDetector(windowSeconds: AudioEngine.silentInputWindowSeconds)
    // Bumped per recording start so a late check from an earlier recording does nothing.
    private var recordingGeneration = 0
    // The generation the detector is watching, read by the audio thread under silentInputLock.
    private var silentInputWatchGeneration = 0
    // This recording fell back to the phone mic (zero-input fallback switch); cleared when it ends.
    private var silentInputFallbackActive = false
    // Per-recording trace: `rec r<N>` (N = recordingGeneration, per app run; the line's boot id names the run).
    private var recordingStartedUptime: TimeInterval = 0
    private var routeChangesAtRecordingStart = 0
    // Audio thread, under silentInputLock: whether this recording has delivered a non-zero sample yet.
    private var firstSoundSeen = true
    private var recordingTag: String { "rec r\(recordingGeneration)" }
    private static let silentInputWindowSeconds: TimeInterval = 1.0

    enum AudioEngineError: Error {
        case audioFormatError
        case closingInput
        case engineStartFailed
    }

    init() throws {
        // A deferred close still owns the shared session until it deactivates it.
        guard Self.stopping.wait(timeout: .now()) == .success else {
            orcaAudioLogLine("engine init refused: the previous engine is still closing")
            throw AudioEngineError.closingInput
        }
        guard let format = AVAudioFormat(standardFormatWithSampleRate: 16000, channels: 1) else {
            throw AudioEngineError.audioFormatError
        }
        voiceIOFormat = format
        print("Voice IO format: \(String(describing: voiceIOFormat))")

        defer { finishInputUpdate(initializing: true) }
        engineConfigChangeObserver = NotificationCenter.default.addObserver(
            forName: .AVAudioEngineConfigurationChange,
            object: avAudioEngine,
            queue: .main) { [weak self] _ in
                self?.handleEngineConfigurationChange()
            }
        sessionInterruptionObserver = NotificationCenter.default.addObserver(
            forName: AVAudioSession.interruptionNotification,
            object: AVAudioSession.sharedInstance(),
            queue: .main) { [weak self] notification in
                self?.handleAudioSessionInterruption(notification)
            }
        mediaServicesResetObserver = NotificationCenter.default.addObserver(
            forName: AVAudioSession.mediaServicesWereResetNotification,
            object: AVAudioSession.sharedInstance(),
            queue: .main) { [weak self] _ in
                self?.handleEngineChange(.mediaReset)
            }

        // Order matters for a Bluetooth car. The category is written while the session is still inactive (no route
        // effect), the session is activated once (the one A2DP -> HFP switch), and only then is the engine graph
        // built and started. Building the voice-processing graph before activation sampled the I/O formats of the old
        // route (A2DP out, built-in mic, 44.1/48 kHz); the activation then moved the hardware to HFP (16/8 kHz), the
        // engine posted a configuration change and stopped itself, and the delayed restart brought the voice I/O up a
        // second time. The car showed that as call -> media -> call. Apple's voice-processing samples use this
        // activate-then-build order as well.
        routeChangeObserver = NotificationCenter.default.addObserver(
            forName: AVAudioSession.routeChangeNotification,
            object: AVAudioSession.sharedInstance(),
            queue: .main) { [weak self] notification in
                // Log only. Reacting to a route change we caused ourselves would renegotiate the link again.
                let reason = (notification.userInfo?[AVAudioSessionRouteChangeReasonKey] as? UInt) ?? 0
                var previous = ""
                if let prev = notification.userInfo?[AVAudioSessionRouteChangePreviousRouteKey] as? AVAudioSessionRouteDescription {
                    let pin = orcaAudioPortList(prev.inputs)
                    let pout = orcaAudioPortList(prev.outputs)
                    previous = " prev-in=[\(pin)] prev-out=[\(pout)]"
                }
                var count = ""
                if let self = self {
                    self.routeChangesSinceActivate += 1
                    count = " n=\(self.routeChangesSinceActivate)"
                }
                let rec = (self?.isRecording ?? false) ? " \(self?.recordingTag ?? "")" : ""
                orcaAudioLogLine("route change\(count)\(rec) reason=\(orcaRouteChangeReasonName(reason)) \(orcaAudioLastStepDescription()) \(orcaAudioRouteSummary())\(previous)")
            }
        // Log only. Another app's primary audio starting or stopping (a music app the car told to play, say) is the
        // other half of a call/media ping-pong, and it never shows as a route change of ours.
        silenceHintObserver = NotificationCenter.default.addObserver(
            forName: AVAudioSession.silenceSecondaryAudioHintNotification,
            object: AVAudioSession.sharedInstance(),
            queue: .main) { notification in
                let raw = (notification.userInfo?[AVAudioSessionSilenceSecondaryAudioHintTypeKey] as? UInt) ?? 0
                let kind = raw == AVAudioSession.SilenceSecondaryAudioHintType.begin.rawValue ? "begin" : "end"
                orcaAudioLogLine("secondary audio hint \(kind) other-playing=\(AVAudioSession.sharedInstance().isOtherAudioPlaying) \(orcaAudioRouteSummary())")
            }
        // The idle observers in OrcaAudioTrace stay quiet while this engine's own observers log the same events.
        OrcaAudioTrace.shared.setEngineAttached(true)
        orcaAudioLogLine("engine init (cold start) tunables: \(tunables.traceDescription) \(orcaAudioSessionSummary())")
        do {
            claimSession()
            try self.configureAudioSession()
            self.enableVoiceProcessingBeforeActivationIfAsked()
            try self.activateAudioSession()
            self.waitForBluetoothRouteToSettle()
            try self.setup()
        } catch {
            // Hand the session back so a failed initialize leaves no other app's audio ducked.
            orcaAudioLogLine("engine setup failed: \(error)")
            tearDown()
            throw error
        }
        // A start that fails here is tried once more by toggleRecording, on the same active session.
        self.start()
    }

    // The "decide once" variant for a hands-free route: voice processing is enabled while the session is still
    // inactive, so the one setActive(true) brings up the link with everything already declared and nothing is
    // reconfigured afterwards. Only when the tunables ask for voice processing on hands-free, this order, the
    // Bluetooth mic, and a hands-free input is available. setup() keeps it if the route turns out hands-free.
    private func enableVoiceProcessingBeforeActivationIfAsked() {
        guard tunables.voiceProcessingOnHandsFree, tunables.enableVoiceProcessingBeforeActivation,
              !tunables.phoneMicWhileHandsFreeConnected else { return }
        let session = AVAudioSession.sharedInstance()
        let hfpAvailable = session.availableInputs?.contains { $0.portType == .bluetoothHFP } ?? false
        guard hfpAvailable else {
            orcaAudioLogLine("voice processing before activation skipped (no Bluetooth HFP input available)")
            return
        }
        let input = avAudioEngine.inputNode
        guard !input.isVoiceProcessingEnabled else { return }
        do {
            orcaAudioLogLine("-> setVoiceProcessingEnabled true (before activation) \(orcaAudioRouteSummary())")
            try input.setVoiceProcessingEnabled(true)
            orcaAudioLogLine("<- setVoiceProcessingEnabled ok (before activation) in-fmt=\(input.inputFormat(forBus: 0)) \(orcaAudioRouteSummary())")
        } catch {
            orcaAudioLogLine("<- setVoiceProcessingEnabled failed (before activation): \(error)")
        }
    }

    // Route changes seen since this engine last activated the session; the log's `n=` makes a flap countable.
    private var routeChangesSinceActivate = 0

    // setActive(true) normally returns with the HFP route already in place, but the switch is asynchronous on some
    // devices. Building the graph before it lands is exactly the stale-format case above, so wait (bounded) when a
    // Bluetooth hands-free input exists and is not current yet. Never waits without Bluetooth.
    private func waitForBluetoothRouteToSettle() {
        let session = AVAudioSession.sharedInstance()
        if tunables.phoneMicWhileHandsFreeConnected {
            orcaAudioLogLine("route settle skipped (phone mic while hands-free connected) \(orcaAudioRouteSummary())")
            return
        }
        let hfpAvailable = session.availableInputs?.contains { $0.portType == .bluetoothHFP } ?? false
        guard hfpAvailable else {
            orcaAudioLogLine("route settle skipped (no Bluetooth HFP input) \(orcaAudioRouteSummary())")
            return
        }
        let started = ProcessInfo.processInfo.systemUptime
        let deadline = started + AudioEngine.routeSettleTimeoutSeconds
        while !session.currentRoute.inputs.contains(where: { $0.portType == .bluetoothHFP })
            && ProcessInfo.processInfo.systemUptime < deadline {
            Thread.sleep(forTimeInterval: 0.05)
        }
        let waitedMs = Int((ProcessInfo.processInfo.systemUptime - started) * 1000)
        let onHfp = session.currentRoute.inputs.contains { $0.portType == .bluetoothHFP }
        orcaAudioLogLine("route settled=\(onHfp) after \(waitedMs) ms \(orcaAudioRouteSummary())")
    }

    private static let routeSettleTimeoutSeconds: TimeInterval = 0.75

    deinit {
        OrcaAudioTrace.shared.setEngineAttached(false)
        if let observer = engineConfigChangeObserver {
            NotificationCenter.default.removeObserver(observer)
        }
        if let observer = sessionInterruptionObserver {
            NotificationCenter.default.removeObserver(observer)
        }
        if let observer = mediaServicesResetObserver {
            NotificationCenter.default.removeObserver(observer)
        }
        if let observer = routeChangeObserver {
            NotificationCenter.default.removeObserver(observer)
        }
        if let observer = silenceHintObserver {
            NotificationCenter.default.removeObserver(observer)
        }
    }

    // Bluetooth mic (default): allowBluetooth, so a car's hands-free link carries the mic (and puts the car in call
    // mode). Phone mic: no allowBluetooth, so the input stays the built-in mic; allowBluetoothA2DP keeps the output
    // (the cue) on the car's media route, so music is not switched to a call.
    private var sessionCategoryOptions: AVAudioSession.CategoryOptions {
        tunables.phoneMicWhileHandsFreeConnected ? [.defaultToSpeaker, .allowBluetoothA2DP] : [.defaultToSpeaker, .allowBluetooth]
    }

    // Taken before the category is written, not after activation: from here on the previous owner's delayed release
    // retry is refused, so it cannot deactivate the session or restore ambient between setCategory and setActive(true).
    private func claimSession() {
        Self.sessionLock.withLock { sessionOwner = Self.sessionCoordinator.claimOwnership() }
    }

    // Idempotent: each write is skipped when the session already holds that value, so a session something else left
    // active (or a media-services rebuild) is never renegotiated for a no-op. Returns whether the category was written.
    @discardableResult
    func configureAudioSession() throws -> Bool {
        var wroteCategory = false
        let session = AVAudioSession.sharedInstance()

        // One category/mode/options write. Only HFP is needed (the mic is the Bluetooth hands-free input);
        // allowBluetoothA2DP adds a second Bluetooth profile the car would negotiate for nothing here.
        let options = sessionCategoryOptions
        let optionsText = orcaCategoryOptionsDescription(options)
        if session.category == .playAndRecord && session.mode == .voiceChat
            && session.categoryOptions == options {
            orcaAudioLogLine("setCategory skipped (already playAndRecord voiceChat \(optionsText))")
        } else {
            do {
                orcaAudioLogLine("-> setCategory playAndRecord voiceChat \(optionsText) (was \(session.category.rawValue) \(session.mode.rawValue) opts=\(session.categoryOptions.rawValue))")
                try session.setCategory(.playAndRecord, mode: .voiceChat, options: options)
                wroteCategory = true
                orcaAudioLogLine("<- setCategory ok \(orcaAudioRouteSummary())")
            } catch {
                orcaAudioLogLine("<- setCategory failed: \(error.localizedDescription)")
                throw error
            }
        }

        // iOS mutes haptics while input runs by default; dictation taps the user on start and stop.
        if !session.allowHapticsAndSystemSoundsDuringRecording {
            do {
                orcaAudioLogLine("-> setAllowHapticsAndSystemSoundsDuringRecording true")
                try session.setAllowHapticsAndSystemSoundsDuringRecording(true)
            } catch {
                orcaAudioLogLine("<- setAllowHapticsAndSystemSoundsDuringRecording failed: \(error.localizedDescription)")
            }
        }

        // Still inactive here, so this only seeds the activation below; it is never a renegotiation on a live link.
        if session.preferredSampleRate != voiceIOFormat.sampleRate {
            do {
                orcaAudioLogLine("-> setPreferredSampleRate \(voiceIOFormat.sampleRate) (was \(session.preferredSampleRate))")
                try session.setPreferredSampleRate(voiceIOFormat.sampleRate)
            } catch {
                orcaAudioLogLine("<- setPreferredSampleRate failed: \(error.localizedDescription)")
            }
        }
        return wroteCategory
    }

    // Throws: a graph built on a session that is not active samples the formats of the old route.
    func activateAudioSession() throws {
        guard !isTornDown else { return }
        routeChangesSinceActivate = 0
        do {
            orcaAudioLogLine("-> setActive true (activate) other-playing=\(AVAudioSession.sharedInstance().isOtherAudioPlaying) \(orcaAudioRouteSummary())")
            try AVAudioSession.sharedInstance().setActive(true)
            sessionActive = true
            orcaAudioLogLine("<- setActive true ok \(orcaAudioRouteSummary())")
        } catch {
            orcaAudioLogLine("<- setActive true failed: \(error)")
            throw error
        }
    }

    // Throw rather than return: an engine with no mic tap would report recording and capture nothing.
    // After activation, on the settled route, so the I/O is built for the formats it will run with. Safe to call
    // again on the same engine (media-services rebuild): the cue player is attached once and the tap replaced.
    func setup() throws {
        let input = avAudioEngine.inputNode
        // Voice processing per route, from the tunables (traced at every recording start). Defaults are the
        // behaviour since build 1021: off on a Bluetooth hands-free input (builds 1017 and 1020 flapped a Tesla three
        // or four times per press with it on; the car does its own echo and noise handling, and nothing but a short
        // cue plays), on for every other input. Voice processing on HFP is what would let the system mic mode (Voice
        // Isolation) apply in the car; the phone's Voice settings switch it. Its input mute is never used
        // (see ensureInputUnmuted()), so neither setting can leave a later recording muted.
        let onHandsFree = AVAudioSession.sharedInstance().currentRoute.inputs.contains { $0.portType == .bluetoothHFP }
        usesVoiceProcessing = onHandsFree ? tunables.voiceProcessingOnHandsFree : tunables.voiceProcessingOnOtherInputs
        if usesVoiceProcessing && !input.isVoiceProcessingEnabled {
            orcaAudioLogLine("-> setVoiceProcessingEnabled true (hands-free=\(onHandsFree), session active=\(sessionActive)) \(orcaAudioRouteSummary())")
            try input.setVoiceProcessingEnabled(true)
            orcaAudioLogLine("<- setVoiceProcessingEnabled ok in-fmt=\(input.inputFormat(forBus: 0)) out-fmt=\(avAudioEngine.outputNode.outputFormat(forBus: 0)) \(orcaAudioRouteSummary())")
        } else if !usesVoiceProcessing {
            if input.isVoiceProcessingEnabled {
                // A fresh engine never has it on; only an earlier path on this engine could have left it.
                do {
                    try input.setVoiceProcessingEnabled(false)
                    orcaAudioLogLine("voice processing was on; disabled (setup)")
                } catch {
                    orcaAudioLogLine("voice processing disable failed (setup): \(error)")
                }
            }
            orcaAudioLogLine("voice processing skipped (hands-free=\(onHandsFree)) in-fmt=\(input.inputFormat(forBus: 0)) \(orcaAudioRouteSummary())")
        }
        if usesVoiceProcessing, #available(iOS 17.0, *) {
            // Other apps are interrupted (the category is not mixable), so this should not matter; it is logged
            // because ducking is what a car shows as its volume dipping and coming back.
            let ducking = input.voiceProcessingOtherAudioDuckingConfiguration
            orcaAudioLogLine("voice processing other-audio ducking advanced=\(ducking.enableAdvancedDucking) level=\(ducking.duckingLevel.rawValue)")
        }

        // Never muted, whatever the route: see ensureInputUnmuted().
        ensureInputUnmuted("setup")

        if usesVoiceProcessing {
            // Voice processing runs input and output as one unit, so keep the output side wired even though nothing plays.
            avAudioEngine.connect(avAudioEngine.mainMixerNode, to: avAudioEngine.outputNode, format: voiceIOFormat)
        } else {
            // First access connects the main mixer to the output at the hardware format; the mixer converts the cue.
            _ = avAudioEngine.mainMixerNode
        }
        if cuePlayer.engine == nil {
            avAudioEngine.attach(cuePlayer)
        }
        avAudioEngine.connect(cuePlayer, to: avAudioEngine.mainMixerNode, format: voiceIOFormat)

        try installMicTap()

        // No separate prepare(): start() prepares as part of the one start.
    }

    private func removeInputTap() {
        tappedInput?.removeTap(onBus: 0)
        tappedInput = nil
    }

    // Voice processing resamples to any tap format; the plain I/O unit only taps at the hardware format, so the
    // tap runs there and converts to voiceIOFormat (16 kHz mono float) before anything downstream sees it.
    private func installMicTap() throws {
        removeInputTap()
        let input = avAudioEngine.inputNode
        var converter: AVAudioConverter?
        let tapFormat: AVAudioFormat
        if usesVoiceProcessing {
            tapFormat = voiceIOFormat
        } else {
            // The input side is the hardware format (AVAudioEngine.h, AVAudioInputNode); the output side can still
            // describe the previous route after a route change (upstream #97409).
            let hardware = input.inputFormat(forBus: 0)
            guard hardware.sampleRate > 0, hardware.channelCount > 0 else {
                orcaAudioLogLine("mic tap refused: input has no format \(hardware) \(orcaAudioRouteSummary())")
                throw AudioEngineError.audioFormatError
            }
            tapFormat = hardware
            if hardware != voiceIOFormat {
                guard let resampler = AVAudioConverter(from: hardware, to: voiceIOFormat) else {
                    orcaAudioLogLine("mic tap refused: no converter from \(hardware) to \(voiceIOFormat)")
                    throw AudioEngineError.audioFormatError
                }
                // Keep every input frame; the default priming drops the start of each converted buffer.
                resampler.primeMethod = .none
                converter = resampler
            }
        }
        let tapConverter = converter
        guard !isTornDown else { return }
        // The route can change while the converter is being built, and a tap at a stale hardware format raises.
        guard usesVoiceProcessing || tapFormat == input.inputFormat(forBus: 0) else {
            orcaAudioLogLine("mic tap refused: the input format moved from \(tapFormat) to \(input.inputFormat(forBus: 0))")
            throw AudioEngineError.audioFormatError
        }
        input.installTap(onBus: 0, bufferSize: 2048, format: tapFormat) { [weak self] buffer, _ in
            guard let self = self, let recording = self.activeRecording else { return }
            // Before the cue mute: a working mic is not exact zero while the cue plays either.
            self.watchSilentInput(buffer)
            guard ProcessInfo.processInfo.systemUptime >= self.micMutedUntil else { return }
            let ready: AVAudioPCMBuffer?
            if let tapConverter {
                ready = AudioEngine.convert(buffer, with: tapConverter)
            } else {
                ready = buffer
            }
            guard let ready else { return }
            self.processMicrophoneBuffer(ready, for: recording)
        }
        tappedInput = input
        micTapFormat = tapFormat
        orcaAudioLogLine("mic tap installed fmt=\(tapFormat) convert=\(converter != nil) voice-processing=\(usesVoiceProcessing)")
    }

    private static func convert(_ buffer: AVAudioPCMBuffer, with converter: AVAudioConverter) -> AVAudioPCMBuffer? {
        guard buffer.frameLength > 0, buffer.format.sampleRate > 0 else {
            return nil
        }
        let ratio = converter.outputFormat.sampleRate / buffer.format.sampleRate
        let capacity = AVAudioFrameCount((Double(buffer.frameLength) * ratio).rounded(.up))
        guard capacity > 0, let output = AVAudioPCMBuffer(pcmFormat: converter.outputFormat, frameCapacity: capacity) else {
            return nil
        }
        var consumed = false
        var error: NSError?
        let status = converter.convert(to: output, error: &error) { _, inputStatus in
            if consumed {
                inputStatus.pointee = .noDataNow
                return nil
            }
            consumed = true
            inputStatus.pointee = .haveData
            return buffer
        }
        guard status != .error, error == nil, output.frameLength > 0 else {
            return nil
        }
        return output
    }

    // Input mute is never used as the "not recording" gate; the tap's isRecording check drops samples instead.
    // A voice-processing engine released with its input muted (what every stop did through build 1030) can leave
    // the app's input muted: on iOS 17+ the app-wide input mute (AVAudioApplication.isInputMuted) zeroes the
    // samples of every audio client in the process, and a mute set while the session is inactive is stored and
    // applied at the next activation. In one app run (build 1028, 2026-12-04) thirteen car (HFP, plain I/O)
    // recordings were fine, one built-in-mic recording with voice processing ran, and every car recording after it
    // in that run was exact zeros until the app restarted. So every setup, start and release asserts unmuted on
    // both levels and traces the flags.
    private func ensureInputUnmuted(_ reason: String) {
        let input = avAudioEngine.inputNode
        var fixed: [String] = []
        if input.isVoiceProcessingEnabled && input.isVoiceProcessingInputMuted {
            input.isVoiceProcessingInputMuted = false
            fixed.append("vp-input-muted")
        }
        if #available(iOS 17.0, *) {
            if AVAudioApplication.shared.isInputMuted {
                do {
                    try AVAudioApplication.shared.setInputMuted(false)
                    fixed.append("app-input-muted")
                } catch {
                    orcaAudioLogLine("app input unmute failed (\(reason)): \(error)")
                }
            }
        }
        orcaAudioLogLine("input flags (\(reason))\(fixed.isEmpty ? "" : " unmuted=[\(fixed.joined(separator: ","))]") \(inputFlagsSummary())")
    }

    // The system microphone mode (Control Center > Mic Mode) applies to voice-processing input. Apps cannot set it:
    // preferredMicrophoneMode and activeMicrophoneMode are read-only, the module's setMicrophoneModeIOS opens the
    // system picker, and the choice is remembered per app. Traced at each start so a car test shows whether Voice
    // Isolation is active on the hands-free mic.
    private static var microphoneModeHintTraced = false

    private func traceMicrophoneMode() {
        if #available(iOS 15.0, *) {
            if AVCaptureDevice.preferredMicrophoneMode != .voiceIsolation && !AudioEngine.microphoneModeHintTraced {
                AudioEngine.microphoneModeHintTraced = true
                orcaAudioLogLine("mic mode hint (once per app run): preferred is not voiceIsolation; Settings > Voice > Mic mode opens the picker")
            }
            orcaAudioLogLine("mic mode preferred=\(orcaMicrophoneModeName(AVCaptureDevice.preferredMicrophoneMode)) active=\(orcaMicrophoneModeName(AVCaptureDevice.activeMicrophoneMode)) in=[\(orcaAudioPortList(AVAudioSession.sharedInstance().currentRoute.inputs))]")
        }
    }

    // Voice-processing and mute state of this engine's input node and of the app, plus the session's preferred input.
    private func inputFlagsSummary() -> String {
        let input = avAudioEngine.inputNode
        var appMuted = "n/a"
        if #available(iOS 17.0, *) {
            appMuted = "\(AVAudioApplication.shared.isInputMuted)"
        }
        let preferred = AVAudioSession.sharedInstance().preferredInput?.portType.rawValue ?? "none"
        return "vp=\(input.isVoiceProcessingEnabled) vp-muted=\(input.isVoiceProcessingInputMuted) vp-bypassed=\(input.isVoiceProcessingBypassed) app-input-muted=\(appMuted) preferred-in=\(preferred)"
    }

    // A hardware format that moved under a stopped engine (configuration change) would leave a plain I/O tap at the
    // old rate, and starting an input tapped at a rate the hardware no longer runs fails. A tap that an earlier failed
    // reinstall removed is put back on either path, so the engine never runs without one.
    private func refreshMicTapIfFormatMoved() -> Bool {
        if tappedInput != nil, let tapped = micTapFormat {
            guard !usesVoiceProcessing else { return true }
            let now = avAudioEngine.inputNode.inputFormat(forBus: 0)
            guard now.sampleRate != tapped.sampleRate || now.channelCount != tapped.channelCount else { return true }
            orcaAudioLogLine("input format moved \(tapped.sampleRate) Hz x\(tapped.channelCount) -> \(now.sampleRate) Hz x\(now.channelCount); reinstalling the mic tap")
        } else {
            orcaAudioLogLine("the mic tap is missing; reinstalling it")
        }
        do {
            try installMicTap()
            return true
        } catch {
            return false
        }
    }

    private static func makeCueBuffer(format: AVAudioFormat, frequency: Double, seconds: Double, gain: Float) -> AVAudioPCMBuffer? {
        let frames = AVAudioFrameCount(format.sampleRate * seconds)
        guard let buffer = AVAudioPCMBuffer(pcmFormat: format, frameCapacity: frames),
              let samples = buffer.floatChannelData?[0] else { return nil }
        buffer.frameLength = frames
        let fade = Double(frames) * 0.2
        for i in 0..<Int(frames) {
            let t = Double(i) / format.sampleRate
            // Short linear fade in/out so the tone does not click.
            let envelope = min(1.0, Double(i) / fade, Double(Int(frames) - i) / fade)
            samples[i] = gain * Float(envelope * sin(2.0 * Double.pi * frequency * t))
        }
        return buffer
    }

    // Only with a running engine (session active, route up). Never throws; a missed cue must not fail the dictation.
    private func playCue(_ name: String, _ buffer: AVAudioPCMBuffer?, seconds: TimeInterval) {
        guard let buffer = buffer, avAudioEngine.isRunning else {
            orcaAudioLogLine("cue \(name) skipped (engine running=\(avAudioEngine.isRunning))")
            return
        }
        // Through this engine's own output on the live route; no second player, category or session.
        orcaAudioLogLine("cue \(name) play \(Int(seconds * 1000)) ms")
        micMutedUntil = ProcessInfo.processInfo.systemUptime + seconds + AudioEngine.cueTailSeconds
        cuePlayer.stop()
        cuePlayer.scheduleBuffer(buffer, completionHandler: nil)
        cuePlayer.play()
    }

    private func processMicrophoneBuffer(_ buffer: AVAudioPCMBuffer, for session: UInt64) {
        guard let channelData = buffer.floatChannelData?[0] else {
            print("Error: Could not access channel data")
            return
        }

        let frameCount = Int(buffer.frameLength)
        var int16Samples = [Int16](repeating: 0, count: frameCount)
        let sampleRate = buffer.format.sampleRate

        let processed = recordingLock.withLock { () -> (volume: Float, levelLine: String?)? in
            // Stop can race an in-flight tap, including during resampling.
            guard recording, tapGeneration == session else { return nil }
            var bufferHasSound = false
            for i in 0..<frameCount {
                let raw = channelData[i]
                let magnitude = abs(raw)
                levelPeak = max(levelPeak, magnitude)
                levelSumSquares += Double(raw) * Double(raw)
                if raw == 0 { levelZeroFrames += 1 } else { bufferHasSound = true }
                let floatSample = max(-1.0, min(1.0, raw))
                int16Samples[i] = Int16(floatSample * Float(Int16.max))

                inputBuffer[inputBufferIndex] = floatSample
                inputBufferIndex = (inputBufferIndex + 1) % inputBuffer.count
            }

            levelFrames += frameCount
            levelBuffers += 1
            if !bufferHasSound { levelZeroBuffers += 1 }
            var levelLine: String?
            if Double(levelFrames) >= sampleRate * AudioEngine.levelWindowSeconds {
                let rms = sqrt(levelSumSquares / Double(levelFrames))
                let zeroPercent = Int((Double(levelZeroFrames) * 100 / Double(levelFrames)).rounded())
                levelLine = "\(recordingTag) input level buffers=\(levelBuffers) zero-buffers=\(levelZeroBuffers) peak=\(String(format: "%.5f", levelPeak)) rms=\(String(format: "%.5f", rms)) zero=\(zeroPercent)% frames=\(levelFrames)"
                resetInputLevelWindowLocked()
            }
            return (calculateRMSLevel(from: inputBuffer), levelLine)
        }
        guard let processed else { return }
        if let levelLine = processed.levelLine {
            orcaAudioLogLine(levelLine)
        }

        let data = Data(bytes: int16Samples, count: frameCount * MemoryLayout<Int16>.size)
        onMicDataCallback?(data)
        if activeRecording == session {
            onInputVolumeCallback?(processed.volume)
        }
    }

    // MARK: silent-input watchdog

    private func currentInputPortType() -> AVAudioSession.Port? {
        AVAudioSession.sharedInstance().currentRoute.inputs.first?.portType
    }

    // Main thread, from toggleRecording once a recording really started.
    private func beginSilentInputWatch() {
        recordingGeneration += 1
        restartSilentInputWindow()
    }

    // Main thread. Starts one watch window for the current recording; the tap may deliver no buffers at all, so a
    // tick just past the window decides that case.
    private func restartSilentInputWindow() {
        let generation = recordingGeneration
        silentInputLock.lock()
        silentInput.begin(at: ProcessInfo.processInfo.systemUptime)
        silentInputWatchGeneration = generation
        firstSoundSeen = false
        silentInputLock.unlock()
        DispatchQueue.main.asyncAfter(deadline: .now() + AudioEngine.silentInputWindowSeconds + 0.05) { [weak self] in
            guard let self = self, self.recordingGeneration == generation, self.isRecording else { return }
            self.silentInputLock.lock()
            let verdict = self.silentInput.tick(at: ProcessInfo.processInfo.systemUptime)
            self.silentInputLock.unlock()
            self.handleSilentInputVerdict(verdict, generation: generation)
        }
    }

    // Main thread. A fallback lasts one recording: the preferred input goes back to the default here, while the
    // session is already released, so the next recording tries Bluetooth again without renegotiating a live link.
    private func endSilentInputWatch() {
        silentInputLock.lock()
        silentInput.end()
        silentInputLock.unlock()
        guard silentInputFallbackActive else { return }
        silentInputFallbackActive = false
        do {
            try AVAudioSession.sharedInstance().setPreferredInput(nil)
            orcaAudioLogLine("silent-input fallback cleared (next recording uses the default input) \(orcaAudioRouteSummary())")
        } catch {
            orcaAudioLogLine("silent-input fallback clear failed: \(error)")
        }
    }

    // Audio thread.
    private func watchSilentInput(_ buffer: AVAudioPCMBuffer) {
        guard let channel = buffer.floatChannelData?[0] else { return }
        let samples = UnsafeBufferPointer(start: channel, count: Int(buffer.frameLength))
        silentInputLock.lock()
        let verdict = silentInput.feed(samples, at: ProcessInfo.processInfo.systemUptime)
        let generation = silentInputWatchGeneration
        var firstSound = false
        if !firstSoundSeen, samples.contains(where: { $0 != 0 }) {
            firstSoundSeen = true
            firstSound = true
        }
        silentInputLock.unlock()
        if firstSound {
            let at = ProcessInfo.processInfo.systemUptime
            DispatchQueue.main.async { [weak self] in
                guard let self = self, self.recordingGeneration == generation else { return }
                orcaAudioLogLine("\(self.recordingTag) first sound after \(Int((at - self.recordingStartedUptime) * 1000)) ms")
            }
        }
        guard verdict != .pending else { return }
        DispatchQueue.main.async { [weak self] in
            self?.handleSilentInputVerdict(verdict, generation: generation)
        }
    }

    // Main thread. Called once per watch (the detector returns a verdict once).
    private func handleSilentInputVerdict(_ verdict: SilentInputDetector.Verdict, generation: Int) {
        guard generation == recordingGeneration, isRecording, !isTornDown else { return }
        let port = currentInputPortType()?.rawValue ?? "none"
        switch verdict {
        case .pending:
            return
        case .heard:
            orcaAudioLogLine("input heard on \(port)\(silentInputFallbackActive ? " (after the silent-input fallback)" : "")")
        case let .silent(buffers, frames):
            // Trace only: the input stays whatever route iOS chose (Dave 2026-12-04: never pick a device). A leftover
            // app-wide input mute is the one known cause, so clear it and say so.
            let detail = "buffers=\(buffers) frames=\(frames) in \(Int(AudioEngine.silentInputWindowSeconds * 1000)) ms"
            if silentInputFallbackActive {
                orcaAudioLogLine("silent input on \(port) again after the fallback (\(detail)) \(inputFlagsSummary()); recording continues as is")
            } else if currentInputPortType() == .bluetoothHFP && tunables.zeroInputFallbackToPhoneMic {
                orcaAudioLogLine("silent input on \(port), falling back to the phone mic (\(detail)) \(inputFlagsSummary())")
                fallBackToBuiltInMic()
            } else {
                orcaAudioLogLine("silent input on \(port) (\(detail)) fallback=\(tunables.zeroInputFallbackToPhoneMic ? "on" : "off") \(inputFlagsSummary())")
                ensureInputUnmuted("silent input")
            }
        }
    }

    // Main thread, recording on a silent Bluetooth HFP input with the zero-input fallback switch on. Same steps the
    // configuration-change path takes (stop, tap follows the input format, one start); the session stays active and
    // the recording keeps going. iOS ties a hands-free link's input and output together, so the output usually
    // leaves the car too; the trace says where. The preferred input goes back to the default when this recording ends.
    private func fallBackToBuiltInMic() {
        guard beginInputUpdate() else {
            orcaAudioLogLine("silent-input fallback skipped: the engine is being updated; recording continues as is")
            return
        }
        defer { finishInputUpdate() }
        silentInputFallbackActive = true
        // A leftover app-wide mute zeroes the built-in mic as well, so clear it first.
        ensureInputUnmuted("silent-input fallback")
        let session = AVAudioSession.sharedInstance()
        guard let builtIn = session.availableInputs?.first(where: { $0.portType == .builtInMic }) else {
            orcaAudioLogLine("silent-input fallback failed: no built-in mic among the inputs; recording continues as is")
            return
        }
        do {
            orcaAudioLogLine("-> setPreferredInput builtInMic (silent-input fallback) \(orcaAudioRouteSummary())")
            try session.setPreferredInput(builtIn)
            orcaAudioLogLine("<- setPreferredInput ok \(orcaAudioRouteSummary())")
        } catch {
            orcaAudioLogLine("silent-input fallback failed: setPreferredInput: \(error); recording continues as is")
            return
        }
        avAudioEngine.stop()
        do {
            try installMicTap()
        } catch {
            orcaAudioLogLine("silent-input fallback: mic tap could not follow the new input: \(error)")
        }
        if startEngine(reason: "silent-input fallback") {
            // Watch the built-in mic for one window too, so the trace says whether the fallback brought sound.
            restartSilentInputWindow()
        } else {
            // Keep recording as before: back to the default input and the engine as it was.
            orcaAudioLogLine("silent-input fallback failed: engine did not start on the built-in mic; going back to the default input")
            try? session.setPreferredInput(nil)
            if !startEngine(reason: "silent-input fallback undo") {
                orcaAudioLogLine("silent-input fallback undo: engine did not start")
            }
        }
    }

    // Input level per ~1 s of delivered audio while recording: numbers only, so the trace shows a dead input.
    private var levelPeak: Float = 0
    private var levelSumSquares: Double = 0
    private var levelFrames = 0
    private var levelZeroFrames = 0
    private var levelBuffers = 0
    private var levelZeroBuffers = 0
    private static let levelWindowSeconds: Double = 1.0

    private func resetInputLevelWindow() {
        recordingLock.withLock { resetInputLevelWindowLocked() }
    }

    // Caller holds recordingLock.
    private func resetInputLevelWindowLocked() {
        levelPeak = 0
        levelSumSquares = 0
        levelFrames = 0
        levelZeroFrames = 0
        levelBuffers = 0
        levelZeroBuffers = 0
    }

    func start() {
        guard !isTornDown else { return }
        startEngine(reason: "init")
    }

    // The only place the engine starts. A start also supersedes a queued configuration-change restart.
    @discardableResult
    private func startEngine(reason: String) -> Bool {
        pendingEngineRestart?.cancel()
        pendingEngineRestart = nil
        guard !isTornDown else { return false }
        if avAudioEngine.isRunning {
            orcaAudioLogLine("engine start skipped (already running, \(reason))")
            return true
        }
        guard refreshMicTapIfFormatMoved() else {
            orcaAudioLogLine("<- engine start failed (\(reason)): mic tap could not follow the input format")
            return false
        }
        do {
            orcaAudioLogLine("-> engine start (\(reason)) \(orcaAudioRouteSummary())")
            try avAudioEngine.start()
            orcaAudioLogLine("<- engine start ok \(orcaAudioRouteSummary())")
            return true
        } catch {
            orcaAudioLogLine("<- engine start failed (\(reason)): \(error)")
            return false
        }
    }

    func bypassVoiceProcessing(_ bypass: Bool) {
        guard usesVoiceProcessing else { return }
        let input = avAudioEngine.inputNode
        input.isVoiceProcessingBypassed = bypass
    }

    func toggleRecording(_ val: Bool, preservingInterruptionIntent: Bool = false) -> Bool {
        if val {
            guard beginInputUpdate() else {
                orcaAudioLogLine("recording start refused: the engine is torn down or being updated")
                return false
            }
        }
        defer { if val { finishInputUpdate() } }
        if !preservingInterruptionIntent {
            // An explicit stop also cancels a resume queued before JavaScript cancelled dictation.
            interruptionIntent.cancel()
        }
        if val {
            do {
                // Only re-activate a session that really went inactive (interruption, system keyboard dictation). A
                // stopped engine does not mean an inactive session: the engine's own start follows an async route
                // change, and a second setActive(true) on top of it is one more call-mode negotiation.
                if !sessionActive {
                    orcaAudioLogLine("session was lost or released; re-activating")
                    claimSession()
                    // A release, or system keyboard dictation, leaves another category behind.
                    let wroteCategory = try configureAudioSession()
                    try activateAudioSession()
                    if wroteCategory { waitForBluetoothRouteToSettle() }
                }
                if rebuildOnStart {
                    avAudioEngine.stop()
                    try setup()
                    rebuildOnStart = false
                }
            } catch {
                orcaAudioLogLine("could not activate microphone recording: \(error)")
                releaseAfterFailedStart()
                return false
            }
            // One start path for every caller (also cancels a queued configuration-change restart).
            if !avAudioEngine.isRunning && !startEngine(reason: "toggleRecording") {
                orcaAudioLogLine("could not activate microphone recording: engine did not start")
                releaseAfterFailedStart()
                return false
            }
        }
        let wasRecording = isRecording
        setRecording(val)
        if val {
            // Every start, warm or cold: the engine is running here, so the route is as ready as it will get.
            playCue("start", startCueBuffer, seconds: 0.15)
        } else if wasRecording {
            playCue("stop", stopCueBuffer, seconds: 0.08)
        }
        if !val {
            onInputVolumeCallback?(0)
            resetInputLevelWindow()
        } else {
            ensureInputUnmuted("recording start")
            resetInputLevelWindow()
        }
        orcaAudioLogLine("recording \(isRecording ? "started" : "stopped") \(orcaAudioRouteSummary())")
        if isRecording && !wasRecording {
            beginSilentInputWatch()
            recordingStartedUptime = ProcessInfo.processInfo.systemUptime
            routeChangesAtRecordingStart = routeChangesSinceActivate
            let session = AVAudioSession.sharedInstance()
            orcaAudioLogLine("\(recordingTag) begin \(orcaAudioRouteSummary()) io-buf=\(String(format: "%.4f", session.ioBufferDuration)) other-audio=\(session.isOtherAudioPlaying) tunables: \(tunables.traceDescription) \(inputFlagsSummary())")
            traceMicrophoneMode()
        } else if !isRecording {
            if wasRecording {
                let durationMs = Int((ProcessInfo.processInfo.systemUptime - recordingStartedUptime) * 1000)
                orcaAudioLogLine("\(recordingTag) end dur=\(durationMs)ms route-changes=\(routeChangesSinceActivate - routeChangesAtRecordingStart)")
            }
            endSilentInputWatch()
        }

        return isRecording
    }

    // A recording that could not start gives the session back at once, so a car does not stay in call mode for it.
    private func releaseAfterFailedStart() {
        avAudioEngine.stop()
        setRecording(false)
        deactivateAudioSession()
    }

    // I/O stops first: deactivating a session with running I/O returns a busy error. The recording state is cleared
    // after the release, because endSilentInputWatch() resets the preferred input and on a live session that would be
    // one more route change.
    func stopRecording(clearInterruptionResume: Bool = true) {
        avAudioEngine.stop()
        deactivateAudioSession()
        _ = toggleRecording(false, preservingInterruptionIntent: !clearInterruptionResume)
    }

    private func deactivateAudioSession() {
        sessionActive = false
        guard let owner = Self.sessionLock.withLock({ sessionOwner }) else { return }
        guard Self.deactivateSession(ownedBy: owner, isRetry: false) else { return }
        // Where the route went after the release (a car should be back on A2DP), and whether other audio resumed.
        let tag = recordingTag
        DispatchQueue.main.asyncAfter(deadline: .now() + 1.5) {
            let session = AVAudioSession.sharedInstance()
            let a2dp = session.currentRoute.outputs.contains { $0.portType == .bluetoothA2DP }
            orcaAudioLogLine("\(tag) after release 1.5 s: a2dp=\(a2dp) other-audio=\(session.isOtherAudioPlaying) \(orcaAudioRouteSummary())")
        }
    }

    // Static, so a retry does not keep the engine (and its hardware) alive. Returns false when this owner no longer
    // holds the session, and then nothing was touched.
    @discardableResult
    private static func deactivateSession(ownedBy owner: UInt64, isRetry: Bool) -> Bool {
        let session = AVAudioSession.sharedInstance()
        let outcome = Self.sessionLock.withLock { () -> (attempted: Bool, retry: Bool) in
            let mayRelease = isRetry ? Self.sessionCoordinator.consumeRetry(owner: owner) : Self.sessionCoordinator.ownsSession(owner)
            guard mayRelease else { return (false, false) }
            let started = ProcessInfo.processInfo.systemUptime
            do {
                orcaAudioLogLine("-> setActive false notifyOthersOnDeactivation (release\(isRetry ? " retry" : "")) \(orcaAudioRouteSummary())")
                try session.setActive(false, options: .notifyOthersOnDeactivation)
                orcaAudioLogLine("<- setActive false ok in \(Int((ProcessInfo.processInfo.systemUptime - started) * 1000)) ms")
                restoreIdleAudioSession(session)
                Self.sessionCoordinator.markDeactivated(owner: owner)
                return (true, false)
            } catch {
                orcaAudioLogLine("<- setActive false failed: \(error)")
                return (true, !isRetry && Self.sessionCoordinator.shouldScheduleRetry(owner: owner))
            }
        }
        if outcome.retry {
            // A route transition can leave the session busy for a moment.
            DispatchQueue.main.asyncAfter(deadline: .now() + 0.1) {
                Self.deactivateSession(ownedBy: owner, isRetry: true)
            }
        }
        return outcome.attempted
    }

    // Only on a deactivated session, so neither write moves a live route. Left on playAndRecord with Bluetooth
    // allowed, the next thing in the app that plays a sound would bring a car back into call mode.
    private static func restoreIdleAudioSession(_ session: AVAudioSession) {
        do {
            if session.preferredInput != nil { try session.setPreferredInput(nil) }
        } catch {
            orcaAudioLogLine("preferred input clear failed (release): \(error)")
        }
        do {
            if session.category != .ambient || session.mode != .default || !session.categoryOptions.isEmpty {
                try session.setCategory(.ambient, mode: .default)
                orcaAudioLogLine("idle category ambient restored")
            }
        } catch {
            orcaAudioLogLine("idle category restore failed: \(error)")
        }
    }

    func tearDown() {
        let stopNow = recordingLock.withLock { () -> Bool in
            guard !tornDown else { return false }
            Self.stopping.enter()
            tornDown = true
            pendingEngineChange = nil
            // An immediate stop clears this itself, after it has traced the end of the recording.
            if updatingInput { recording = false }
            return !updatingInput
        }
        if stopNow { stopInput() }
    }

    private func stopInput() {
        defer { Self.stopping.leave() }
        OrcaAudioTrace.shared.setEngineAttached(false)
        pendingEngineRestart?.cancel()
        pendingEngineRestart = nil
        orcaAudioLogLine("tearDown (engine stop, then release) \(orcaAudioRouteSummary())")
        // Stop I/O first; deactivating a session with running I/O returns a busy error. Drop the input tap and give
        // the session back right away (notifyOthersOnDeactivation): a lingering session keeps a Bluetooth car in
        // call mode and other apps' music stays stopped.
        ensureInputUnmuted("release")
        avAudioEngine.stop()
        removeInputTap()
        // Leave nothing of the voice-processing unit behind for the next engine in this process.
        if avAudioEngine.inputNode.isVoiceProcessingEnabled {
            do {
                try avAudioEngine.inputNode.setVoiceProcessingEnabled(false)
                orcaAudioLogLine("voice processing disabled (release)")
            } catch {
                orcaAudioLogLine("voice processing disable failed (release): \(error)")
            }
        }
        avAudioEngine.reset()
        stopRecording()
    }

    private func beginInputUpdate(_ change: EngineChange? = nil) -> Bool {
        recordingLock.withLock {
            guard !tornDown else { return false }
            if let change, updatingInput || pendingEngineChange != nil {
                if pendingEngineChange != .mediaReset { pendingEngineChange = change }
                return false
            }
            guard !updatingInput else { return false }
            updatingInput = true
            return true
        }
    }

    private func finishInputUpdate(initializing: Bool = false) {
        let completion = recordingLock.withLock { () -> (stop: Bool, schedule: Bool) in
            updatingInput = false
            if tornDown { return (true, false) }
            guard pendingEngineChange != nil, !updateScheduled else { return (false, false) }
            updateScheduled = true
            return (false, true)
        }
        if completion.stop {
            stopInput()
        } else if completion.schedule {
            if initializing {
                // Resolve an idle route change before initialize returns and JS can start recording.
                applyPendingEngineChange()
            } else {
                DispatchQueue.main.async { [weak self] in self?.applyPendingEngineChange() }
            }
        }
    }

    private func applyPendingEngineChange() {
        let next: EngineChange? = recordingLock.withLock {
            updateScheduled = false
            guard !updatingInput, let pending = pendingEngineChange else { return nil }
            pendingEngineChange = nil
            return pending
        }
        if let next { handleEngineChange(next) }
    }

    private func handleEngineChange(_ change: EngineChange) {
        guard beginInputUpdate(change) else { return }
        defer { finishInputUpdate() }
        switch change {
        case .configuration:
            restartAfterConfigurationChange()
        case .mediaReset:
            handleMediaServicesWereReset()
        }
    }

    // The engine posts this when the hardware format under it changes. With the graph built after activation our own
    // start should not cause one; when it does (or the route really moves), it never touches the session: a running
    // engine needs nothing, and a stopped one is restarted once the burst is over (trailing debounce, every change
    // pushes the restart out), so a few changes in a row cost one restart instead of one per change.
    private func handleEngineConfigurationChange() {
        orcaAudioLogLine("engine configuration change running=\(avAudioEngine.isRunning) torn-down=\(isTornDown) restart-pending=\(pendingEngineRestart != nil) \(orcaAudioRouteSummary())")
        guard !isTornDown, !avAudioEngine.isRunning else { return }
        pendingEngineRestart?.cancel()
        let work = DispatchWorkItem { [weak self] in
            guard let self = self else { return }
            self.pendingEngineRestart = nil
            self.handleEngineChange(.configuration)
        }
        pendingEngineRestart = work
        DispatchQueue.main.asyncAfter(deadline: .now() + AudioEngine.configChangeSettleSeconds, execute: work)
    }

    private func restartAfterConfigurationChange() {
        guard !avAudioEngine.isRunning else { return }
        // Starting I/O on a released session would activate it again; the next recording start does that itself.
        guard sessionActive else {
            orcaAudioLogLine("engine restart left to the next recording (the session is not active)")
            return
        }
        guard !startEngine(reason: "configuration change"), isRecording else { return }
        // Keep the engine for the next start instead of a recording that captures nothing (upstream #97409).
        rebuildOnStart = true
        stopRecording()
        onAudioInterruptionCallback?("blocked")
    }

    private static let configChangeSettleSeconds: TimeInterval = 0.4

    private func handleAudioSessionInterruption(_ notification: Notification) {
        guard !isTornDown else { return }
        guard let userInfo = notification.userInfo,
              let typeValue = userInfo[AVAudioSessionInterruptionTypeKey] as? UInt,
              let type = AVAudioSession.InterruptionType(rawValue: typeValue) else { return }

        switch type {
        case .began:
            orcaAudioLogLine("interruption \(orcaInterruptionDescription(notification)) was-recording=\(isRecording) engine-running=\(avAudioEngine.isRunning) other-playing=\(AVAudioSession.sharedInstance().isOtherAudioPlaying) \(orcaAudioRouteSummary())")
            // The system has already deactivated the session; our own setActive(false) on top of it is one more
            // call-to-media switch before the matching resume switches back.
            sessionActive = false
            interruptionIntent.began(wasRecording: isRecording)
            _ = toggleRecording(false, preservingInterruptionIntent: true)
            onAudioInterruptionCallback?("began")
        case .ended:
            let rawOptions = userInfo[AVAudioSessionInterruptionOptionKey] as? UInt ?? 0
            let shouldResume = AVAudioSession.InterruptionOptions(rawValue: rawOptions).contains(.shouldResume)
            orcaAudioLogLine("interruption \(orcaInterruptionDescription(notification)) other-playing=\(AVAudioSession.sharedInstance().isOtherAudioPlaying) \(orcaAudioRouteSummary())")
            switch interruptionIntent.ended(shouldResume: shouldResume, isRecording: isRecording) {
            case .resume:
                let resumed = toggleRecording(true)
                onAudioInterruptionCallback?(resumed ? "ended" : "blocked")
            case .blocked:
                onAudioInterruptionCallback?("blocked")
            case .none:
                break // A newer explicit start already owns the microphone.
            }
        @unknown default:
            stopRecording()
            onAudioInterruptionCallback?("blocked")
        }
    }

    private func handleMediaServicesWereReset() {
        guard !isTornDown else { return }
        orcaAudioLogLine("media services were reset (engine stop, rebuild)")
        sessionActive = false
        self.avAudioEngine.stop()
        // A media-services reset drops the category too, so rebuild in the same configure, activate, build order.
        do {
            claimSession()
            try self.configureAudioSession()
            try self.activateAudioSession()
            self.waitForBluetoothRouteToSettle()
            try self.setup()
            guard startEngine(reason: "media services reset") else { throw AudioEngineError.engineStartFailed }
            rebuildOnStart = false
        } catch {
            guard !isTornDown else { return }
            orcaAudioLogLine("could not rebuild the audio engine: \(error)")
            removeInputTap()
            rebuildOnStart = true
            stopRecording()
            onAudioInterruptionCallback?("blocked")
        }
    }

    private func setRecording(_ enabled: Bool) {
        recordingLock.withLock {
            recording = enabled && !tornDown
            if !enabled {
                tapGeneration &+= 1
                inputBuffer = [Float](repeating: 0, count: 2048)
            }
        }
    }

    private func calculateRMSLevel(from buffer: [Float]) -> Float {
        let epsilon: Float = 1e-5 // To avoid log(0)
        let rmsValue = sqrt(buffer.reduce(0) { $0 + $1 * $1 } / Float(buffer.count))

        let dbValue = 20 * log10(max(rmsValue, epsilon))

        // Normalize the assumed audible range [-80, 0] dB.
        let minDb: Float = -80.0
        let normalizedValue = max(0.0, min(1.0, (dbValue - minDb) / abs(minDb)))

        let expFactor: Float = 2.0
        let adjustedValue = pow(normalizedValue, expFactor)

        return adjustedValue
    }
}

@available(iOS 15.0, *)
func orcaMicrophoneModeName(_ mode: AVCaptureDevice.MicrophoneMode) -> String {
    switch mode {
    case .standard: return "standard"
    case .wideSpectrum: return "wideSpectrum"
    case .voiceIsolation: return "voiceIsolation"
    @unknown default: return "unknown(\(mode.rawValue))"
    }
}
