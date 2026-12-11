/* SPDX-License-Identifier: LicenseRef-Kiikoread-Personal-Study-1.0
 * Điều khiển giao diện trang giới thiệu & cài đặt TSM Reader.
 */
import { createTsmInstaller } from './tsm-installer.js?v=20261211a';
import { createTsmBackup } from './tsm-backup.js?v=20261211c';
import { initFeedback } from './feedback.js?v=20261211b';
import { createTsmRestore } from './tsm-restore.js?v=20261211e';

const MANIFEST_URL = new URL('./firmware/manifest.json', window.location.href).href;
const TZ = 'Asia/Ho_Chi_Minh';
const reducedMotion = window.matchMedia('(prefers-reduced-motion: reduce)').matches;

function formatBytes(bytes) {
  if (!Number.isFinite(bytes)) return '—';
  return `${(bytes / (1024 * 1024)).toFixed(2)} MB (${bytes.toLocaleString('vi-VN')} byte)`;
}

function formatDateVi(iso) {
  if (!iso) return '—';
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return iso;
  return new Intl.DateTimeFormat('vi-VN', { dateStyle: 'medium', timeStyle: 'short', timeZone: TZ }).format(d);
}

function formatMonthVi(iso) {
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return '';
  return new Intl.DateTimeFormat('vi-VN', { month: 'long', year: 'numeric', timeZone: TZ }).format(d);
}

const fullSrc = (frame) => frame.querySelector('img').getAttribute('src').replace('/previews/sm/', '/previews/');

// Hộp xem cỡ thật, dùng chung cho quạt trên bìa và các mục "Trên máy".
function setupLightbox() {
  const lightbox = document.getElementById('preview-lightbox');
  if (!lightbox) return () => {};
  const img = document.getElementById('lightbox-img');
  const title = document.getElementById('lightbox-title');
  const caption = document.getElementById('lightbox-caption');
  if (!('closedBy' in HTMLDialogElement.prototype)) {
    // Safari chưa hỗ trợ <dialog closedby="any">: bấm ra ngoài thì đóng.
    const outside = (e) => {
      const r = lightbox.getBoundingClientRect();
      return e.clientX < r.left || e.clientX > r.right || e.clientY < r.top || e.clientY > r.bottom;
    };
    let pressedOutside = false;
    lightbox.addEventListener('pointerdown', (e) => {
      pressedOutside = outside(e);
    });
    lightbox.addEventListener('pointerup', (e) => {
      if (pressedOutside && outside(e)) lightbox.close();
    });
  }
  return (el) => {
    img.src = fullSrc(el);
    img.alt = el.querySelector('img').alt;
    title.textContent = `${el.dataset.name} · ${el.dataset.where}`;
    caption.textContent = el.dataset.caption;
    lightbox.showModal();
  };
}

// Mỗi mục "Trên máy" mở đúng màn hình của nó trong quạt ở cỡ thật.
function setupFeatures(openLightbox) {
  document.querySelectorAll('[data-show]').forEach((btn) => {
    const card = document.querySelector(`.fan-card[data-screen-id="${btn.dataset.show}"]`);
    if (!card) {
      btn.hidden = true;
      return;
    }
    btn.addEventListener('click', () => openLightbox(card));
  });
}

