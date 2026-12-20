import Darwin
import Dispatch
import Foundation

struct Sonuc: Encodable {
  let durum: String
  var kod: String? = nil
  var cikisKodu: Int32? = nil
  var cikti: String? = nil
  var kesildi: Bool? = nil

  static func red(_ kod: String) -> Sonuc { Sonuc(durum: "red", kod: kod) }
}

private struct KurulumDurumu: Encodable {
  let kurulu: Bool
  let iptal: Bool
  var parmakIzi: String? = nil
  var makineId: String? = nil
}

private func jsonYaz<T: Encodable>(_ deger: T) throws {
  let kodlayici = JSONEncoder()
  kodlayici.outputFormatting = .withoutEscapingSlashes
  var veri = try kodlayici.encode(deger)
  // Denetim karakterleri JSON'da altı bayta kadar genişler, host tamponu 4 MiB.
  if veri.count >= 4 * 1024 * 1024, var sonuc = deger as? Sonuc, let cikti = sonuc.cikti {
    sonuc.cikti = String(decoding: cikti.utf8.prefix(650_000), as: UTF8.self)
    sonuc.kesildi = true
    veri = try kodlayici.encode(sonuc)
  }
  veri.append(0x0A)
  try FileHandle.standardOutput.write(contentsOf: veri)
}

private func istekOku() -> Istek? {
  let bitis = DispatchTime.now().uptimeNanoseconds + 5_000_000_000
  let fd = STDIN_FILENO
  let bayraklar = fcntl(fd, F_GETFL)
  guard bayraklar >= 0, fcntl(fd, F_SETFL, bayraklar | O_NONBLOCK) == 0 else { return nil }
  defer { _ = fcntl(fd, F_SETFL, bayraklar) }
  var tampon = [UInt8](repeating: 0, count: 8192)
  var veri = Data()
  while true {
    let simdi = DispatchTime.now().uptimeNanoseconds
    guard simdi < bitis else { return nil }
    let kalanMs = Int32((bitis - simdi + 999_999) / 1_000_000)
    var olay = pollfd(fd: fd, events: Int16(POLLIN), revents: 0)
    let hazir = poll(&olay, 1, kalanMs)
    if hazir < 0 && errno == EINTR { continue }
    guard hazir > 0, DispatchTime.now().uptimeNanoseconds < bitis else { return nil }

    let okunan = read(fd, &tampon, min(tampon.count, 64 * 1024 - veri.count + 1))
    if okunan == 0 { return try? JSONDecoder().decode(Istek.self, from: veri) }
    if okunan < 0 && (errno == EINTR || errno == EAGAIN) { continue }
    guard okunan > 0, veri.count + okunan <= 64 * 1024 else { return nil }
    veri.append(contentsOf: tampon.prefix(okunan))
  }
}

private func calismaDizinineGir(_ yol: String) -> Bool {
  let bayraklar = O_RDONLY | O_DIRECTORY | O_NOFOLLOW | O_CLOEXEC
  var fd = open("/", bayraklar)
  guard fd >= 0 else { return false }
  defer { close(fd) }
  for bilesen in yol.unicodeScalars.split(separator: "/") {
    let sonraki = openat(fd, String(bilesen), bayraklar)
    guard sonraki >= 0 else { return false }
    close(fd)
    fd = sonraki
  }
  return fchdir(fd) == 0
}

private func erisimReddi(_ yollar: Yollar) throws -> String? {
  if try dosyaBilgisi(yollar.iptal) != nil { return "iptal" }
  return yollar.kuruluAnahtar() == nil ? "anahtar_yok" : nil
}

private enum OnayKarari {
  case red(String)
  case baslatildi(Surec)
}

private func onayla(_ istek: Istek, _ yollar: Yollar) throws -> OnayKarari {
  if try dosyaBilgisi(yollar.iptal) != nil { return .red("iptal") }
  guard let anahtar = yollar.kuruluAnahtar() else { return .red("anahtar_yok") }
  guard istek.metinlerGecerli else { return .red("yasak_karakter") }
  guard istek.cwd.utf8.first == 0x2F else { return .red("cwd") }
  guard let makineId = yollar.makineKimligi(), istek.imzaGecerli(anahtar: anahtar, makineId: makineId) else {
    return .red("imza")
  }
  let simdi = simdiMs()
  guard istek.bitisMs > simdi, istek.bitisMs <= simdi + 120_000 else { return .red("suresi_doldu") }
  guard (1...900).contains(istek.sureSn) else { return .red("sure") }
  guard try yollar.nonceTuket(istek.nonce, simdi: simdi) else { return .red("tekrar") }
  guard calismaDizinineGir(istek.cwd) else { return .red("cwd") }
  return .baslatildi(try Surec.baslat(istek.komut))
}

