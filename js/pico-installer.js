/* SPDX-License-Identifier: LicenseRef-Kiikoread-Personal-Study-1.0
 * Trình cài qua cáp (WebSerial) cho TSM Reader trên PICO, tức Read Pico RDP-G01-W (ESP32-S3).
 * Đọc bảng phân vùng trước; đúng bảng của KiikoRead/TSM thì ghi bốn tệp và giữ dữ liệu, khác bảng thì phải cài mới
 * toàn phần. Ghi xong đọc lại cả bốn tệp để so SHA-256.
 * Based on kiikoread flash/pico-installer.js (Apache-2.0).
 */
import { classifyDeviceTable, requirePicoTable } from './pico-flash-core.js?v=20261225a';
import { PICO_PROFILE, prepareFirmwareBundle, sha256Hex } from './flasher-integrity.js?v=20261225a';

const STEPS = ['verify', 'connect', 'inspect', 'write', 'reboot'];
const CONNECT_TIMEOUT_MS = 45000;
// Bit giữ chip ở chế độ BOOT qua các lần khởi động lại (máy đặt khi bấm "Vào chế độ BOOT"); esptool cũng xoá trước khi reset.
const RTC_CNTL_OPTION1_REG = 0x6000812c;
const FORCE_DOWNLOAD_BOOT = 1;

const NOTES = {
  upgrade: [
    'safe',
    'Dành cho máy đang chạy KiikoRead hoặc TSM Reader. Cài đặt, Wi-Fi và tiến độ đọc trong máy được giữ nguyên.',
  ],
  fresh: [
    'warn',
    'Xoá sạch bộ nhớ trong của máy rồi cài lại từ đầu: phần mềm cũ, cài đặt, Wi-Fi và tiến độ đọc đều mất. Thẻ nhớ không bị đụng tới. Trang này chưa có cách đưa PICO về phần mềm gốc của hãng.',
  ],
};

const need = (ok, message) => {
  if (!ok) throw Error(message);
};

function friendly(error) {
  if (error.name === 'NotFoundError') return 'Bạn chưa chọn cổng nào.';
  if (error.name === 'NetworkError' || error.name === 'InvalidStateError')
    return 'Không mở được cổng USB. Bạn đóng các trang cài hay cửa sổ serial khác, cắm lại cáp rồi thử lại.';
  if (/Failed to connect with the device|CONNECT_TIMEOUT/.test(error.message))
    return 'Máy không trả lời. Bạn vào Cài đặt → Hệ thống → Nâng cao → Nạp BOOT, bấm Vào chế độ BOOT, rồi chọn lại cổng.';
  return error.message;
}

