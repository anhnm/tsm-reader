/* SPDX-License-Identifier: LicenseRef-Kiikoread-Personal-Study-1.0
 * Điều khiển giao diện trang giới thiệu & cài đặt TSM Reader.
 */
import { createTsmInstaller } from './tsm-installer.js';

const SCREENS = [
  {
    id: 'home-shelf',
    label: 'Trang chủ giá sách',
    tag: 'Giá sách gỗ',
    src: './assets/previews/home-2.jpg',
    caption: 'Sách đang đọc dựng gáy trên kệ gỗ, cao thấp khác nhau, có chậu cây và chú mèo đen ngủ.',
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
    tag: 'Gọn và rõ',
    src: './assets/previews/home-1.jpg',
    caption: 'Bìa sách đang đọc, tiến độ và lối tắt tới thư viện, trò chơi, tiện ích trên một màn hình.',
  },
  {
    id: 'reader-paper',
    label: 'Trang đọc mép giấy',
    tag: 'S31 Reader',
    src: './assets/previews/reader-paper.jpg',
    caption:
      'Khung mép sách với góc gấp phải; chương & tiến độ ở đáy, giờ/ngày/tên/pin tách gọn gàng.',
  },
  {
    id: 'reader-tools',
    label: 'Công cụ đọc',
    tag: 'Không đổi phân trang',
    src: './assets/previews/reader-tools.jpg',
    caption:
      'Bật/tắt thanh công cụ và tiêu đề ngay trên trang đọc mà không làm xê dịch dòng chữ hay nhảy trang.',
  },
  {
    id: 'quick-settings',
    label: 'Cài đặt nhanh',
    tag: 'Nền trắng rõ nét',
    src: './assets/previews/quick-settings.png',
    caption:
      'Vuốt từ mép trên xuống: 7 nút bật/tắt đặc có nhãn rõ ràng cùng 2 thanh Độ sáng & Độ ấm dạng viên thuốc.',
  },
  {
    id: 'pomodoro',
    label: 'Hẹn giờ',
    tag: 'Pomodoro',
    src: './assets/previews/pomodoro.jpg',
    caption: 'Vòng đếm ngược với số phút cỡ lớn; 25/5, 50/10 hoặc tự đặt, đếm số phiên tập trung trong ngày.',
  },
  {
    id: 'id-card',
    label: 'Thẻ ID',
    tag: 'Thẻ nhân viên',
    src: './assets/previews/id-card.jpg',
    caption: 'Thẻ nhân viên hoặc sinh viên có ảnh đại diện và mã vạch; mặt sau là mã QR danh thiếp.',
  },
  {
    id: 'nameplate',
    label: 'Bảng tên',
    tag: 'Biển để bàn',
    src: './assets/previews/bang-ten.jpg',
    caption: 'Biển Đang họp, Đi vắng, Không làm phiền hoặc tên để bàn; ngang, dọc và bốn kiểu khung.',
  },
  {
    id: 'weather',
    label: 'Thời tiết',
    tag: 'Open-Meteo',
    src: './assets/previews/thoi-tiet.jpg',
    caption: 'Nhiệt độ theo giờ và dự báo 7 ngày, độ ẩm, gió, chỉ số UV, không cần khoá API.',
  },
  {
    id: 'game-caro',
    label: 'Cờ Caro 15×15',
    tag: 'Trò chơi giấy',
    src: './assets/previews/game-caro.jpg',
    caption:
      'Đấu với máy hoặc 2 người trên cùng máy, hoàn tác dễ dàng, tự động lưu ván trên thẻ nhớ TF.',
  },
  {
    id: 'game-nonogram',
    label: 'Nonogram 10×10',
    tag: 'Suy luận thuần',
    src: './assets/previews/game-nonogram.jpg',
    caption:
      'Bảng 5×5 / 8×8 / 10×10 sinh đề đối xứng giải được hoàn toàn bằng suy luận, gạch số khi khớp cụm.',
  },
  {
    id: 'game-sea-battle',
    label: 'Sea Battle',
    tag: 'Bắn tàu',
    src: './assets/previews/game-sea-battle.jpg',
    caption:
      'Xếp hạm đội tự do hoặc ngẫu nhiên, chuyển nhanh giữa bản đồ đối thủ và hạm đội của mình.',
  },
  {
    id: 'web-transfer',
    label: 'Web truyền sách',
    tag: '2–3 cột thư mục',
    src: './assets/previews/web-transfer.jpg',
    caption:
      'Duyệt thẻ nhớ TF qua Wi-Fi dạng thẻ thư mục trực quan trên điện thoại, hỗ trợ Đổi tên / Sao chép / Xóa.',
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
  const tabsWrap = document.getElementById('screen-tabs');
  const lightbox = document.getElementById('preview-lightbox');
  const lightboxImg = document.getElementById('lightbox-img');
  const lightboxTitle = document.getElementById('lightbox-title');
  const lightboxCaption = document.getElementById('lightbox-caption');

  let activeScreen = SCREENS[0];
  // Màn nào chưa có ảnh chụp thì ẩn nút của nó và chuyển sang màn kế; thêm ảnh vào là tự hiện.
  screenImg.addEventListener('error', () => {
    const missing = activeScreen;
    const next = SCREENS[(SCREENS.indexOf(missing) + 1) % SCREENS.length];
    SCREENS.splice(SCREENS.indexOf(missing), 1);
    tabsWrap.querySelector(`[data-screen-id="${missing.id}"]`)?.remove();
    if (SCREENS.length) selectScreen(next, false);
  });

  function selectScreen(screen, animate = true) {
    activeScreen = screen;
    if (animate && !window.matchMedia('(prefers-reduced-motion: reduce)').matches) {
      screenImg.classList.remove('eink-blink');
      // Kích hoạt lại hiệu ứng nháy mực nhẹ khi đổi màn xem trước.
      void screenImg.offsetWidth;
      screenImg.classList.add('eink-blink');
    }
    screenImg.src = screen.src;
    screenImg.alt = `Xem trước màn hình ${screen.label} trên TSM Reader`;
    screenTag.textContent = screen.tag;
    screenCaption.textContent = screen.caption;

    tabsWrap.querySelectorAll('button[data-screen-id]').forEach((btn) => {
      const isActive = btn.dataset.screenId === screen.id;
      btn.setAttribute('aria-pressed', String(isActive));
      btn.classList.toggle('is-active', isActive);
    });
  }

  SCREENS.forEach((screen) => {
    const btn = document.createElement('button');
    btn.type = 'button';
    btn.className = 'screen-tab';
    btn.dataset.screenId = screen.id;
    btn.textContent = screen.label;
    btn.addEventListener('click', () => {
      stopCycle();
      selectScreen(screen, true);
    });
    tabsWrap.appendChild(btn);
  });

  selectScreen(SCREENS[0], false);

  // Tự đổi màn chậm rãi như ai đó đang bấm thử máy; dừng khi người xem tự chọn.
  let cycle = null;
  function stopCycle() {
    clearInterval(cycle);
    cycle = null;
  }
  if (!window.matchMedia('(prefers-reduced-motion: reduce)').matches) {
    cycle = setInterval(() => {
      if (document.hidden) return;
      const i = SCREENS.indexOf(activeScreen);
      selectScreen(SCREENS[(i + 1) % SCREENS.length], true);
    }, 6000);
  }


  if (screenBtn && lightbox) {
    screenBtn.addEventListener('click', () => {
      stopCycle();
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
    stopCycle();
    selectScreen(screen, true);
  };
}

const HOME_STYLES = {
  classic: {
    title: 'Cổ điển',
    text: 'Bìa sách đang đọc nằm trên cùng, bên dưới là các lối tắt tới thư viện, trò chơi và tiện ích. Gọn, rõ, đọc ngay.',
  },
  shelf: {
    title: 'Giá sách gỗ',
    text: 'Sách đang đọc dựng thành gáy trên kệ gỗ, mỗi cuốn một chiều cao, tên sách in dọc gáy. Trên kệ có chậu cây và chú mèo đen đang ngủ.',
  },
  desk: {
    title: 'Bàn đọc',
    text: 'Cuốn sách đang đọc mở trên bàn, bìa một bên và tiến độ một bên, cạnh tách cà phê, cuốn sổ và chú mèo mướp cuộn tròn ngủ.',
  },
};

const HOME_IMAGES = {
  classic: './assets/previews/home-1.jpg',
  shelf: './assets/previews/home-2.jpg',
  desk: './assets/previews/home-3.jpg',
};

function setupHomeStyles(showOnDevice) {
  const img = document.getElementById('home-style-img');
  const title = document.getElementById('home-style-title');
  const text = document.getElementById('home-style-text');
  const showBtn = document.getElementById('home-style-show');
  const tabs = document.querySelectorAll('[data-home]');
  if (!img || !tabs.length) return;
  let current = 'shelf';

  tabs.forEach((tab) => {
    tab.addEventListener('click', () => {
      current = tab.dataset.home;
      tabs.forEach((t) => t.setAttribute('aria-selected', String(t === tab)));
      img.closest('figure').classList.remove('is-missing');
      img.src = HOME_IMAGES[current];
      img.alt = `Trang chủ kiểu ${HOME_STYLES[current].title}`;
      title.textContent = HOME_STYLES[current].title;
      text.textContent = HOME_STYLES[current].text;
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