private func calistir(_ yollar: Yollar) -> Sonuc {
  let baslangic = DispatchTime.now().uptimeNanoseconds
  var istek: Istek?
  let sonuc: Sonuc
  do {
    // Host girdisi beklenirken iptal ve kurulum kilidini tutma.
    guard let ilkDenetim = try yollar.kilitle({ try erisimReddi(yollar) }) else { return .red("anahtar_yok") }
    if let kod = ilkDenetim { return .red(kod) }
    guard let girdi = istekOku() else { return .red("girdi") }
    istek = girdi
    switch try yollar.kilitle({ try onayla(girdi, yollar) }) ?? .red("anahtar_yok") {
    case let .baslatildi(surec):
      sonuc = try surec.bekle(sureSn: girdi.sureSn)
    case let .red(kod):
      sonuc = .red(kod)
    }
  } catch IslemHatasi.durumBozuk {
    sonuc = .red("durum_bozuk")
  } catch {
    sonuc = Sonuc(durum: "hata", kod: "yardimci_hatasi")
  }
  if let istek {
    let sureMs = (DispatchTime.now().uptimeNanoseconds - baslangic) / 1_000_000
    yollar.gunlugeYaz(istek, sonuc: sonuc, sureMs: sureMs)
  }
  return sonuc
}

private func durum(_ yollar: Yollar) throws -> KurulumDurumu {
  try yollar.kilitle {
    let iptal = try dosyaBilgisi(yollar.iptal) != nil
    let anahtar = yollar.kuruluAnahtar()
    let makineId = yollar.makineKimligi()
    return KurulumDurumu(kurulu: !iptal && anahtar != nil && makineId != nil, iptal: iptal,
                         parmakIzi: anahtar.map(parmakIzi), makineId: makineId)
  } ?? KurulumDurumu(kurulu: false, iptal: false)
}

private func iptalEt(_ yollar: Yollar) throws {
  try yollar.bakimKilitle {
    try dosyaSil(yollar.anahtar)
    try atomikYaz(Data(), yollar.iptal, kip: 0o600)
  }
}

private func kurulumOnayi(_ iz: String, ikiliOzeti: String) throws {
  let soru = "Parmak izi: \(iz)\nYardımcı ikili SHA-256: \(ikiliOzeti)\nTelefondaki parmak iziyle aynı mı? (evet yazın)"
  #if OZ_TEST
  try FileHandle.standardOutput.write(contentsOf: Data((soru + "\n").utf8))
  let cevap = readLine()
  #else
  let tty = try FileHandle(forUpdating: URL(fileURLWithPath: "/dev/tty"))
  defer { try? tty.close() }
  try tty.write(contentsOf: Data((soru + " ").utf8))
  var satir = Data()
  while satir.count <= 4, let bayt = try tty.read(upToCount: 1)?.first, bayt != 0x0A {
    satir.append(bayt)
  }
  let cevap = String(data: satir, encoding: .utf8)
  #endif
  guard cevap == "evet" else { throw IslemHatasi.onay }
}

private func visudoDogrula(_ yol: String) throws {
  let surec = Process()
  surec.executableURL = URL(fileURLWithPath: "/usr/sbin/visudo")
  surec.arguments = ["-cf", yol, "-s"]
  surec.environment = [:]
  surec.standardInput = FileHandle.nullDevice
  surec.standardOutput = FileHandle.nullDevice
  try surec.run()
  surec.waitUntilExit()
  guard surec.terminationStatus == 0 else { throw IslemHatasi.sudoers }
}

