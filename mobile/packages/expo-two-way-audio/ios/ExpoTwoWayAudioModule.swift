import ExpoModulesCore
import AVFoundation

let ON_MIC_DATA_EVENT_NAME = "onMicrophoneData"
let ON_INPUT_VOLUME_LEVEL_EVENT_NAME = "onInputVolumeLevelData"
let ON_RECORDING_CHANGE_EVENT_NAME = "onRecordingChange"
let ON_AUDIO_INTERRUPTION_EVENT_NAME = "onAudioInterruption"

public class ExpoTwoWayAudioModule: Module {
    private var audioEngine: AudioEngine?
    // OnDeviceSpeechController on iOS 26 and later; nil before, where every speech function answers unsupported.
    private var speech: AnyObject?
    // Async functions may run concurrently; two overlapping initialize calls would build two engines, and the one
    // overwritten here would keep its voice I/O (and a car's call mode) up with nothing left to tear it down.
    private let initializeLock = NSLock()
    public func definition() -> ModuleDefinition {
        Name("ExpoTwoWayAudio")

        OnCreate { [weak self] in
            guard let self else { return }
            // From app start on, so route, interruption and volume changes between dictations are in the trace.
            OrcaAudioTrace.shared.startObserving()
            let permissionsManager = self.appContext?.permissions
            EXPermissionsMethodsDelegate.register(
                [
                    MicrophonePermissionRequester()
                ],
                withPermissionsManager: permissionsManager
            )
            if #available(iOS 26.0, *) {
                self.speech = OnDeviceSpeechController { [weak self] name, body in
                    self?.sendEvent(name, body)
                }
            }

        }

        OnDestroy {
            self.audioEngine?.tearDown()
            self.audioEngine = nil
            guard #available(iOS 26.0, *) else { return }
            self.onDeviceSpeech()?.cancel()
        }

        AsyncFunction("initialize") { () -> Bool in
            self.initializeLock.lock()
            defer { self.initializeLock.unlock() }
            do {
                if self.audioEngine != nil {
                    orcaAudioLogLine("initialize reused the existing engine")
                    return true
                }
                self.audioEngine = try AudioEngine()
                self.setupMicrophoneCallback()
                self.setupInputAudioLevelCallback()
                self.setupAudioInterruptionCallback()
                return true
            } catch {
                orcaAudioLogLine("initialize failed: \(error)")
                return false
            }
        }

        Function("isRecording") { () -> Bool in
            guard let audioEngine = self.audioEngine else {
                print("AudioEngine not initialized")
                return false
            }
            return audioEngine.isRecording
        }

        Function("toggleRecording") { (val: Bool) -> Bool in
            guard let audioEngine = self.audioEngine else {
                print("AudioEngine not initialized")
                return false
            }
            let isRecording = audioEngine.toggleRecording(val)
            self.sendEvent(
                ON_RECORDING_CHANGE_EVENT_NAME,
                [
                    "data": isRecording
                ])
            return isRecording
        }

        Function("getMicrophoneModeIOS") { () -> String in
            if #available(iOS 15.0, *) {
                let mode = AVCaptureDevice.preferredMicrophoneMode.rawValue
                var micMode = ""

                switch mode {
                case 1:
                    micMode = MicrophoneMode.wideSpectrum.rawValue
                case 2:
                    micMode = MicrophoneMode.voiceIsolation.rawValue
                default:
                    micMode = MicrophoneMode.standard.rawValue
                }
                return micMode
            }
            print("Please update your ios")

