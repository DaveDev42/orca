import Foundation
import GameController

/// Whether a hardware keyboard is connected, as GameController sees it: sent to one shell view when
/// it enters a window and again on every connect and disconnect, so the page can put its terminal
/// in hardware-keyboard mode before the first key is pressed. GCKeyboard needs iOS 14; the pod's
/// floor is 16.4.
final class MobileWebShellHardwareKeyboard {
  private let onChange: (Bool) -> Void
  private var observers: [NSObjectProtocol] = []

  init(onChange: @escaping (Bool) -> Void) {
    self.onChange = onChange
    let center = NotificationCenter.default
    observers.append(
      center.addObserver(forName: .GCKeyboardDidConnect, object: nil, queue: .main) {
        [weak self] _ in
        self?.onChange(true)
      })
    // The coalesced keyboard can outlive the notification for a moment, so the event itself says
    // the keyboard left; a second keyboard still attached reconnects through its own notification.
    observers.append(
      center.addObserver(forName: .GCKeyboardDidDisconnect, object: nil, queue: .main) {
        [weak self] _ in
        self?.onChange(false)
      })
  }

  deinit {
    for observer in observers {
      NotificationCenter.default.removeObserver(observer)
    }
  }

  /// The state now, for a view that has just entered a window.
  func report() {
    onChange(GCKeyboard.coalesced != nil)
  }
}
