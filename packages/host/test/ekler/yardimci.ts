import { crc32 } from 'node:zlib';

export function png(boyut?: number): Buffer {
  const kucuk = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAIAAACQd1PeAAAADElEQVR4nGO4q2AKAAMQATMHyWfwAAAAAElFTkSuQmCC', 'base64');
  if (boyut === undefined) return kucuk;
  const parca = Buffer.alloc(boyut - kucuk.length);
  parca.writeUInt32BE(parca.length - 12, 0);
  parca.write('tEXtNot\0', 4);
  parca.fill('a', 12, parca.length - 4);
  parca.writeUInt32BE(crc32(parca.subarray(4, -4)), parca.length - 4);
  return Buffer.concat([kucuk.subarray(0, -12), parca, kucuk.subarray(-12)]);
}
