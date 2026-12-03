/* SPDX-License-Identifier: LicenseRef-Kiikoread-Personal-Study-1.0
 * Lớp đọc cổng nối tiếp liên tục và giải mã SLIP tuyến tính dành riêng cho ESP32-S31.
 * Based on kiikoread metalio-transport.js.
 */
import { Transport } from './vendor/metalio/esptool-js-0.7.0.js';

export class S31Transport extends Transport {
  async readLoop() {
    if (this.s31LoopRunning) throw Error('Tác vụ đọc cổng USB bị khởi chạy trùng lặp.');
    this.s31LoopRunning = true;
    this.s31InputError = null;
    let reader;
    try {
      reader = this.reader = this.device.readable.getReader();
      while (true) {
        const { value, done } = await reader.read();
        if (done) throw Error('Luồng nhận dữ liệu từ cổng USB đã kết thúc.');
        if (value?.length) {
          if (this.buffer.length + value.length > 0x100000) {
            throw Error('Bộ đệm nhận cổng USB vượt ngưỡng an toàn.');
          }
          this.buffer = this.appendArray(this.buffer, value);
          this.s31Wake?.();
        }
      }
    } catch (error) {
      this.s31InputError = error;
      this.s31Wake?.();
    } finally {
      reader?.releaseLock();
      if (this.reader === reader) this.reader = undefined;
      this.s31LoopRunning = false;
    }
  }

  async read(timeout) {
    if (this.s31Reading) throw Error('Phát hiện thao tác đọc cổng USB chồng chéo.');
    this.s31Reading = true;
    let started = false;
    let escaping = false;
    let length = 0;
    let scratch = new Uint8Array(1024);
    const append = (byte) => {
      if (length === scratch.length) {
        if (length >= 65536) throw Error('Gói SLIP vượt độ dài an toàn.');
        const larger = new Uint8Array(scratch.length * 2);
        larger.set(scratch);
        scratch = larger;
      }
      scratch[length++] = byte;
    };
    try {
      while (true) {
        if (this.s31InputError) {
          throw Error(
            `Lỗi luồng nhận cổng USB: ${this.s31InputError.name}: ${this.s31InputError.message}`
          );
        }
        if (!this.buffer.length) {
          let timer;
          try {
            await new Promise((resolve, reject) => {
              this.s31Wake = resolve;
              timer = setTimeout(
                () =>
                  reject(
                    Error(
                      `Hết thời gian chờ phản hồi USB (đã giải mã ${length} byte, escape ${
                        escaping ? 'chưa xong' : 'bình thường'
                      }).`
                    )
                  ),
                timeout
              );
            });
          } finally {
            clearTimeout(timer);
            this.s31Wake = null;
          }
          continue;
        }
        const bytes = this.buffer;
        this.buffer = new Uint8Array(0);
        for (let i = 0; i < bytes.length; i++) {
          const byte = bytes[i];
          if (!started) {
            if (byte !== 0xc0) throw Error(`Byte mở đầu SLIP bất thường: 0x${byte.toString(16)}.`);
            started = true;
          } else if (escaping) {
            escaping = false;
            if (byte === 0xdc) append(0xc0);
            else if (byte === 0xdd) append(0xdb);
            else throw Error('Ký tự escape SLIP không hợp lệ.');
          } else if (byte === 0xdb) {
            escaping = true;
          } else if (byte === 0xc0) {
            if (!length) continue;
            if (i + 1 < bytes.length) {
              this.buffer = this.appendArray(bytes.subarray(i + 1), this.buffer);
            }
            return scratch.slice(0, length);
          } else {
            append(byte);
          }
        }
      }
    } finally {
      this.s31Reading = false;
    }
  }

  async write(data) {
    if (!this.device.writable) throw Error('Luồng gửi dữ liệu cổng USB đã ngắt.');
    const writer = this.device.writable.getWriter();
    try {
      await writer.write(this.slipWriter(data));
    } finally {
      writer.releaseLock();
    }
  }
}
