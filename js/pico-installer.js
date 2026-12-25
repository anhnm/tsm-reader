/* SPDX-License-Identifier: LicenseRef-Kiikoread-Personal-Study-1.0
 * Trình cài qua cáp (WebSerial) cho TSM Reader trên PICO, tức Read Pico RDP-G01-W (ESP32-S3).
 * Đọc bảng phân vùng trước; đúng bảng của KiikoRead/TSM thì ghi bốn tệp và giữ dữ liệu, khác bảng thì phải cài mới
 * toàn phần. Ghi xong đọc lại cả bốn tệp để so SHA-256.
 * Based on kiikoread flash/pico-installer.js (Apache-2.0).
 */
import { classifyDeviceTable, requirePicoTable } from './pico-flash-core.js?v=20261225b';
import { createPanel, createPicoSession, friendly, need, pickPort } from './pico-session.js?v=20261225b';
import { PICO_PROFILE, prepareFirmwareBundle, sha256Hex } from './flasher-integrity.js?v=20261225a';

const STEPS = ['verify', 'connect', 'inspect', 'write', 'reboot'];

const NOTES = {
  upgrade: [
    'safe',
    'Dành cho máy đang chạy KiikoRead hoặc TSM Reader. Cài đặt, Wi-Fi và tiến độ đọc trong máy được giữ nguyên.',
  ],
  fresh: [
    'warn',
    'Xoá sạch bộ nhớ trong của máy rồi cài lại từ đầu: phần mềm cũ, cài đặt, Wi-Fi và tiến độ đọc đều mất. Thẻ nhớ không bị đụng tới. Máy còn phần mềm gốc của hãng thì bạn đóng cửa sổ này, bấm Sao lưu 16 MB trước: tệp đó là cách duy nhất để quay về.',
  ],
};

export function createPicoInstaller(dialogEl, { loadTool } = {}) {
  const panel = createPanel(dialogEl, STEPS);
  const { q, say, log, progress, step, startBtn } = panel;
  const session = createPicoSession(log, loadTool);
  const noteEl = q('[data-flash-mode-note]');
  const modes = [...dialogEl.querySelectorAll('input[type="radio"]')];

  let snapshot = null;
  let complete = false;
  let halfWritten = false; // ghi dở từ lần bấm trước cũng tính, tới khi có một lần ghi đủ

  const mode = () => modes.find((input) => input.checked)?.value || 'upgrade';
  const setMode = (value) => {
    modes.forEach((input) => {
      input.checked = input.value === value;
    });
    [noteEl.dataset.tone, noteEl.textContent] = NOTES[value];
  };
  const setBusy = (on) => {
    panel.setBusy(on);
    modes.forEach((input) => {
      input.disabled = on;
    });
  };

  async function read(address, size, label, onRatio = () => {}) {
    const started = performance.now();
    let last = 0;
    const bytes = await session.loader.readFlash(address, size, (_chunk, done, total) => {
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

  async function install() {
    if (panel.busy || complete || !snapshot) return;
    if (!('serial' in navigator)) {
      say('Trình duyệt này không có WebSerial. Bạn mở trang bằng Chrome hoặc Edge trên máy tính.', 'error');
      return;
    }
    const { manifest, manifestURL } = snapshot;
    let current = 'verify';
    let verified = false;
    const enter = (key) => {
      current = key;
      step(key);
    };
    panel.clearLog();
    setBusy(true);
    progress(0);
    try {
      // Phải gọi ngay trong cú bấm, trước mọi await khác.
      say('Chọn cổng của máy trong cửa sổ của trình duyệt…', 'working');
      const port = await pickPort();
      await session.close();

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
      await session.connect(port);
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
      halfWritten = true;
      panel.holdPage(true);
      say(fresh ? 'Đang xoá bộ nhớ trong, mất khoảng một phút…' : 'Đang ghi…', 'working');
      log(fresh ? 'Xoá toàn bộ Flash rồi ghi 4 tệp.' : 'Ghi 4 tệp, không đụng tới vùng cài đặt và vùng dữ liệu.');
      const total = parts.reduce((sum, part) => sum + part.data.length, 0);
      const startOf = parts.map((_, i) => parts.slice(0, i).reduce((sum, part) => sum + part.data.length, 0));
      await session.loader.writeFlash({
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
      halfWritten = false;

      enter('reboot');
      progress(98);
      say('Đã ghi đúng cả 4 tệp, đang khởi động lại máy…', 'working');
      await session.reboot();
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
      const text = friendly(error, halfWritten);
      if (halfWritten) {
        // Ghi dở: cập nhật lại hay cài mới đều ghi đủ bốn tệp, nên chỉ cần chạy lại.
        say(`${text} Máy có thể chưa khởi động được. Cắm lại cáp rồi bấm Thử lại để ghi lại từ đầu.`, 'error');
      } else {
        say(/ghi gì vào máy/.test(text) ? text : `${text} Chưa ghi gì vào máy.`, 'error');
      }
      startBtn.textContent = 'Thử lại';
    } finally {
      await session.close();
      setBusy(false);
    }
  }

  modes.forEach((input) => input.addEventListener('change', () => setMode(mode())));
  startBtn.addEventListener('click', install);

  return {
    open(nextSnapshot) {
      snapshot = nextSnapshot;
      complete = false;
      q('[data-flash-subtitle]').textContent = `Bản ${snapshot.manifest.version} · Read Pico RDP-G01-W (ESP32-S3)`;
      setMode('upgrade');
      step('none');
      progress(0);
      say('Mở khoá máy, cắm cáp rồi bấm nút bên dưới.');
      panel.clearLog();
      startBtn.hidden = false;
      startBtn.textContent = 'Chọn cổng USB và cài đặt';
      setBusy(false);
      dialogEl.showModal();
    },
  };
}
