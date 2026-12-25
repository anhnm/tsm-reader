/* SPDX-License-Identifier: LicenseRef-Kiikoread-Personal-Study-1.0
 * Bảng phân vùng, bốn tệp cài và bản sao lưu 16 MB của PICO (Read Pico RDP-G01-W, ESP32-S3); chỉ đọc và so dữ liệu,
 * không chạm phần cứng.
 * Based on kiikoread flash/pico-flash-core.js (Apache-2.0).
 */
import { appImageLength, appInfo, parsePartitions, runningApp } from './metalio-flash-core.js?v=20261209b';

export const PICO_FLASH_SIZE = 0x1000000;
const S3_CHIP_ID = 9;
const S31_CHIP_ID = 32;

// Khớp từng dòng với boards/pico/partitions.csv (tên, loại, địa chỉ, cỡ).
export const PICO_LAYOUT = Object.freeze([
  { name: 'nvs', type: 1, subtype: 2, offset: 0x9000, size: 0x5000 },
  { name: 'phy_init', type: 1, subtype: 1, offset: 0xe000, size: 0x1000 },
  { name: 'ota_0', type: 0, subtype: 16, offset: 0x10000, size: 0x400000 },
  { name: 'storage', type: 1, subtype: 0x81, offset: 0x410000, size: 0x500000 },
  { name: 'ota_1', type: 0, subtype: 17, offset: 0x910000, size: 0x400000 },
  { name: 'otadata', type: 1, subtype: 0, offset: 0xd10000, size: 0x2000 },
]);

export function parsePartitionTable(bytes) {
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const entries = [];
  for (let at = 0; at + 32 <= bytes.length; at += 32) {
    const magic = view.getUint16(at, true);
    if (magic === 0xebeb) {
      // Sau dòng kết thúc chỉ được còn ô trống.
      if (bytes.subarray(at + 32).some((v) => v !== 255)) throw Error('bảng phân vùng có dữ liệu thừa ở cuối');
      return entries;
    }
    if (magic !== 0x50aa) throw Error(`dòng ${entries.length + 1} của bảng phân vùng không hợp lệ`);
    const raw = bytes.subarray(at + 12, at + 28);
    const end = raw.indexOf(0);
    entries.push({
      name: new TextDecoder().decode(raw.subarray(0, end < 0 ? 16 : end)),
      type: bytes[at + 2],
      subtype: bytes[at + 3],
      offset: view.getUint32(at + 4, true),
      size: view.getUint32(at + 8, true),
      flags: view.getUint32(at + 28, true),
    });
  }
  throw Error('bảng phân vùng thiếu dòng kết thúc');
}

function isPicoLayout(entries) {
  return (
    entries.length === PICO_LAYOUT.length &&
    entries.every(
      (entry, i) => entry.flags === 0 && Object.keys(PICO_LAYOUT[i]).every((key) => entry[key] === PICO_LAYOUT[i][key]),
    )
  );
}

/** Bảng phân vùng trong gói cài phải đúng của PICO, nếu không thì dừng trước khi chạm vào máy. */
export function requirePicoTable(bytes) {
  if (!isPicoLayout(parsePartitionTable(bytes))) throw Error('Bảng phân vùng trong gói cài không phải của PICO.');
}

/** Máy đang dùng bảng nào: 'same' giữ được dữ liệu, 'blank' và 'foreign' phải cài mới toàn phần. */
export function classifyDeviceTable(bytes) {
  if (bytes.every((v) => v === 255)) return { kind: 'blank', detail: 'chưa có bảng phân vùng' };
  let entries;
  try {
    entries = parsePartitionTable(bytes);
  } catch (error) {
    return { kind: 'foreign', detail: error.message };
  }
  return isPicoLayout(entries)
    ? { kind: 'same', detail: 'đúng bảng của KiikoRead và TSM Reader' }
    : { kind: 'foreign', detail: entries.map((e) => `${e.name}@0x${e.offset.toString(16)}`).join(', ') };
}

/**
 * Xem một bản đọc đủ 16 MB có khôi phục được không: đúng cỡ, bootloader của ESP32-S3, có bảng phân vùng và phần mềm
 * đang chạy còn nguyên (SHA-256 gắn trong ảnh). Dùng chung cho lúc vừa sao lưu xong và lúc chọn tệp để khôi phục,
 * nên tệp nào được báo là dùng được lúc sao lưu thì khôi phục cũng nhận. Nhận cả phần mềm gốc của hãng.
 */
export async function inspectPicoBackup(data) {
  const need = (ok, message) => {
    if (!ok) throw Error(message);
  };
  const chipAt = (at) => (data[at] === 0xe9 ? data[at + 12] | (data[at + 13] << 8) : -1);
  need(
    data.length === PICO_FLASH_SIZE,
    chipAt(0) === S3_CHIP_ID && data.length <= 0x500000
      ? 'Đây là tệp cài, không phải bản sao lưu 16 MB. Tệp cài thì chép vào thẻ nhớ rồi cập nhật trên máy.'
      : `Tệp có ${data.length.toLocaleString('vi-VN')} byte, bản sao lưu phải đúng 16.777.216 byte.`,
  );
  need(
    chipAt(0) === S3_CHIP_ID,
    data[0] !== 0xe9 && chipAt(0x2000) === S31_CHIP_ID
      ? 'Đây là bản sao lưu của Metalio, không dùng cho PICO được.'
      : 'Tệp này không phải bản sao lưu của PICO.',
  );
  // Phần mềm gốc của hãng có thể đặt bảng phân vùng lùi xuống sau 0x8000.
  let parts = [];
  for (let at = 0x8000; at < 0x10000 && !parts.length; at += 0x1000) parts = parsePartitions(data.subarray(at, at + 0xc00));
  need(parts.length, 'Không thấy bảng phân vùng trong tệp.');
  need(
    parts.every((part) => part.address >= 0x9000 && part.address + part.size <= PICO_FLASH_SIZE),
    'Bảng phân vùng trong tệp vượt quá 16 MB.',
  );
  const ota = parts.find((part) => part.type === 1 && part.subtype === 0);
  const app = runningApp(parts, ota ? data.subarray(ota.address, ota.address + Math.min(ota.size, 0x2000)) : null);
  const at = (address, length) => Promise.resolve(data.subarray(address, address + length));
  const image = await appImageLength(at, app.address, app.size);
  need(image.chip === S3_CHIP_ID, 'Phần mềm trong tệp không dành cho PICO.');
  const bytes = data.subarray(app.address, app.address + image.length);
  if (image.hashAppended) {
    const sha = new Uint8Array(await crypto.subtle.digest('SHA-256', bytes.subarray(0, image.length - 32)));
    const kept = bytes.subarray(image.length - 32);
    need(sha.every((value, i) => value === kept[i]), 'Phần mềm trong tệp bị hỏng (SHA-256 không khớp).');
  }
  return { app, info: appInfo(bytes), hashChecked: image.hashAppended, layout: parts.map((part) => part.name).join(', ') };
}
