/* SPDX-License-Identifier: LicenseRef-Kiikoread-Personal-Study-1.0
 * Kiểm tra bảng phân vùng S31 và bản ghi khởi động OTA; không truy cập phần cứng.
 * Based on kiikoread metalio-flash-core.js.
 */
export function require(condition, message) {
  if (!condition) throw Error(message);
}

export function equal(a, b) {
  return a.length === b.length && a.every((v, i) => v === b[i]);
}

// Bố cục tương thích: chỉ cập nhật phân vùng ứng dụng hiện tại (và bootloader nếu bắt buộc), giữ nguyên NVS/phân vùng/OTA.
export function installationParts(bundle, plan, requiresBootloader) {
  if (plan.full) {
    return bundle.parts.map((p) => ({ data: p.data, address: p.offset }));
  }
  const app = bundle.parts.find((p) => p.name === 'firmware.bin');
  require(
    app && [0x10000, 0x510000].includes(plan.slot.address),
    'Phân vùng ứng dụng hoặc khe khởi động S31 không khớp.'
  );
  const parts = [{ data: app.data, address: plan.slot.address }];
  if (requiresBootloader) {
    const boot = bundle.parts.find((p) => p.name === 'bootloader.bin');
    require(
      boot && boot.offset === 0x2000 && boot.data.length > 0 && boot.data.length <= 0x6000,
      'Thiếu tệp bootloader S31 tương thích.'
    );
    parts.push({ data: boot.data, address: boot.offset });
  }
  return parts;
}

export function partitionTable(data) {
  require(data.length >= 0xc00, 'Bảng phân vùng không đầy đủ.');
  const expected = [
    ['nvs', 1, 2, 0x9000, 0x4000],
    ['otadata', 1, 0, 0xd000, 0x2000],
    ['phy_init', 1, 1, 0xf000, 0x1000],
    ['ota_0', 0, 16, 0x10000, 0x500000],
    ['ota_1', 0, 17, 0x510000, 0x500000],
    ['storage', 1, 0x81, 0xa10000, 0x5e0000],
    ['coredump', 1, 3, 0xff0000, 0x10000],
  ];
  const view = new DataView(data.buffer, data.byteOffset, data.byteLength);
  for (let i = 0; i < expected.length; i++) {
    const at = i * 32;
    const [name, kind, subtype, address, size] = expected[i];
    const actual = new TextDecoder().decode(data.slice(at + 12, at + 28)).split('\0')[0];
    require(
      view.getUint16(at, true) === 0x50aa &&
        data[at + 2] === kind &&
        data[at + 3] === subtype &&
        view.getUint32(at + 4, true) === address &&
        view.getUint32(at + 8, true) === size &&
        actual === name &&
        view.getUint32(at + 28, true) === 0,
      'Bố cục phân vùng S31 không được hỗ trợ.'
    );
  }
  require(
    view.getUint16(224, true) === 0xebeb && data.slice(256).every((v) => v === 255),
    'Phần đuôi bảng phân vùng không hợp lệ.'
  );
  return true;
}

export function otaCRC(bytes) {
  let crc = 0;
  for (const byte of bytes) {
    crc ^= byte;
    for (let bit = 0; bit < 8; bit++) {
      crc = (crc >>> 1) ^ (crc & 1 ? 0xedb88320 : 0);
    }
  }
  return (crc ^ 0xffffffff) >>> 0;
}

export function selectedSlot(data) {
  require(data.length === 8192, 'Bản ghi khởi động OTA không đầy đủ.');
  const records = [];
  let empty = 0;
  for (let sector = 0; sector < 2; sector++) {
    const record = data.slice(sector * 4096, sector * 4096 + 32);
    if (record.every((v) => v === 255)) {
      empty++;
      continue;
    }
    const v = new DataView(record.buffer);
    const sequence = v.getUint32(0, true);
    const state = v.getUint32(24, true);
    require(
      sequence > 0 && sequence < 0xffffffff && v.getUint32(28, true) === otaCRC(record.slice(0, 4)),
      'Kiểm tra CRC bản ghi khởi động OTA thất bại.'
    );
    require([0, 1, 2, 3, 4, 0xffffffff].includes(state), 'Trạng thái khởi động OTA không xác định.');
    require(
      state !== 0 && state !== 1,
      'Bản cập nhật trước chưa được xác nhận hoàn tất. Hãy khởi động máy vào giao diện chính trước rồi nạp lại.'
    );
    if (state !== 3 && state !== 4) {
      records.push({ sequence, state, sector });
    }
  }
  if (empty === 2) {
    return { address: 0x10000, size: 0x500000, index: 0, initial: true };
  }
  records.sort((a, b) => b.sequence - a.sequence || a.sector - b.sector);
  require(
    records.length && records[0].state === 2,
    'Chưa có khe khởi động OTA nào được xác nhận. Hãy khởi động máy bình thường hoặc dùng cập nhật thẻ TF.'
  );
  const index = (records[0].sequence - 1) % 2;
  return {
    ...records[0],
    index,
    address: index ? 0x510000 : 0x10000,
    size: 0x500000,
  };
}
