import CryptoKit
import Darwin
import Foundation
import Security

enum IslemHatasi: Error {
  case sistem, pubDosyasi, onay, sudoKullanicisi, sudoers, durumBozuk
}

struct Yollar {
  let durum: String
  let ikili: String
  let sudoers: String

  init() throws {
    #if OZ_TEST
    guard let test = ProcessInfo.processInfo.environment["MEANVAL_KOK_TEST_DIZIN"], test.hasPrefix("/") else {
      throw IslemHatasi.sistem
    }
    durum = test + "/durum"
    ikili = test + "/PrivilegedHelperTools/meanval-kok"
    sudoers = test + "/sudoers.d/meanval-kok"
    #else
    durum = "/var/db/meanval-kok"
    ikili = "/Library/PrivilegedHelperTools/meanval-kok"
    sudoers = "/etc/sudoers.d/meanval-kok"
    #endif
  }

  var anahtar: String { durum + "/anahtar.pub" }
  var makine: String { durum + "/makine" }
  var iptal: String { durum + "/iptal" }
  var nonce: String { durum + "/nonce" }
  var gunluk: String { durum + "/gunluk" }
  var eskiGunluk: String { gunluk + ".1" }

  func bakimKilitle<T>(_ islem: () throws -> T) throws -> T {
    try dizinOlustur(durum, kip: 0o700, yasakKip: 0o077)
    guard let sonuc = try kilitle(islem) else { throw IslemHatasi.sistem }
    return sonuc
  }

  // Kaldırma da aynı kilidi kullanır ve dosyayı yerinde bırakır.
  func kilitle<T>(_ islem: () throws -> T) throws -> T? {
    let dizinFd = open(durum, O_RDONLY | O_DIRECTORY | O_NOFOLLOW | O_CLOEXEC)
    if dizinFd == -1 && errno == ENOENT { return nil }
    guard dizinFd >= 0 else { throw IslemHatasi.sistem }
    defer { close(dizinFd) }
    var bilgi = stat()
    guard fstat(dizinFd, &bilgi) == 0, bilgi.st_mode & 0o077 == 0, sahibiGecerli(bilgi) else {
      throw IslemHatasi.sistem
    }
    let fd = openat(dizinFd, "kilit", O_RDWR | O_CREAT | O_NOFOLLOW | O_CLOEXEC | O_NONBLOCK, 0o600)
    guard fd >= 0 else { throw IslemHatasi.sistem }
    defer { close(fd) }
    guard try duzenliDosyaBilgisi(fd, kokDosyasi: true).st_mode & 0o077 == 0 else { throw IslemHatasi.sistem }
    try ozelKilitle(fd)
    return try islem()
  }

  func kuruluAnahtar() -> Curve25519.Signing.PublicKey? {
    guard let metin = try? tekSatirOku(anahtar, enCok: 43, kokDosyasi: true) else { return nil }
    return acikAnahtar(metin)
  }

  func makineKimligi() -> String? {
    guard let metin = try? tekSatirOku(makine, enCok: 64, kokDosyasi: true),
      metin.utf8.count >= 16, kimlikGecerli(metin) else { return nil }
    return metin
  }

  func onayDurumunuHazirla() throws {
    let yeniDefter = try dosyaBilgisi(nonce) == nil
    if !yeniDefter, try dosyaBilgisi(makine) != nil {
      guard makineKimligi() != nil else { throw IslemHatasi.sistem }
    } else {
      // Yeni defterle eski makine kimliğine verilmiş onaylar kullanılamaz.
      var baytlar = [UInt8](repeating: 0, count: 32)
      guard SecRandomCopyBytes(kSecRandomDefault, baytlar.count, &baytlar) == errSecSuccess else {
        throw IslemHatasi.sistem
      }
      try atomikYaz(Data(b64urlKodla(Data(baytlar)).utf8), makine, kip: 0o600)
    }
    if yeniDefter {
      try atomikYaz(Data("{}".utf8), nonce, kip: 0o600)
    } else {
      _ = try nonceDefteriOku()
    }
  }

  private func nonceDefteriOku() throws -> [String: Int64] {
    do {
      let fd = try duzenliDosyaAc(nonce, kokDosyasi: true)
      defer { close(fd) }
      let veri = try FileHandle(fileDescriptor: fd).readToEnd() ?? Data()
      let defter = try JSONDecoder().decode([String: Int64].self, from: veri)
      guard defter.allSatisfy({ kimlikGecerli($0.key) && $0.value > 0 }) else { throw IslemHatasi.durumBozuk }
      return defter
    } catch {
      throw IslemHatasi.durumBozuk
    }
  }

  func nonceTuket(_ deger: String, simdi: Int64) throws -> Bool {
    var defter = try nonceDefteriOku().filter { $0.value > simdi - 86_400_000 }
    guard defter[deger] == nil else { return false }
    defter[deger] = simdi
    try atomikYaz(JSONEncoder().encode(defter), nonce, kip: 0o600)
    return true
  }

