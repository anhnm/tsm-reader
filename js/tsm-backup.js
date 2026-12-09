/* SPDX-License-Identifier: LicenseRef-Kiikoread-Personal-Study-1.0
 * Sao lưu firmware đang chạy trên Metalio (ESP32-S31) ra tệp .bin qua WebSerial.
 * Chỉ đọc: tìm khe OTA máy đang chạy, đọc đúng độ dài ảnh ứng dụng, đối chiếu MD5 từng lần đọc và
 * SHA-256 gắn trong ảnh, rồi cho tải về. Không ghi gì vào Flash; xong thì khởi động lại máy.
 */
import { require, parsePartitions, runningApp, appImageLength, appInfo } from './metalio-flash-core.js?v=20261209b';
import { connectS31, prepareS31Flash, connectionMessage } from './metalio-connection.js';
import { readS31Flash } from './metalio-flash-reader.js';

const STEP_KEYS = ['connect', 'inspect', 'read', 'save'];
const hex = (data) => Array.from(data, (b) => b.toString(16).padStart(2, '0')).join('');
const safeName = (text) => String(text || '').replace(/[^0-9A-Za-z._-]+/g, '-').replace(/^-+|-+$/g, '');

export function createTsmBackup(dialogEl, getManifest = () => null) {
  const q = (sel) => dialogEl.querySelector(sel);
  const statusEl = q('[data-backup-status]');
  const statusWrapEl = q('[data-backup-status-wrap]');
  const progressEl = q('[data-backup-progress]');
  const percentEl = q('[data-backup-percent]');
  const logEl = q('[data-backup-log]');
  const startBtn = q('[data-backup-start]');
  const closeBtn = q('[data-backup-close]');
  const saveLink = q('[data-backup-save]');
  const guardEl = q('[data-backup-guard]');

  let transport = null;
  let busy = false;
  let fileURL = null;

  const setStatus = (text, tone = 'neutral') => {
    statusEl.textContent = text;
    statusWrapEl.dataset.tone = tone;
  };
  const setProgress = (value) => {
    const pct = Math.max(0, Math.min(100, Math.round(value)));
    progressEl.value = pct;
    percentEl.textContent = `${pct}%`;
  };
  const appendLog = (text) => {
    const line = String(text);
    logEl.textContent = (logEl.textContent + line + (line.endsWith('\n') ? '' : '\n')).slice(-24000);
    logEl.scrollTop = logEl.scrollHeight;
  };
  const setStep = (key, failed = false) => {
    const at = STEP_KEYS.indexOf(key);
    STEP_KEYS.forEach((k, i) => {
      const el = q(`[data-step="${k}"]`);
      if (!el) return;
      el.dataset.state =
        key === 'done' || i < at ? 'done' : i === at ? (failed ? 'error' : 'active') : 'pending';
    });
  };
  const setBusy = (on) => {
    busy = on;
    startBtn.disabled = on;
    closeBtn.disabled = on;
    dialogEl.setAttribute('closedby', on ? 'none' : 'closerequest');
    guardEl.style.visibility = on ? 'visible' : 'hidden';
  };
  const releaseFile = () => {
    if (fileURL) URL.revokeObjectURL(fileURL);
    fileURL = null;
    saveLink.hidden = true;
    saveLink.removeAttribute('href');
  };

  async function disconnect() {
    const prev = transport;
    transport = null;
    if (!prev) return;
    let timer;
    try {
      await Promise.race([
        prev.disconnect(),
        new Promise((_, reject) => {
          timer = setTimeout(() => reject(Error('Cổng USB chưa giải phóng kịp.')), 2000);
        }),
      ]);
    } catch (error) {
      appendLog(`[USB] ${error.message}`);
    } finally {
      clearTimeout(timer);
    }
  }

  function reset() {
    releaseFile();
    setStep('none');
    setProgress(0);
    logEl.textContent = '';
    setStatus(
      'Sẵn sàng. Trên máy vào "Cài đặt → Khôi phục cổng" (hoặc giữ nút BOOT khi cắm cáp USB), rồi bấm nút bên dưới.',
      'neutral'
    );
    startBtn.hidden = false;
    startBtn.textContent = 'Chọn cổng USB và sao lưu';
    setBusy(false);
  }

  closeBtn.addEventListener('click', async () => {
    if (busy) return;
    await disconnect();
    dialogEl.close();
  });
  dialogEl.addEventListener('cancel', (event) => {
    if (busy) {
      event.preventDefault();
      setStatus('Đang đọc firmware — chờ xong rồi hãy đóng.', 'warn');
    }
  });
  dialogEl.addEventListener('close', () => {
    disconnect();
    releaseFile();
  });

  startBtn.addEventListener('click', async () => {
    if (busy) return;
    if (!('serial' in navigator)) {
      setStatus('Trình duyệt chưa hỗ trợ WebSerial. Hãy mở trang bằng Chrome hoặc Edge trên máy tính.', 'error');
      return;
    }
    releaseFile();
    setBusy(true);
    setProgress(2);
    logEl.textContent = '';
    let step = 'connect';
    try {
      // requestPort() phải chạy ngay trong thao tác bấm, trước mọi await khác.
      setStatus('Hãy chọn cổng "USB JTAG/serial debug unit" trong cửa sổ của trình duyệt…', 'working');
      const port = await navigator.serial.requestPort({
        filters: [{ usbVendorId: 0x303a, usbProductId: 0x1001 }],
      });
      await disconnect();

      setStep('connect');
      setStatus('Đang kết nối ESP32-S31 (tối đa 30 giây)…', 'working');
      const { ESPLoader } = await import('./vendor/metalio/esptool-js-0.7.0.js');
      const { S31Transport } = await import('./metalio-transport.js');
      transport = new S31Transport(port);
      const loader = new ESPLoader({
        transport,
        baudrate: 115200,
        romBaudrate: 115200,
        serialOptions: { bufferSize: 65536 },
        terminal: { clean() {}, write: appendLog, writeLine: appendLog },
      });
      appendLog('[1/4] Kết nối ESP32-S31 (usb_reset). Sao lưu chỉ đọc, không ghi gì vào Flash.');
      await connectS31(loader);
      const security = await loader.getSecurityInfo();
      require(
        (security.flashCryptCnt.toString(2).match(/1/g) || []).length % 2 === 0,
        'Máy đã bật mã hoá Flash, bản đọc ra không dùng lại được.'
      );
      const capacity = await loader.detectFlashSize();
      await prepareS31Flash(loader, loader.flashSizeBytes(capacity));
      appendLog(`Đã nhận diện ESP32-S31 · MAC: ${await loader.chip.readMac(loader)} · Flash: ${capacity}`);
      setProgress(10);

      step = 'inspect';
      setStep('inspect');
      setStatus('Đang đọc bảng phân vùng để tìm bản firmware máy đang chạy…', 'working');
      const read = (address, size, onProgress) =>
        readS31Flash(loader, address, size, onProgress, Math.max(60000, Math.ceil(size / 8192) * 1000));
      const parts = parsePartitions(await read(0x8000, 0x1000));
      require(parts.length, 'Không đọc được bảng phân vùng của máy.');
      appendLog(`Bảng phân vùng: ${parts.map((p) => `${p.name}@0x${p.address.toString(16)}`).join(', ')}`);
      const ota = parts.find((p) => p.type === 1 && p.subtype === 0);
      const app = runningApp(parts, ota ? await read(ota.address, Math.min(ota.size, 0x2000)) : null);
      appendLog(
        `Máy đang chạy: ${app.name} @ 0x${app.address.toString(16)}` +
          (app.sequence ? ` (bản ghi OTA số ${app.sequence}, trạng thái ${app.state})` : '')
      );
      const image = await appImageLength(read, app.address, app.size);
      require(image.chip === 32, 'Ảnh firmware trong máy không dành cho ESP32-S31.');
      appendLog(`Độ dài ảnh firmware: ${image.length.toLocaleString('vi-VN')} byte`);
      setProgress(15);

      step = 'read';
      setStep('read');
      const started = performance.now();
      let lastUi = 0;
      const data = await read(app.address, image.length, (done, total) => {
        const now = performance.now();
        if (now - lastUi < 200 && done !== total) return;
        lastUi = now;
        const secs = (now - started) / 1000;
        const left = done ? Math.max(0, Math.round((secs * (total - done)) / done)) : 0;
        setProgress(15 + (done / total) * 75);
        setStatus(
          `Đang đọc firmware: ${Math.floor((done / total) * 100)}% (${(done / 1048576).toFixed(1)}/${(
            total / 1048576
          ).toFixed(1)} MB)${done > 65536 ? ` · còn khoảng ${left} giây` : ''}…`,
          'working'
        );
      });
      appendLog(`Đọc xong, MD5 từng lần đọc khớp (${Math.round((performance.now() - started) / 1000)} giây).`);
      const sha = new Uint8Array(await crypto.subtle.digest('SHA-256', data));
      if (image.hashAppended) {
        const inner = new Uint8Array(await crypto.subtle.digest('SHA-256', data.subarray(0, data.length - 32)));
        require(
          hex(inner) === hex(data.subarray(data.length - 32)),
          'SHA-256 gắn trong ảnh firmware không khớp, bản đọc ra không dùng được.'
        );
        appendLog('SHA-256 gắn trong ảnh firmware khớp.');
      }
      setProgress(94);

      step = 'save';
      setStep('save');
      const info = appInfo(data);
      const version = info?.version || 'khong-ro';
      // Firmware của trang này mang tên dự án Kiikoread_Metalio_S31; tệp sao lưu đặt theo tên TSM Reader.
      const project = info?.project === 'Kiikoread_Metalio_S31' ? 'TSMReader' : safeName(info?.project) || 'firmware';
      const name = `${project}-${safeName(version)}-backup.bin`;
      fileURL = URL.createObjectURL(new Blob([data], { type: 'application/octet-stream' }));
      saveLink.href = fileURL;
      saveLink.download = name;
      saveLink.hidden = false;
      saveLink.click();
      appendLog(`Tệp sao lưu: ${name} · SHA-256 ${hex(sha)}`);
      const manifest = getManifest();
      const site = manifest?.builds?.[0]?.parts?.find((p) => p.offset === 0x10000);
      if (site?.sha256 && site.sha256.toLowerCase() === hex(sha)) {
        appendLog('Trùng khớp từng byte với bản đang có trên trang này.');
      }

      // Khởi động lại bằng watchdog như trình cài đặt, để máy không đứng ở chế độ nạp.
      try {
        await loader.writeReg(0x20801018, 0x50d83aa1);
        await loader.writeReg(0x20801004, 2000);
        await loader.writeReg(0x20801000, 0xd0000102);
        await loader.writeReg(0x20801018, 0);
      } catch (resetErr) {
        appendLog(`[Reset] ${resetErr.message}`);
      }

      setStep('done');
      setProgress(100);
      setStatus(
        `Đã lưu ${name} (${(data.length / 1048576).toFixed(2).replace('.', ',')} MB), bản ${version}. ` +
          'Máy đang khởi động lại. Muốn cài lại bản này: đổi tên tệp thành Metalio-S31-update.bin, ' +
          'chép vào gốc thẻ TF, rồi trên máy vào Cài đặt → Cập nhật hệ thống → Cập nhật thẻ TF.',
        'success'
      );
      startBtn.textContent = 'Sao lưu lại';
      window.gtag?.('event', 'backup_success', { firmware_version: version });
    } catch (error) {
      setStep(step, true);
      appendLog(`[LỖI] ${error.stack || error.message}`);
      setStatus(connectionMessage(error), 'error');
      startBtn.textContent = 'Thử kết nối lại';
      window.gtag?.('event', 'backup_error', { step });
    } finally {
      setBusy(false);
      await disconnect();
    }
  });

  return {
    open() {
      reset();
      dialogEl.showModal();
    },
  };
}
