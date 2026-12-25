/* SPDX-License-Identifier: LicenseRef-Kiikoread-Personal-Study-1.0
 * Kiểm tra toàn vẹn gói firmware (SHA-256, chip ID, esp_app_desc) trước khi nạp, cho Metalio (ESP32-S31) và PICO (ESP32-S3).
 * Based on kiikoread flasher-integrity.js (Apache-2.0).
 */
const METALIO_PROFILE = {
  label: 'Metalio E-Ink 4 Plus (ESP32-S31)',
  board: 'metalio47',
  layout: 'metalio-s31-dual-5m-v1',
  family: 'ESP32-S31',
  chip: 32,
  project: 'Kiikoread_Metalio_S31',
  offsets: [0x2000, 0x8000, 0x10000, 0xd000],
  logicalNames: ['bootloader.bin', 'partitions.bin', 'firmware.bin', 'ota_data_initial.bin'],
  maxSizes: [0x6000, 0x1000, 0x500000, 0x2000],
};
export const PICO_PROFILE = {
  label: 'PICO (Read Pico RDP-G01-W, ESP32-S3)',
  board: 'pico',
  layout: 'pico-dual-4m-v1',
  family: 'ESP32-S3',
  chip: 9,
  project: 'Read_Pico',
  offsets: [0x0, 0x8000, 0x10000, 0xd10000],
  logicalNames: ['bootloader.bin', 'partitions.bin', 'firmware.bin', 'ota_data_initial.bin'],
  maxSizes: [0x6000, 0x1000, 0x400000, 0x2000],
};

export async function sha256Hex(bytes) {
  const hash = await crypto.subtle.digest('SHA-256', bytes);
  return Array.from(new Uint8Array(hash), (v) => v.toString(16).padStart(2, '0')).join('');
}

export function validateManifest(manifest, profile = METALIO_PROFILE) {
  if (
    !manifest ||
    !/^\d+\.\d+\.\d+(?:-rc\d+)?$/.test(manifest.version || '') ||
    manifest.board !== profile.board ||
    manifest.project !== profile.project ||
    manifest.pico_ota?.layout !== profile.layout ||
    manifest.builds?.length !== 1 ||
    manifest.builds[0].chipFamily !== profile.family ||
    manifest.builds[0].parts?.length !== 4
  ) {
    throw Error(`Tệp manifest firmware không khớp với ${profile.label}.`);
  }
  const seen = new Set();
  for (const part of manifest.builds[0].parts) {
    const idx = profile.offsets.indexOf(part.offset);
    if (idx < 0 || seen.has(idx)) {
      throw Error(`Địa chỉ phân vùng trong manifest không hợp lệ cho ${profile.family}.`);
    }
    seen.add(idx);
  }
  return profile;
}

function readAppVersion(bytes, profile) {
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  if (
    bytes.length < 288 ||
    bytes[0] !== 0xe9 ||
    view.getUint16(12, true) !== profile.chip ||
    view.getUint32(32, true) !== 0xabcd5432
  ) {
    throw Error(`Tệp firmware tải về không đúng định dạng ảnh ${profile.family}.`);
  }
  const field = (offset) => {
    const raw = bytes.slice(offset, offset + 32);
    if (!raw.includes(0)) throw Error('Thông tin nhận diện bên trong firmware bị hỏng.');
    return new TextDecoder().decode(raw).split('\0')[0];
  };
  if (field(80) !== profile.project) {
    throw Error(`Tên dự án bên trong firmware không khớp ${profile.project}.`);
  }
  return field(48);
}

export async function prepareFirmwareBundle(manifest, manifestURL, onFileProgress = () => {}, profile = METALIO_PROFILE) {
  validateManifest(manifest, profile);
  const snapshot = JSON.parse(JSON.stringify(manifest));
  const manifestOrigin = new URL(manifestURL, window.location.href);
  const verified = [];

  const requests = snapshot.builds[0].parts.map((part) => {
    const idx = profile.offsets.indexOf(part.offset);
    const logicalName = profile.logicalNames[idx];
    const maxSize = profile.maxSizes[idx];
    if (
      !/^[a-f0-9]{64}$/.test(part.sha256 || '') ||
      !Number.isSafeInteger(part.size) ||
      part.size <= 0 ||
      part.size > maxSize
    ) {
      throw Error(`Gói ${part.path} thiếu thông tin kích thước hoặc SHA-256 hợp lệ.`);
    }
    const url = new URL(part.path, manifestOrigin);
    if (url.origin !== manifestOrigin.origin || !['https:', 'http:'].includes(url.protocol)) {
      throw Error('Nguồn tải tệp firmware không cùng miền với trang web.');
    }
    url.searchParams.set('sha256', part.sha256.slice(0, 12));
    return { part, logicalName, url: url.href };
  });

  let completed = 0;
  for (const { part, logicalName, url } of requests) {
    onFileProgress(completed, requests.length, part.path);
    const response = await fetch(url, { cache: 'no-store' });
    if (!response.ok) {
      throw Error(`Tải tệp ${part.path} thất bại (HTTP ${response.status}), chưa ghi vào máy.`);
    }
    const data = new Uint8Array(await response.arrayBuffer());
    if (data.length !== part.size) {
      throw Error(`Kích thước tệp ${part.path} không khớp (${data.length}/${part.size} byte).`);
    }
    const digest = await sha256Hex(data);
    if (digest !== part.sha256) {
      throw Error(`Mã kiểm tra SHA-256 của ${part.path} không khớp, đã dừng an toàn.`);
    }
    if (logicalName === 'firmware.bin') {
      const embeddedVer = readAppVersion(data, profile);
      if (embeddedVer !== manifest.version) {
        throw Error(
          `Phiên bản trong tệp firmware (${embeddedVer}) không khớp manifest (${manifest.version}).`
        );
      }
    }
    if (logicalName === 'bootloader.bin') {
      if (data[0] !== 0xe9 || new DataView(data.buffer).getUint16(12, true) !== profile.chip) {
        throw Error(`Tệp bootloader không khớp chip ${profile.family}.`);
      }
    }
    verified.push({
      name: logicalName,
      path: part.path,
      offset: part.offset,
      data,
      sha256: part.sha256,
    });
    completed++;
    onFileProgress(completed, requests.length, part.path);
  }

  return { parts: verified, manifest: snapshot };
}