  func gunlugeYaz(_ istek: Istek, sonuc: Sonuc, sureMs: UInt64) {
    struct Kayit: Encodable {
      let zaman: Int64
      let istekId: String
      let komutSha256: String
      let sonuc: String
      let sureMs: UInt64
      let cikisKodu: Int32?
    }
    guard kimlikGecerli(istek.istekId) else { return }
    let kayit = Kayit(zaman: simdiMs(), istekId: istek.istekId, komutSha256: String(istek.komutOzeti.prefix(12)),
                      sonuc: sonuc.kod ?? sonuc.durum, sureMs: sureMs, cikisKodu: sonuc.cikisKodu)
    do {
      var satir = try JSONEncoder().encode(kayit)
      satir.append(0x0A)
      _ = try kilitle {
        guard try dosyaBilgisi(makine) != nil else { return }
        let bayraklar = O_WRONLY | O_APPEND | O_CREAT | O_NOFOLLOW | O_CLOEXEC | O_NONBLOCK
        let fd = open(gunluk, bayraklar, 0o600)
        guard fd >= 0 else { throw IslemHatasi.sistem }
        defer { close(fd) }
        let bilgi = try duzenliDosyaBilgisi(fd, kokDosyasi: true)
        if bilgi.st_size > 1024 * 1024 - satir.count {
          guard rename(gunluk, eskiGunluk) == 0 else { throw IslemHatasi.sistem }
          try atomikYaz(satir, gunluk, kip: 0o600)
        } else {
          try FileHandle(fileDescriptor: fd).write(contentsOf: satir)
        }
      }
    } catch {
      FileHandle.standardError.write(Data("meanval-kok: günlüğe yazılamadı.\n".utf8))
    }
  }
}

func simdiMs() -> Int64 {
  Int64(Date().timeIntervalSince1970 * 1000)
}

private func ozelKilitle(_ fd: Int32) throws {
  while flock(fd, LOCK_EX) != 0 {
    guard errno == EINTR else { throw IslemHatasi.sistem }
  }
}

func dosyaBilgisi(_ yol: String) throws -> stat? {
  var bilgi = stat()
  if lstat(yol, &bilgi) == 0 { return bilgi }
  if errno == ENOENT { return nil }
  throw IslemHatasi.sistem
}

func dosyaSil(_ yol: String) throws {
  guard unlink(yol) == 0 || errno == ENOENT else { throw IslemHatasi.sistem }
}

func dizinOlustur(_ yol: String, kip: mode_t, yasakKip: mode_t) throws {
  if mkdir(yol, 0o700) == 0 {
    guard chmod(yol, kip) == 0 else { throw IslemHatasi.sistem }
  } else if errno != EEXIST {
    throw IslemHatasi.sistem
  }
  guard let bilgi = try dosyaBilgisi(yol), bilgi.st_mode & S_IFMT == S_IFDIR,
    bilgi.st_mode & yasakKip == 0, sahibiGecerli(bilgi) else { throw IslemHatasi.sistem }
}

private func sahibiGecerli(_ bilgi: stat) -> Bool {
  #if OZ_TEST
  return bilgi.st_uid == getuid()
  #else
  return bilgi.st_uid == 0
  #endif
}

private func duzenliDosyaBilgisi(_ fd: Int32, kokDosyasi: Bool) throws -> stat {
  var bilgi = stat()
  guard fstat(fd, &bilgi) == 0, bilgi.st_mode & S_IFMT == S_IFREG,
    !kokDosyasi || (sahibiGecerli(bilgi) && bilgi.st_mode & 0o022 == 0) else { throw IslemHatasi.sistem }
  return bilgi
}

func duzenliDosyaAc(_ yol: String, kokDosyasi: Bool = false) throws -> Int32 {
  let fd = open(yol, O_RDONLY | O_NOFOLLOW | O_NONBLOCK | O_CLOEXEC)
  guard fd >= 0 else { throw IslemHatasi.sistem }
  do {
    _ = try duzenliDosyaBilgisi(fd, kokDosyasi: kokDosyasi)
    return fd
  } catch {
    close(fd)
    throw error
  }
}

func tekSatirOku(_ yol: String, enCok: Int, kokDosyasi: Bool = false) throws -> String? {
  let fd = try duzenliDosyaAc(yol, kokDosyasi: kokDosyasi)
  defer { close(fd) }
  let dosya = FileHandle(fileDescriptor: fd)
  guard var veri = try dosya.read(upToCount: enCok + 2) else { return nil }
  if veri.last == 0x0A { veri.removeLast() }
  guard veri.count <= enCok else { return nil }
  return String(data: veri, encoding: .utf8)
}

// Geçici dosya aynı dizinde kalır, doğrulamadan sonra tek rename ile görünür.
func atomikYaz(_ veri: Data, _ hedef: String, kip: mode_t, dogrula: ((String) throws -> Void)? = nil) throws {
  var sablon = Array((hedef + ".XXXXXX").utf8CString)
  let fd = mkstemp(&sablon)
  guard fd >= 0 else { throw IslemHatasi.sistem }
  let gecici = sablon.withUnsafeBufferPointer { String(cString: $0.baseAddress!) }
  defer {
    close(fd)
    unlink(gecici)
  }
  guard fcntl(fd, F_SETFD, FD_CLOEXEC) == 0 else { throw IslemHatasi.sistem }
  let dosya = FileHandle(fileDescriptor: fd)
  try dosya.write(contentsOf: veri)
  try dogrula?(gecici)
  #if !OZ_TEST
  guard fchown(fd, 0, 0) == 0 else { throw IslemHatasi.sistem }
  #endif
  guard fchmod(fd, kip) == 0, fsync(fd) == 0, rename(gecici, hedef) == 0 else {
    throw IslemHatasi.sistem
  }
  let ust = (hedef as NSString).deletingLastPathComponent
  let ustFd = open(ust, O_RDONLY | O_DIRECTORY | O_CLOEXEC)
  guard ustFd >= 0 else { throw IslemHatasi.sistem }
  defer { close(ustFd) }
  guard fsync(ustFd) == 0 else { throw IslemHatasi.sistem }
}
