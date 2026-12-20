import CryptoKit
import Foundation

struct Istek: Decodable {
  let istekId: String
  let nonce: String
  let bitisMs: Int64
  let sureSn: Int
  let cwd: String
  let komut: String
  let imza: String

  var metinlerGecerli: Bool {
    kimlikGecerli(istekId) && kimlikGecerli(nonce)
      && metinGecerli(cwd, enCok: 1024) && metinGecerli(komut, enCok: 4000)
  }

  var komutOzeti: String { sha256Hex(Data(komut.utf8)) }

  func imzaGecerli(anahtar: Curve25519.Signing.PublicKey, makineId: String) -> Bool {
    guard let hamImza = b64urlCoz(imza, bayt: 64) else { return false }
    let metin = [
      "meanval-kok/v1/onay", makineId, istekId, nonce, String(bitisMs), String(sureSn),
      sha256Hex(Data(cwd.utf8)), komutOzeti,
    ].joined(separator: "\n")
    return anahtar.isValidSignature(hamImza, for: Data(metin.utf8))
  }
}

func b64urlKodla(_ veri: Data) -> String {
  veri.base64EncodedString().replacingOccurrences(of: "+", with: "-")
    .replacingOccurrences(of: "/", with: "_").replacingOccurrences(of: "=", with: "")
}

func b64urlBayti(_ bayt: UInt8) -> Bool {
  switch bayt {
  case 48...57, 65...90, 97...122, 45, 95: return true
  default: return false
  }
}

func b64urlCoz(_ metin: String, bayt: Int) -> Data? {
  guard metin.utf8.count == (bayt * 8 + 5) / 6, metin.utf8.allSatisfy(b64urlBayti) else { return nil }
  let taban = metin.replacingOccurrences(of: "-", with: "+").replacingOccurrences(of: "_", with: "/")
  let dolgu = String(repeating: "=", count: (4 - taban.utf8.count % 4) % 4)
  guard let veri = Data(base64Encoded: taban + dolgu), b64urlKodla(veri) == metin else { return nil }
  return veri
}

func acikAnahtar(_ metin: String) -> Curve25519.Signing.PublicKey? {
  guard let veri = b64urlCoz(metin, bayt: 32) else { return nil }
  return try? Curve25519.Signing.PublicKey(rawRepresentation: veri)
}

func parmakIzi(_ anahtar: Curve25519.Signing.PublicKey) -> String {
  let ozet = Array(SHA256.hash(data: anahtar.rawRepresentation).prefix(16))
  return stride(from: 0, to: ozet.count, by: 2).map {
    String(format: "%02x%02x", ozet[$0], ozet[$0 + 1])
  }.joined(separator: " ")
}

func kimlikGecerli(_ metin: String) -> Bool {
  (1...64).contains(metin.utf8.count) && metin.utf8.allSatisfy(b64urlBayti)
}

func sha256Hex(_ veri: Data) -> String {
  SHA256.hash(data: veri).map { String(format: "%02x", $0) }.joined()
}

private func metinGecerli(_ metin: String, enCok: Int) -> Bool {
  let skalarlar = metin.unicodeScalars
  return (1...enCok).contains(skalarlar.count) && !skalarlar.contains(where: yasakSkalar)
    && metin.utf8.elementsEqual(metin.precomposedStringWithCanonicalMapping.utf8)
}

private func yasakSkalar(_ skalar: Unicode.Scalar) -> Bool {
  switch skalar.value {
  case 0x115F, 0x1160, 0x3164, 0xFFA0, 0x180E, 0xFE00...0xFE0F, 0xE0100...0xE01EF, 0xFFF9...0xFFFB:
    return true
  default: break
  }
  switch skalar.properties.generalCategory {
  case .control, .format, .lineSeparator, .paragraphSeparator, .surrogate, .privateUse: return true
  case .spaceSeparator: return skalar.value != 0x20
  default: return false
  }
}
