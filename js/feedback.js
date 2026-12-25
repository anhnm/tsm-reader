/* SPDX-License-Identifier: LicenseRef-Kiikoread-Personal-Study-1.0
 * Phiếu góp ý & báo lỗi. Tệp đọc thành base64 rồi gửi cùng một yêu cầu POST tới Google Apps Script
 * (tools/feedback/tsm-feedback.gs trong repo firmware); địa chỉ nằm ở data-endpoint của form.
 * Gửi thân text/plain để trình duyệt không phải hỏi trước (CORS preflight) — Apps Script không trả lời được OPTIONS.
 */
const MAX_FILES = 4;
const MAX_FILE_BYTES = 5 * 1024 * 1024;
const MAX_TOTAL_BYTES = 10 * 1024 * 1024;
const FILE_EXT = /\.(log|txt|json|csv|jpe?g|png|webp|gif|heic)$/i;
const TIMEOUT_MS = 90000;
const PLACEHOLDERS = {
  'Báo lỗi': 'Lỗi xảy ra ở màn nào, bạn làm gì thì gặp, có lặp lại được không…',
  'Góp ý': 'Bạn muốn máy làm thêm gì, hay chỗ nào nên sửa cho dễ dùng hơn…',
  'Hỏi cách dùng': 'Bạn đang muốn làm gì trên máy…',
};

const formatSize = (n) =>
  n < 1024 ? `${n} B` : n < 1048576 ? `${Math.round(n / 1024)} KB` : `${(n / 1048576).toFixed(1).replace('.', ',')} MB`;

function toBase64(file) {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(String(reader.result).split(',')[1] || '');
    reader.onerror = () => reject(Error(`không đọc được tệp ${file.name}.`));
    reader.readAsDataURL(file);
  });
}

function fileProblem(list) {
  if (list.length > MAX_FILES) return `Tối đa ${MAX_FILES} tệp.`;
  let total = 0;
  for (const f of list) {
    if (!FILE_EXT.test(f.name)) return `Tệp “${f.name}” không nhận: chỉ nhận log, txt và ảnh.`;
    if (!f.size) return `Tệp “${f.name}” trống.`;
    if (f.size > MAX_FILE_BYTES) return `Tệp “${f.name}” quá 5 MB.`;
    total += f.size;
  }
  return total > MAX_TOTAL_BYTES ? 'Tổng các tệp quá 10 MB.' : '';
}

