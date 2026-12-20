// Röle giriş noktası: ortam → ayar, dinle, SIGTERM/SIGINT ile düzenli kapanış.
import { ayarOku, AyarHatasi } from './ayar.js';
import { roleKur } from './sunucu.js';

async function basla(): Promise<void> {
  let ayar;
  try {
    ayar = ayarOku(process.env);
  } catch (h) {
    process.stderr.write(`${h instanceof AyarHatasi ? h.message : 'Röle ayarı okunamadı'}\n`);
    process.exit(2);
  }
  const role = roleKur({ ayar });
  const { port } = await role.dinle();
  process.stderr.write(`Meanval Cep rölesi ${ayar.adres}:${port} üzerinde dinliyor.\n`);
  let kapaniyor = false;
  const kapat = (sinyal: string) => {
    if (kapaniyor) return;
    kapaniyor = true;
    process.stderr.write(`${sinyal}: kapanıyor.\n`);
    const zorla = setTimeout(() => process.exit(1), 10_000);
    zorla.unref();
    role
      .kapat()
      .then(() => process.exit(0))
      .catch(() => process.exit(1));
  };
  process.on('SIGTERM', () => kapat('SIGTERM'));
  process.on('SIGINT', () => kapat('SIGINT'));
}

basla().catch(() => {
  process.stderr.write('Röle başlatılamadı.\n');
  process.exit(1);
});
