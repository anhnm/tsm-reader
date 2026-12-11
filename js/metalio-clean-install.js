/* SPDX-License-Identifier: LicenseRef-Kiikoread-Personal-Study-1.0
 * Cài mới sạch: tìm hệ số VCOM của màn hình trong NVS cũ, dựng lại vùng NVS chỉ chứa VCOM,
 * và xoá các vùng còn dữ liệu của firmware trước (khe OTA thứ hai, bộ nhớ trong, coredump).
 */
import { require } from './metalio-flash-core.js';

const PAGE = 4096;
const NVS_SIZE = 0x4000;
const ENTRY = 32;
const ENTRIES = 126;
const PAGE_ACTIVE = 0xfffffffe;
const PAGE_FULL = 0xfffffffc;
const TYPE_U8 = 0x01;
const TYPE_U16 = 0x02;
const VCOM_NS = 'metalio_hw';
const VCOM_KEY = 'vcom_mv';
const VCOM_MIN = 900;
const VCOM_MAX = 4000;

/* Các vùng phải trống sau khi cài mới (bảng phân vùng TSM Reader 16 MB). */
export const CLEAN_REGIONS = [
  { name: 'ota_1', address: 0x510000, size: 0x500000, label: 'khe ứng dụng thứ hai' },
  { name: 'storage', address: 0xa10000, size: 0x5e0000, label: 'bộ nhớ trong' },
  { name: 'coredump', address: 0xff0000, size: 0x10000, label: 'nhật ký lỗi' },
];

const CRC_TABLE = (() => {
  const table = new Uint32Array(256);
  for (let n = 0; n < 256; n++) {
    let c = n;
    for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    table[n] = c >>> 0;
  }
  return table;
})();

/* Giống esp_rom_crc32_le(0xffffffff, …) mà NVS dùng. */
function nvsCrc(bytes) {
  let c = 0;
  for (const b of bytes) c = CRC_TABLE[(c ^ b) & 0xff] ^ (c >>> 8);
  return (c ^ 0xffffffff) >>> 0;
}

function entryCrc(entry) {
  const buf = new Uint8Array(ENTRY - 4);
  buf.set(entry.subarray(0, 4), 0);
  buf.set(entry.subarray(8, ENTRY), 4);
  return nvsCrc(buf);
}

function keyOf(entry) {
  const raw = entry.subarray(8, 24);
  const end = raw.indexOf(0);
  return new TextDecoder().decode(raw.subarray(0, end < 0 ? 16 : end));
}

function writtenEntries(page) {
  const out = [];
  for (let i = 0; i < ENTRIES; i++) {
    const state = (page[ENTRY + (i >> 2)] >> ((i & 3) * 2)) & 3;
    if (state !== 2) continue;
    const entry = page.subarray(2 * ENTRY + i * ENTRY, 3 * ENTRY + i * ENTRY);
    const view = new DataView(entry.buffer, entry.byteOffset, ENTRY);
    if (view.getUint32(4, true) !== entryCrc(entry)) continue;
    out.push(entry);
    i += Math.max(1, entry[2]) - 1;
  }
  return out;
}

/* Trả về VCOM (mV) nếu NVS cũ có metalio_hw/vcom_mv hợp lệ, ngược lại null. */
export function findVcom(nvs) {
  if (!(nvs instanceof Uint8Array) || nvs.length < PAGE) return null;
  const entries = [];
  for (let at = 0; at + PAGE <= nvs.length; at += PAGE) {
    const page = nvs.subarray(at, at + PAGE);
    const state = new DataView(page.buffer, page.byteOffset, 4).getUint32(0, true);
    if (state !== PAGE_ACTIVE && state !== PAGE_FULL) continue;
    entries.push(...writtenEntries(page));
  }
  const ns = entries.find((e) => e[0] === 0 && e[1] === TYPE_U8 && keyOf(e) === VCOM_NS);
  if (!ns) return null;
  const index = ns[24];
  const value = entries.find((e) => e[0] === index && e[1] === TYPE_U16 && keyOf(e) === VCOM_KEY);
  if (!value) return null;
  const mv = value[24] | (value[25] << 8);
  return mv >= VCOM_MIN && mv <= VCOM_MAX ? mv : null;
}

function makeEntry(ns, type, key, data) {
  const entry = new Uint8Array(ENTRY).fill(0xff);
  entry.set([ns, type, 1, 0xff], 0);
  entry.fill(0, 8, 24);
  entry.set(new TextEncoder().encode(key).subarray(0, 15), 8);
  entry.set(data, 24);
  new DataView(entry.buffer).setUint32(4, entryCrc(entry), true);
  return entry;
}

/* Vùng NVS mới: trống hoàn toàn, hoặc một trang chỉ chứa metalio_hw/vcom_mv. */
export function buildCleanNvs(vcomMv) {
  const image = new Uint8Array(NVS_SIZE).fill(0xff);
  if (vcomMv == null) return image;
  require(Number.isInteger(vcomMv) && vcomMv >= VCOM_MIN && vcomMv <= VCOM_MAX, 'Giá trị VCOM không hợp lệ.');
  const view = new DataView(image.buffer);
  view.setUint32(0, PAGE_ACTIVE, true);
  view.setUint32(4, 0, true);
  image[8] = 0xfe;
  view.setUint32(28, nvsCrc(image.subarray(4, 28)), true);
  image[ENTRY] = 0xfa;
  image.set(makeEntry(0, TYPE_U8, VCOM_NS, [1]), 2 * ENTRY);
  image.set(makeEntry(1, TYPE_U16, VCOM_KEY, [vcomMv & 0xff, vcomMv >> 8]), 3 * ENTRY);
  return image;
}

/* Xoá một vùng bằng lệnh ERASE_REGION của RAM stub; nếu stub không nhận thì ghi 0xFF. */
export async function eraseS31Region(loader, region) {
  require(
    loader.IS_STUB &&
      CLEAN_REGIONS.some((r) => r.address === region.address && r.size === region.size),
    'Vùng cần xoá không hợp lệ.'
  );
  try {
    const packet = loader._appendArray(
      loader._intToByteArray(region.address),
      loader._intToByteArray(region.size)
    );
    await loader.checkCommand(
      'erase region',
      loader.ESP_ERASE_REGION,
      packet,
      0,
      0,
      loader.timeoutPerMb(loader.ERASE_REGION_TIMEOUT_PER_MB, region.size)
    );
  } catch (error) {
    await loader.writeFlash({
      fileArray: [{ address: region.address, data: new Uint8Array(region.size).fill(0xff) }],
      flashSize: 'keep',
      flashMode: 'keep',
      flashFreq: 'keep',
      eraseAll: false,
      compress: true,
    });
    return 'write';
  }
  return 'erase';
}
