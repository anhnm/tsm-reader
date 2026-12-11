/* SPDX-License-Identifier: LicenseRef-Kiikoread-Personal-Study-1.0
 * Sao lưu firmware đang chạy trên Metalio (ESP32-S31) ra tệp .bin qua WebSerial.
 * Chỉ đọc, hai kiểu: firmware đang chạy (tìm khe OTA, đọc đúng độ dài ảnh, kiểm SHA-256 gắn trong ảnh)
 * hoặc toàn bộ Flash (để khôi phục cả máy bằng esptool). MD5 từng lần đọc luôn được đối chiếu.
 * Không ghi gì vào Flash; xong thì khởi động lại máy.
 */
import { require, parsePartitions, runningApp, appImageLength, appInfo } from './metalio-flash-core.js?v=20261209b';
import { connectS31, prepareS31Flash, connectionMessage } from './metalio-connection.js';
import { readS31Flash } from './metalio-flash-reader.js?v=20261211a';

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
  const modeInputs = [...dialogEl.querySelectorAll('input[name="backup-mode"]')];
  const modeNote = q('[data-backup-mode-note]');
  const mode = () => modeInputs.find((i) => i.checked)?.value || 'app';
  const showModeNote = () => {
    const full = mode() === 'full';
    modeNote.dataset.tone = full ? 'warn' : 'safe';
    modeNote.textContent = full
      ? 'Đọc cả 16 MB, lâu gấp khoảng ba lần. Tệp chứa mọi thứ trong máy, kể cả mật khẩu Wi-Fi và cài đặt đã lưu: cất kỹ, đừng gửi cho ai.'
      : 'Đọc bản firmware máy đang chạy, khoảng một phút. Cài lại bằng thẻ TF, không cần cáp.';
  };
  modeInputs.forEach((i) => i.addEventListener('change', showModeNote));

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
    modeInputs.forEach((i) => (i.disabled = on));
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
    showModeNote();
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

  // Khởi động lại bằng watchdog như trình cài đặt, để máy không đứng ở chế độ nạp.
  async function rebootDevice(loader) {
    try {
      await loader.writeReg(0x20801018, 0x50d83aa1);
      await loader.writeReg(0x20801004, 2000);
      await loader.writeReg(0x20801000, 0xd0000102);
      await loader.writeReg(0x20801018, 0);
    } catch (resetErr) {
      appendLog(`[Reset] ${resetErr.message}`);
    }
  }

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
    const full = mode() === 'full';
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
      const read = (address, size, onProgress) =>
        readS31Flash(loader, address, size, onProgress);
      const readWithStatus = (address, size, label) => {
        const started = performance.now();
        let lastUi = 0;
        return read(address, size, (done, total) => {
          const now = performance.now();
          if (now - lastUi < 200 && done !== total) return;
          lastUi = now;
          const secs = (now - started) / 1000;
          const left = done ? Math.max(0, Math.round((secs * (total - done)) / done)) : 0;
          setProgress(15 + (done / total) * 75);
          setStatus(
            `Đang đọc ${label}: ${Math.floor((done / total) * 100)}% (${(done / 1048576).toFixed(1)}/${(
              total / 1048576
            ).toFixed(1)} MB)${done > 65536 ? ` · còn khoảng ${left} giây` : ''}…`,
            'working'
          );
        }).then((data) => {
          appendLog(`Đọc xong, MD5 từng lần đọc khớp (${Math.round((performance.now() - started) / 1000)} giây).`);
          return data;
        });
      };
      const verifyAppHash = async (image, data) => {
        if (!image.hashAppended) return;
        const inner = new Uint8Array(await crypto.subtle.digest('SHA-256', data.subarray(0, image.length - 32)));
        require(
          hex(inner) === hex(data.subarray(image.length - 32, image.length)),
          'SHA-256 gắn trong ảnh firmware không khớp, bản đọc ra không dùng được.'
        );
        appendLog('SHA-256 gắn trong ảnh firmware khớp.');
      };
      const projectName = (info) =>
        info?.project === 'Kiikoread_Metalio_S31' ? 'TSMReader' : safeName(info?.project) || 'firmware';

      if (full) {
        const size = loader.flashSizeBytes(capacity);
        step = 'inspect';
        setStep('inspect');
        appendLog(`Sao lưu toàn bộ Flash: 0x0 – 0x${size.toString(16)} (${(size / 1048576).toFixed(0)} MB).`);
        setProgress(15);
        step = 'read';
        setStep('read');
        const data = await readWithStatus(0, size, 'toàn bộ bộ nhớ');
        // Tìm bản đang chạy ngay trong bản đọc ra, để đặt tên tệp và kiểm tra thử SHA của nó.
        const at = (address, length) => Promise.resolve(data.subarray(address, address + length));
        let version = 'khong-ro';
        let project = 'firmware';
        try {
          const parts = parsePartitions(data.subarray(0x8000, 0x9000));
          const ota = parts.find((p) => p.type === 1 && p.subtype === 0);
          const app = runningApp(parts, ota ? data.subarray(ota.address, ota.address + Math.min(ota.size, 0x2000)) : null);
          const image = await appImageLength(at, app.address, app.size);
          await verifyAppHash(image, data.subarray(app.address, app.address + image.length));
          const info = appInfo(data.subarray(app.address, app.address + image.length));
          version = info?.version || version;
          project = projectName(info);
          appendLog(`Trong bản sao lưu: ${app.name} @ 0x${app.address.toString(16)}, bản ${version}.`);
        } catch (inner) {
          appendLog(`[Ghi chú] Không đọc được firmware đang chạy trong bản sao lưu: ${inner.message}`);
        }
        const sha = new Uint8Array(await crypto.subtle.digest('SHA-256', data));
        setProgress(94);
        step = 'save';
        setStep('save');
        const name = `${project}-${safeName(version)}-full-${(size / 1048576).toFixed(0)}MB.bin`;
        fileURL = URL.createObjectURL(new Blob([data], { type: 'application/octet-stream' }));
        saveLink.href = fileURL;
        saveLink.download = name;
        saveLink.hidden = false;
        saveLink.click();
        appendLog(`Tệp sao lưu: ${name} · SHA-256 ${hex(sha)}`);
        appendLog(`Khôi phục cả máy: nút "Khôi phục bản sao lưu 16 MB" trên trang này, hoặc python -m esptool --chip esp32s31 -p <cổng> write-flash 0x0 ${name}`);
        await rebootDevice(loader);
        setStep('done');
        setProgress(100);
        setStatus(
          `Đã lưu ${name} (${(data.length / 1048576).toFixed(0)} MB). Máy đang khởi động lại. ` +
            'Tệp có cả mật khẩu Wi-Fi và cài đặt trong máy, hãy cất kỹ. Muốn đưa cả máy về đúng lúc này: ' +
            'giữ nút BOOT khi cắm cáp rồi dùng esptool ghi tệp vào địa chỉ 0x0 (lệnh có trong nhật ký).',
          'success'
        );
        startBtn.textContent = 'Sao lưu lại';
        window.gtag?.('event', 'backup_success', { firmware_version: version, backup_mode: 'full' });
        return;
      }

      step = 'inspect';
      setStep('inspect');
      setStatus('Đang đọc bảng phân vùng để tìm bản firmware máy đang chạy…', 'working');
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
      const data = await readWithStatus(app.address, image.length, 'firmware');
      const sha = new Uint8Array(await crypto.subtle.digest('SHA-256', data));
      await verifyAppHash(image, data);
      setProgress(94);

      step = 'save';
      setStep('save');
      const info = appInfo(data);
      const version = info?.version || 'khong-ro';
      const project = projectName(info);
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

      await rebootDevice(loader);

      setStep('done');
      setProgress(100);
      setStatus(
        `Đã lưu ${name} (${(data.length / 1048576).toFixed(2).replace('.', ',')} MB), bản ${version}. ` +
          'Máy đang khởi động lại. Muốn cài lại bản này: đổi tên tệp thành Metalio-S31-update.bin, ' +
          'chép vào gốc thẻ TF, rồi trên máy vào Cài đặt → Cập nhật hệ thống → Cập nhật thẻ TF.',
        'success'
      );
      startBtn.textContent = 'Sao lưu lại';
      window.gtag?.('event', 'backup_success', { firmware_version: version, backup_mode: 'app' });
    } catch (error) {
      setStep(step, true);
      appendLog(`[LỖI] ${error.stack || error.message}`);
      setStatus(connectionMessage(error), 'error');
      startBtn.textContent = 'Thử kết nối lại';
      window.gtag?.('event', 'backup_error', { step, backup_mode: full ? 'full' : 'app' });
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
