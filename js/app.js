/* SPDX-License-Identifier: LicenseRef-Kiikoread-Personal-Study-1.0
 * Điều khiển giao diện trang giới thiệu & cài đặt TSM Reader.
 */
import { createTsmInstaller } from './tsm-installer.js?v=20261211a';
import { createTsmBackup } from './tsm-backup.js?v=20261211c';
import { initFeedback } from './feedback.js?v=20261211b';
import { createTsmRestore } from './tsm-restore.js?v=20261211d';

const SCREENS = [
  {
    id: 'home-shelf',
    label: 'Trang chủ giá sách',
    tag: 'Giá sách gỗ',
    src: './assets/previews/home-2.jpg',
    caption: 'Sách đang đọc dựng gáy trên kệ gỗ, cạnh chậu cây và một chú mèo đen đang ngủ.',
  },
  {
    id: 'home-desk',
    label: 'Trang chủ bàn đọc',
    tag: 'Bàn đọc',
    src: './assets/previews/home-3.jpg',
    caption: 'Cuốn sách đang đọc mở trên bàn, cạnh tách cà phê và chú mèo mướp ngủ cuộn tròn.',
  },
  {
    id: 'home-classic',
    label: 'Trang chủ cổ điển',
    tag: 'Cổ điển',
    src: './assets/previews/home-1.jpg',
    caption: 'Bìa sách đang đọc và phần trăm đã đọc ở trên, lối tắt tới thư viện, trò chơi, tiện ích ở dưới.',
  },
  {
    id: 'home-simple',
    label: 'Trang chủ đơn giản',
    tag: 'Đơn giản',
    src: './assets/previews/home-simple.jpg',
    caption: 'Bìa lớn của cuốn đang đọc, thời gian đọc, ngày dự kiến xong, một câu trích dẫn và chuỗi ngày đọc.',
  },
  {
    id: 'home-custom',
    label: 'Trang chủ tự chọn',
    tag: 'Tự chọn',
    src: './assets/previews/home-custom.jpg',
    caption: 'Chọn bố cục rồi đặt khối vào từng ô: sách đang đọc, chuỗi ngày, lịch, trích dẫn và nhiều khối khác.',
  },
  {
    id: 'reader-paper',
    label: 'Trang đọc mép giấy',
    tag: 'Trang đọc',
    src: './assets/previews/reader-paper.jpg',
    caption:
      'Viền như mép sách giấy, góc gấp bên phải; tên chương và phần trăm đã đọc ở đáy trang.',
  },
  {
    id: 'reader-tools',
    label: 'Công cụ đọc',
    tag: 'Menu không xô chữ',
    src: './assets/previews/reader-tools.jpg',
    caption:
      'Mở thanh công cụ và tiêu đề ngay trên trang, chữ vẫn đứng yên, không nhảy trang.',
  },
  {
    id: 'comic',
    label: 'Truyện tranh',
    tag: 'Truyện tranh CBZ',
    src: './assets/previews/comic.jpg',
    caption: 'Chép tệp CBZ vào là đọc. Chỉnh độ đậm cho tranh quét nhạt, chạm đúp để phóng to một khung.',
  },
  {
    id: 'read-aloud',
    label: 'Đọc thành tiếng',
    tag: 'Đọc thành tiếng',
    src: './assets/previews/docsach.jpg',
    caption: 'Máy đọc sách qua loa trong: chỉnh âm lượng, tốc độ, tạm dừng, gạch chân câu đang đọc.',
  },
  {
    id: 'quick-settings',
    label: 'Cài đặt nhanh',
    tag: 'Vuốt từ mép trên',
    src: './assets/previews/quick-settings.jpg',
    caption:
      'Bảy nút bật tắt Wi-Fi, Bluetooth, đèn nền, rung, khoá chạm, chế độ tối, làm mới; hai thanh chỉnh độ sáng và độ ấm.',
  },
  {
    id: 'pomodoro',
    label: 'Hẹn giờ',
    tag: 'Pomodoro',
    src: './assets/previews/pomodoro.jpg',
    caption: 'Vòng đếm ngược với số phút thật to. Chọn 25/5, 50/10 hoặc tự đặt; máy đếm số phiên trong ngày.',
  },
  {
    id: 'id-card',
    label: 'Thẻ ID',
    tag: 'Thẻ nhân viên',
    src: './assets/previews/id-card.jpg',
    caption: 'Thẻ nhân viên hoặc sinh viên có ảnh và mã vạch; mặt sau là mã QR để người khác lưu danh bạ.',
  },
  {
    id: 'nameplate',
    label: 'Bảng tên',
    tag: 'Biển để bàn',
    src: './assets/previews/bang-ten.jpg',
    caption: 'Tên để bàn hoặc biển Đang họp, Đi vắng, Không làm phiền; xoay ngang dọc, bốn kiểu khung.',
  },
  {
    id: 'weather',
    label: 'Thời tiết',
    tag: 'Open-Meteo',
    src: './assets/previews/thoi-tiet.jpg',
    caption: 'Nhiệt độ theo giờ, dự báo 7 ngày, độ ẩm, gió và chỉ số UV. Không cần đăng ký tài khoản.',
  },
  {
    id: 'game-caro',
    label: 'Cờ Caro 15×15',
    tag: 'Đấu máy hoặc 2 người',
    src: './assets/previews/game-caro.jpg',
    caption:
      'Bàn 15×15, chơi với máy hoặc hai người chung một máy. Đi nhầm thì hoàn tác, ván dở tự lưu.',
  },
  {
    id: 'game-nonogram',
    label: 'Nonogram 10×10',
    tag: 'Giải bằng suy luận',
    src: './assets/previews/game-nonogram.jpg',
    caption:
      'Bảng 5×5, 8×8 hoặc 10×10. Đề nào cũng giải được bằng suy luận, không phải đoán.',
  },
  {
    id: 'game-sea-battle',
    label: 'Sea Battle',
    tag: 'Bắn tàu',
    src: './assets/previews/game-sea-battle.jpg',
    caption:
      'Tự xếp hạm đội hoặc để máy xếp ngẫu nhiên, rồi thay phiên bắn với máy.',
  },
  {
    id: 'web-transfer',
    label: 'Web truyền sách',
    tag: 'Qua Wi-Fi',
    src: './assets/previews/web-transfer.jpg',
    caption:
      'Mở thẻ nhớ của máy ngay trên điện thoại để chép sách, đổi tên, sao chép, xoá.',
  },
];

