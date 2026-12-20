// ofis-mac: EventKit takvim + anımsatıcı OKUMA yardımcısı (v4 §27.3). Yazma yok, ağ yok.
// Çıktı stdout'ta tek JSON nesnesi (surum 1). İzin diyaloğu yalnız `izin-iste` komutunda açılır.
//   ofis-mac durum
//   ofis-mac izin-iste takvim|animsatici
//   ofis-mac takvim [--gun N]
//   ofis-mac animsatici [--gun N]
import EventKit
import Foundation

let SURUM = 1
let ENFAZLA_GUN = 31

func yaz(_ nesne: [String: Any]) {
  var govde = nesne
  govde["surum"] = SURUM
  guard let veri = try? JSONSerialization.data(withJSONObject: govde, options: [.sortedKeys]) else {
    FileHandle.standardError.write("json üretilemedi\n".data(using: .utf8)!)
    exit(3)
  }
  FileHandle.standardOutput.write(veri)
  FileHandle.standardOutput.write("\n".data(using: .utf8)!)
}

func kullanim() -> Never {
  FileHandle.standardError.write("kullanım: ofis-mac durum | izin-iste takvim|animsatici | takvim|animsatici [--gun N]\n".data(using: .utf8)!)
  exit(2)
}

func izinDurumu(_ tur: EKEntityType) -> String {
  switch EKEventStore.authorizationStatus(for: tur) {
  case .fullAccess: return "tamam"
  case .notDetermined: return "izin_sorulmadi"
  case .writeOnly: return "izin_kisitli"
  case .denied, .restricted: return "izin_yok"
  default: return "izin_yok"
  }
}

let isoBicim: ISO8601DateFormatter = {
  let b = ISO8601DateFormatter()
  b.formatOptions = [.withInternetDateTime]
  b.timeZone = TimeZone(identifier: "UTC")
  return b
}()

let gunBicim: DateFormatter = {
  let b = DateFormatter()
  b.locale = Locale(identifier: "en_US_POSIX")
  b.calendar = Calendar(identifier: .gregorian)
  b.timeZone = TimeZone.current
  b.dateFormat = "yyyy-MM-dd"
  return b
}()

func gunSayisi(_ argv: [String]) -> Int {
  guard let i = argv.firstIndex(of: "--gun") else { return 14 }
  guard i + 1 < argv.count, let n = Int(argv[i + 1]), n >= 1, n <= ENFAZLA_GUN else { kullanim() }
  return n
}

func pencere(_ gun: Int) -> (Date, Date) {
  let takvim = Calendar.current
  let bugun = takvim.startOfDay(for: Date())
  let bas = takvim.date(byAdding: .day, value: -1, to: bugun) ?? bugun
  let son = takvim.date(byAdding: .day, value: gun + 1, to: bugun) ?? bugun
  return (bas, son)
}

/// Tüm-gün kaydında bitiş günü dışlayıcıdır (Google `end.date` ile aynı anlam).
func dislayiciBitisGunu(_ bitis: Date, _ baslangic: Date) -> String {
  let takvim = Calendar.current
  let gunBasi = takvim.startOfDay(for: bitis)
  if gunBasi == bitis && bitis > baslangic { return gunBicim.string(from: bitis) }
  return gunBicim.string(from: takvim.date(byAdding: .day, value: 1, to: gunBasi) ?? gunBasi)
}

func takvimKaydi(_ t: EKCalendar) -> [String: Any] {
  return ["id": t.calendarIdentifier, "ad": t.title, "hesap": t.source?.title ?? ""]
}

