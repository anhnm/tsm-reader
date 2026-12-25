/* SPDX-License-Identifier: LicenseRef-Kiikoread-Personal-Study-1.0
 * Bảng phân vùng và bốn tệp cài của PICO (Read Pico RDP-G01-W, ESP32-S3); chỉ đọc và so dữ liệu, không chạm phần cứng.
 * Based on kiikoread flash/pico-flash-core.js (Apache-2.0).
 */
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