const MANIFEST_URL = new URL('./firmware/manifest.json', window.location.href).href;

function formatBytes(bytes) {
  if (!Number.isFinite(bytes)) return '—';
  return `${(bytes / (1024 * 1024)).toFixed(2)} MB (${bytes.toLocaleString('vi-VN')} byte)`;
}

function formatDateVi(iso) {
  if (!iso) return '—';
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return iso;
  return new Intl.DateTimeFormat('vi-VN', {
    dateStyle: 'medium',
    timeStyle: 'short',
    timeZone: 'Asia/Ho_Chi_Minh',
  }).format(d);
}

function setupGallery() {
  const screenImg = document.getElementById('device-screen-img');
  const screenTag = document.getElementById('device-screen-tag');
  const screenCaption = document.getElementById('device-screen-caption');
  const screenBtn = document.getElementById('device-screen-zoom');
  const dotsWrap = document.getElementById('screen-dots');
  const lightbox = document.getElementById('preview-lightbox');
  const lightboxImg = document.getElementById('lightbox-img');
  const lightboxTitle = document.getElementById('lightbox-title');
  const lightboxCaption = document.getElementById('lightbox-caption');
  const reducedMotion = window.matchMedia('(prefers-reduced-motion: reduce)').matches;

  let activeScreen = SCREENS[0];
  // Màn nào chưa có ảnh chụp thì bỏ chấm của nó và chuyển sang màn kế; thêm ảnh vào là tự hiện.
  screenImg.addEventListener('error', () => {
    const missing = activeScreen;
    const next = SCREENS[(SCREENS.indexOf(missing) + 1) % SCREENS.length];
    SCREENS.splice(SCREENS.indexOf(missing), 1);
    dotsWrap.querySelector(`[data-screen-id="${missing.id}"]`)?.remove();
    if (SCREENS.length) selectScreen(next, false);
  });

  function selectScreen(screen, animate = true) {
    activeScreen = screen;
    if (animate && !reducedMotion) {
      screenImg.classList.remove('eink-blink');
      // Kích hoạt lại hiệu ứng nháy mực nhẹ khi đổi màn xem trước.
      void screenImg.offsetWidth;
      screenImg.classList.add('eink-blink');
    }
    screenImg.src = screen.src;
    screenImg.alt = `Xem trước màn hình ${screen.label} trên TSM Reader`;
    screenTag.textContent = screen.tag;
    screenCaption.textContent = screen.caption;
    dotsWrap.querySelectorAll('button[data-screen-id]').forEach((dot) => {
      dot.setAttribute('aria-current', String(dot.dataset.screenId === screen.id));
    });
  }

  function step(delta) {
    const i = SCREENS.indexOf(activeScreen);
    selectScreen(SCREENS[(i + delta + SCREENS.length) % SCREENS.length], true);
  }

  // Tự chuyển màn chậm rãi như ai đó đang bấm thử máy; người xem chọn hay vuốt thì đếm lại từ đầu.
  let cycle = null;
  function stopCycle() {
    clearInterval(cycle);
    cycle = null;
  }
  function startCycle() {
    stopCycle();
    if (reducedMotion) return;
    cycle = setInterval(() => {
      if (!document.hidden && !lightbox?.open) step(1);
    }, 5000);
  }

  SCREENS.forEach((screen) => {
    const dot = document.createElement('button');
    dot.type = 'button';
    dot.className = 'screen-dot';
    dot.dataset.screenId = screen.id;
    dot.setAttribute('aria-label', screen.label);
    dot.title = screen.label;
    dot.addEventListener('click', () => {
      selectScreen(screen, true);
      startCycle();
    });
    dotsWrap.appendChild(dot);
  });

  selectScreen(SCREENS[0], false);
  startCycle();

  // Vuốt ngang trên màn máy để chuyển; chạm thường vẫn mở ảnh to.
  let swipeX = null;
  let swiped = false;
  screenBtn?.addEventListener('pointerdown', (e) => {
    swipeX = e.clientX;
    swiped = false;
  });
  screenBtn?.addEventListener('pointerup', (e) => {
    if (swipeX === null) return;
    const dx = e.clientX - swipeX;
    swipeX = null;
    if (Math.abs(dx) < 40) return;
    swiped = true;
    step(dx < 0 ? 1 : -1);
    startCycle();
  });
  screenBtn?.addEventListener('pointercancel', () => {
    swipeX = null;
  });

  if (screenBtn && lightbox) {
    screenBtn.addEventListener('click', () => {
      if (swiped) {
        swiped = false;
        return;
      }
      lightboxImg.src = screenImg.src;
      lightboxImg.alt = screenImg.alt;
      lightboxTitle.textContent = `${activeScreen.label} · ${activeScreen.tag}`;
      lightboxCaption.textContent = activeScreen.caption;
      lightbox.showModal();
    });

    // Progressive fallback cho Safari chưa hỗ trợ <dialog closedby="any">.
    if (!('closedBy' in HTMLDialogElement.prototype)) {
      const outside = (e, dialog) => {
        const r = dialog.getBoundingClientRect();
        return e.clientX < r.left || e.clientX > r.right || e.clientY < r.top || e.clientY > r.bottom;
      };
      let pressedOutside = false;
      lightbox.addEventListener('pointerdown', (e) => {
        pressedOutside = outside(e, lightbox);
      });
      lightbox.addEventListener('pointerup', (e) => {
        if (pressedOutside && outside(e, lightbox)) lightbox.close();
      });
    }
    lightbox.addEventListener('close', () => {
      lightbox.returnValue = '';
    });
  }

  return (id) => {
    const screen = SCREENS.find((s) => s.id === id);
    if (!screen) return;
    selectScreen(screen, true);
    startCycle();
  };
}