            return ""
        }

        Function("setMicrophoneModeIOS") {
            if #available(iOS 15, *) {
                if AVCaptureDevice.preferredMicrophoneMode != .voiceIsolation {
                    AVCaptureDevice.showSystemUserInterface(.microphoneModes)
                }
            } else {
                print("This code only runs on iOS 14 and lower")
            }
        }

        // JavaScript's side of the audio story (who opened, began, ended or released the session and why), so a
        // stuck session in the device log names its caller. Best effort; carries no data beyond the message.
        Function("audioLog") { (message: String) in
            orcaAudioLogLine("js: \(message)")
        }

        // The in-memory trace ring (see OrcaAudioTrace): lines with a step above `afterStep`, oldest first. JavaScript
        // ships them to the paired desktop; only state and route text, never audio or transcripts.
        Function("getAudioTrace") { (afterStep: Int, limit: Int) -> [String: Any] in
            OrcaAudioTrace.shared.snapshot(after: afterStep, limit: limit)
        }

        // One line with the whole session state (category, mode, options, route, rates, volume), so a shipped batch
        // starts from a known state even when nothing changed since the last one.
        Function("markAudioState") { (label: String) in
            orcaAudioLogLine("state \(label) \(orcaAudioSessionSummary())")
        }

        // The dictation audio switches of the phone's Voice settings (OrcaAudioTunables); a change applies from the
        // next recording.
        Function("getAudioTunables") { () -> [String: Bool] in
            OrcaAudioTunables.load(from: .standard).dictionary
        }

        Function("setAudioTunable") { (name: String, value: Bool) -> Bool in
            let saved = OrcaAudioTunables.save(name, value, to: .standard)
            orcaAudioLogLine("tunable \(name)=\(value ? "on" : "off") saved=\(saved)")
            return saved
        }

        // Preferred (what the user picked) and active (what the current input runs) system microphone mode.
        Function("getMicrophoneModes") { () -> [String: String] in
            guard #available(iOS 15.0, *) else { return [:] }
            return [
                "preferred": orcaMicrophoneModeName(AVCaptureDevice.preferredMicrophoneMode),
                "active": orcaMicrophoneModeName(AVCaptureDevice.activeMicrophoneMode),
            ]
        }

        // Apps cannot set the mode; this opens the system picker (remembered per app).
        Function("showMicrophoneModePicker") {
            guard #available(iOS 15.0, *) else { return }
            DispatchQueue.main.async {
                AVCaptureDevice.showSystemUserInterface(.microphoneModes)
            }
        }

        Function("tearDown") {
            self.audioEngine?.tearDown()
            self.audioEngine = nil
        }

        Function("restart") {
            _ = self.audioEngine?.toggleRecording(true)
            self.sendEvent(
                ON_RECORDING_CHANGE_EVENT_NAME,
                [
                    "data": audioEngine?.isRecording
                ])

        }

        Function("bypassVoiceProcessing") { (bypass: Bool) in
            self.audioEngine?.bypassVoiceProcessing(bypass)
        }

        AsyncFunction("getMicrophonePermissionsAsync") { (promise: Promise) in
            EXPermissionsMethodsDelegate.getPermissionWithPermissionsManager(
                self.appContext?.permissions,
                withRequester: MicrophonePermissionRequester.self,
                resolve: promise.legacyResolver,
                reject: promise.legacyRejecter
            )
        }

        AsyncFunction("requestMicrophonePermissionsAsync") { (promise: Promise) in
            EXPermissionsMethodsDelegate.askForPermission(
                withPermissionsManager: self.appContext?.permissions,
                withRequester: MicrophonePermissionRequester.self,
                resolve: promise.legacyResolver,
                reject: promise.legacyRejecter
            )
        }

        AsyncFunction("speechAvailability") { (locale: String) async -> [String: Any] in
            guard #available(iOS 26.0, *) else {
                return ["status": "unsupported", "locale": NSNull()]
            }
            return await OnDeviceSpeechController.availability(locale: locale)
        }

        AsyncFunction("speechDownload") { (locale: String) async -> Bool in
            guard #available(iOS 26.0, *), let speech = self.onDeviceSpeech() else {
                return false
            }
            return await speech.download(locale: locale)
        }

        // options (from shells that know speechPrewarm): hints, the vocabulary to bias toward, and prewarm, whether a
        // prewarmed recognizer may serve this start.
        AsyncFunction("speechStart") { (locale: String, sampleRate: Double, options: [String: Any]?) async -> [String: Any] in
            guard #available(iOS 26.0, *), let speech = self.onDeviceSpeech() else {
                return ["started": false, "reason": "unsupported"]
            }
            return await speech.start(
                locale: locale,
                sampleRate: sampleRate,
                hints: Self.hints(in: options),
                usePrewarm: (options?["prewarm"] as? Bool) ?? true)
        }

        AsyncFunction("speechPrewarm") { (locale: String, options: [String: Any]?) async -> [String: Any] in
            guard #available(iOS 26.0, *), let speech = self.onDeviceSpeech() else {
                return ["state": "unsupported", "ms": 0, "hints": 0]
            }
            // The shell feeds 16 kHz mono (NATIVE_AUDIO_DEVICE_SAMPLE_RATE), so a start at that rate adopts this.
            return await speech.prewarm(locale: locale, sampleRate: 16_000, hints: Self.hints(in: options))
        }

        Function("speechRelease") {
            guard #available(iOS 26.0, *) else { return }
            self.onDeviceSpeech()?.release()
        }

        Function("speechFeed") { (pcm: Data) in
            guard #available(iOS 26.0, *) else { return }
            self.onDeviceSpeech()?.feed(pcm)
        }

        AsyncFunction("speechFinish") { () async throws -> String in
            guard #available(iOS 26.0, *), let speech = self.onDeviceSpeech() else {
                throw Exception(name: "OnDeviceSpeechException", description: "On-device speech needs iOS 26")
            }
            return try await speech.finish()
        }

        Function("speechCancel") {
            guard #available(iOS 26.0, *) else { return }
            self.onDeviceSpeech()?.cancel()
        }

        Events([
            ON_MIC_DATA_EVENT_NAME,
            ON_INPUT_VOLUME_LEVEL_EVENT_NAME,
            ON_RECORDING_CHANGE_EVENT_NAME,
            ON_AUDIO_INTERRUPTION_EVENT_NAME,
            ON_SPEECH_TEXT_EVENT_NAME,
            ON_SPEECH_ERROR_EVENT_NAME,
            ON_SPEECH_DOWNLOAD_PROGRESS_EVENT_NAME,
        ])
    }

    private static func hints(in options: [String: Any]?) -> [String] {
        ((options?["hints"] as? [Any]) ?? []).compactMap { $0 as? String }.filter { !$0.isEmpty }
    }

    @available(iOS 26.0, *)
    private func onDeviceSpeech() -> OnDeviceSpeechController? {
        speech as? OnDeviceSpeechController
    }

    private func setupMicrophoneCallback() {
        audioEngine?.onMicDataCallback = { [weak self] data in
            self?.sendEvent(
                ON_MIC_DATA_EVENT_NAME,
                [
                    "data": data
                ])
        }
    }

    private func setupInputAudioLevelCallback() {
        audioEngine?.onInputVolumeCallback = { [weak self] level in
            self?.sendEvent(
                ON_INPUT_VOLUME_LEVEL_EVENT_NAME,
                [
                    "data": level
                ])
        }
    }

    private func setupAudioInterruptionCallback() {
        audioEngine?.onAudioInterruptionCallback = { [weak self] data in
            self?.sendEvent(
                ON_AUDIO_INTERRUPTION_EVENT_NAME,
                [
                    "data": data
                ])
            self?.sendEvent(
                ON_RECORDING_CHANGE_EVENT_NAME,
                [
                    "data": self?.audioEngine?.isRecording
                ])
        }
    }

    enum MicrophoneMode: String, Enumerable {
        case standard
        case voiceIsolation
        case wideSpectrum
    }
}
