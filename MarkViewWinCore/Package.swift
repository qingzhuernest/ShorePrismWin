// swift-tools-version: 6.0
import PackageDescription

let package = Package(
    name: "MarkViewWinCore",
    products: [
        .library(
            name: "MarkViewWinCore",
            type: .dynamic,
            targets: ["MarkViewWinCore"]
        ),
        .executable(
            name: "MarkViewWinBench",
            targets: ["MarkViewWinBench"]
        )
    ],
    targets: [
        .target(
            name: "MarkViewWinCore",
            path: "Sources/MarkViewWinCore",
            swiftSettings: [
                .swiftLanguageMode(.v5)
            ]
        ),
        .executableTarget(
            name: "MarkViewWinBench",
            dependencies: ["MarkViewWinCore"],
            path: "Sources/MarkViewWinBench",
            swiftSettings: [
                .swiftLanguageMode(.v5)
            ]
        )
    ]
)
