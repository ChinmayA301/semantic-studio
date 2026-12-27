import AppKit
import Foundation

final class Launcher: NSObject, NSApplicationDelegate {
    private var window: NSWindow!
    private var status: NSTextField!
    private var processes: [Process] = []

    func applicationDidFinishLaunching(_ notification: Notification) {
        let menu = NSMenu()
        let app = NSMenuItem()
        let actions = NSMenu()
        actions.addItem(withTitle: "Quit Semantic Studio", action: #selector(NSApplication.terminate(_:)), keyEquivalent: "q")
        app.submenu = actions
        menu.addItem(app)
        NSApp.mainMenu = menu
        NSApp.setActivationPolicy(.regular)

        window = NSWindow(contentRect: NSRect(x: 0, y: 0, width: 470, height: 196),
            styleMask: [.titled, .closable, .miniaturizable], backing: .buffered, defer: false)
        window.title = "Semantic Studio"
        window.isReleasedWhenClosed = false
        let title = NSTextField(labelWithString: "Semantic Studio")
        title.font = .systemFont(ofSize: 28, weight: .semibold)
        let description = NSTextField(wrappingLabelWithString: "Open your private workspace.")
        status = NSTextField(wrappingLabelWithString: "Starting the local workspace…")
        status.textColor = .secondaryLabelColor
        let workspace = NSButton(title: "Open workspace", target: self, action: #selector(openWorkspace))
        let buttons = NSStackView(views: [workspace])
        buttons.spacing = 10
        let stack = NSStackView(views: [title, description, buttons, status])
        stack.orientation = .vertical
        stack.alignment = .leading
        stack.spacing = 13
        stack.translatesAutoresizingMaskIntoConstraints = false
        window.contentView?.addSubview(stack)
        if let content = window.contentView {
            NSLayoutConstraint.activate([
                stack.leadingAnchor.constraint(equalTo: content.leadingAnchor, constant: 24),
                stack.trailingAnchor.constraint(equalTo: content.trailingAnchor, constant: -24),
                stack.topAnchor.constraint(equalTo: content.topAnchor, constant: 23),
            ])
        }
        window.center()
        window.makeKeyAndOrderFront(nil)
        NSApp.activate(ignoringOtherApps: true)
        openWorkspace()
    }

    @objc private func openWorkspace() { launch([]) }

    private func launch(_ arguments: [String]) {
        guard let resources = Bundle.main.resourceURL else { return }
        let node = resources.appendingPathComponent("node")
        let script = resources.appendingPathComponent("runtime/scripts/standalone.mjs")
        let process = Process()
        process.executableURL = node
        process.arguments = [script.path] + arguments
        let output = Pipe()
        process.standardOutput = output
        process.standardError = output
        output.fileHandleForReading.readabilityHandler = { [weak self] handle in
            let data = handle.availableData
            guard !data.isEmpty else { handle.readabilityHandler = nil; return }
            if String(decoding: data, as: UTF8.self).contains("workspace ready") {
                DispatchQueue.main.async { self?.status.stringValue = "Workspace ready in your browser." }
            }
        }
        process.terminationHandler = { [weak self] child in
            DispatchQueue.main.async {
                self?.processes.removeAll { $0 === child }
                self?.status.stringValue = child.terminationStatus == 0
                    ? "Workspace opened in your browser."
                    : "Studio could not open. Check for another local service on ports 4182 or 4191."
            }
        }
        do {
            try process.run()
            processes.append(process)
        } catch {
            status.stringValue = "Unable to launch the bundled Studio runtime."
        }
    }

    func applicationShouldTerminateAfterLastWindowClosed(_ sender: NSApplication) -> Bool { true }

    func applicationWillTerminate(_ notification: Notification) {
        for process in processes where process.isRunning { process.terminate() }
    }
}

let app = NSApplication.shared
let launcher = Launcher()
app.delegate = launcher
app.run()
