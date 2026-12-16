"use strict";
const illustrations = (() => {
  const mode = $("visualMode"),
    picker = $("pictureFiles"),
    review = $("pictureReview");
  const cacheName = () => KEY + "_illustrations";
  const pathFor = (lesson, id) =>
    "assets/vocabulary/lesson-" +
    String(lesson).padStart(2, "0") +
    "/" +
    id +
    ".webp";
  const validPath = (w) =>
    w.image &&
    w.imageAlt &&
    /^assets\/vocabulary\/lesson-\d{2,}\/[a-z][a-z0-9_-]{1,79}\.webp$/.test(
      w.image,
    ) &&
    w.image.endsWith("/" + w.id + ".webp");
  let initialized = false;
  const urls = new Set();
  function prepare() {
    if (!initialized) {
      try {
        mode.value = localStorage.getItem(KEY + "_visualMode") || "pictures";
      } catch {}
      initialized = true;
    }
    observer?.disconnect();
    for (const url of urls) URL.revokeObjectURL(url);
    urls.clear();
  }
  mode.onchange = () => {
    try {
      localStorage.setItem(KEY + "_visualMode", mode.value);
    } catch {}
    renderVocabList();
  };
  function markup(w) {
    if (mode.value === "none" || hideMeaning || hidePinyin) return "";
    const icon = `<span class="vocabEmoji" title="Hình minh hoạ" aria-label="${escapeHTML(w.meaning)}">${escapeHTML(emo(w))}</span>`;
    if (mode.value === "emoji" || !validPath(w)) return icon;
    return `<button type="button" class="vocabPicture" disabled data-path="${escapeHTML(w.image)}" aria-label="Phóng to • ${escapeHTML(w.imageAlt)}">${icon}<img alt="${escapeHTML(w.imageAlt)}" width="640" height="360" loading="lazy" decoding="async"></button>`;
  }
  const viewer = $("pictureViewer");
  viewer.addEventListener("close", () =>
    viewer.querySelector("figure").replaceChildren(),
  );
  viewer.onclick = (e) => {
    if (e.target === viewer) viewer.close();
  };
  async function load(button) {
    const img = button.querySelector("img"),
      path = button.dataset.path;
    const fallback = () => {
      const icon = button.firstElementChild;
      icon.classList.add("pictureFallback");
      button.replaceWith(icon);
    };
    img.onerror = fallback;
    img.onload = () => {
      if (img.naturalWidth !== 640 || img.naturalHeight !== 360)
        return fallback();
      button.disabled = false;
      button.onclick = () => {
        const big = img.cloneNode();
        big.loading = "eager";
        const caption = document.createElement("figcaption");
        caption.textContent = img.alt;
        viewer.querySelector("figure").replaceChildren(big, caption);
        viewer.showModal();
      };
    };
    let blob;
    try {
      const cached = await caches.match(path, { cacheName: cacheName() });
      if (cached) blob = await cached.blob();
    } catch {}
    if (!button.isConnected) return;
    if (blob) {
      const url = URL.createObjectURL(blob);
      urls.add(url);
      img.src = url;
    } else img.src = path;
  }
  const observer = window.IntersectionObserver
    ? new IntersectionObserver(
        (entries) => {
          for (const entry of entries)
            if (entry.isIntersecting) {
              observer.unobserve(entry.target);
              load(entry.target);
            }
        },
        { rootMargin: "160px" },
      )
    : null;
  function mount() {
    for (const button of document.querySelectorAll(
      "#vocabListContainer .vocabPicture",
    )) {
      if (observer) observer.observe(button);
      else load(button);
    }
  }
  let pack,
    revision = 0;
  function clearPack(reset = true) {
    revision++;
    if (reset) picker.value = "";
    for (const url of pack?.urls || []) URL.revokeObjectURL(url);
    pack = null;
    review.replaceChildren();
  }
  picker.onchange = async () => {
    clearPack(false);
    if (!picker.files.length) return;
    const raw = $("rawVocabInput").value.trim(),
      version = revision;
    const next = (pack = { raw, urls: [], items: [] });
    try {
      const { meta, rows } = readLesson(raw);
      check(
        meta.format === "boya-3",
        "Hãy tải hoặc dán JSON boya-3 trước khi chọn ảnh.",
      );
      const names = new Set(),
        hashes = new Set();
      const list = document.createElement("div");
      for (const file of Array.from(picker.files)) {
        const w = rows.find((item) => file.name === item.id + ".webp");
        check(
          w && !names.has(file.name),
          "Tên ảnh sai ID hoặc bị trùng • " + file.name,
        );
        names.add(file.name);
        check(file.size <= 80000, "Ảnh vượt 80 KB • " + file.name);
        const bytes = await file.arrayBuffer(),
          view = new DataView(bytes);
        const magic = new TextDecoder().decode(bytes.slice(0, 12));
        check(
          magic.startsWith("RIFF") &&
            magic.endsWith("WEBP") &&
            view.getUint32(4, true) === file.size - 8,
          "Cần tệp WebP hợp lệ • " + file.name,
        );
        // Extended WebP has an animation flag in the VP8X feature byte.
        check(
          !(
            new TextDecoder().decode(bytes.slice(12, 16)) === "VP8X" &&
            view.getUint8(20) & 2
          ),
          "Chỉ nhận ảnh tĩnh • " + file.name,
        );
        const hash = Array.from(
          new Uint8Array(await crypto.subtle.digest("SHA-256", bytes)),
        ).join("-");
        check(!hashes.has(hash), "Hai từ dùng cùng ảnh • " + file.name);
        hashes.add(hash);
        if (version !== revision) return;
        const img = new Image();
        img.src = URL.createObjectURL(file);
        next.urls.push(img.src);
        await img.decode();
        check(
          img.naturalWidth === 640 && img.naturalHeight === 360,
          "Ảnh cần đạt 640 × 360 • " + file.name,
        );
        const item = document.createElement("label"),
          alt = document.createElement("input");
        alt.placeholder = "Mô tả ảnh bằng tiếng Việt";
        alt.value = w.imageAlt || w.imagePrompt || "";
        item.append(img, w.word + " · " + w.meaning + " · " + file.name, alt);
        list.append(item);
        next.items.push({ file, alt, id: w.id });
      }
      if (version !== revision) return;
      const missing = rows
        .filter((w) => !names.has(w.id + ".webp"))
        .map((w) => w.word);
      const confirm = document.createElement("label"),
        ok = document.createElement("input");
      ok.type = "checkbox";
      confirm.append(ok, " Tôi đã đối chiếu ảnh với từ và nghĩa.");
      review.replaceChildren(
        list,
        confirm,
        "Chưa chọn ảnh trong bộ này • " + (missing.join(", ") || "Không có"),
      );
      next.ok = ok;
    } catch (e) {
      if (version === revision)
        review.textContent =
          e.message + " Chọn lại bộ ảnh hoặc bỏ chọn để tiếp tục.";
    }
  };
  async function savePack(meta, words, raw) {
    if (!picker.files.length) return;
    const next = pack;
    check(
      next?.ok?.checked && next.raw === raw,
      "Kiểm tra và xác nhận bộ ảnh theo JSON hiện tại trước khi lưu.",
    );
    check(
      window.caches,
      "Trình duyệt chưa cho phép lưu bộ ảnh. Hãy dùng HTTPS hoặc bỏ chọn ảnh để chỉ nhập JSON.",
    );
    const cache = await caches.open(cacheName());
    for (const { id, alt } of next.items) {
      const w = words.find((w) => w.id === id);
      check(
        w && alt.value.trim() && !/[<一-鿿]/.test(alt.value),
        "Kiểm tra mô tả ảnh tiếng Việt • " + id,
      );
      w.imageAlt = alt.value.trim();
      w.image = pathFor(meta.source.lesson, id);
    }
    for (const { file, id } of next.items) {
      check(
        pack === next && $("rawVocabInput").value.trim() === raw,
        "Dữ liệu đã thay đổi.",
      );
      await cache.put(
        pathFor(meta.source.lesson, id),
        new Response(file, { headers: { "Content-Type": "image/webp" } }),
      );
    }
    check(
      pack === next && $("rawVocabInput").value.trim() === raw,
      "Dữ liệu đã thay đổi.",
    );
  }
  return { prepare, markup, mount, pathFor, savePack, clearPack };
})();
