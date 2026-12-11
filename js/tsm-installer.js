/* SPDX-License-Identifier: LicenseRef-Kiikoread-Personal-Study-1.0
 * Trình cài đặt Web USB (WebSerial) cho TSM Reader trên Metalio E-Ink 4 Plus (ESP32-S31).
 * Kiểm tra chip, dung lượng 16 MB, SHA-256 trước khi ghi và MD5 trên chip + vùng bảo vệ sau khi ghi.
 */
import {
  require,
  equal,
  partitionTable,
  selectedSlot,
  installationParts,
} from './metalio-flash-core.js';
import { connectS31, prepareS31Flash, connectionMessage } from './metalio-connection.js';
import { readS31Flash, verifyS31Flash } from './metalio-flash-reader.js?v=20261211a';
import { prepareFirmwareBundle } from './flasher-integrity.js';
import { CLEAN_REGIONS, findVcom, buildCleanNvs, eraseS31Region } from './metalio-clean-install.js';

const STEP_KEYS = ['verify', 'connect', 'inspect', 'write', 'reboot'];

export function createTsmInstaller(dialogEl) {
  const q = (sel) => dialogEl.querySelector(sel);
  const subtitleEl = q('[data-flash-subtitle]');
  const statusEl = q('[data-flash-status]');
  const statusWrapEl = q('[data-flash-status-wrap]');
  const progressEl = q('[data-flash-progress]');
  const percentEl = q('[data-flash-percent]');
  const logEl = q('[data-flash-log]');
  const connectBtn = q('[data-flash-start]');
  const closeBtn = q('[data-flash-close]');
  const copyLogBtn = q('[data-flash-copy-log]');
  const modeInputs = [...dialogEl.querySelectorAll('input[name="dialog-install-mode"]')];
  const modeNoteEl = q('[data-flash-mode-note]');
  const guardMsgEl = q('[data-flash-guard]');

  let currentSnapshot = null;
  let loader = null;
  let transport = null;
  let checking = false;
  let writing = false;
  let complete = false;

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
    const next = (logEl.textContent + line + (line.endsWith('\n') ? '' : '\n')).slice(-24000);
    logEl.textContent = next;
    logEl.scrollTop = logEl.scrollHeight;
  };

  const setStepState = (activeKey, failed = false) => {
    const activeIdx = STEP_KEYS.indexOf(activeKey);
    STEP_KEYS.forEach((key, idx) => {
      const el = dialogEl.querySelector(`[data-step="${key}"]`);
      if (!el) return;
      if (activeKey === 'done') {
        el.dataset.state = 'done';
      } else if (activeIdx < 0) {
        el.dataset.state = 'pending';
      } else if (idx < activeIdx) {
        el.dataset.state = 'done';
      } else if (idx === activeIdx) {
        el.dataset.state = failed ? 'error' : 'active';
      } else {
        el.dataset.state = 'pending';
      }
    });
  };

  const getMode = () => {
    const checked = modeInputs.find((i) => i.checked);
    return checked ? checked.value : 'upgrade';
  };

  const updateModeNote = () => {
    const mode = getMode();
    if (mode === 'fresh') {
      modeNoteEl.textContent =
        'Cài mới toàn phần xoá sạch mọi thứ của firmware cũ trong máy (cài đặt, Wi-Fi, mã khoá, lịch sử đọc trong bộ nhớ trong, khe ứng dụng cũ), chỉ giữ lại hệ số VCOM của màn hình. Mất khoảng 1–2 phút. Sách, phông chữ và dữ liệu trên thẻ nhớ TF vẫn giữ nguyên.';
      modeNoteEl.dataset.tone = 'warn';
    } else {
      modeNoteEl.textContent =
        'Chế độ Cập nhật giữ dữ liệu chỉ ghi đè ứng dụng vào khe OTA hiện tại. Toàn bộ cài đặt, Wi-Fi, tiến độ đọc, sách và ván game đã lưu được giữ nguyên.';
      modeNoteEl.dataset.tone = 'safe';
    }
  };

  modeInputs.forEach((input) => input.addEventListener('change', updateModeNote));

  const setBusy = (busy) => {
    connectBtn.disabled = busy;
    closeBtn.disabled = busy;
    modeInputs.forEach((i) => {
      i.disabled = busy;
    });
    dialogEl.setAttribute('closedby', busy ? 'none' : 'closerequest');
    if (guardMsgEl) {
      guardMsgEl.style.visibility = busy ? 'visible' : 'hidden';
    }
  };

  async function disconnect() {
    const prev = transport;
    transport = null;
    loader = null;
    if (!prev) return;
    let timer;
    try {
      await Promise.race([
        prev.disconnect(),
        new Promise((_, reject) => {
          timer = setTimeout(
            () => reject(Error('Cổng USB chưa giải phóng kịp; hãy đóng tab này nếu muốn thử lại.')),
            2000
          );
        }),
      ]);
    } catch (error) {
      appendLog(`[USB] ${error.message}`);
    } finally {
      clearTimeout(timer);
    }
  }

  async function readFlashChecked(address, size, label) {
    const started = performance.now();
    let lastUi = 0;
    setStatus(`${label} (0/${size} byte)…`, 'working');
    appendLog(`${label}: 0x${address.toString(16)}, ${size} byte`);
    const bytes = await readS31Flash(loader, address, size, (done, total) => {
      const now = performance.now();
      if (now - lastUi < 180 && done !== total) return;
      lastUi = now;
      setStatus(`${label}: ${Math.floor((done / total) * 100)}% (${done}/${total} byte)`, 'working');
    });
    appendLog(`${label}: đọc & kiểm tra MD5 đạt (${Math.round(performance.now() - started)} ms)`);
    return bytes;
  }

  function resetUi(snapshot, preferredMode) {
    currentSnapshot = snapshot;
    complete = false;
    checking = false;
    writing = false;
    subtitleEl.textContent = `${snapshot.manifest.display_version || snapshot.manifest.version} · Metalio E-Ink 4 Plus (ESP32-S31)`;
    modeInputs.forEach((input) => {
      input.checked = input.value === (preferredMode || 'upgrade');
    });
    updateModeNote();
    setStepState('none');
    setProgress(0);
    setStatus(
      'Sẵn sàng. Hãy bật "Cài đặt → Khôi phục cổng" (hoặc giữ nút BOOT khi cắm cáp USB), sau đó bấm nút bên dưới.',
      'neutral'
    );
    logEl.textContent = '';
    connectBtn.hidden = false;
    connectBtn.textContent = 'Chọn cổng USB & Bắt đầu cài đặt';
    setBusy(false);
  }

  async function closeDialog() {
    if (checking || writing) {
      setStatus(
        'Đang nạp firmware — không đóng hộp thoại hoặc rút cáp USB cho tới khi hoàn tất.',
        'warn'
      );
      return;
    }
    await disconnect();
    if (dialogEl.open) dialogEl.close();
  }

  closeBtn.addEventListener('click', closeDialog);
  dialogEl.addEventListener('cancel', (event) => {
    if (checking || writing) {
      event.preventDefault();
      setStatus(
        'Đang nạp firmware — không thể hủy giữa chừng để bảo vệ thiết bị.',
        'warn'
      );
    }
  });
  dialogEl.addEventListener('close', () => {
    dialogEl.returnValue = '';
    disconnect();
  });

  if (copyLogBtn) {
    copyLogBtn.addEventListener('click', async () => {
      try {
        await navigator.clipboard.writeText(logEl.textContent || 'Chưa có nhật ký.');
        const orig = copyLogBtn.textContent;
        copyLogBtn.textContent = 'Đã chép nhật ký';
        setTimeout(() => {
          copyLogBtn.textContent = orig;
        }, 1600);
      } catch {
        // Bỏ qua nếu trình duyệt chặn clipboard.
      }
    });
  }

  connectBtn.addEventListener('click', async () => {
    if (checking || writing || complete || !currentSnapshot) return;
    if (!('serial' in navigator)) {
      setStatus(
        'Trình duyệt hiện tại không hỗ trợ WebSerial. Hãy mở trang bằng Chrome hoặc Edge trên máy tính.',
        'error'
      );
      return;
    }

    const chosenMode = getMode();
    const isFreshMode = chosenMode === 'fresh';
    checking = true;
    setBusy(true);
    setProgress(2);
    logEl.textContent = '';

    let currentStep = 'verify';
    let imageVerified = false;

    try {
      // Phải gọi requestPort() trực tiếp trong user gesture trước bất kỳ await nào.
      setStatus('Hãy chọn cổng "USB JTAG/serial debug unit" trong cửa sổ của trình duyệt…', 'working');
      const port = await navigator.serial.requestPort({
        filters: [{ usbVendorId: 0x303a, usbProductId: 0x1001 }],
      });

      await disconnect();

      // Bước 1: Tải và kiểm tra toàn vẹn SHA-256 4 tệp firmware.
      currentStep = 'verify';
      setStepState('verify');
      appendLog(`[1/5] Tải và kiểm tra SHA-256 gói ${currentSnapshot.manifest.version}…`);
      const bundle = await prepareFirmwareBundle(
        currentSnapshot.manifest,
        currentSnapshot.manifestURL,
        (done, total, filename) => {
          setStatus(`Đang tải & xác thực SHA-256 (${done}/${total}): ${filename}…`, 'working');
          setProgress(5 + Math.round((done / total) * 15));
        }
      );
      appendLog('Đã xác thực đủ 4 tệp firmware (SHA-256, chip ESP32-S31, dự án Kiikoread_Metalio_S31).');

      // Bước 2: Kết nối & bắt tay ESP32-S31.
      currentStep = 'connect';
      setStepState('connect');
      setStatus('Đang kết nối USB JTAG & nạp S31 RAM stub (tối đa 30 giây)…', 'working');
      setProgress(22);
      const { ESPLoader } = await import('./vendor/metalio/esptool-js-0.7.0.js');
      const { S31Transport } = await import('./metalio-transport.js');
      transport = new S31Transport(port);
      loader = new ESPLoader({
        transport,
        baudrate: 115200,
        romBaudrate: 115200,
        serialOptions: { bufferSize: 65536 },
        terminal: {
          clean() {},
          write: appendLog,
          writeLine: appendLog,
        },
      });

      appendLog('[2/5] Kết nối ESP32-S31 (usb_reset); chưa ghi gì vào Flash.');
      await connectS31(loader);

      const security = await loader.getSecurityInfo();
      require(
        security.chipId === 32 &&
          !security.parsedFlags.SECURE_BOOT_EN &&
          !security.parsedFlags.SECURE_DOWNLOAD_ENABLE &&
          ((security.flashCryptCnt.toString(2).match(/1/g) || []).length % 2 === 0),
        'Thiết bị đã bật Secure Boot hoặc mã hóa Flash, không thể dùng gói cài đặt này.'
      );
      const capacity = await loader.detectFlashSize();
      require(loader.flashSizeBytes(capacity) >= 0x1000000, 'Dung lượng Flash không đủ 16 MB.');
      await prepareS31Flash(loader, loader.flashSizeBytes(capacity));
      const mac = await loader.chip.readMac(loader);
      appendLog(`Đã nhận diện ESP32-S31 · MAC: ${mac} · Flash: ${capacity}`);
      setProgress(30);

      // Bước 3: Kiểm tra bảng phân vùng và khe khởi động.
      currentStep = 'inspect';
      setStepState('inspect');
      const tablePart = bundle.parts.find((p) => p.name === 'partitions.bin');
      partitionTable(tablePart.data);
      const protectedBefore = await readFlashChecked(0x8000, 0x8000, 'Đọc bảng phân vùng & OTA');
      const expectedTable = new Uint8Array(4096).fill(255);
      expectedTable.set(tablePart.data);
      const compatible = equal(protectedBefore.slice(0, 4096), expectedTable);

      let plan;
      if (!compatible) {
        if (!isFreshMode) {
          // Tự động chọn sẵn radio fresh để người dùng chỉ cần bấm lại sau khi đọc cảnh báo.
          modeInputs.forEach((i) => {
            i.checked = i.value === 'fresh';
          });
          updateModeNote();
          throw Error(
            'Máy đang dùng bảng phân vùng khác (Firmware gốc Metalio hoặc firmware khác) — chưa ghi gì vào máy. Đã chuyển sẵn sang chế độ "Cài mới toàn phần", hãy bấm lại nút bên dưới để xác nhận cài đặt lần đầu (thẻ nhớ TF vẫn giữ nguyên).'
          );
        }
        plan = { full: true, mac };
        appendLog('Phân vùng hiện tại khác với TSM/KiikoRead → chạy chế độ Cài mới toàn phần.');
      } else if (isFreshMode) {
        plan = { full: true, mac };
        appendLog('Người dùng chọn Cài mới toàn phần trên bố cục tương thích → ghi đủ 4 phần & xóa NVS.');
      } else {
        const slot = selectedSlot(protectedBefore.slice(0x5000, 0x7000));
        const app = bundle.parts.find((p) => p.name === 'firmware.bin');
        require(
          Math.ceil(app.data.length / 4096) * 4096 <= slot.size,
          'Kích thước ứng dụng vượt quá dung lượng khe OTA 5 MB.'
        );
        plan = { full: false, slot, mac };
        appendLog(
          `Bố cục tương thích · khe OTA đang dùng: 0x${slot.address.toString(16)} → chỉ cập nhật ứng dụng, giữ nguyên NVS & sách.`
        );
      }

      let cleanNvs = null;
      if (plan.full) {
        const app = bundle.parts.find((p) => p.name === 'firmware.bin');
        require(app && app.offset === 0x10000, 'Gói cài mới phải đặt ứng dụng ở khe ota_0.');
        const vcom = findVcom(protectedBefore.slice(0x1000, 0x5000));
        cleanNvs = buildCleanNvs(vcom);
        appendLog(
          vcom == null
            ? 'Không tìm thấy hệ số VCOM đã chỉnh trong máy → màn hình sẽ dùng mặc định 1500 mV.'
            : `Giữ lại hệ số VCOM của màn hình: ${vcom} mV. Mọi cài đặt khác sẽ bị xoá.`
        );
      }

      // Bước 4: Ghi firmware & đối chiếu MD5 trên chip.
      checking = false;
      writing = true;
      currentStep = 'write';
      setStepState('write');

      // Kiểm tra lại MAC & vùng phân vùng ngay trước khi ghi.
      require((await loader.chip.readMac(loader)) === plan.mac, 'Nhận diện MAC thiết bị thay đổi bất thường.');
      require(
        equal(await readFlashChecked(0x8000, 0x8000, 'Xác nhận lại vùng phân vùng'), protectedBefore),
        'Vùng phân vùng vừa thay đổi, vui lòng kết nối lại.'
      );

      const parts = installationParts(
        bundle,
        plan,
        currentSnapshot.manifest.requires_bootloader_update === true
      );
      parts.sort((a, b) => a.address - b.address);

      appendLog(
        `[4/5] Bắt đầu ghi ${parts.length} phân đoạn (${
          plan.full ? 'Cài mới toàn phần' : `Cập nhật ứng dụng @ 0x${plan.slot.address.toString(16)}`
        })…`
      );
      setStatus('Đang ghi firmware vào Flash — vui lòng giữ nguyên cáp USB và không đóng trang…', 'working');

      await loader.writeFlash({
        fileArray: parts,
        flashSize: 'keep',
        flashMode: 'keep',
        flashFreq: 'keep',
        eraseAll: false,
        compress: true,
        reportProgress: (index, written, total) => {
          const ratio = (index + written / Math.max(1, total)) / parts.length;
          const pct = 35 + Math.floor(ratio * 48);
          setProgress(pct);
          setStatus(
            `Đang ghi phân đoạn ${index + 1}/${parts.length}: ${Math.floor(
              (written / Math.max(1, total)) * 100
            )}% — giữ nguyên kết nối USB…`,
            'working'
          );
        },
      });

      for (let i = 0; i < parts.length; i++) {
        setStatus(`Đang đối chiếu MD5 trên chip (${i + 1}/${parts.length})…`, 'working');
        const md5 = await verifyS31Flash(loader, parts[i].address, parts[i].data);
        appendLog(
          `MD5 trên chip khớp: 0x${parts[i].address.toString(16)} (${parts[i].data.length.toLocaleString(
            'vi-VN'
          )} byte) · ${md5}`
        );
        setProgress(83 + Math.floor(((i + 1) / parts.length) * 10));
      }
      imageVerified = true;

      if (plan.full) {
        for (let i = 0; i < CLEAN_REGIONS.length; i++) {
          const region = CLEAN_REGIONS[i];
          setStatus(
            `Đang xoá sạch dữ liệu firmware cũ (${i + 1}/${CLEAN_REGIONS.length}): ${region.label}…`,
            'working'
          );
          const how = await eraseS31Region(loader, region);
          await verifyS31Flash(loader, region.address, new Uint8Array(region.size).fill(255));
          appendLog(
            `Đã xoá sạch ${region.name} @ 0x${region.address.toString(16)} (${(region.size / 1048576).toFixed(
              2
            )} MB, ${how === 'erase' ? 'lệnh xoá' : 'ghi 0xFF'}), MD5 xác nhận trống.`
          );
        }
        setStatus('Đang dựng lại vùng cài đặt (NVS) sạch…', 'working');
        await loader.writeFlash({
          fileArray: [{ address: 0x9000, data: cleanNvs }],
          flashSize: 'keep',
          flashMode: 'keep',
          flashFreq: 'keep',
          eraseAll: false,
          compress: true,
        });
      }

      const after = await readFlashChecked(0x8000, 0x8000, 'Kiểm tra vùng dữ liệu bảo vệ');
      if (!plan.full) {
        require(
          equal(after.slice(0, 4096), protectedBefore.slice(0, 4096)) &&
            equal(after.slice(0x5000), protectedBefore.slice(0x5000)),
          'Kiểm tra vùng bảo vệ phân vùng/OTA thất bại.'
        );
        require(
          equal(after.slice(0x1000, 0x5000), protectedBefore.slice(0x1000, 0x5000)),
          'Vùng cài đặt NVS có thay đổi ngoài dự kiến.'
        );
        appendLog('Đã xác nhận toàn bộ phân vùng, NVS và bản ghi OTA nguyên vẹn 100%.');
      } else {
        const expected = new Uint8Array(4096).fill(255);
        expected.set(bundle.parts.find((p) => p.name === 'partitions.bin').data);
        require(
          equal(after.slice(0, 4096), expected) &&
            equal(
              after.slice(0x5000, 0x7000),
              bundle.parts.find((p) => p.name === 'ota_data_initial.bin').data
            ),
          'Kiểm tra bảng phân vùng hoặc OTA sau khi cài mới thất bại.'
        );
        require(
          equal(after.slice(0x7000), protectedBefore.slice(0x7000)),
          'Vùng phy_init bị ảnh hưởng ngoài dự kiến.'
        );
        require(equal(after.slice(0x1000, 0x5000), cleanNvs), 'Dựng lại NVS sạch chưa đúng.');
        appendLog('Đã xác nhận phân vùng mới, OTA mới, NVS sạch và phy_init hợp lệ 100%.');
      }

      // Bước 5: Khởi động lại S31 bằng watchdog_reset (không ghi eFuse).
      currentStep = 'reboot';
      setStepState('reboot');
      setProgress(97);
      setStatus('Kiểm tra toàn vẹn đạt 100%! Đang khởi động lại thiết bị…', 'working');
      try {
        await loader.writeReg(0x20801018, 0x50d83aa1);
        await loader.writeReg(0x20801004, 2000);
        await loader.writeReg(0x20801000, 0xd0000102);
        await loader.writeReg(0x20801018, 0);
      } catch (resetErr) {
        appendLog(`[Reset] ${resetErr.message}`);
      }

      complete = true;
      setStepState('done');
      setProgress(100);
      setStatus(
        `Cài đặt thành công ${currentSnapshot.manifest.display_version || currentSnapshot.manifest.version}! Màn hình máy sẽ tự khởi động lại trong vài giây. Nếu máy vẫn đứng ở chế độ BOOT, hãy bấm nhẹ nút nguồn/reset.`,
        'success'
      );
      connectBtn.hidden = true;
      appendLog('[5/5] Hoàn tất cài đặt và đã gửi lệnh khởi động lại.');
      window.gtag?.('event', 'flash_success', { mode: getMode(), firmware_version: currentSnapshot.manifest.version });
    } catch (error) {
      setStepState(currentStep, true);
      appendLog(`[LỖI] ${error.stack || error.message}`);
      window.gtag?.('event', 'flash_error', { step: String(currentStep), verified: imageVerified });
      const msg = connectionMessage(error);
      setStatus(
        imageVerified
          ? `Firmware đã ghi và khớp MD5, nhưng bước hoàn tất gặp sự cố: ${msg}`
          : msg,
        'error'
      );
      connectBtn.hidden = false;
      connectBtn.textContent = 'Thử kết nối lại';
    } finally {
      checking = false;
      writing = false;
      setBusy(false);
      await disconnect();
    }
  });

  return {
    open(snapshot, preferredMode = 'upgrade') {
      resetUi(snapshot, preferredMode);
      dialogEl.showModal();
    },
  };
}