const HOME_STYLES = {
  classic: {
    title: 'Cổ điển',
    text: 'Bìa cuốn đang đọc nằm trên cùng, bấm vào là đọc tiếp. Bên dưới là lối tắt tới thư viện, trò chơi và tiện ích.',
  },
  shelf: {
    title: 'Giá sách gỗ',
    text: 'Những cuốn đang đọc dựng gáy trên kệ gỗ, cuốn cao cuốn thấp, tên sách in dọc gáy. Góc kệ có chậu cây và một chú mèo đen nằm ngủ.',
  },
  simple: {
    title: 'Đơn giản',
    text: 'Bìa lớn của cuốn đang đọc đặt trong khung sách, bên cạnh là phần trăm, thời gian đọc, ước tính còn bao lâu và ngày dự kiến đọc xong. Bên dưới là tên sách, một câu trích dẫn (hoặc phím tắt) và chuỗi ngày đọc.',
  },
  custom: {
    title: 'Tự chọn',
    text: 'Tự xếp trang chủ của mình: chọn một trong 8 bố cục rồi đặt vào mỗi ô một khối trong hơn 40 khối như sách đang đọc, đồng hồ, lịch âm, đếm ngược, trích dẫn, lời nhắn, việc cần làm hay một con vật dễ thương. Giữ vào một ô để đổi khối ngay, hoặc sửa cả trang trên điện thoại qua trang Chuyển tệp. Có 3 kiểu khung: Tiêu đề kẻ, Thẻ nền, Viền mảnh.',
  },
  desk: {
    title: 'Bàn đọc',
    text: 'Cuốn đang đọc mở trên bàn, một trang là bìa, trang kia là phần đã đọc. Bên cạnh có tách cà phê, cuốn sổ và chú mèo mướp ngủ cuộn tròn.',
  },
};

