// swift-tools-version:5.7
import PackageDescription

let package = Package(
    name: "AntimoraConsent",
    platforms: [.iOS(.v13), .macOS(.v10_15)],
    products: [.library(name: "AntimoraConsent", targets: ["AntimoraConsent"])],
    targets: [.target(name: "AntimoraConsent")]
)
