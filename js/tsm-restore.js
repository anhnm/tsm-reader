/* SPDX-License-Identifier: LicenseRef-Kiikoread-Personal-Study-1.0
 * Khôi phục bản sao lưu toàn bộ 16 MB (tệp do mục Sao lưu tạo ra) vào Metalio E-Ink 4 Plus (ESP32-S31) qua WebSerial.
 * Trước khi ghi: tệp đúng 16 MB, bootloader đúng chip S31, bảng phân vùng hợp lệ, ảnh firmware đang chạy trong tệp
 * nguyên vẹn (SHA-256 gắn trong ảnh); máy không bật Secure Boot hay mã hoá Flash, Flash đúng 16 MB.
 * Ghi cả 16 MB từ 0x0 rồi đối chiếu MD5 trên chip, xong khởi động lại.
 */
import { require, parsePartitions, runningApp, appImageLength, appInfo } from './metalio-flash-core.js?v=20261209b';
import { connectS31, prepareS31Flash, connectionMessage } from './metalio-connection.js';
import { readS31Flash, verifyS31Flash } from './metalio-flash-reader.js?v=20261211a';

const FLASH_SIZE = 0x1000000;
const BOOTLOADER_AT = 0x2000;
const TABLE_AT = 0x8000;
const S31_CHIP_ID = 32;
const STEP_KEYS = ['file', 'connect', 'inspect', 'write', 'reboot'];
const hex = (data) => Array.from(data, (b) => b.toString(16).padStart(2, '0')).join('');
// Firmware khác cũng có thể đặt tên dự án Kiikoread_Metalio_S31, nên chỉ ghi đúng những gì có trong ảnh.
const describe = (info) => (info ? `bản ${info.version || '?'} (${info.project || 'không rõ dự án'})` : 'không rõ phiên bản');

// Kiểm tra tệp sao lưu, không cần máy. Trả về thông tin bản firmware sẽ chạy sau khi khôi phục.
export async function inspectBackup(data) {
  const appOnly = data[0] === 0xe9 && data.length < 0x600000; // ảnh firmware ứng dụng: bản sao lưu 5 MB
  const appVersion = appOnly ? appInfo(data)?.version : '';
  require(
    data.length === FLASH_SIZE,
    appOnly
      ? `Đây chỉ là firmware ${appVersion ? `bản ${appVersion} ` : ''}(khoảng 5 MB), không phải bản toàn bộ 16 MB, ` +
        'và không chứa cài đặt, lịch sử đọc hay Wi-Fi. Cài đặt nằm trong các tệp Kiikoread-settings… ở thư mục gốc thẻ TF: ' +
        'trên máy vào Cài đặt → Sao lưu & khôi phục → Khôi phục từ thẻ TF. Firmware này cài lại qua Cài đặt → Cập nhật hệ thống → ' +
        'Cập nhật thẻ TF; nếu máy đang chạy đúng bản đó thì sẽ báo trùng phiên bản, không cần cài.'
      : `Tệp có ${data.length.toLocaleString('vi-VN')} byte, bản sao lưu toàn bộ phải đúng 16.777.216 byte. Tệp có thể bị lỗi khi sao lưu.`
  );
  const boot = data.subarray(BOOTLOADER_AT, BOOTLOADER_AT + 24);
  require(boot[0] === 0xe9, 'Không thấy bootloader trong tệp: đây không phải bản sao lưu toàn bộ của máy Metalio S31.');
  require((boot[12] | (boot[13] << 8)) === S31_CHIP_ID, 'Bootloader trong tệp không dành cho chip ESP32-S31.');
  const parts = parsePartitions(data.subarray(TABLE_AT, TABLE_AT + 0x1000));
  require(parts.length > 0, 'Tệp không có bảng phân vùng hợp lệ, có thể đã hỏng.');
  require(
    parts.every((p) => p.address >= 0x9000 && p.address + p.size <= FLASH_SIZE),
    'Bảng phân vùng trong tệp vượt quá 16 MB.'
  );
  const ota = parts.find((p) => p.type === 1 && p.subtype === 0);
  const app = runningApp(parts, ota ? data.subarray(ota.address, ota.address + Math.min(ota.size, 0x2000)) : null);
  const at = (address, length) => Promise.resolve(data.subarray(address, address + length));
  const image = await appImageLength(at, app.address, app.size);
  require(image.chip === S31_CHIP_ID, 'Firmware trong tệp không dành cho chip ESP32-S31.');
  const appData = data.subarray(app.address, app.address + image.length);
  let hashChecked = false;
  if (image.hashAppended) {
    const inner = new Uint8Array(await crypto.subtle.digest('SHA-256', appData.subarray(0, image.length - 32)));
    require(
      hex(inner) === hex(appData.subarray(image.length - 32)),
      'Firmware trong tệp bị hỏng (SHA-256 không khớp), không khôi phục bản này.'
    );
    hashChecked = true;
  }
  const sha = hex(new Uint8Array(await crypto.subtle.digest('SHA-256', data)));
  return { app, info: appInfo(appData), hashChecked, sha, layout: parts.map((p) => p.name).join(', ') };
}

