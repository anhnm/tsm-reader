/* SPDX-License-Identifier: LicenseRef-Kiikoread-Personal-Study-1.0
 * Sao lưu cả bộ nhớ 16 MB của PICO (Read Pico RDP-G01-W, ESP32-S3) ra tệp .bin, và ghi lại tệp đó vào máy, qua WebSerial.
 * Sao lưu chỉ đọc. Khôi phục kiểm tra tệp trước, ghi từ 0x0, rồi so MD5 tính ngay trên máy.
 */
import { PICO_FLASH_SIZE, inspectPicoBackup } from './pico-flash-core.js?v=20261225b';
import { createPanel, createPicoSession, friendly, md5Hex, need, pickPort, whilePlugged } from './pico-session.js?v=20261225b';
import { sha256Hex } from './flasher-integrity.js?v=20261225a';

const MB = 0x100000;
// Dừng giữa chừng thì máy còn ở chế độ nạp, bấm phím không ăn: chỉ cách ra để người dùng khỏi tưởng máy hỏng.
const LEAVE = ' Không thử nữa thì rút cáp, giữ nút nguồn 10 giây cho tắt hẳn rồi bật lại.';
const NO_SERIAL = 'Trình duyệt này không có WebSerial. Bạn mở trang bằng Chrome hoặc Edge trên máy tính.';
const safeName = (text) => String(text || '').replace(/[^0-9A-Za-z._-]+/g, '-').replace(/^-+|-+$/g, '');
const describe = (info) => (info ? `${info.project || 'không rõ tên'} ${info.version || ''}`.trim() : 'không rõ tên');
// Nhường một nhịp để trình duyệt kịp vẽ dòng trạng thái trước một việc nặng.
const paint = () => new Promise((resolve) => setTimeout(resolve, 60));

// Dòng trạng thái có phần trăm và thời gian còn lại, không vẽ quá năm lần mỗi giây.
function ticker(show) {
  const started = performance.now();
  let last = 0;
  return (done, total) => {
    const now = performance.now();
    if (now - last < 200 && done !== total) return;
    last = now;
    const ratio = done / Math.max(1, total);
    const left = Math.round(((now - started) / 1000) * (1 / Math.max(ratio, 1e-6) - 1));
    const wait = left >= 90 ? `còn khoảng ${Math.round(left / 60)} phút` : `còn khoảng ${left} giây`;
    show(ratio, `${Math.floor(ratio * 100)}%${ratio > 0.03 && ratio < 1 ? `, ${wait}` : ''}`);
  };
}

export function createPicoBackup(dialogEl, { loadTool } = {}) {
  const panel = createPanel(dialogEl, ['connect', 'read', 'check', 'save']);
  const { q, say, log, progress, step, startBtn } = panel;
  const session = createPicoSession(log, loadTool);
  const saveLink = q('[data-flash-save]');
  let fileURL = null;

  const releaseFile = () => {
    if (fileURL) URL.revokeObjectURL(fileURL);
    fileURL = null;
    saveLink.hidden = true;
    saveLink.removeAttribute('href');
  };

  async function backup() {
    if (panel.busy) return;
    if (!('serial' in navigator)) {
      say(NO_SERIAL, 'error');
      return;
    }
    let current = 'connect';
    const enter = (key) => {
      current = key;
      step(key);
    };
    releaseFile();
    panel.clearLog();
    panel.setBusy(true);
    progress(0);
    try {
      say('Chọn cổng của máy trong cửa sổ của trình duyệt…', 'working');
      const port = await pickPort();
      await session.close();

      enter('connect');
      say('Đang kết nối máy…', 'working');
      await session.connect(port);
      progress(4);

      enter('read');
      const started = performance.now();
      const tick = ticker((ratio, text) => {
        progress(4 + ratio * 90);
        say(`Đang đọc bộ nhớ: ${text}. Giữ nguyên cáp USB.`, 'working');
      });
      const data = await whilePlugged(port, () => session.readChecked(0, PICO_FLASH_SIZE, tick));
      log(`Đọc đủ 16 MB, MD5 từng khúc khớp, ${Math.round((performance.now() - started) / 1000)} giây.`);

      enter('check');
      say('Đang kiểm tra bản vừa đọc…', 'working');
      await paint();
      let found = null;
      let problem = '';
      try {
        found = await inspectPicoBackup(data);
        log(`Phần mềm trong bản sao lưu: ${describe(found.info)} @ 0x${found.app.address.toString(16)}. Phân vùng: ${found.layout}.`);
      } catch (error) {
        problem = error.message;
        log(`[Lưu ý] ${problem}`);
      }
      const name = `PICO-${[found?.info?.project, found?.info?.version].map(safeName).filter(Boolean).join('-') || 'khong-ro'}-full-16MB.bin`;
      log(`Tệp: ${name}, SHA-256 ${await sha256Hex(data)}`);

      enter('save');
      fileURL = URL.createObjectURL(new Blob([data], { type: 'application/octet-stream' }));
      saveLink.href = fileURL;
      saveLink.download = name;
      saveLink.hidden = false;
      saveLink.click();
      await session.reboot();
      step('done');
      progress(100);
      if (found) {
        say(
          `Đã đọc đủ 16 MB, tệp ${name} đang được tải về. Bạn xem trong thư mục tải về có tệp này rồi hãy cài bản khác. Máy tự khởi động lại trong vài giây.`,
          'success',
        );
      } else {
        // Vẫn giao tệp, nhưng phải nói trước khi người dùng xoá sạch máy rồi mới biết không khôi phục được.
        say(
          `Đã đọc đủ 16 MB và lưu ${name}, nhưng trang này không nhận ra phần mềm trong đó nên chưa khôi phục lại được từ đây (${problem}) Bạn đừng cài mới toàn phần, chép nhật ký gửi qua phiếu góp ý nhé.`,
          'warn',
        );
      }
      startBtn.textContent = 'Sao lưu lại';
      window.gtag?.('event', 'backup_success', { machine: 'pico', restorable: Boolean(found), firmware_version: found?.info?.version || 'unknown' });
    } catch (error) {
      if (error.name === 'NotFoundError') step('none');
      else step(current, true);
      log(`[LỖI] ${error.stack || error.message}`);
      say(`${friendly(error)} Sao lưu chỉ đọc nên máy không bị thay đổi gì.${current === 'connect' ? '' : LEAVE}`, 'error');
      startBtn.textContent = 'Thử lại';
      window.gtag?.('event', 'backup_error', { machine: 'pico', step: current });
    } finally {
      await session.close();
      panel.setBusy(false);
    }
  }

  startBtn.addEventListener('click', backup);
  dialogEl.addEventListener('close', () => {
    if (!dialogEl.open) releaseFile();
  });

  return {
    open() {
      releaseFile();
      step('none');
      progress(0);
      panel.clearLog();
      say('Mở khoá máy, cắm cáp rồi bấm nút bên dưới.');
      startBtn.textContent = 'Chọn cổng USB và sao lưu';
      panel.setBusy(false);
      dialogEl.showModal();
    },
  };
}

