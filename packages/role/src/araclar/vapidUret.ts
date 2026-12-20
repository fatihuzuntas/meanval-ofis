// VAPID anahtar çifti üretir ve ortam değişkeni satırlarını yazdırır (gizli değer yalnız stdout'a).
import { vapidAnahtarUret } from '@ofis/mobil-protokol';

const anahtarlar = await vapidAnahtarUret();
process.stdout.write(`ROLE_VAPID_ACIK=${anahtarlar.acik}\nROLE_VAPID_GIZLI=${anahtarlar.gizliD}\n`);
process.stdout.write('ROLE_VAPID_KONU=mailto:<iletisim-adresi>\n');