function setupHomeStyles(showOnDevice) {
  const title = document.getElementById('home-style-title');
  const text = document.getElementById('home-style-text');
  const showBtn = document.getElementById('home-style-show');
  const cards = document.querySelectorAll('.fan-card[data-home]');
  if (!cards.length) return;
  let current = 'shelf';

  // Rút một thẻ khỏi quạt: thẻ đó nổi lên trên, chữ bên trái đổi theo.
  function pick(card) {
    current = card.dataset.home;
    cards.forEach((c) => c.setAttribute('aria-pressed', String(c === card)));
    title.textContent = HOME_STYLES[current].title;
    text.textContent = HOME_STYLES[current].text;
  }
  cards.forEach((card) => {
    card.addEventListener('click', () => pick(card));
    card.addEventListener('focus', () => pick(card));
    card.addEventListener('pointerenter', (e) => {
      if (e.pointerType === 'mouse') pick(card);
    });
  });

  showBtn?.addEventListener('click', () => {
    showOnDevice(`home-${current}`);
    document.getElementById('preview')?.scrollIntoView({ behavior: 'smooth' });
  });
}

function setupRise() {
  const items = document.querySelectorAll('[data-rise]');
  if (!('IntersectionObserver' in window)) {
    items.forEach((el) => el.classList.add('is-in'));
    return;
  }
  const io = new IntersectionObserver(
    (entries) => {
      entries.forEach((entry) => {
        if (!entry.isIntersecting) return;
        entry.target.classList.add('is-in');
        io.unobserve(entry.target);
      });
    },
    { rootMargin: '0px 0px -8% 0px' },
  );
  items.forEach((el) => {
    // Các ô cùng hàng xuất hiện lần lượt.
    const siblings = [...el.parentElement.children].filter((c) => c.hasAttribute('data-rise'));
    el.style.setProperty('--rise-delay', `${(siblings.indexOf(el) % 3) * 90}ms`);
    io.observe(el);
  });
}

function setupBrowserCapabilityBadge() {
  const badge = document.getElementById('webserial-status');
  const openBtn = document.getElementById('open-flasher-btn');
  if (!badge || !openBtn) return;

  const isSecure = window.isSecureContext;
  const hasSerial = 'serial' in navigator;

  if (hasSerial && isSecure) {
    badge.dataset.tone = 'safe';
    badge.innerHTML =
      '<strong>Trình duyệt sẵn sàng (WebSerial)</strong><span>Đã phát hiện hỗ trợ cổng USB trực tiếp. Cắm cáp dữ liệu và bắt đầu cài đặt ngay.</span>';
  } else if (!isSecure) {
    badge.dataset.tone = 'warn';
    badge.innerHTML =
      '<strong>Cần mở qua HTTPS hoặc localhost</strong><span>WebSerial bị khóa khi mở trực tiếp file://. Hãy triển khai lên web HTTPS hoặc chạy <code>python3 tools/sync_web_tsm.py --serve</code>.</span>';
  } else {
    badge.dataset.tone = 'warn';
    badge.innerHTML =
      '<strong>Trình duyệt chưa hỗ trợ Web USB</strong><span>Hãy mở trang này trên máy tính bằng <strong>Google Chrome</strong> hoặc <strong>Microsoft Edge</strong> để nạp qua cáp USB (hoặc tải tệp thẻ TF bên cạnh).</span>';
  }
}