func olayKaydi(_ o: EKEvent) -> [String: Any] {
  var k: [String: Any] = [
    "takvimId": o.calendar?.calendarIdentifier ?? "",
    "id": o.eventIdentifier ?? o.calendarItemIdentifier,
    "baslik": o.title ?? "",
    "tumGun": o.isAllDay,
    "baslangic": isoBicim.string(from: o.startDate),
    "bitis": isoBicim.string(from: o.endDate),
    "iptal": o.status == .canceled,
  ]
  if let uid = o.calendarItemExternalIdentifier, !uid.isEmpty { k["icalUid"] = uid }
  if o.isAllDay {
    k["baslangicGun"] = gunBicim.string(from: o.startDate)
    k["bitisGun"] = dislayiciBitisGunu(o.endDate, o.startDate)
  }
  // Tekrarlanan/taşınan oluşum özgün zamanıyla ayrılır; tekil kayıtta özgün zaman yoktur.
  if o.hasRecurrenceRules || o.isDetached, let ozgun = o.occurrenceDate {
    if o.isAllDay { k["ozgunGun"] = gunBicim.string(from: ozgun) } else { k["ozgunBaslangic"] = isoBicim.string(from: ozgun) }
  }
  return k
}

func izinIste(_ tur: EKEntityType) -> String {
  let depo = EKEventStore()
  let bekle = DispatchSemaphore(value: 0)
  let tamam: (Bool, Error?) -> Void = { _, _ in bekle.signal() }
  if tur == .event { depo.requestFullAccessToEvents(completion: tamam) } else { depo.requestFullAccessToReminders(completion: tamam) }
  if bekle.wait(timeout: .now() + 120) == .timedOut { return "zaman_asimi" }
  return izinDurumu(tur)
}

func takvimOku(_ gun: Int) {
  let durum = izinDurumu(.event)
  guard durum == "tamam" else { yaz(["durum": durum]); return }
  let depo = EKEventStore()
  let (bas, son) = pencere(gun)
  let takvimler = depo.calendars(for: .event)
  let olaylar = depo.events(matching: depo.predicateForEvents(withStart: bas, end: son, calendars: takvimler))
  yaz(["durum": "tamam", "takvimler": takvimler.map(takvimKaydi), "olaylar": olaylar.map(olayKaydi)])
}

func animsaticiOku(_ gun: Int) {
  let durum = izinDurumu(.reminder)
  guard durum == "tamam" else { yaz(["durum": durum]); return }
  let depo = EKEventStore()
  let (_, son) = pencere(gun)
  let listeler = depo.calendars(for: .reminder)
  let bekle = DispatchSemaphore(value: 0)
  var kayitlar: [[String: Any]] = []
  let yuklem = depo.predicateForIncompleteReminders(withDueDateStarting: nil, ending: son, calendars: listeler)
  depo.fetchReminders(matching: yuklem) { bulunan in
    for a in bulunan ?? [] {
      var k: [String: Any] = [
        "listeId": a.calendar?.calendarIdentifier ?? "",
        "id": a.calendarItemIdentifier,
        "baslik": a.title ?? "",
        "tamamlandi": a.isCompleted,
      ]
      if let bilesen = a.dueDateComponents, let tarih = Calendar.current.date(from: bilesen) {
        k["vadeGun"] = gunBicim.string(from: tarih)
        if bilesen.hour != nil { k["vadeAni"] = isoBicim.string(from: tarih) }
      }
      kayitlar.append(k)
    }
    bekle.signal()
  }
  if bekle.wait(timeout: .now() + 30) == .timedOut { yaz(["durum": "hata"]); return }
  yaz(["durum": "tamam", "listeler": listeler.map(takvimKaydi), "animsaticilar": kayitlar])
}

let argv = Array(CommandLine.arguments.dropFirst())
guard let komut = argv.first else { kullanim() }
switch komut {
case "durum":
  yaz(["takvim": izinDurumu(.event), "animsatici": izinDurumu(.reminder)])
case "izin-iste":
  guard argv.count == 2 else { kullanim() }
  switch argv[1] {
  case "takvim": yaz(["tur": "takvim", "durum": izinIste(.event)])
  case "animsatici": yaz(["tur": "animsatici", "durum": izinIste(.reminder)])
  default: kullanim()
  }
case "takvim":
  takvimOku(gunSayisi(argv))
case "animsatici":
  animsaticiOku(gunSayisi(argv))
default:
  kullanim()
}