export function createPicoInstaller(dialogEl, { loadTool = () => import('./vendor/metalio/esptool-js-0.7.0.js') } = {}) {
  const q = (sel) => dialogEl.querySelector(sel);
  const statusEl = q('[data-flash-status]');
  const statusWrapEl = q('[data-flash-status-wrap]');
  const progressEl = q('[data-flash-progress]');
  const percentEl = q('[data-flash-percent]');
  const logEl = q('[data-flash-log]');
  const startBtn = q('[data-flash-start]');
  const closeBtn = q('[data-flash-close]');
  const copyLogBtn = q('[data-flash-copy-log]');
  const noteEl = q('[data-flash-mode-note]');
  const guardEl = q('[data-flash-guard]');
  const modes = [...dialogEl.querySelectorAll('input[type="radio"]')];

  let snapshot = null;
  let transport = null;
  let loader = null;
  let busy = false;
  let complete = false;

  const say = (text, tone = 'neutral') => {
    statusEl.textContent = text;
    statusWrapEl.dataset.tone = tone;
  };
  const log = (text) => {
    logEl.textContent = `${logEl.textContent}${text}\n`.slice(-24000);
    logEl.scrollTop = logEl.scrollHeight;
  };
  const progress = (value) => {
    const pct = Math.max(0, Math.min(100, Math.round(value)));
    progressEl.value = pct;
    percentEl.textContent = `${pct}%`;
  };
  const step = (key, failed = false) => {
    const at = key === 'done' ? STEPS.length : STEPS.indexOf(key);
    STEPS.forEach((name, i) => {
      q(`[data-step="${name}"]`).dataset.state = i < at ? 'done' : i > at ? 'pending' : failed ? 'error' : 'active';
    });
  };
  const mode = () => modes.find((input) => input.checked)?.value || 'upgrade';
  const setMode = (value) => {
    modes.forEach((input) => {
      input.checked = input.value === value;
    });
    [noteEl.dataset.tone, noteEl.textContent] = NOTES[value];
  };
  const setBusy = (on) => {
    busy = on;
    startBtn.disabled = on;
    closeBtn.disabled = on;
    modes.forEach((input) => {
      input.disabled = on;
    });
    dialogEl.setAttribute('closedby', on ? 'none' : 'closerequest');
    guardEl.style.visibility = on ? 'visible' : 'hidden';
  };

  async function disconnect() {
    const previous = transport;
    transport = null;
    loader = null;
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
  }

  async function read(address, size, label, onRatio = () => {}) {
    const started = performance.now();
    let last = 0;
    const bytes = await loader.readFlash(address, size, (_chunk, done, total) => {
      const now = performance.now();
      if (now - last < 180 && done !== total) return;
      last = now;
      say(`${label}: ${Math.floor((done / total) * 100)}%`, 'working');
      onRatio(done / total);
    });
    need(bytes instanceof Uint8Array && bytes.length === size, `${label}: đọc thiếu dữ liệu.`);
    log(`${label}: 0x${address.toString(16)}, ${size} byte, ${Math.round(performance.now() - started)} ms`);
    return bytes;
  }

  async function connect(port) {
    const { ESPLoader, Transport } = await loadTool();
    transport = new Transport(port);
    loader = new ESPLoader({
      transport,
      baudrate: 115200,
      romBaudrate: 115200,
      serialOptions: { bufferSize: 65536 },
      terminal: { clean() {}, write: log, writeLine: log },
    });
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
      chip === 'ESP32-S3' && loader.chip.IMAGE_CHIP_ID === PICO_PROFILE.chip,
      chip === 'ESP32-S31'
        ? 'Máy đang cắm là Metalio (ESP32-S31), không phải PICO. Bạn đóng cửa sổ này rồi chọn Metalio ở trên.'
        : `Máy đang cắm dùng chip ${chip || 'lạ'}, không phải PICO.`,
    );
    need(!loader.secureDownloadMode, 'Máy đang khoá chế độ nạp, không cài được gói này.');
    const security = await loader.getSecurityInfo();
    const flags = security.parsedFlags || {};
    const cryptBits = Number(security.flashCryptCnt || 0).toString(2).replace(/0/g, '').length;
    need(
      security.chipId === PICO_PROFILE.chip && !flags.SECURE_BOOT_EN && !flags.SECURE_DOWNLOAD_ENABLE && cryptBits % 2 === 0,
      'Máy đã bật Secure Boot hoặc mã hoá Flash, không cài được gói này.',
    );
    const capacity = await loader.detectFlashSize();
    need(capacity && loader.flashSizeBytes(capacity) >= 0x1000000, 'Bộ nhớ của máy không đủ 16 MB.');
    need(loader.IS_STUB, 'Chương trình nạp chưa chạy được trên máy.');
    log(`Đã nhận PICO (ESP32-S3), bộ nhớ ${capacity}.`);
  }

  async function install() {
    if (busy || complete || !snapshot) return;
    if (!('serial' in navigator)) {
      say('Trình duyệt này không có WebSerial. Bạn mở trang bằng Chrome hoặc Edge trên máy tính.', 'error');
      return;
    }
    const { manifest, manifestURL } = snapshot;
    let current = 'verify';
    let writing = false;
    let verified = false;
    const enter = (key) => {
      current = key;
      step(key);
    };
    logEl.textContent = '';
    setBusy(true);
    progress(0);
    try {
      // Phải gọi ngay trong cú bấm, trước mọi await khác.
      say('Chọn cổng của máy trong cửa sổ của trình duyệt…', 'working');
      const port = await navigator.serial.requestPort({ filters: [{ usbVendorId: 0x303a }] });
      await disconnect();

      enter('verify');
      const bundle = await prepareFirmwareBundle(
        manifest,
        manifestURL,
        (done, total, name) => {
          say(`Đang tải và so SHA-256 (${done}/${total}): ${name}`, 'working');
          progress((done / total) * 12);
        },
        PICO_PROFILE,
      );
      const parts = [...bundle.parts].sort((a, b) => a.offset - b.offset);
      const table = parts.find((part) => part.name === 'partitions.bin').data;
      requirePicoTable(table);
      log(`Gói ${manifest.version}: đủ 4 tệp, đúng SHA-256, đúng chip ESP32-S3.`);

      enter('connect');
      say('Đang kết nối máy…', 'working');
      await connect(port);
      progress(16);

      enter('inspect');
      const before = await read(0x8000, 0x1000, 'Đọc bảng phân vùng');
      const device = classifyDeviceTable(before);
      log(`Bảng phân vùng trên máy: ${device.detail}.`);
      if (device.kind !== 'same' && mode() !== 'fresh') {
        setMode('fresh');
        throw Error(
          'Máy chưa chạy KiikoRead hay TSM Reader nên không cập nhật được. Chưa ghi gì vào máy. Trang đã chuyển sang Cài mới toàn phần: bạn đọc phần lưu ý ở trên, đồng ý thì bấm lại nút bên dưới.',
        );
      }
      const fresh = mode() === 'fresh';
      const again = await read(0x8000, 0x1000, 'Đọc lại bảng phân vùng');
      need(again.every((v, i) => v === before[i]), 'Hai lần đọc máy cho kết quả khác nhau. Bạn cắm lại cáp rồi thử lại.');
      progress(20);

      enter('write');
      writing = true;
      say(fresh ? 'Đang xoá bộ nhớ trong, mất khoảng một phút…' : 'Đang ghi…', 'working');
      log(fresh ? 'Xoá toàn bộ Flash rồi ghi 4 tệp.' : 'Ghi 4 tệp, không đụng tới vùng cài đặt và vùng dữ liệu.');
      const total = parts.reduce((sum, part) => sum + part.data.length, 0);
      const startOf = parts.map((_, i) => parts.slice(0, i).reduce((sum, part) => sum + part.data.length, 0));
      await loader.writeFlash({
        fileArray: parts.map((part) => ({ data: part.data, address: part.offset })),
        flashSize: 'keep',
        flashMode: 'keep',
        flashFreq: 'keep',
        eraseAll: fresh,
        compress: true,
        reportProgress: (index, written, size) => {
          const done = (startOf[index] + (written / Math.max(1, size)) * parts[index].data.length) / total;
          progress(20 + done * 45);
          say(`Đang ghi: ${Math.floor(done * 100)}%. Giữ nguyên cáp USB.`, 'working');
        },
      });
      for (let i = 0; i < parts.length; i++) {
        const part = parts[i];
        const back = await read(part.offset, part.data.length, `Đọc lại ${part.path}`, (ratio) =>
          progress(65 + ((startOf[i] + ratio * part.data.length) / total) * 32),
        );
        need((await sha256Hex(back)) === part.sha256, `${part.path} đọc lại không khớp SHA-256.`);
        log(`${part.path}: đọc lại đúng SHA-256.`);
      }
      verified = true;

      enter('reboot');
      progress(98);
      say('Đã ghi đúng cả 4 tệp, đang khởi động lại máy…', 'working');
      try {
        await loader.writeReg(RTC_CNTL_OPTION1_REG, 0, FORCE_DOWNLOAD_BOOT);
        await loader.after('hard_reset');
      } catch (error) {
        log(`[Khởi động lại] ${error.message}`);
      }
      complete = true;
      step('done');
      progress(100);
      say(
        `Đã cài xong bản ${manifest.version}. Máy tự khởi động lại trong vài giây; nếu màn hình không đổi, rút cáp, giữ nút nguồn 10 giây cho tắt hẳn rồi bật lại.`,
        'success',
      );
      startBtn.hidden = true;
      window.gtag?.('event', 'flash_success', { machine: 'pico', mode: fresh ? 'fresh' : 'upgrade', firmware_version: manifest.version });
    } catch (error) {
      if (error.name === 'NotFoundError') step('none');
      else step(current, true);
      log(`[LỖI] ${error.stack || error.message}`);
      window.gtag?.('event', 'flash_error', { machine: 'pico', step: current, verified });
      const text = friendly(error);
      if (writing && !verified) {
        // Ghi dở: cập nhật lại hay cài mới đều ghi đủ bốn tệp, nên chỉ cần chạy lại.
        say(`${text} Máy có thể chưa khởi động được. Đừng rút cáp, bấm Thử lại để ghi lại từ đầu.`, 'error');
      } else {
        say(/ghi gì vào máy/.test(text) ? text : `${text} Chưa ghi gì vào máy.`, 'error');
      }
      startBtn.textContent = 'Thử lại';
    } finally {
      await disconnect();
      setBusy(false);
    }
  }

  modes.forEach((input) => input.addEventListener('change', () => setMode(mode())));
  startBtn.addEventListener('click', install);
  closeBtn.addEventListener('click', () => {
    if (!busy) dialogEl.close();
  });
  dialogEl.addEventListener('cancel', (event) => {
    if (busy) event.preventDefault();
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

  return {
    open(nextSnapshot) {
      snapshot = nextSnapshot;
      complete = false;
      q('[data-flash-subtitle]').textContent = `Bản ${snapshot.manifest.version} · Read Pico RDP-G01-W (ESP32-S3)`;
      setMode('upgrade');
      step('none');
      progress(0);
      say('Mở khoá máy, cắm cáp rồi bấm nút bên dưới.');
      logEl.textContent = '';
      startBtn.hidden = false;
      startBtn.textContent = 'Chọn cổng USB và cài đặt';
      setBusy(false);
      dialogEl.showModal();
    },
  };
}