export function initFeedback() {
  const form = document.getElementById('feedback-form');
  if (!form) return;
  const status = form.querySelector('#fb-status');
  const submit = form.querySelector('#fb-submit');
  const email = form.querySelector('#fb-email');
  const message = form.querySelector('#fb-message');
  const fileInput = form.querySelector('#fb-files');
  const drop = form.querySelector('#fb-drop');
  const fileList = form.querySelector('#fb-file-list');
  let files = [];

  const say = (tone, text) => {
    status.hidden = !text;
    status.dataset.tone = tone;
    status.textContent = text;
  };
  const flag = (field, bad) => (bad ? field.setAttribute('aria-invalid', 'true') : field.removeAttribute('aria-invalid'));

  function renderFiles() {
    fileList.replaceChildren(
      ...files.map((f, i) => {
        const li = document.createElement('li');
        const name = document.createElement('span');
        name.textContent = f.name;
        const size = document.createElement('span');
        size.className = 'fb-file-size';
        size.textContent = formatSize(f.size);
        const remove = document.createElement('button');
        remove.type = 'button';
        remove.className = 'text-link';
        remove.textContent = 'Bỏ';
        remove.setAttribute('aria-label', `Bỏ tệp ${f.name}`);
        remove.addEventListener('click', () => {
          files.splice(i, 1);
          renderFiles();
          fileInput.focus();
        });
        li.append(name, size, remove);
        return li;
      }),
    );
    fileList.hidden = !files.length;
  }

  // Chọn hoặc thả thêm thì cộng dồn vào danh sách, trùng tên và cỡ thì bỏ qua.
  function addFiles(picked) {
    const merged = [...files];
    for (const f of picked) if (!merged.some((m) => m.name === f.name && m.size === f.size)) merged.push(f);
    const problem = fileProblem(merged);
    if (problem) return say('error', problem);
    files = merged;
    renderFiles();
    if (status.dataset.tone === 'error') say('', '');
  }

  fileInput.addEventListener('change', () => {
    addFiles(fileInput.files);
    fileInput.value = '';
  });
  ['dragenter', 'dragover'].forEach((type) =>
    drop.addEventListener(type, (event) => {
      event.preventDefault();
      drop.classList.add('is-over');
    }),
  );
  ['dragleave', 'drop'].forEach((type) => drop.addEventListener(type, () => drop.classList.remove('is-over')));
  drop.addEventListener('drop', (event) => {
    event.preventDefault();
    addFiles(event.dataTransfer?.files || []);
  });

  form.addEventListener('change', (event) => {
    if (event.target.name === 'topic') message.placeholder = PLACEHOLDERS[event.target.value] || '';
  });
  email.addEventListener('input', () => flag(email, false));
  message.addEventListener('input', () => flag(message, false));

  form.addEventListener('submit', async (event) => {
    event.preventDefault();
    const data = new FormData(form);
    const emailValue = email.value.trim();
    const messageValue = message.value.trim();
    const badEmail = !emailValue || !email.checkValidity();
    const badMessage = messageValue.length < 5;
    flag(email, badEmail);
    flag(message, badMessage);
    if (badEmail || badMessage) {
      say('error', badEmail ? 'Bạn nhập email để nhóm trả lời nhé.' : 'Bạn viết nội dung góp ý nhé.');
      (badEmail ? email : message).focus();
      return;
    }
    const problem = fileProblem(files);
    if (problem) return say('error', problem);
    const endpoint = form.dataset.endpoint;
    if (!endpoint) return say('error', 'Phiếu góp ý chưa mở, bạn quay lại sau nhé.');

    submit.disabled = true;
    say('working', files.length ? 'Đang gửi kèm tệp…' : 'Đang gửi…');
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), TIMEOUT_MS);
    try {
      const payload = {
        topic: data.get('topic'),
        email: emailValue,
        // Bảng nhận góp ý chưa có cột máy, nên ghi máy trước số bản: "PICO 1.5.7".
        version: `${data.get('machine') === 'pico' ? 'PICO' : 'Metalio'} ${String(data.get('version') || '').trim()}`.trim(),
        message: messageValue,
        website: String(data.get('website') || ''),
        userAgent: navigator.userAgent,
        files: await Promise.all(files.map(async (f) => ({ name: f.name, data: await toBase64(f) }))),
      };
      const res = await fetch(endpoint, { method: 'POST', body: JSON.stringify(payload), signal: controller.signal });
      const result = await res.json().catch(() => ({}));
      if (!res.ok || !result.ok) throw Error(result.error || `máy chủ trả lỗi ${res.status}.`);
      form.reset();
      message.placeholder = PLACEHOLDERS['Báo lỗi'];
      files = [];
      renderFiles();
      say('success', 'Đã gửi. Cảm ơn bạn, nhóm sẽ trả lời qua email.');
      window.gtag?.('event', 'feedback_sent', { topic: payload.topic });
    } catch (error) {
      say(
        'error',
        error.name === 'AbortError'
          ? 'Gửi lâu quá chưa xong, bạn kiểm tra mạng rồi thử lại.'
          : error instanceof TypeError
            ? 'Không kết nối được, bạn kiểm tra mạng rồi thử lại.'
            : `Chưa gửi được: ${error.message}`,
      );
    } finally {
      clearTimeout(timer);
      submit.disabled = false;
    }
  });
}
