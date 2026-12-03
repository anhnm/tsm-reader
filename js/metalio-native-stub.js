/* SPDX-License-Identifier: LicenseRef-Kiikoread-Personal-Study-1.0
 * Nạp Espressif S31 RAM stub đồng nhất byte với esptool 5.5.0; kiểm tra SHA-256 trước khi ghi vào RAM.
 * Based on kiikoread metalio-native-stub.js.
 */
import { require } from './metalio-flash-core.js';

export const S31_STUB_SHA256 =
  'bccb338d09714d35283048936056adc2ba4d2172a694ad1f79a08ed04cc242ad';

export async function loadS31Stub(fetcher = fetch) {
  const response = await fetcher(
    new URL('./vendor/metalio/esp32s31-esptool-5.5.0.json', import.meta.url),
    { cache: 'no-store', signal: AbortSignal.timeout(10000) }
  );
  require(response.ok, 'Không tải được Espressif S31 RAM stub, chưa ghi vào Flash.');
  const bytes = new Uint8Array(await response.arrayBuffer());
  const digest = Array.from(
    new Uint8Array(await crypto.subtle.digest('SHA-256', bytes)),
    (b) => b.toString(16).padStart(2, '0')
  ).join('');
  require(digest === S31_STUB_SHA256, 'Kiểm tra SHA-256 của S31 RAM stub thất bại, chưa ghi vào Flash.');
  const json = JSON.parse(new TextDecoder().decode(bytes));
  require(
    json.text_start === 788533248 &&
      json.data_start === 788647352 &&
      json.entry === 788538252,
    'Địa chỉ nạp S31 RAM stub không khớp.'
  );
  const decode = (text) => Uint8Array.from(atob(text), (c) => c.charCodeAt(0));
  return {
    ...json,
    decodedText: decode(json.text),
    decodedData: decode(json.data),
    verified: true,
  };
}

export async function runS31Stub(loader, stub) {
  require(
    loader.chip?.CHIP_NAME === 'ESP32-S31' &&
      loader.chip.IMAGE_CHIP_ID === 32 &&
      !loader.secureDownloadMode,
    'Cần cổng nạp ESP32-S31 không bật Secure Download.'
  );
  require(
    !loader.syncStubDetected,
    'Stub đang chạy trên máy chưa được xác thực phiên bản. Hãy vào lại chế độ BOOT rồi kết nối lại.'
  );
  require(stub?.verified, 'S31 RAM stub chưa được kiểm tra toàn vẹn.');
  loader.info('Đang nạp Espressif S31 RAM stub (esptool 5.5.0) vào RAM…');
  const block = loader.ESP_RAM_BLOCK;
  for (const [address, bytes] of [
    [stub.text_start, stub.decodedText],
    [stub.data_start, stub.decodedData],
  ]) {
    if (!bytes.length) continue;
    await loader.memBegin(bytes.length, Math.ceil(bytes.length / block), block, address);
    for (let at = 0, sequence = 0; at < bytes.length; at += block, sequence++) {
      await loader.memBlock(bytes.subarray(at, at + block), sequence);
    }
  }
  await loader.memFinish(stub.entry);
  const hello = await loader.transport.read(5000);
  require(
    hello.length === 4 && hello.every((v, i) => v === [79, 72, 65, 73][i]),
    'Bắt tay khởi động S31 RAM stub thất bại.'
  );
  loader.IS_STUB = true;
  await loader.applyUsbFlashWriteSize();
  loader.info('S31 RAM stub đã sẵn sàng (tương đương esptool 5.5.0).');
  return loader.chip;
}