async function initFirmwareAndInstaller() {
  const versionEls = document.querySelectorAll('[data-fw-version]');
  const updatedEls = document.querySelectorAll('[data-fw-updated]');
  const sizeEl = document.getElementById('fw-size');
  const shaEl = document.getElementById('fw-sha256');
  const copyShaBtn = document.getElementById('copy-sha-btn');
  const notesList = document.getElementById('release-notes-list');
  const tfDownloadBtn = document.getElementById('tf-download-btn');
  const openBtn = document.getElementById('open-flasher-btn');
  const flashDialog = document.getElementById('flash-dialog');

  const installer = createTsmInstaller(flashDialog);
  let snapshot = null;
  // Sao lưu không cần manifest; chỉ dùng nó để báo tệp trùng khớp với bản trên trang.
  const backupBtn = document.getElementById('open-backup-btn');
  const backupDialog = document.getElementById('backup-dialog');
  if (backupBtn && backupDialog) {
    const backup = createTsmBackup(backupDialog, () => snapshot?.manifest);
    backupBtn.addEventListener('click', () => backup.open());
  }
  const restoreBtn = document.getElementById('open-restore-btn');
  const restoreDialog = document.getElementById('restore-dialog');
  if (restoreBtn && restoreDialog) {
    const restore = createTsmRestore(restoreDialog);
    restoreBtn.addEventListener('click', () => restore.open());
  }

  try {
    const res = await fetch(MANIFEST_URL, { cache: 'no-store' });
    if (!res.ok) throw Error(`HTTP ${res.status}`);
    const manifest = await res.json();
    const appPart = manifest.builds?.[0]?.parts?.find((p) => p.offset === 0x10000);
    if (!appPart) throw Error('Thiếu thông tin tệp ứng dụng trong manifest.');

    snapshot = { manifest, manifestURL: MANIFEST_URL };

    const displayVer = manifest.display_version || manifest.version;
    versionEls.forEach((el) => {
      el.textContent = displayVer;
    });
    const formattedDate = formatDateVi(manifest.updated_at);
    updatedEls.forEach((el) => {
      el.textContent = formattedDate;
    });
    if (sizeEl) sizeEl.textContent = formatBytes(appPart.size);
    if (shaEl) {
      shaEl.textContent = appPart.sha256;
      shaEl.title = appPart.sha256;
    }
    if (copyShaBtn) {
      copyShaBtn.disabled = false;
      copyShaBtn.addEventListener('click', async () => {
        try {
          await navigator.clipboard.writeText(appPart.sha256);
          const old = copyShaBtn.textContent;
          copyShaBtn.textContent = 'Đã chép';
          setTimeout(() => {
            copyShaBtn.textContent = old;
          }, 1500);
        } catch {
          // Bỏ qua.
        }
      });
    }
    if (tfDownloadBtn) {
      tfDownloadBtn.href = `./firmware/${appPart.path}`;
      tfDownloadBtn.download = manifest.tf_filename || 'Metalio-S31-update.bin';
      tfDownloadBtn.classList.remove('is-disabled');
      tfDownloadBtn.addEventListener('click', () => window.gtag?.('event', 'download_bin', { firmware_version: manifest.version }));
      tfDownloadBtn.removeAttribute('aria-disabled');
    }

    if (notesList && Array.isArray(manifest.release_notes)) {
      notesList.innerHTML = '';
      manifest.release_notes.forEach((item) => {
        const li = document.createElement('li');
        li.textContent = item;
        notesList.appendChild(li);
      });
    }

    openBtn.disabled = false;
  } catch (error) {
    versionEls.forEach((el) => {
      el.textContent = 'Chưa tải được manifest';
    });
    if (notesList) {
      notesList.innerHTML = `<li>Không đọc được <code>firmware/manifest.json</code> (${error.message}). Nếu mở trực tiếp bằng <code>file://</code>, hãy chạy qua máy chủ cục bộ hoặc HTTPS.</li>`;
    }
    openBtn.disabled = true;
  }

  openBtn.addEventListener('click', () => {
    if (!snapshot) return;
    const selectedMode =
      document.querySelector('input[name="page-install-mode"]:checked')?.value || 'upgrade';
    window.gtag?.('event', 'open_flasher', { mode: selectedMode, firmware_version: snapshot.manifest.version });
    installer.open(snapshot, selectedMode);
  });
}

setupRise();
setupHomeStyles(setupGallery());
setupBrowserCapabilityBadge();
initFirmwareAndInstaller();
initFeedback();