export function createTsmRestore(dialogEl) {
  const q = (sel) => dialogEl.querySelector(sel);
  const statusEl = q('[data-restore-status]');
  const statusWrapEl = q('[data-restore-status-wrap]');
  const progressEl = q('[data-restore-progress]');
  const percentEl = q('[data-restore-percent]');
  const logEl = q('[data-restore-log]');
  const startBtn = q('[data-restore-start]');
  const closeBtn = q('[data-restore-close]');
  const guardEl = q('[data-restore-guard]');
  const fileInput = q('[data-restore-file]');
  const fileLabel = q('[data-restore-pick]');
  const summaryEl = q('[data-restore-summary]');

  let transport = null;
  let busy = false;
  let backup = null; // { name, data, ...inspectBackup }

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
  // Đóng trang giữa lúc ghi làm máy không khởi động được: hỏi lại trước khi rời trang.
  const holdPage = (event) => {
    event.preventDefault();
    event.returnValue = '';
  };
  const setBusy = (on, writing = false) => {
    busy = on;
    startBtn.disabled = on || !backup;
    closeBtn.disabled = on;
    fileInput.disabled = on;
    fileLabel.classList.toggle('is-disabled', on);
    dialogEl.setAttribute('closedby', on ? 'none' : 'closerequest');
    guardEl.style.visibility = on ? 'visible' : 'hidden';
    if (writing) window.addEventListener('beforeunload', holdPage);
    else window.removeEventListener('beforeunload', holdPage);
  };

  function showSummary() {
    summaryEl.replaceChildren();
    summaryEl.hidden = !backup;
    if (!backup) return;
    const rows = [
      ['Tệp', backup.name],
      ['Firmware sẽ chạy', describe(backup.info)],
      ['Phân vùng', backup.layout],
      ['SHA-256 tệp', backup.sha],
    ];
    for (const [label, value] of rows) {
      const wrap = document.createElement('div');
      const dt = document.createElement('dt');
      const dd = document.createElement('dd');
      dt.textContent = label;
      dd.textContent = value;
      if (label.startsWith('SHA')) {
        wrap.className = 'restore-sha';
        dd.className = 'sha-value';
      }
      wrap.append(dt, dd);
      summaryEl.append(wrap);
    }
  }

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
    backup = null;
    fileInput.value = '';
    showSummary();
    setStep('none');
    setProgress(0);
    logEl.textContent = '';
    setStatus('Chọn tệp sao lưu toàn bộ 16 MB (tên thường kết thúc bằng -full-16MB.bin).', 'neutral');
    startBtn.hidden = false;
    startBtn.textContent = 'Chọn cổng USB và khôi phục';
    setBusy(false);
  }

  fileInput.addEventListener('change', async () => {
    const file = fileInput.files?.[0];
    fileInput.value = '';
    if (!file || busy) return;
    backup = null;
    showSummary();
    setStep('file');
    setProgress(0);
    logEl.textContent = '';
    setBusy(true);
    setStatus(`Đang kiểm tra ${file.name}…`, 'working');
    try {
      const data = new Uint8Array(await file.arrayBuffer());
      const result = await inspectBackup(data);
      backup = { name: file.name, data, ...result };
      appendLog(`Tệp ${file.name}: ${data.length} byte · SHA-256 ${result.sha}`);
      appendLog(`Phân vùng: ${result.layout}`);
      appendLog(
        `Firmware sẽ chạy: ${describe(result.info)} @ 0x${result.app.address.toString(16)}${
          result.hashChecked ? ' · SHA-256 gắn trong ảnh khớp' : ''
        }`
      );
      setStep('connect');
      setStatus(
        'Tệp hợp lệ. Trên máy vào "Cài đặt → Khôi phục cổng", hoặc rút cáp, giữ nút BOOT, cắm lại rồi thả. Sau đó bấm nút bên dưới.',
        'success'
      );
    } catch (error) {
      setStep('file', true);
      appendLog(`[LỖI] ${error.message}`);
      setStatus(error.message, 'error');
    } finally {
      setBusy(false);
      showSummary();
    }
  });

  closeBtn.addEventListener('click', async () => {
    if (busy) return;
    await disconnect();
    dialogEl.close();
  });
  dialogEl.addEventListener('cancel', (event) => {
    if (busy) {
      event.preventDefault();
      setStatus('Đang làm việc với máy — chờ xong rồi hãy đóng, đừng rút cáp.', 'warn');
    }
  });
  dialogEl.addEventListener('close', () => {
    disconnect();
    backup = null;
  });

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
    if (busy || !backup) return;
    if (!('serial' in navigator)) {
      setStatus('Trình duyệt chưa hỗ trợ WebSerial. Hãy mở trang bằng Chrome hoặc Edge trên máy tính.', 'error');
      return;
    }
    setBusy(true);
    let step = 'connect';
    let written = false;
    try {
      // requestPort() phải chạy ngay trong thao tác bấm, trước mọi await khác.
      setStatus('Hãy chọn cổng "USB JTAG/serial debug unit" trong cửa sổ của trình duyệt…', 'working');
      const port = await navigator.serial.requestPort({
        filters: [{ usbVendorId: 0x303a, usbProductId: 0x1001 }],
      });
      await disconnect();

      setStep('connect');
      setProgress(3);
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
      appendLog('[1/4] Kết nối ESP32-S31 (usb_reset); chưa ghi gì vào Flash.');
      await connectS31(loader);
      const security = await loader.getSecurityInfo();
      require(
        security.chipId === S31_CHIP_ID &&
          !security.parsedFlags.SECURE_BOOT_EN &&
          !security.parsedFlags.SECURE_DOWNLOAD_ENABLE &&
          (security.flashCryptCnt.toString(2).match(/1/g) || []).length % 2 === 0,
        'Máy đã bật Secure Boot hoặc mã hoá Flash, không khôi phục được (chưa ghi gì).'
      );
      const capacity = await loader.detectFlashSize();
      require(loader.flashSizeBytes(capacity) === FLASH_SIZE, 'Flash của máy không đúng 16 MB, chưa ghi gì.');
      await prepareS31Flash(loader, FLASH_SIZE);
      const mac = await loader.chip.readMac(loader);
      appendLog(`Đã nhận diện ESP32-S31 · MAC: ${mac} · Flash: ${capacity}`);

      step = 'inspect';
      setStep('inspect');
      setProgress(8);
      setStatus('Đang đọc bảng phân vùng hiện tại của máy…', 'working');
      const table = await readS31Flash(loader, TABLE_AT, 0x1000);
      const now = parsePartitions(table);
      appendLog(`[2/4] Máy đang có phân vùng: ${now.map((p) => p.name).join(', ') || 'không đọc được'}`);
      appendLog(`Sẽ ghi đè toàn bộ 16 MB bằng ${backup.name} (${describe(backup.info)}).`);

      step = 'write';
      setStep('write');
      setBusy(true, true);
      require((await loader.chip.readMac(loader)) === mac, 'Nhận diện máy thay đổi bất thường, chưa ghi gì.');
      setProgress(10);
      setStatus('Đang nén dữ liệu để ghi…', 'working');
      const started = performance.now();
      written = true;
      await loader.writeFlash({
        fileArray: [{ data: backup.data, address: 0 }],
        flashSize: 'keep',
        flashMode: 'keep',
        flashFreq: 'keep',
        eraseAll: false,
        compress: true,
        reportProgress: (_index, done, total) => {
          const ratio = done / Math.max(1, total);
          const secs = (performance.now() - started) / 1000;
          const left = done ? Math.max(0, Math.round((secs * (total - done)) / done)) : 0;
          setProgress(10 + ratio * 75);
          setStatus(
            `Đang ghi: ${Math.floor(ratio * 100)}%${done > 0 && ratio < 1 ? ` · còn khoảng ${left} giây` : ''} — giữ nguyên cáp, đừng đóng trang…`,
            'working'
          );
        },
      });
      appendLog(`[3/4] Ghi xong 16 MB (${Math.round((performance.now() - started) / 1000)} giây).`);
      setProgress(86);
      setStatus('Đang đối chiếu MD5 cả 16 MB trên chip (khoảng nửa phút)…', 'working');
      const md5 = await verifyS31Flash(loader, 0, backup.data);
      appendLog(`MD5 trên chip khớp với tệp: ${md5}`);

      step = 'reboot';
      setStep('reboot');
      setProgress(97);
      setStatus('Khôi phục xong và đã kiểm tra. Đang khởi động lại máy…', 'working');
      await rebootDevice(loader);
      setStep('done');
      setProgress(100);
      setStatus(
        `Đã khôi phục ${describe(backup.info)}. Máy tự khởi động lại trong vài giây; nếu vẫn đứng ở chế độ BOOT, bấm nhẹ nút nguồn.`,
        'success'
      );
      appendLog('[4/4] Hoàn tất, đã gửi lệnh khởi động lại.');
      startBtn.hidden = true;
      window.gtag?.('event', 'restore_success', { firmware_version: backup.info?.version || 'unknown' });
    } catch (error) {
      setStep(step, true);
      appendLog(`[LỖI] ${error.stack || error.message}`);
      window.gtag?.('event', 'restore_error', { step, written });
      const msg = connectionMessage(error);
      setStatus(
        written
          ? `Ghi chưa trọn vẹn: ${msg} Máy có thể chưa khởi động được — đừng rút cáp lâu, bấm "Thử lại" để ghi lại từ đầu (giữ BOOT khi cắm nếu cần).`
          : msg,
        'error'
      );
      startBtn.textContent = 'Thử lại';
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
