// swift-tools-version:5.9
// ofis-mac: host'un execFile ile çağırdığı küçük EventKit yardımcısı (v4 §27.3, s10-imza.md).
// Derleme: `swift build -c release` (çıktı .build/release/ofis-mac). Info.plist ikiliye gömülür;
// TCC takvim/anımsatıcı izni yalnız MeanvalOfis.app açıkken (sorumlu süreç app) istenir.
import PackageDescription

// Foundation'sız: manifest yalnız PackageDescription'a bağlı kalsın.
let plist = "/" + #filePath.split(separator: "/").dropLast().joined(separator: "/") + "/Info.plist"

let package = Package(
  name: "ofis-mac",
  platforms: [.macOS(.v14)],
  targets: [
    .executableTarget(
      name: "ofis-mac",
      path: "Sources/ofis-mac",
      linkerSettings: [
        .unsafeFlags(["-Xlinker", "-sectcreate", "-Xlinker", "__TEXT", "-Xlinker", "__info_plist", "-Xlinker", plist]),
      ]
    ),
  ]
)