// Quạt trên bìa: màn giữa lớn hơn; bấm màn bên cạnh thì quạt xoay đưa màn đó vào giữa,
// bấm màn giữa thì xem cỡ thật. Tự xoay chậm, dừng khi rê chuột, khi đang chọn bằng phím hay khi bìa khuất.
function setupFan(openLightbox) {
  const fan = document.querySelector('[data-fan]');
  if (!fan) return;
  const cards = [...fan.querySelectorAll('.fan-card')];
  const live = document.querySelector('[data-fan-live]');
  const lightbox = document.getElementById('preview-lightbox');
  const n = cards.length;
  const half = Math.floor(n / 2);
  const sharp = window.devicePixelRatio > 1;
  let center = cards.findIndex((c) => c.classList.contains('is-center'));
  if (center < 0) center = 0;

  function layout() {
    cards.forEach((card, i) => {
      const k = ((i - center + n + half) % n) - half;
      card.style.setProperty('--sgn', Math.sign(k));
      card.style.setProperty('--kabs', Math.abs(k));
      card.classList.toggle('is-center', k === 0);
      card.classList.toggle('is-far', Math.abs(k) > 5);
      card.tabIndex = k === 0 ? 0 : -1;
      const img = card.querySelector('img');
      if (Math.abs(k) <= 5) img.loading = 'eager';
      if (k === 0 && sharp) {
        // Màn giữa to gần gấp rưỡi: trên màn hình nét cao thì thay bằng ảnh gốc khi đã tải xong.
        const full = fullSrc(card);
        if (img.getAttribute('src') !== full) {
          const pre = new Image();
          pre.onload = () => {
            img.src = full;
          };
          pre.src = full;
        }
      }
    });
  }

  function go(i, byUser) {
    center = (i + n) % n;
    layout();
    if (byUser && live) live.textContent = `Ở giữa: ${cards[center].dataset.name}`;
  }

  let hovered = false;
  let focused = false;
  let visible = true;
  let timer = null;
  const restart = () => {
    clearInterval(timer);
    if (reducedMotion) return;
    timer = setInterval(() => {
      if (visible && !hovered && !focused && !document.hidden && !lightbox?.open) go(center + 1, false);
    }, 4500);
  };

  cards.forEach((card, i) => {
    card.addEventListener('click', () => {
      if (i === center) openLightbox(card);
      else go(i, true);
      restart();
    });
  });
  fan.addEventListener('keydown', (e) => {
    const step = { ArrowRight: 1, ArrowLeft: -1 }[e.key];
    if (!step) return;
    e.preventDefault();
    go(center + step, true);
    cards[center].focus();
    restart();
  });
  fan.addEventListener('pointerenter', () => {
    hovered = true;
  });
  fan.addEventListener('pointerleave', () => {
    hovered = false;
  });
  fan.addEventListener('focusin', () => {
    focused = true;
  });
  fan.addEventListener('focusout', () => {
    focused = false;
  });
  if ('IntersectionObserver' in window) {
    new IntersectionObserver(([entry]) => {
      visible = entry.isIntersecting;
    }).observe(fan);
  }
  layout();
  // Tự xoay chỉ bắt đầu khi quạt mở đầu đã xoè xong.
  const lead = cards[center];
  if (lead.hasAttribute('data-intro') && !reducedMotion) {
    lead.addEventListener('animationend', (e) => {
      if (e.animationName === 'card-spread') restart();
    });
  } else {
    restart();
  }
}

// Mở đầu đứng chờ đến khi ảnh của các màn bay vào đã tải xong.
function releaseIntro() {
  const root = document.documentElement;
  if (!root.classList.contains('intro-wait')) return;
  const imgs = [...document.querySelectorAll('.fan-card[data-intro] img')];
  const loaded = (img) =>
    img.complete ||
    new Promise((resolve) => {
      img.addEventListener('load', resolve, { once: true });
      img.addEventListener('error', resolve, { once: true });
    });
  Promise.all(imgs.map(loaded)).then(() => root.classList.remove('intro-wait'));
}

// Trên màn hẹp, các mục điều hướng gom vào nút Menu.
function setupMenu() {
  const btn = document.querySelector('[data-menu-btn]');
  const nav = document.getElementById('site-nav');
  if (!btn || !nav) return;
  const set = (open) => {
    btn.setAttribute('aria-expanded', String(open));
    document.body.classList.toggle('menu-open', open);
  };
  btn.addEventListener('click', () => set(btn.getAttribute('aria-expanded') !== 'true'));
  nav.addEventListener('click', (e) => {
    if (e.target.closest('a')) set(false);
  });
  document.addEventListener('keydown', (e) => {
    if (e.key === 'Escape' && btn.getAttribute('aria-expanded') === 'true') {
      set(false);
      btn.focus();
    }
  });
}

function setupIndex() {
  const desc = document.querySelector('[data-index-desc]');
  const items = [...document.querySelectorAll('.index-col button[data-desc]')];
  if (!desc || !items.length) return;
  const img = document.querySelector('[data-index-img]');
  const dir = window.devicePixelRatio > 1 ? './assets/previews/' : './assets/previews/sm/';
  const pick = (item) => {
    items.forEach((b) => b.classList.toggle('is-on', b === item));
    desc.textContent = item.dataset.desc;
    // Mục không có ảnh riêng thì máy giữ màn hình đang hiện.
    if (img && item.dataset.screen) {
      img.src = `${dir}${item.dataset.screen}.jpg`;
      img.alt = `Màn hình ${item.textContent}`;
    }
  };
  items.forEach((item) => {
    item.addEventListener('pointerenter', (e) => {
      if (e.pointerType === 'mouse') pick(item);
    });
    item.addEventListener('focus', () => pick(item));
    item.addEventListener('click', () => pick(item));
  });
  pick(items[0]);
}

