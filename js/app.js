/* SPDX-License-Identifier: LicenseRef-Kiikoread-Personal-Study-1.0
 * Điều khiển giao diện trang giới thiệu & cài đặt TSM Reader.
 */
import { createTsmInstaller } from './tsm-installer.js?v=20261211b';
import { createTsmBackup } from './tsm-backup.js?v=20261211c';
import { initFeedback } from './feedback.js?v=20261225a';
import { createTsmRestore } from './tsm-restore.js?v=20261211e';
import { createPicoInstaller } from './pico-installer.js?v=20261225b';
import { createPicoBackup, createPicoRestore } from './pico-backup.js?v=20261225b';

// Hai máy, hai bộ tệp riêng. Máy đang chọn ghi ở <html data-machine>; phần tử có data-for chỉ hiện với máy đó.
const MACHINES = {
  metalio: { name: 'Metalio', manifest: './firmware/manifest.json', tf: 'Metalio-S31-update.bin' },
  pico: { name: 'PICO', manifest: './firmware/pico-manifest.json', tf: 'Pico-update.bin' },
};
const root = document.documentElement;
const currentMachine = () => (root.dataset.machine === 'pico' ? 'pico' : 'metalio');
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
  let tone = 'warn';
  let html =
    '<strong>Trình duyệt này chưa cài được qua cáp</strong><span>Hãy mở trang trên máy tính bằng Google Chrome hoặc Microsoft Edge, hoặc dùng tệp cập nhật cho thẻ nhớ.</span>';
  if (!window.isSecureContext) {
    html =
      '<strong>Cần mở qua HTTPS hoặc localhost</strong><span>WebSerial bị khoá khi mở trực tiếp file://. Hãy mở trang trên web hoặc chạy <code>python3 tools/sync_web_tsm.py --serve</code>.</span>';
  } else if ('serial' in navigator) {
    tone = 'safe';
    html =
      '<strong>Trình duyệt này cài được</strong><span>Có hỗ trợ cổng USB trực tiếp (WebSerial). Cắm cáp dữ liệu rồi làm bước tiếp theo.</span>';
  }
  document.querySelectorAll('[data-webserial]').forEach((badge) => {
    badge.dataset.tone = tone;
    badge.innerHTML = html;
  });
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

// Phần tử của riêng một máy nằm trong [data-for]; phần tử dùng chung thì theo máy đang chọn.
function machineEls(id, selector) {
  return [...document.querySelectorAll(selector)].filter((el) => {
    const owner = el.closest('[data-for]')?.dataset.for;
    return owner ? owner === id : id === currentMachine();
  });
}

function paintFirmware(id, manifest) {
  const app = manifest.builds[0].parts.find((part) => part.offset === 0x10000);
  const text = {
    '[data-fw-version]': manifest.display_version || manifest.version,
    '[data-fw-short]': manifest.version,
    '[data-fw-updated]': formatDateVi(manifest.updated_at),
    '[data-fw-size]': formatBytes(app.size),
    '[data-fw-sha256]': app.sha256,
  };
  for (const [selector, value] of Object.entries(text)) {
    machineEls(id, selector).forEach((el) => {
      el.textContent = value;
    });
  }
  machineEls(id, '[data-fw-copy]').forEach((btn) => {
    btn.disabled = false;
    btn.dataset.fwCopy = app.sha256;
  });
  machineEls(id, '[data-fw-tf]').forEach((link) => {
    link.href = `./firmware/${app.path}`;
    link.download = manifest.tf_filename || MACHINES[id].tf;
    link.classList.remove('is-disabled');
    link.removeAttribute('aria-disabled');
  });
  machineEls(id, '[data-fw-install]').forEach((btn) => {
    btn.disabled = false;
  });
}