private func sudoKullanicisi() throws -> String {
  let ortam = ProcessInfo.processInfo.environment
  guard let kullanici = ortam["SUDO_USER"], kullanici != "ALL",
    kullanici.range(of: #"\A[A-Za-z_][A-Za-z0-9_.-]{0,254}\z"#, options: .regularExpression) != nil,
    let uidMetni = ortam["SUDO_UID"], let uid = uid_t(uidMetni), uid != 0,
    let kayit = getpwnam(kullanici), kayit.pointee.pw_uid == uid else {
    throw IslemHatasi.sudoKullanicisi
  }
  return kullanici
}

private func gercekYol(_ yol: UnsafePointer<CChar>) throws -> String {
  guard let sonuc = realpath(yol, nil) else { throw IslemHatasi.sistem }
  defer { free(sonuc) }
  guard let metin = String(validatingUTF8: sonuc) else { throw IslemHatasi.sistem }
  return metin
}

private func calisanIkiliyiOku() throws -> (yol: String, veri: Data, bilgi: stat) {
  var boyut: UInt32 = 0
  _ = _NSGetExecutablePath(nil, &boyut)
  var tampon = [CChar](repeating: 0, count: Int(boyut))
  guard _NSGetExecutablePath(&tampon, &boyut) == 0 else { throw IslemHatasi.sistem }
  let yol = try tampon.withUnsafeBufferPointer { try gercekYol($0.baseAddress!) }
  let fd = try duzenliDosyaAc(yol)
  defer { close(fd) }
  var bilgi = stat()
  guard fstat(fd, &bilgi) == 0, let veri = try FileHandle(fileDescriptor: fd).readToEnd(), !veri.isEmpty else {
    throw IslemHatasi.sistem
  }
  return (yol, veri, bilgi)
}

private func kur(_ yollar: Yollar, pubDosyasi: String) throws {
  let kullanici = try sudoKullanicisi()
  let calisan = try calisanIkiliyiOku()
  guard let metin = try tekSatirOku(pubDosyasi, enCok: 43), let anahtar = acikAnahtar(metin) else {
    throw IslemHatasi.pubDosyasi
  }
  try kurulumOnayi(parmakIzi(anahtar), ikiliOzeti: sha256Hex(calisan.veri))
  try yollar.bakimKilitle {
    let ikiliDizini = (yollar.ikili as NSString).deletingLastPathComponent
    try dizinOlustur(ikiliDizini, kip: 0o755, yasakKip: 0o022)
    try dizinOlustur((yollar.sudoers as NSString).deletingLastPathComponent, kip: 0o755, yasakKip: 0o022)
    let hedef = try ikiliDizini.withCString(gercekYol) + "/meanval-kok"
    let kuruluIkili = calisan.yol.utf8.elementsEqual(hedef.utf8)
    if kuruluIkili {
      guard let guncel = try dosyaBilgisi(hedef), guncel.st_dev == calisan.bilgi.st_dev,
        guncel.st_ino == calisan.bilgi.st_ino, guncel.st_uid == getuid(), guncel.st_mode & 0o7777 == 0o755 else {
        throw IslemHatasi.sistem
      }
      #if !OZ_TEST
      guard guncel.st_gid == 0 else { throw IslemHatasi.sistem }
      #endif
    }
    try yollar.onayDurumunuHazirla()
    if !kuruluIkili {
      try atomikYaz(calisan.veri, yollar.ikili, kip: 0o755)
    }
    let izinler = ["calistir", "durum", "iptal"].map { "\(yollar.ikili) \($0)" }.joined(separator: ", ")
    let kural = "\(kullanici) ALL=(root) NOPASSWD: \(izinler)\n"
    try atomikYaz(Data(kural.utf8), yollar.sudoers, kip: 0o440, dogrula: visudoDogrula)
    try atomikYaz(Data(metin.utf8), yollar.anahtar, kip: 0o600)
    try dosyaSil(yollar.iptal)
  }
}

private func kaldir(_ yollar: Yollar) throws {
  try yollar.bakimKilitle {
    try dosyaSil(yollar.sudoers)
    for yol in [yollar.anahtar, yollar.makine, yollar.iptal, yollar.nonce, yollar.gunluk, yollar.eskiGunluk] {
      try dosyaSil(yol)
    }
    try dosyaSil(yollar.ikili)
  }
}

private func kokIste() {
  #if !OZ_TEST
  guard getuid() == 0 else { cik("Bu komut root olarak çalıştırılmalı.") }
  #endif
}

private func cik(_ mesaj: String) -> Never {
  FileHandle.standardError.write(Data((mesaj + "\n").utf8))
  exit(1)
}

private func kullanim() -> Never {
  cik("Kullanım: meanval-kok calistir | durum | iptal | kur <pub-dosyası> | kaldir")
}

let argumanlar = Array(CommandLine.arguments.dropFirst())
umask(0o077)
do {
  let yollar = try Yollar()
  switch argumanlar.first {
  case "calistir" where argumanlar.count == 1: try jsonYaz(calistir(yollar))
  case "durum" where argumanlar.count == 1: try jsonYaz(durum(yollar))
  case "iptal" where argumanlar.count == 1: try iptalEt(yollar)
  case "kur" where argumanlar.count == 2:
    kokIste()
    try kur(yollar, pubDosyasi: argumanlar[1])
  case "kaldir" where argumanlar.count == 1:
    kokIste()
    try kaldir(yollar)
  default: kullanim()
  }
} catch IslemHatasi.pubDosyasi {
  cik("Açık anahtar dosyası 43 karakter base64url olmalı.")
} catch IslemHatasi.onay {
  cik("Kurulum onaylanmadı.")
} catch IslemHatasi.sudoKullanicisi {
  cik("SUDO_USER ve SUDO_UID, root olmayan aynı kullanıcıya ait olmalı.")
} catch IslemHatasi.sudoers {
  cik("Sudoers kuralı doğrulanamadı.")
} catch {
  cik("meanval-kok: işlem başarısız.")
}
