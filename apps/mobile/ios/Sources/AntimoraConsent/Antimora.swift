import Foundation

/// One consent purpose, as set up in ANTIMORA > Consent.
public struct Purpose {
    public let key: String
    public let name: String
    public let description: String
    public let isEssential: Bool
    public let text: String
    public let version: Int
}

/// ANTIMORA consent for iOS. No third-party libraries.
///
///     Antimora.configure(apiBase: "https://api.example.com", websiteKey: "<website key>")
///     Antimora.load { result in /* show your own screen, or Antimora.acceptAll { _ in } */ }
///     if Antimora.isGranted("analytics") { startAnalytics() }
///
/// Register the app in ANTIMORA > Websites > Mobile apps first (it is added as app://<your bundle id>).
/// Completion handlers run on the main thread.
public enum Antimora {
    public static let version = "ios-1.0.0"

    private static var base = ""
    private static var key = ""
    private static var purposes: [Purpose] = []
    private static let defaults = UserDefaults.standard
    private static let session = URLSession(configuration: .ephemeral)

    public static func configure(apiBase: String, websiteKey: String) {
        base = apiBase.hasSuffix("/") ? String(apiBase.dropLast()) : apiBase
        key = websiteKey
    }

    /// Your own anonymous ID for this install. Created once; sent with each choice so it can be withdrawn later.
    public static var subjectId: String {
        if let id = defaults.string(forKey: "antimora.subject"), id.count >= 16 { return id }
        let chars = Array("ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789")
        var generator = SystemRandomNumberGenerator()
        let id = String((0..<32).map { _ in chars.randomElement(using: &generator)! })
        defaults.set(id, forKey: "antimora.subject")
        return id
    }

    /// The purposes to ask about. Also keeps the list for `isGranted`.
    public static func load(_ done: @escaping (Result<[Purpose], Error>) -> Void) {
        request("GET", "/public/v1/w/\(key)/config", nil) { result in
            switch result {
            case .failure(let e): done(.failure(e))
            case .success(let (_, data)):
                guard let json = try? JSONSerialization.jsonObject(with: data) as? [String: Any],
                      let arr = json["purposes"] as? [[String: Any]] else {
                    return done(.failure(AntimoraError.badResponse))
                }
                let list = arr.compactMap { p -> Purpose? in
                    guard let k = p["key"] as? String, let n = p["name"] as? String else { return nil }
                    return Purpose(key: k, name: n, description: p["description"] as? String ?? "",
                                   isEssential: p["isEssential"] as? Bool ?? false,
                                   text: p["text"] as? String ?? "", version: p["version"] as? Int ?? 1)
                }
                purposes = list
                done(.success(list))
            }
        }
    }

    /// True when the person agreed to this purpose. Essential purposes are always true. False until they choose.
    public static func isGranted(_ purpose: String) -> Bool {
        if purposes.contains(where: { $0.key == purpose && $0.isEssential }) { return true }
        return (defaults.string(forKey: "antimora.granted") ?? "").split(separator: ",").contains(Substring(purpose))
    }

    /// True once the person has made a choice, so you know whether to show your consent screen.
    public static var hasChoice: Bool { defaults.bool(forKey: "antimora.chosen") }

    public static func acceptAll(_ done: @escaping (Result<Void, Error>) -> Void) {
        decide(Dictionary(uniqueKeysWithValues: purposes.map { ($0.key, true) }), done)
    }

    public static func rejectAll(_ done: @escaping (Result<Void, Error>) -> Void) {
        decide(Dictionary(uniqueKeysWithValues: purposes.map { ($0.key, false) }), done)
    }

    /// Withdraw everything (for a "withdraw consent" button in your settings).
    public static func withdrawAll(_ done: @escaping (Result<Void, Error>) -> Void) {
        decide(Dictionary(uniqueKeysWithValues: purposes.map { ($0.key, false) }), done, withdraw: true)
    }

    /// Save the person's choices: purpose key -> true (agreed) or false (declined).
    /// Stored on the device first, then sent to ANTIMORA. If the network fails the choice still applies on the
    /// device and the result is a failure so you can retry.
    public static func decide(_ choices: [String: Bool], _ done: @escaping (Result<Void, Error>) -> Void, withdraw: Bool = false) {
        let optional = choices.filter { c in !purposes.contains(where: { $0.key == c.key && $0.isEssential }) }
        let granted = optional.filter { $0.value }.map { $0.key }.sorted()
        defaults.set(granted.joined(separator: ","), forKey: "antimora.granted")
        defaults.set(true, forKey: "antimora.chosen")
        if optional.isEmpty { return DispatchQueue.main.async { done(.success(())) } }
        let decisions: [[String: String]] = optional.map {
            ["purpose": $0.key, "action": $0.value ? "grant" : (withdraw ? "withdraw" : "deny")]
        }
        let body: [String: Any] = ["subjectRef": subjectId, "decisions": decisions, "method": "banner", "sdkVersion": version]
        guard let data = try? JSONSerialization.data(withJSONObject: body) else { return done(.failure(AntimoraError.badResponse)) }
        request("POST", "/public/v1/w/\(key)/consents", data) { result in
            switch result {
            case .failure(let e): done(.failure(e))
            case .success(let (code, _)): done(code == 201 ? .success(()) : .failure(AntimoraError.server(code)))
            }
        }
    }

    // MARK: internals

    private static func request(_ method: String, _ path: String, _ body: Data?,
                                _ done: @escaping (Result<(Int, Data), Error>) -> Void) {
        guard let url = URL(string: base + path) else { return done(.failure(AntimoraError.notConfigured)) }
        var req = URLRequest(url: url, timeoutInterval: 8)
        req.httpMethod = method
        req.setValue("application/json", forHTTPHeaderField: "Accept")
        // Apps have no website address: the registered bundle id stands in for it.
        req.setValue("app://\(Bundle.main.bundleIdentifier ?? "unknown.app")", forHTTPHeaderField: "Origin")
        if let body = body {
            req.httpBody = body
            req.setValue("application/json", forHTTPHeaderField: "Content-Type")
        }
        session.dataTask(with: req) { data, response, error in
            DispatchQueue.main.async {
                if let error = error { return done(.failure(error)) }
                let code = (response as? HTTPURLResponse)?.statusCode ?? 0
                done(.success((code, data ?? Data())))
            }
        }.resume()
    }
}

public enum AntimoraError: Error {
    case notConfigured
    case badResponse
    case server(Int)
}