function initFirmwareAndInstaller() {
  const installers = {
    metalio: createTsmInstaller(document.getElementById('flash-dialog')),
    pico: createPicoInstaller(document.getElementById('pico-dialog')),
  };
  const snapshots = {};
  const failures = {};
  // Sao lưu không cần manifest; chỉ dùng nó để báo tệp trùng khớp với bản trên trang.
  const backup = createTsmBackup(document.getElementById('backup-dialog'), () => snapshots.metalio?.manifest);
  document.getElementById('open-backup-btn').addEventListener('click', () => backup.open());
  const restore = createTsmRestore(document.getElementById('restore-dialog'));
  document.getElementById('open-restore-btn').addEventListener('click', () => restore.open());
  const picoBackup = createPicoBackup(document.getElementById('pico-backup-dialog'));
  document.getElementById('open-pico-backup-btn').addEventListener('click', () => picoBackup.open());
  const picoRestore = createPicoRestore(document.getElementById('pico-restore-dialog'));
  document.getElementById('open-pico-restore-btn').addEventListener('click', () => picoRestore.open());

  // Số bản, ngày và ghi chú ở "Có gì mới" đổi theo máy đang chọn.
  const showNews = () => {
    const id = currentMachine();
    document.querySelectorAll('[data-machine-name]').forEach((el) => {
      el.textContent = MACHINES[id].name;
    });
    if (snapshots[id]) {
      paintFirmware(id, snapshots[id].manifest);
      renderReleaseNotes(snapshots[id].manifest.release_notes || []);
    } else if (failures[id]) {
      const li = document.createElement('li');
      li.textContent = `Không đọc được thông tin bản cho ${MACHINES[id].name} (${failures[id]}). Bạn tải lại trang nhé.`;
      document.getElementById('release-notes-list')?.replaceChildren(li);
    }
  };

  const load = async (id) => {
    const url = new URL(MACHINES[id].manifest, window.location.href).href;
    try {
      const res = await fetch(url, { cache: 'no-store' });
      if (!res.ok) throw Error(`HTTP ${res.status}`);
      const manifest = await res.json();
      if (!manifest.builds?.[0]?.parts?.some((part) => part.offset === 0x10000)) throw Error('thiếu tệp ứng dụng');
      snapshots[id] = { manifest, manifestURL: url };
      paintFirmware(id, manifest);
    } catch (error) {
      failures[id] = error.message;
      machineEls(id, '[data-fw-version]').forEach((el) => {
        el.textContent = 'Chưa tải được thông tin';
      });
    }
    if (id === currentMachine()) showNews();
  };
  Object.keys(MACHINES).forEach(load);

  document.addEventListener('machinechange', showNews);
  document.querySelectorAll('[data-fw-install]').forEach((btn) => {
    const id = btn.closest('[data-for]').dataset.for;
    btn.addEventListener('click', () => {
      if (!snapshots[id]) return;
      window.gtag?.('event', 'open_flasher', { machine: id, mode: 'upgrade', firmware_version: snapshots[id].manifest.version });
      installers[id].open(snapshots[id], 'upgrade');
    });
  });
  document.querySelectorAll('[data-fw-tf]').forEach((link) => {
    const id = link.closest('[data-for]').dataset.for;
    link.addEventListener('click', () =>
      window.gtag?.('event', 'download_bin', { machine: id, firmware_version: snapshots[id]?.manifest.version }),
    );
  });
  document.querySelectorAll('[data-fw-copy]').forEach((btn) => {
    btn.addEventListener('click', async () => {
      try {
        await navigator.clipboard.writeText(btn.dataset.fwCopy);
        const old = btn.textContent;
        btn.textContent = 'Đã chép';
        setTimeout(() => {
          btn.textContent = old;
        }, 1500);
      } catch {
        // Bỏ qua.
      }
    });
  });
}

// Chọn máy: mọi ô chọn trên trang (phần cài đặt, phiếu góp ý) luôn cùng một máy; lần sau mở trang vẫn nhớ.
function setupMachinePicker() {
  const inputs = [...document.querySelectorAll('[data-machine-pick]')];
  const sync = () => {
    inputs.forEach((input) => {
      input.checked = input.value === currentMachine();
    });
  };
  const choose = (id) => {
    if (id === currentMachine()) return;
    root.dataset.machine = id;
    try {
      localStorage.setItem('tsm-machine', id);
    } catch {
      // Trình duyệt chặn lưu thì lần sau chọn lại.
    }
    sync();
    // Đổi máy là hiện ngay, không chạy lại hiệu ứng hiện dần của các bước vừa đổi.
    document.querySelectorAll('[data-for][data-rise]').forEach((el) => {
      el.classList.add('is-in');
      el.style.animation = 'none';
    });
    document.dispatchEvent(new Event('machinechange'));
    window.gtag?.('event', 'choose_machine', { machine: id });
  };
  inputs.forEach((input) => input.addEventListener('change', () => choose(input.value)));
  document.querySelectorAll('[data-machine-go]').forEach((el) => {
    el.addEventListener('click', () => choose(el.dataset.machineGo));
  });
  // form.reset() của phiếu góp ý trả ô chọn về mặc định; đặt lại đúng máy đang chọn.
  document.addEventListener('reset', () => setTimeout(sync));
  sync();
}

const openLightbox = setupLightbox();
setupRise();
setupMenu();
setupFan(openLightbox);
releaseIntro();
setupFeatures(openLightbox);
setupIndex();
setupBrowserCapabilityBadge();
setupMachinePicker();
initFirmwareAndInstaller();
initFeedback();
