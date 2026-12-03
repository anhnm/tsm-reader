/* SPDX-License-Identifier: LicenseRef-Kiikoread-Personal-Study-1.0
 * Kết nối ESP32-S31 qua USB JTAG download reset và cấu hình tham số Flash trong RAM; không ghi Flash.
 * Based on kiikoread metalio-connection.js.
 */
import { require } from './metalio-flash-core.js';
import { loadS31Stub, runS31Stub } from './metalio-native-stub.js';

export async function prepareS31Flash(loader, size) {
  require(loader.chip?.IMAGE_CHIP_ID === 32 && loader.IS_STUB, 'Cần S31 RAM stub đã chạy.');
  require(size === 0x1000000, 'Cần Flash S31 dung lượng đúng 16 MB.');
  const request = new Uint8Array(24);
  const view = new DataView(request.buffer);
  [0, size, 0x10000, 0x1000, 0x100, 0xffff].forEach((value, index) =>
    view.setUint32(index * 4, value, true)
  );
  require(
    (await loader.checkCommand('set SPI params', 0x0b, request, undefined, undefined, 5000)) === 0,
    'Khởi tạo tham số SPI Flash S31 thất bại, chưa ghi vào Flash.'
  );
}

export async function prepareS31Download(loader) {
  require(
    loader.chip?.CHIP_NAME === 'ESP32-S31' && loader.chip.IMAGE_CHIP_ID === 32,
    'Thiết bị không phải cổng nạp ESP32-S31, chưa ghi vào Flash.'
  );
  if (loader.secureDownloadMode || loader.syncStubDetected) return;
  require(
    loader.transport.getVid() === 0x303a && loader.transport.getPid() === 0x1001,
    'Cần đúng cổng USB JTAG của ESP32-S31 (VID 303A / PID 1001).'
  );
  // Trình tự thanh ghi tắt watchdog của ESP32-S31 theo Espressif esptool 5.5.0.
  await loader.writeReg(0x20801018, 0x50d83aa1);
  await loader.writeReg(0x20801000, 0);
  await loader.writeReg(0x20801018, 0);
  await loader.writeReg(0x20801020, 0x50d83aa1);
  const swd = await loader.readReg(0x2080101c);
  await loader.writeReg(0x2080101c, (swd | 0x40000) >>> 0);
  await loader.writeReg(0x20801020, 0);
}

export async function connectS31(loader, timeoutMs = 30000, nativeStub = null) {
  const stub = nativeStub || (await loadS31Stub());
  let timer;
  const runStub = loader.runStub;
  loader.runStub = async function () {
    await prepareS31Download(this);
    return runS31Stub(this, stub);
  };
  try {
    await Promise.race([
      loader.main('usb_reset'),
      new Promise((_, reject) => {
        timer = setTimeout(
          () =>
            reject(
              Error(
                'Hết thời gian bắt tay với ESP32-S31 (chưa ghi vào Flash). Hãy bật lại "Khôi phục cổng" hoặc giữ nút BOOT rồi cắm cáp lại.'
              )
            ),
          timeoutMs
        );
      }),
    ]);
    require(
      loader.chip?.CHIP_NAME === 'ESP32-S31' &&
        loader.chip.IMAGE_CHIP_ID === 32 &&
        loader.IS_STUB,
      'Chưa kết nối được với cổng nạp ESP32-S31 hợp lệ, chưa ghi vào Flash.'
    );
  } finally {
    clearTimeout(timer);
    loader.runStub = runStub;
  }
}

export function connectionMessage(error) {
  if (error.name === 'NotFoundError') {
    return 'Bạn đã hủy chọn cổng USB (chưa ghi gì vào máy).';
  }
  if (error.name === 'NetworkError' || error.name === 'InvalidStateError') {
    return 'Không mở được cổng USB hoặc cáp đã ngắt (chưa ghi vào máy). Hãy đóng các tab nạp/serial khác, bật lại chế độ BOOT rồi kết nối lại.';
  }
  if (/Failed to connect with the device/.test(error.message)) {
    return 'Bắt tay tải S31 thất bại (chưa ghi vào máy). Hãy vào "Cài đặt → Khôi phục cổng" hoặc giữ nút BOOT khi cắm cáp rồi thử lại.';
  }
  return error.message;
}
