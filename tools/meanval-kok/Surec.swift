import Darwin
import Dispatch
import Foundation

struct Surec {
  let pid: pid_t
  let okuma: Int32

  static func baslat(_ komut: String) throws -> Surec {
    var boru: [Int32] = [-1, -1]
    guard pipe(&boru) == 0 else { throw IslemHatasi.sistem }
    let (okuma, yazma) = (boru[0], boru[1])
    defer { close(yazma) }
    do {
      guard fcntl(okuma, F_SETFL, O_NONBLOCK) == 0 else { throw IslemHatasi.sistem }
      return Surec(pid: try kabukBaslat(komut, cikti: yazma), okuma: okuma)
    } catch {
      close(okuma)
      throw error
    }
  }

  func bekle(sureSn: Int) throws -> Sonuc {
    defer { close(okuma) }
    let bitis = DispatchTime.now().uptimeNanoseconds + UInt64(sureSn) * 1_000_000_000
    let sinir = 1024 * 1024
    var cikti = Data()
    var tampon = [UInt8](repeating: 0, count: 16 * 1024)
    var boruBitti = false
    var kesildi = false
    var kabukBitti = false
    var zamanAsimi = false
    var oldurmeAni: UInt64?
    var durum: Int32 = 0
    var sonlandi = false
    defer {
      if !sonlandi {
        kill(-pid, SIGKILL)
        while waitpid(pid, &durum, 0) == -1 && errno == EINTR {}
      }
    }

    func ciktiOku() throws -> Int {
      let okunan = read(okuma, &tampon, tampon.count)
      if okunan < 0 && (errno == EINTR || errno == EAGAIN) { return okunan }
      guard okunan >= 0 else { throw IslemHatasi.sistem }
      if okunan == 0 { boruBitti = true; return 0 }
      let alinacak = min(okunan, sinir - cikti.count)
      cikti.append(contentsOf: tampon.prefix(alinacak))
      if alinacak < okunan { kesildi = true }
      return okunan
    }

    while true {
      let simdi = DispatchTime.now().uptimeNanoseconds
      if try !kabukBitti && kabukCiktiMi() {
        kabukBitti = true
        kill(-pid, SIGTERM)
        if !gruptaBaskaSurecVar() { break }
        oldurmeAni = min(oldurmeAni ?? UInt64.max, simdi + 2_000_000_000)
      }
      if let oldurmeAni, simdi >= oldurmeAni {
        kill(-pid, SIGKILL)
        let beklemeSonu = simdi + 200_000_000
        while gruptaBaskaSurecVar() && DispatchTime.now().uptimeNanoseconds < beklemeSonu {
          _ = poll(nil, 0, 10)
        }
        break
      }
      if oldurmeAni == nil && simdi >= bitis {
        zamanAsimi = true
        kill(-pid, SIGTERM)
        oldurmeAni = simdi + 5_000_000_000
      }

      if boruBitti {
        _ = poll(nil, 0, 20)
        continue
      }
      var olay = pollfd(fd: okuma, events: Int16(POLLIN), revents: 0)
      let hazir = poll(&olay, 1, 20)
      if hazir == 0 || (hazir < 0 && errno == EINTR) { continue }
      guard hazir > 0 else { throw IslemHatasi.sistem }
      _ = try ciktiOku()
    }
    // Grup temizlenene kadar kabuğun PID'si yeniden kullanılamaz.
    var beklenen: pid_t
    repeat { beklenen = waitpid(pid, &durum, 0) } while beklenen == -1 && errno == EINTR
    guard beklenen == pid else { throw IslemHatasi.sistem }
    sonlandi = true
    var kalan = sinir
    while !boruBitti && kalan > 0 {
      let okunan = try ciktiOku()
      if okunan <= 0 { break }
      kalan -= okunan
    }
    let metin = String(decoding: cikti, as: UTF8.self)
    if zamanAsimi {
      return Sonuc(durum: "hata", kod: "zaman_asimi", cikisKodu: 124, cikti: metin, kesildi: kesildi)
    }
    let sinyal = durum & 0x7F
    let kod = sinyal == 0 ? (durum >> 8) & 0xFF : -sinyal
    return Sonuc(durum: kod == 0 ? "tamam" : "hata", cikisKodu: kod, cikti: metin, kesildi: kesildi)
  }

  private func kabukCiktiMi() throws -> Bool {
    var bilgi = siginfo_t()
    while waitid(P_PID, id_t(pid), &bilgi, WEXITED | WNOHANG | WNOWAIT) != 0 {
      guard errno == EINTR else { throw IslemHatasi.sistem }
    }
    return bilgi.si_pid == pid
  }

  private func gruptaBaskaSurecVar() -> Bool {
    var pids = [pid_t](repeating: 0, count: 8)
    let boyut = pids.count * MemoryLayout<pid_t>.stride
    let yazilan = proc_listpids(UInt32(PROC_PGRP_ONLY), UInt32(pid), &pids, Int32(boyut))
    guard yazilan > 0 else { return errno != ESRCH }
    return pids.prefix(Int(yazilan) / MemoryLayout<pid_t>.stride).contains { $0 != 0 && $0 != pid }
  }
}

private func kabukBaslat(_ komut: String, cikti: Int32) throws -> pid_t {
  var eylemler: posix_spawn_file_actions_t?
  guard posix_spawn_file_actions_init(&eylemler) == 0 else { throw IslemHatasi.sistem }
  defer { posix_spawn_file_actions_destroy(&eylemler) }
  guard posix_spawn_file_actions_addopen(&eylemler, STDIN_FILENO, "/dev/null", O_RDONLY, 0) == 0,
    posix_spawn_file_actions_adddup2(&eylemler, cikti, STDOUT_FILENO) == 0,
    posix_spawn_file_actions_adddup2(&eylemler, cikti, STDERR_FILENO) == 0 else { throw IslemHatasi.sistem }

  var ayarlar: posix_spawnattr_t?
  guard posix_spawnattr_init(&ayarlar) == 0 else { throw IslemHatasi.sistem }
  defer { posix_spawnattr_destroy(&ayarlar) }
  var sinyaller = sigset_t()
  sigfillset(&sinyaller)
  var maske = sigset_t()
  sigemptyset(&maske)
  let bayraklar = POSIX_SPAWN_SETPGROUP | POSIX_SPAWN_CLOEXEC_DEFAULT | POSIX_SPAWN_SETSIGDEF | POSIX_SPAWN_SETSIGMASK
  guard posix_spawnattr_setflags(&ayarlar, Int16(truncatingIfNeeded: bayraklar)) == 0,
    posix_spawnattr_setpgroup(&ayarlar, 0) == 0,
    posix_spawnattr_setsigdefault(&ayarlar, &sinyaller) == 0,
    posix_spawnattr_setsigmask(&ayarlar, &maske) == 0 else { throw IslemHatasi.sistem }

  var argumanlar = ["/bin/sh", "-c", komut].map { $0.withCString { strdup($0) } }
  var ortam = ["PATH=/usr/bin:/bin:/usr/sbin:/sbin", "HOME=/var/root", "LANG=en_US.UTF-8"]
    .map { $0.withCString { strdup($0) } }
  defer { (argumanlar + ortam).forEach { free($0) } }
  guard !argumanlar.contains(nil), !ortam.contains(nil) else { throw IslemHatasi.sistem }
  argumanlar.append(nil)
  ortam.append(nil)
  var pid: pid_t = 0
  guard posix_spawn(&pid, "/bin/sh", &eylemler, &ayarlar, &argumanlar, &ortam) == 0 else {
    throw IslemHatasi.sistem
  }
  return pid
}
