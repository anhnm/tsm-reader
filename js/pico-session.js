/* SPDX-License-Identifier: LicenseRef-Kiikoread-Personal-Study-1.0
 * Phần dùng chung của ba hộp thoại PICO (cài, sao lưu, khôi phục): hiện tiến trình, kết nối ESP32-S3 qua WebSerial,
 * đọc bộ nhớ có đối chiếu MD5, khởi động lại, nhả cổng.
 * Based on kiikoread flash/pico-installer.js (Apache-2.0).
 */
import SparkMD5 from './vendor/metalio/spark-md5-3.0.2.js';

const S3_CHIP_ID = 9;
const CONNECT_TIMEOUT_MS = 45000;
// Bit giữ chip ở chế độ BOOT qua các lần khởi động lại (máy đặt khi bấm "Vào chế độ BOOT"); esptool cũng xoá trước khi reset.
const RTC_CNTL_OPTION1_REG = 0x6000812c;
const FORCE_DOWNLOAD_BOOT = 1;
// Đọc từng khúc để thư viện không phải nối dồn cả 16 MB, và khúc nào sai thì chỉ đọc lại khúc đó.
const READ_CHUNK = 0x40000;
const READ_ATTEMPTS = 3;

export const loadEsptool = () => import('./vendor/metalio/esptool-js-0.7.0.js');

export const need = (ok, message) => {
  if (!ok) throw Error(message);
};
export const toHex = (bytes) => Array.from(bytes, (v) => v.toString(16).padStart(2, '0')).join('');
export const md5Hex = (bytes) =>
  SparkMD5.ArrayBuffer.hash(bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength));

/** Lỗi thành câu cho người dùng; `halfWritten`: máy đang ghi dở nên không chỉ vào phần Cài đặt trên máy. */
export function friendly(error, halfWritten = false) {
  if (error.name === 'NotFoundError') return 'Bạn chưa chọn cổng nào.';
  if (error.name === 'NetworkError' || error.name === 'InvalidStateError')
    return 'Không mở được cổng USB. Bạn đóng các trang cài hay cửa sổ serial khác, cắm lại cáp rồi thử lại.';
  if (/Failed to connect with the device|CONNECT_TIMEOUT/.test(error.message))
    return halfWritten ? 'Máy không trả lời.' : 'Máy không trả lời. Bạn vào Cài đặt → Hệ thống → Nâng cao → Nạp BOOT, bấm Vào chế độ BOOT, rồi chọn lại cổng.';
  return error.message;
}

/** Trạng thái, thanh tiến độ, nhật ký và các bước của một hộp thoại (các data-flash-* bên trong). */
export function createPanel(dialogEl, steps) {
  const q = (sel) => dialogEl.querySelector(sel);
  const statusEl = q('[data-flash-status]');
  const statusWrapEl = q('[data-flash-status-wrap]');
  const progressEl = q('[data-flash-progress]');
  const percentEl = q('[data-flash-percent]');
  const logEl = q('[data-flash-log]');
  const startBtn = q('[data-flash-start]');
  const closeBtn = q('[data-flash-close]');
  const copyLogBtn = q('[data-flash-copy-log]');
  const guardEl = q('[data-flash-guard]');
  // Đóng trang giữa lúc ghi làm máy không khởi động được: hỏi lại trước khi rời trang.
  const holdPage = (event) => {
    event.preventDefault();
    event.returnValue = '';
  };

  const panel = {
    q,
    startBtn,
    busy: false,
    say(text, tone = 'neutral') {
      statusEl.textContent = text;
      statusWrapEl.dataset.tone = tone;
    },
    log(text) {
      logEl.textContent = `${logEl.textContent}${text}\n`.slice(-24000);
      logEl.scrollTop = logEl.scrollHeight;
    },
    clearLog() {
      logEl.textContent = '';
    },
    progress(value) {
      const pct = Math.max(0, Math.min(100, Math.round(value)));
      progressEl.value = pct;
      percentEl.textContent = `${pct}%`;
    },
    step(key, failed = false) {
      const at = key === 'done' ? steps.length : steps.indexOf(key);
      steps.forEach((name, i) => {
        q(`[data-step="${name}"]`).dataset.state = i < at ? 'done' : i > at ? 'pending' : failed ? 'error' : 'active';
      });
    },
    setBusy(on) {
      panel.busy = on;
      startBtn.disabled = on;
      closeBtn.disabled = on;
      dialogEl.setAttribute('closedby', on ? 'none' : 'closerequest');
      guardEl.style.visibility = on ? 'visible' : 'hidden';
      if (!on) panel.holdPage(false);
    },
    holdPage(on) {
      if (on) window.addEventListener('beforeunload', holdPage);
      else window.removeEventListener('beforeunload', holdPage);
    },
  };

  closeBtn.addEventListener('click', () => {
    if (!panel.busy) dialogEl.close();
  });
  dialogEl.addEventListener('cancel', (event) => {
    if (panel.busy) event.preventDefault();
  });
  copyLogBtn.addEventListener('click', async () => {
    try {
      await navigator.clipboard.writeText(logEl.textContent || 'Chưa có nhật ký.');
      copyLogBtn.textContent = 'Đã chép nhật ký';
      setTimeout(() => {
        copyLogBtn.textContent = 'Chép nhật ký';
      }, 1600);
    } catch {
      // Trình duyệt chặn bộ nhớ tạm thì thôi.
    }
  });
  return panel;
}

