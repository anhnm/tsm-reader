/* SPDX-License-Identifier: LicenseRef-Kiikoread-Personal-Study-1.0
 * Đọc Flash theo giao thức READ_FLASH (512 byte/gói, xác nhận từng gói + đối chiếu MD5) và xác thực MD5 trên chip.
 * Based on kiikoread metalio-flash-reader.js.
 */
import { require } from './metalio-flash-core.js';
import SparkMD5 from './vendor/metalio/spark-md5-3.0.2.js';

const failed = new WeakSet();
const word = (value) => {
  const data = new Uint8Array(4);
  new DataView(data.buffer).setUint32(0, value, true);
  return data;
};
const hex = (data) => Array.from(data, (b) => b.toString(16).padStart(2, '0')).join('');

export function flashDataMD5(data) {
  return SparkMD5.ArrayBuffer.hash(
    data.buffer.slice(data.byteOffset, data.byteOffset + data.byteLength)
  );
}

export async function verifyS31Flash(loader, address, data) {
  require(loader.chip?.IMAGE_CHIP_ID === 32 && loader.IS_STUB, 'Cần S31 RAM stub đã chạy.');
  require(!failed.has(loader), 'Phiên đọc trước đã bị gián đoạn, vui lòng kết nối lại.');
  require(
    data instanceof Uint8Array &&
      data.length > 0 &&
      Number.isSafeInteger(address) &&
      address >= 0 &&
      address + data.length <= 0x1000000,
    'Phạm vi kiểm tra Flash không hợp lệ.'
  );
  const actual = await loader.flashMd5sum(address, data.length);
  require(
    typeof actual === 'string' &&
      /^[0-9a-f]{32}$/i.test(actual) &&
      actual.toLowerCase() === flashDataMD5(data),
    'Kiểm tra MD5 trên thiết bị không khớp, không thể xác nhận ghi thành công.'
  );
  return actual.toLowerCase();
}

export async function readS31Flash(
  loader,
  address,
  size,
  onProgress = () => {},
  idleMs = 45000
) {
  require(loader.chip?.IMAGE_CHIP_ID === 32 && loader.IS_STUB, 'Cần S31 RAM stub đã chạy.');
  require(!failed.has(loader), 'Phiên đọc đã bị gián đoạn, hãy đóng hộp thoại và kết nối lại.');
  require(
    Number.isSafeInteger(address) &&
      Number.isSafeInteger(size) &&
      address >= 0 &&
      size > 0 &&
      address + size <= 0x1000000,
    'Phạm vi đọc vượt quá dung lượng Flash 16 MB.'
  );
  const data = new Uint8Array(size);
  const hash = new SparkMD5.ArrayBuffer();
  const packetSize = 512;
  const windowSize = 1;
  const request = new Uint8Array(16);
  const view = new DataView(request.buffer);
  [address, size, packetSize, windowSize].forEach((value, index) =>
    view.setUint32(index * 4, value, true)
  );
  // Chỉ báo hết giờ khi dữ liệu ngừng về: máy tính chậm đọc 16 MB mất cả tiếng vẫn phải xong.
  let timer;
  let fail;
  const arm = () => {
    clearTimeout(timer);
    timer = setTimeout(() => {
      stopped = true;
      fail(Error(`Hết thời gian chờ đọc Flash: ${Math.round(idleMs / 1000)} giây không nhận được dữ liệu.`));
    }, idleMs);
  };
  let received = 0;
  let phase = 'chờ xác nhận lệnh đọc';
  let stopped = false;
  const running = () => require(!stopped, 'Thao tác đọc đã bị hủy.');

  async function packet() {
    for (let empty = 0; empty < 8; empty++) {
      running();
      const next = await loader.transport.read(5000);
      running();
      if (next instanceof Uint8Array && next.length === 0) continue;
      return next;
    }
    throw Error('Nhận quá nhiều gói dữ liệu rỗng.');
  }

  try {
    await Promise.race([
      (async () => {
        require(
          (await loader.checkCommand(
            'read flash',
            loader.ESP_READ_FLASH,
            request,
            undefined,
            undefined,
            5000
          )) === 0,
          'ESP32-S31 từ chối lệnh đọc Flash.'
        );
        running();
        while (received < size) {
          phase = 'chờ gói dữ liệu';
          const bytes = await packet();
          require(
            bytes instanceof Uint8Array && bytes.length === Math.min(packetSize, size - received),
            'Độ dài gói dữ liệu Flash bất thường, vui lòng kết nối lại.'
          );
          data.set(bytes, received);
          hash.append(bytes.slice().buffer);
          received += bytes.length;
          arm();
          phase = 'gửi xác nhận nhận gói';
          running();
          await loader.transport.write(word(received));
          running();
          onProgress(received, size);
        }
        phase = 'chờ gói kết thúc MD5';
        const digest = await packet();
        require(digest instanceof Uint8Array && digest.length === 16, 'Thiếu gói MD5 kết thúc đọc Flash.');
        require(hash.end() === hex(digest), 'MD5 dữ liệu đọc về không khớp, đã dừng an toàn.');
      })(),
      new Promise((_, reject) => {
        fail = reject;
        arm();
      }),
    ]);
    return data;
  } catch (error) {
    stopped = true;
    failed.add(loader);
    const buffered =
      typeof loader.transport.inWaiting === 'function'
        ? loader.transport.inWaiting()
        : 'không rõ';
    throw Error(
      `Gián đoạn đọc Flash: ${received}/${size} byte, bước "${phase}", đệm còn ${buffered} byte. ${error.message}`,
      { cause: error }
    );
  } finally {
    clearTimeout(timer);
    hash.destroy();
  }
}