function setupRise() {
  const items = document.querySelectorAll('[data-rise]');
  if (!('IntersectionObserver' in window) || reducedMotion) return;
  document.documentElement.classList.add('rise');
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
    // Các phần cùng hàng hiện lần lượt: tiêu đề, chữ, rồi hình; ảnh trên tờ ảnh liên đi theo cột.
    const siblings = [...el.parentElement.children].filter((c) => c.hasAttribute('data-rise'));
    const i = siblings.indexOf(el);
    el.style.setProperty('--rise-delay', `${el.classList.contains('frame') ? (i % 8) * 40 : (i % 4) * 80}ms`);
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
      '<strong>Trình duyệt này cài được</strong><span>Có hỗ trợ cổng USB trực tiếp (WebSerial). Cắm cáp dữ liệu rồi làm bước tiếp theo.</span>';
  } else if (!isSecure) {
    badge.dataset.tone = 'warn';
    badge.innerHTML =
      '<strong>Cần mở qua HTTPS hoặc localhost</strong><span>WebSerial bị khoá khi mở trực tiếp file://. Hãy mở trang trên web hoặc chạy <code>python3 tools/sync_web_tsm.py --serve</code>.</span>';
  } else {
    badge.dataset.tone = 'warn';
    badge.innerHTML =
      '<strong>Trình duyệt này chưa cài được qua cáp</strong><span>Hãy mở trang trên máy tính bằng Google Chrome hoặc Microsoft Edge, hoặc dùng tệp cập nhật cho thẻ TF bên dưới.</span>';
  }
}

// Ghi chú phát hành là một danh sách phẳng, mới nhất ở đầu; chia thành ba thanh mở ra tại chỗ.
// Thanh đóng chỉ dựng danh sách khi được mở lần đầu.
function renderReleaseNotes(notes) {
  const box = document.getElementById('release-notes');
  if (!box) return;
  const groups = [
    ['Gần đây', 0, 8],
    ['Trước đó', 8, 40],
    ['Từ những bản đầu', 40, notes.length],
  ];
  box.innerHTML = '';
  groups.forEach(([title, from, to], i) => {
    const items = notes.slice(from, to);
    if (!items.length) return;
    const details = document.createElement('details');
    details.className = 'bar';
    details.open = i === 0;
    const summary = document.createElement('summary');
    summary.textContent = title;
    const count = document.createElement('span');
    count.className = 'bar-count';
    count.textContent = `${items.length} thay đổi`;
    summary.appendChild(count);
    const ul = document.createElement('ul');
    if (i === 0) ul.id = 'release-notes-list';
    const fill = () => {
      if (ul.childElementCount) return;
      items.forEach((text) => {
        const li = document.createElement('li');
        li.textContent = text;
        ul.appendChild(li);
      });
    };
    if (details.open) fill();
    else details.addEventListener('toggle', fill, { once: true });
    details.append(summary, ul);
    box.appendChild(details);
  });
}

async function initFirmwareAndInstaller() {
  const versionEls = document.querySelectorAll('[data-fw-version]');
  const shortEls = document.querySelectorAll('[data-fw-short]');
  const monthEls = document.querySelectorAll('[data-fw-month]');
  const updatedEls = document.querySelectorAll('[data-fw-updated]');
  const sizeEl = document.getElementById('fw-size');
  const shaEl = document.getElementById('fw-sha256');
  const copyShaBtn = document.getElementById('copy-sha-btn');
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
    if (manifest.version) {
      shortEls.forEach((el) => {
        el.textContent = manifest.version;
      });
    }
    const month = formatMonthVi(manifest.updated_at);
    if (month) {
      monthEls.forEach((el) => {
        el.textContent = month;
      });
    }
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

    if (Array.isArray(manifest.release_notes)) renderReleaseNotes(manifest.release_notes);

    openBtn.disabled = false;
  } catch (error) {
    versionEls.forEach((el) => {
      el.textContent = 'Chưa tải được manifest';
    });
    const notesList = document.getElementById('release-notes-list');
    if (notesList) {
      notesList.innerHTML = `<li>Không đọc được <code>firmware/manifest.json</code> (${error.message}). Nếu mở trực tiếp bằng <code>file://</code>, hãy chạy qua máy chủ cục bộ hoặc HTTPS.</li>`;
    }
    openBtn.disabled = true;
  }

  openBtn.addEventListener('click', () => {
    if (!snapshot) return;
    window.gtag?.('event', 'open_flasher', { mode: 'upgrade', firmware_version: snapshot.manifest.version });
    installer.open(snapshot, 'upgrade');
  });
}

const openLightbox = setupLightbox();
setupRise();
setupMenu();
setupFan(openLightbox);
releaseIntro();
setupFeatures(openLightbox);
setupIndex();
setupBrowserCapabilityBadge();
initFirmwareAndInstaller();
initFeedback();