/** Cửa sổ chọn cổng của trình duyệt; phải gọi ngay trong cú bấm, trước mọi await khác. */
export const pickPort = () => navigator.serial.requestPort({ filters: [{ usbVendorId: 0x303a }] });

/** Một phiên làm việc với máy: connect() xong mới có loader; close() luôn phải gọi khi kết thúc. */
export function createPicoSession(log, loadTool = loadEsptool) {
  let transport = null;
  const session = {
    loader: null,

    async connect(port) {
      const { ESPLoader, Transport } = await loadTool();
      transport = new Transport(port);
      const loader = new ESPLoader({
        transport,
        baudrate: 115200,
        romBaudrate: 115200,
        serialOptions: { bufferSize: 65536 },
        terminal: { clean() {}, write: log, writeLine: log },
      });
      session.loader = loader;
      let timer;
      try {
        await Promise.race([
          loader.main('default_reset'),
          new Promise((_, reject) => {
            timer = setTimeout(() => reject(Error('CONNECT_TIMEOUT')), CONNECT_TIMEOUT_MS);
          }),
        ]);
      } catch (error) {
        // Cắm nhầm máy khác chip: báo đúng chuyện đó thay vì lỗi nạp khó hiểu.
        if (!loader.chip?.CHIP_NAME || loader.chip.CHIP_NAME === 'ESP32-S3') throw error;
      } finally {
        clearTimeout(timer);
      }
      const chip = loader.chip?.CHIP_NAME;
      need(
        chip === 'ESP32-S3' && loader.chip.IMAGE_CHIP_ID === S3_CHIP_ID,
        chip === 'ESP32-S31'
          ? 'Máy đang cắm là Metalio (ESP32-S31), không phải PICO. Bạn đóng cửa sổ này rồi chọn Metalio ở trên.'
          : `Máy đang cắm dùng chip ${chip || 'lạ'}, không phải PICO.`,
      );
      need(!loader.secureDownloadMode, 'Máy đang khoá chế độ nạp, trang này không làm việc được với máy.');
      const security = await loader.getSecurityInfo();
      const flags = security.parsedFlags || {};
      const cryptBits = Number(security.flashCryptCnt || 0).toString(2).replace(/0/g, '').length;
      need(
        security.chipId === S3_CHIP_ID && !flags.SECURE_BOOT_EN && !flags.SECURE_DOWNLOAD_ENABLE && cryptBits % 2 === 0,
        'Máy đã bật Secure Boot hoặc mã hoá Flash, trang này không làm việc được với máy.',
      );
      const capacity = await loader.detectFlashSize();
      need(capacity && loader.flashSizeBytes(capacity) >= 0x1000000, 'Bộ nhớ của máy không đủ 16 MB.');
      need(loader.IS_STUB, 'Chương trình nạp chưa chạy được trên máy.');
      log(`Đã nhận PICO (ESP32-S3), bộ nhớ ${capacity}.`);
    },

    /** Đọc bộ nhớ, mỗi khúc 256 KB so với MD5 do máy gửi kèm; khúc sai thì đọc lại, sai ba lần thì dừng. */
    async readChecked(address, size, onProgress = () => {}) {
      const { loader } = session;
      const data = new Uint8Array(size);
      for (let at = 0; at < size; at += READ_CHUNK) {
        const length = Math.min(READ_CHUNK, size - at);
        for (let attempt = 1; ; attempt++) {
          const bytes = await loader.readFlash(address + at, length, (_chunk, done) => onProgress(at + done, size));
          // Thư viện không lấy gói MD5 cuối mỗi lần đọc, nên lấy ở đây để so.
          const digest = await loader.transport.read(10000);
          if (bytes.length === length && digest?.length === 16 && toHex(digest) === md5Hex(bytes)) {
            data.set(bytes, at);
            break;
          }
          const where = `0x${(address + at).toString(16)}`;
          log(`Khúc ${where} đọc sai (lần ${attempt}).`);
          need(attempt < READ_ATTEMPTS, `Đọc bộ nhớ ở ${where} sai ${READ_ATTEMPTS} lần. Bạn đổi cáp hoặc cổng USB khác rồi thử lại.`);
        }
      }
      return data;
    },

    async reboot() {
      try {
        await session.loader.writeReg(RTC_CNTL_OPTION1_REG, 0, FORCE_DOWNLOAD_BOOT);
        await session.loader.after('hard_reset');
      } catch (error) {
        log(`[Khởi động lại] ${error.message}`);
      }
    },

    async close() {
      const previous = transport;
      transport = null;
      session.loader = null;
      if (!previous) return;
      let timer;
      try {
        // Trình điều khiển kẹt thì vẫn trả lại nút Đóng; không dùng lại cổng chưa nhả.
        await Promise.race([
          previous.disconnect(),
          new Promise((_, reject) => {
            timer = setTimeout(() => reject(Error('Cổng USB chưa nhả, hãy đóng tab này trước khi thử lại.')), 2000);
          }),
        ]);
      } catch (error) {
        log(`[USB] ${error.message}`);
      } finally {
        clearTimeout(timer);
      }
    },
  };
  return session;
}

/** Chạy một việc dài; rút cáp giữa chừng thì báo ngay thay vì chờ hết giờ. */
export async function whilePlugged(port, work) {
  let onLost;
  try {
    return await Promise.race([
      work(),
      new Promise((_, reject) => {
        onLost = () => reject(Error('Mất kết nối USB giữa chừng.'));
        port.addEventListener?.('disconnect', onLost);
      }),
    ]);
  } finally {
    port.removeEventListener?.('disconnect', onLost);
  }
}
