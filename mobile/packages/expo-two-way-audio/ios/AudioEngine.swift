import AVFoundation
import Foundation
import os.log

// Every AVAudioSession call, engine start/stop and route notification is logged with the [orca-audio] prefix and a
// process-wide step number (`#12`) that only ever grows, so native and JavaScript lines (`js: ...`) interleave in
// the order they really ran (Console.app, process filter on the app). Mutations log a `->` line before the call and
// a `<-` line after it with the route and hardware rate. A clean cold dictation start in a Bluetooth car is:
// setCategory, setActive(true), ONE `route change n=1` into BluetoothHFP, route settled, voice processing, engine
// start, recording started. A second `route change n=` or an `engine configuration change running=false` during
// one press is the flap.
private let orcaAudioLog = OSLog(subsystem: "com.davedev42.orca.mobile", category: "orca-audio")

func orcaAudioLogLine(_ message: String) {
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
    private var engineConfigChangeObserver: Any?
    private var sessionInterruptionObserver: Any?
    private var mediaServicesResetObserver: Any?
    private var routeChangeObserver: Any?
    private var pendingEngineRestart: DispatchWorkItem?

    public private(set) var voiceIOFormat: AVAudioFormat
    public private(set) var isRecording = false
    private var interruptionIntent = RecordingInterruptionIntent()
    private var isTornDown = false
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

    private var inputBuffer = [Float](repeating: 0, count: 2048)
    private var inputBufferIndex = 0

    enum AudioEngineError: Error {
        case audioFormatError
    }

    init() throws {
        guard let format = AVAudioFormat(standardFormatWithSampleRate: 16000, channels: 1) else {
            throw AudioEngineError.audioFormatError
        }
        voiceIOFormat = format
        print("Voice IO format: \(String(describing: voiceIOFormat))")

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
                self?.handleMediaServicesWereReset()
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
                orcaAudioLogLine("route change\(count) reason=\(orcaRouteChangeReasonName(reason)) \(orcaAudioRouteSummary())\(previous)")
            }
        // The idle observers in OrcaAudioTrace stay quiet while this engine's own observers log the same events.
        OrcaAudioTrace.shared.setEngineAttached(true)
        orcaAudioLogLine("engine init (cold start) \(orcaAudioSessionSummary())")
        self.configureAudioSession()
        self.activateAudioSession()
        self.waitForBluetoothRouteToSettle()
        do {
            try self.setup()
        } catch {
            // Hand the session back so a failed initialize leaves no other app's audio ducked.
            orcaAudioLogLine("engine setup failed: \(error)")
            tearDown()
            throw error
        }
        self.start()
    }

    // Route changes seen since this engine last activated the session; the log's `n=` makes a flap countable.
    private var routeChangesSinceActivate = 0

    // setActive(true) normally returns with the HFP route already in place, but the switch is asynchronous on some
    // devices. Building the graph before it lands is exactly the stale-format case above, so wait (bounded) when a
    // Bluetooth hands-free input exists and is not current yet. Never waits without Bluetooth.
    private func waitForBluetoothRouteToSettle() {
        let session = AVAudioSession.sharedInstance()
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
    }

    // How long a torn-down session stays active, so back-to-back dictations keep the car in call mode.
    private static let sessionLingerSeconds: TimeInterval = 2.0
    private static var pendingDeactivation: DispatchWorkItem?

    private static let sessionCategoryOptions: AVAudioSession.CategoryOptions = [.defaultToSpeaker, .allowBluetooth]

    // Idempotent: each write is skipped when the session already holds that value, so a session something else left
    // active (or a media-services rebuild) is never renegotiated for a no-op.
    func configureAudioSession() {
        let session = AVAudioSession.sharedInstance()

        // One category/mode/options write. Only HFP is needed (the mic is the Bluetooth hands-free input);
        // allowBluetoothA2DP adds a second Bluetooth profile the car would negotiate for nothing here.
        if session.category == .playAndRecord && session.mode == .voiceChat
            && session.categoryOptions == AudioEngine.sessionCategoryOptions {
            orcaAudioLogLine("setCategory skipped (already playAndRecord voiceChat [defaultToSpeaker, allowBluetooth])")
        } else {
            do {
                orcaAudioLogLine("-> setCategory playAndRecord voiceChat [defaultToSpeaker, allowBluetooth] (was \(session.category.rawValue) \(session.mode.rawValue) opts=\(session.categoryOptions.rawValue))")
                try session.setCategory(.playAndRecord, mode: .voiceChat, options: AudioEngine.sessionCategoryOptions)
                orcaAudioLogLine("<- setCategory ok \(orcaAudioRouteSummary())")
            } catch {
                orcaAudioLogLine("<- setCategory failed: \(error.localizedDescription)")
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
    }

    func activateAudioSession() {
        // A dictation that follows a recent one reuses the still-active session instead of waiting for it to drop.
        AudioEngine.pendingDeactivation?.cancel()
        AudioEngine.pendingDeactivation = nil
        routeChangesSinceActivate = 0
        do {
            orcaAudioLogLine("-> setActive true (activate) \(orcaAudioRouteSummary())")
            try AVAudioSession.sharedInstance().setActive(true)
            sessionActive = true
            orcaAudioLogLine("<- setActive true ok \(orcaAudioRouteSummary())")
        } catch {
            orcaAudioLogLine("<- setActive true failed: \(error)")
        }
    }

    func setup() throws {
        let input = avAudioEngine.inputNode
        // Throw rather than return: an engine with no mic tap would report recording and capture nothing.
        // After activation, on the settled route, so the voice I/O is built for the formats it will run with.
        if !input.isVoiceProcessingEnabled {
            orcaAudioLogLine("-> setVoiceProcessingEnabled true (session active=\(sessionActive)) \(orcaAudioRouteSummary())")
            try input.setVoiceProcessingEnabled(true)
            orcaAudioLogLine("<- setVoiceProcessingEnabled ok in-fmt=\(input.inputFormat(forBus: 0)) out-fmt=\(avAudioEngine.outputNode.outputFormat(forBus: 0)) \(orcaAudioRouteSummary())")
        }

        avAudioEngine.inputNode.isVoiceProcessingInputMuted = !isRecording

        // Voice processing runs input and output as one unit, so keep the output side wired even though nothing plays.
        avAudioEngine.connect(avAudioEngine.mainMixerNode, to: avAudioEngine.outputNode, format: voiceIOFormat)
        avAudioEngine.attach(cuePlayer)
        avAudioEngine.connect(cuePlayer, to: avAudioEngine.mainMixerNode, format: voiceIOFormat)

        input.installTap(onBus: 0, bufferSize: 2048, format: voiceIOFormat) { [weak self] buffer, when in
            if self?.isRecording == true, ProcessInfo.processInfo.systemUptime >= (self?.micMutedUntil ?? 0) {
                self?.processMicrophoneBuffer(buffer)
                self?.updateInputVolume()
            }
        }

        // No separate prepare(): start() prepares as part of the one start.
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
    private func playCue(_ buffer: AVAudioPCMBuffer?, seconds: TimeInterval) {
        guard let buffer = buffer, avAudioEngine.isRunning else { return }
        micMutedUntil = ProcessInfo.processInfo.systemUptime + seconds + AudioEngine.cueTailSeconds
        cuePlayer.stop()
        cuePlayer.scheduleBuffer(buffer, completionHandler: nil)
        cuePlayer.play()
    }

    func processMicrophoneBuffer(_ buffer: AVAudioPCMBuffer) {
        guard let channelData = buffer.floatChannelData?[0] else {
            print("Error: Could not access channel data")
            return
        }

        let frameCount = Int(buffer.frameLength)
        var int16Samples = [Int16](repeating: 0, count: frameCount)

        for i in 0..<frameCount {
            let floatSample = max(-1.0, min(1.0, channelData[i]))
            int16Samples[i] = Int16(floatSample * Float(Int16.max))

            inputBuffer[inputBufferIndex] = floatSample
            inputBufferIndex = (inputBufferIndex + 1) % inputBuffer.count
        }

        let data = Data(bytes: int16Samples, count: frameCount * MemoryLayout<Int16>.size)

        onMicDataCallback?(data)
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
        if avAudioEngine.isRunning {
            orcaAudioLogLine("engine start skipped (already running, \(reason))")
            return true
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
        let input = avAudioEngine.inputNode
        input.isVoiceProcessingBypassed = bypass
    }

    func toggleRecording(_ val: Bool, preservingInterruptionIntent: Bool = false) -> Bool {
        guard !val || !isTornDown else { return false }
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
                    routeChangesSinceActivate = 0
                    orcaAudioLogLine("-> setActive true (re-activate, session was lost) \(orcaAudioRouteSummary())")
                    try AVAudioSession.sharedInstance().setActive(true)
                    sessionActive = true
                    orcaAudioLogLine("<- setActive true ok \(orcaAudioRouteSummary())")
                }
                if !avAudioEngine.isRunning {
                    pendingEngineRestart?.cancel()
                    pendingEngineRestart = nil
                    orcaAudioLogLine("-> engine start (toggleRecording) \(orcaAudioRouteSummary())")
                    try avAudioEngine.start()
                    orcaAudioLogLine("<- engine start ok")
                }
            } catch {
                isRecording = false
                avAudioEngine.inputNode.isVoiceProcessingInputMuted = true
                orcaAudioLogLine("could not activate microphone recording: \(error)")
                return false
            }
        }
        let wasRecording = isRecording
        isRecording = val
        if val {
            // Every start, warm or cold: the engine is running here, so the route is as ready as it will get.
            playCue(startCueBuffer, seconds: 0.15)
        } else if wasRecording {
            playCue(stopCueBuffer, seconds: 0.08)
        }
        if !isRecording {
            avAudioEngine.inputNode.isVoiceProcessingInputMuted = true
            inputBuffer = [Float](repeating: 0, count: 2048)
            updateInputVolume()
        } else {
            avAudioEngine.inputNode.isVoiceProcessingInputMuted = false
        }
        orcaAudioLogLine("recording \(isRecording ? "started" : "stopped") \(orcaAudioRouteSummary())")

        return isRecording
    }

    func stopRecording(clearInterruptionResume: Bool = true, lingerSession: Bool = false){
        if lingerSession {
            scheduleSessionDeactivation()
        } else {
            deactivateAudioSession()
        }
        toggleRecording(false, preservingInterruptionIntent: !clearInterruptionResume)
    }

    private func deactivateAudioSession() {
        AudioEngine.pendingDeactivation?.cancel()
        AudioEngine.pendingDeactivation = nil
        sessionActive = false
        do {
            orcaAudioLogLine("-> setActive false notifyOthersOnDeactivation (release) \(orcaAudioRouteSummary())")
            try AVAudioSession.sharedInstance().setActive(false, options: .notifyOthersOnDeactivation)
            orcaAudioLogLine("<- setActive false ok")
        } catch {
            orcaAudioLogLine("<- setActive false failed: \(error)")
        }
    }

    // Engine I/O is already stopped here, so the delayed deactivation cannot hit a busy session. A new engine
    // activating the session cancels it.
    private func scheduleSessionDeactivation() {
        AudioEngine.pendingDeactivation?.cancel()
        let work = DispatchWorkItem {
            AudioEngine.pendingDeactivation = nil
            do {
                orcaAudioLogLine("-> setActive false notifyOthersOnDeactivation (linger release)")
                try AVAudioSession.sharedInstance().setActive(false, options: .notifyOthersOnDeactivation)
                orcaAudioLogLine("<- setActive false ok")
            } catch {
                orcaAudioLogLine("<- setActive false failed: \(error)")
            }
        }
        AudioEngine.pendingDeactivation = work
        DispatchQueue.main.asyncAfter(deadline: .now() + AudioEngine.sessionLingerSeconds, execute: work)
    }

    func tearDown() {
        guard !isTornDown else { return }
        isTornDown = true
        OrcaAudioTrace.shared.setEngineAttached(false)
        pendingEngineRestart?.cancel()
        pendingEngineRestart = nil
        orcaAudioLogLine("tearDown (engine stop, then release) \(orcaAudioRouteSummary())")
        // Stop I/O first; deactivating a session with running I/O returns a busy error. Drop the input tap and give
        // the session back right away (notifyOthersOnDeactivation): a lingering session keeps a Bluetooth car in
        // call mode and other apps' music stays stopped.
        avAudioEngine.stop()
        avAudioEngine.inputNode.removeTap(onBus: 0)
        stopRecording()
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
            if !self.isTornDown && !self.avAudioEngine.isRunning {
                self.startEngine(reason: "configuration change")
            }
        }
        pendingEngineRestart = work
        DispatchQueue.main.asyncAfter(deadline: .now() + AudioEngine.configChangeSettleSeconds, execute: work)
    }

    private static let configChangeSettleSeconds: TimeInterval = 0.4

    private func handleAudioSessionInterruption(_ notification: Notification) {
        guard !isTornDown else { return }
        guard let userInfo = notification.userInfo,
              let typeValue = userInfo[AVAudioSessionInterruptionTypeKey] as? UInt,
              let type = AVAudioSession.InterruptionType(rawValue: typeValue) else { return }

        switch type {
        case .began:
            orcaAudioLogLine("interruption \(orcaInterruptionDescription(notification)) \(orcaAudioRouteSummary())")
            // The system has already deactivated the session; our own setActive(false) on top of it is one more
            // call-to-media switch before the matching resume switches back.
            sessionActive = false
            interruptionIntent.began(wasRecording: isRecording)
            _ = toggleRecording(false, preservingInterruptionIntent: true)
            onAudioInterruptionCallback?("began")
        case .ended:
            let rawOptions = userInfo[AVAudioSessionInterruptionOptionKey] as? UInt ?? 0
            let shouldResume = AVAudioSession.InterruptionOptions(rawValue: rawOptions).contains(.shouldResume)
            orcaAudioLogLine("interruption \(orcaInterruptionDescription(notification)) \(orcaAudioRouteSummary())")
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
        self.configureAudioSession()
        self.activateAudioSession()
        self.waitForBluetoothRouteToSettle()
        do {
            try self.setup()
        } catch {
            orcaAudioLogLine("could not rebuild the audio engine: \(error)")
            tearDown()
            onAudioInterruptionCallback?("blocked")
            return
        }
        self.start()
    }

    private func updateInputVolume() {
        let volume = calculateRMSLevel(from: inputBuffer)
        onInputVolumeCallback?(volume)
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