export function createPicoRestore(dialogEl, { loadTool } = {}) {
  const panel = createPanel(dialogEl, ['file', 'connect', 'inspect', 'write', 'reboot']);
  const { q, say, log, progress, step, startBtn } = panel;
  const session = createPicoSession(log, loadTool);
  const fileInput = q('[data-restore-file]');
  const fileLabel = q('[data-restore-pick]');
  const summaryEl = q('[data-restore-summary]');
  let backup = null;
  let halfWritten = false; // ghi dở từ lần bấm trước cũng tính, tới khi có một lần ghi đủ

  const setBusy = (on) => {
    panel.setBusy(on);
    startBtn.disabled = on || !backup;
    fileInput.disabled = on;
    fileLabel.classList.toggle('is-disabled', on);
  };

  function showSummary() {
    summaryEl.hidden = !backup;
    summaryEl.replaceChildren();
    if (!backup) return;
    const rows = [
      ['Tệp', backup.name],
      ['Phần mềm sẽ chạy', describe(backup.info)],
      ['SHA-256 của tệp', backup.sha],
    ];
    for (const [label, value] of rows) {
      const wrap = document.createElement('div');
      const dt = document.createElement('dt');
      const dd = document.createElement('dd');
      dt.textContent = label;
      dd.textContent = value;
      if (value === backup.sha) {
        wrap.className = 'restore-sha';
        dd.className = 'sha-value';
      }
      wrap.append(dt, dd);
      summaryEl.append(wrap);
    }
  }

  async function pickFile() {
    const file = fileInput.files?.[0];
    fileInput.value = '';
    if (!file || panel.busy) return;
    backup = null;
    showSummary();
    step('file');
    progress(0);
    panel.clearLog();
    startBtn.hidden = false;
    startBtn.textContent = 'Chọn cổng USB và khôi phục';
    setBusy(true);
    say(`Đang kiểm tra ${file.name}…`, 'working');
    try {
      // Bản sao lưu luôn đúng 16 MB, tệp to hơn hẳn thì khỏi nạp vào bộ nhớ.
      need(file.size <= 2 * PICO_FLASH_SIZE, 'Tệp quá lớn, bản sao lưu phải đúng 16.777.216 byte.');
      const data = new Uint8Array(await file.arrayBuffer());
      const found = await inspectPicoBackup(data);
      backup = { name: file.name, data, sha: await sha256Hex(data), ...found };
      log(`Tệp ${file.name}: ${data.length} byte, SHA-256 ${backup.sha}`);
      log(`Phần mềm sẽ chạy: ${describe(found.info)} @ 0x${found.app.address.toString(16)}. Phân vùng: ${found.layout}.`);
      step('connect');
      say('Tệp dùng được. Mở khoá máy, cắm cáp rồi bấm nút bên dưới.', 'success');
    } catch (error) {
      step('file', true);
      log(`[LỖI] ${error.message}`);
      say(error.message, 'error');
    } finally {
      showSummary();
      setBusy(false);
    }
  }

  async function restore() {
    if (panel.busy || !backup) return;
    if (!('serial' in navigator)) {
      say(NO_SERIAL, 'error');
      return;
    }
    const { data, info, name } = backup;
    let current = 'connect';
    const enter = (key) => {
      current = key;
      step(key);
    };
    setBusy(true);
    progress(0);
    try {
      say('Chọn cổng của máy trong cửa sổ của trình duyệt…', 'working');
      const port = await pickPort();
      await session.close();

      enter('connect');
      say('Đang kết nối máy…', 'working');
      await session.connect(port);
      progress(4);

      enter('inspect');
      say('Đang đọc thử máy…', 'working');
      // Đọc được đúng dữ liệu rồi mới ghi: cáp hay cổng chập chờn thì dừng ở đây, máy còn nguyên.
      await whilePlugged(port, () => session.readChecked(0, 0x10000));
      progress(6);

      enter('write');
      log(`Ghi đè cả 16 MB bằng ${name}.`);
      say('Đang nén dữ liệu để ghi, trang có thể đứng vài giây…', 'working');
      await paint();
      panel.holdPage(true);
      const started = performance.now();
      const tick = ticker((ratio, text) => {
        progress(6 + ratio * 74);
        say(`Đang ghi: ${text}. Giữ nguyên cáp USB, đừng đóng trang.`, 'working');
      });
      halfWritten = true;
      await whilePlugged(port, () =>
        session.loader.writeFlash({
          fileArray: [{ data, address: 0 }],
          flashSize: 'keep',
          flashMode: 'keep',
          flashFreq: 'keep',
          eraseAll: false,
          compress: true,
          reportProgress: (_index, done, total) => tick(done, total),
        }),
      );
      log(`Ghi xong 16 MB, ${Math.round((performance.now() - started) / 1000)} giây.`);
      for (let at = 0; at < data.length; at += MB) {
        say(`Đang so lại dữ liệu trong máy: ${Math.round((at / data.length) * 100)}%. Giữ nguyên cáp USB.`, 'working');
        const onDevice = await whilePlugged(port, () => session.loader.flashMd5sum(at, MB));
        need(String(onDevice).toLowerCase() === md5Hex(data.subarray(at, at + MB)), `Dữ liệu ở 0x${at.toString(16)} ghi vào chưa đúng.`);
        progress(80 + ((at + MB) / data.length) * 17);
      }
      log('MD5 của cả 16 MB trong máy khớp với tệp.');
      halfWritten = false;

      enter('reboot');
      say('Đã ghi đúng, đang khởi động lại máy…', 'working');
      await session.reboot();
      step('done');
      progress(100);
      say(
        `Đã khôi phục ${describe(info)}. Máy tự khởi động lại trong vài giây; nếu màn hình không đổi, rút cáp, giữ nút nguồn 10 giây cho tắt hẳn rồi bật lại.`,
        'success',
      );
      startBtn.hidden = true;
      window.gtag?.('event', 'restore_success', { machine: 'pico', firmware_version: info?.version || 'unknown' });
    } catch (error) {
      step(current, error.name !== 'NotFoundError');
      log(`[LỖI] ${error.stack || error.message}`);
      window.gtag?.('event', 'restore_error', { machine: 'pico', step: current, written: halfWritten });
      say(
        halfWritten
          ? `${friendly(error, true)} Máy có thể chưa khởi động được. Cắm lại cáp rồi bấm Thử lại để ghi lại từ đầu.`
          : `${friendly(error)} Chưa ghi gì vào máy.${current === 'connect' ? '' : LEAVE}`,
        'error',
      );
      startBtn.textContent = 'Thử lại';
    } finally {
      await session.close();
      setBusy(false);
    }
  }

  fileInput.addEventListener('change', pickFile);
  startBtn.addEventListener('click', restore);
  // Nhả 16 MB khi đóng; đóng rồi mở lại ngay thì sự kiện này tới muộn, không được xoá tệp vừa chọn.
  dialogEl.addEventListener('close', () => {
    if (!dialogEl.open) backup = null;
  });

  return {
    open() {
      backup = null;
      fileInput.value = '';
      showSummary();
      step('none');
      progress(0);
      panel.clearLog();
      say('Chọn tệp sao lưu 16 MB, tên thường kết thúc bằng -full-16MB.bin.');
      startBtn.hidden = false;
      startBtn.textContent = 'Chọn cổng USB và khôi phục';
      setBusy(false);
      dialogEl.showModal();
    },
  };
}
