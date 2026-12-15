// All paths are relative to the project root, including on GitHub Pages.
let lessonSchema;
const catalog = new Map();
const slug = /^[a-z0-9][a-z0-9_-]*$/;
async function jsonFile(path) {
  const response = await fetch(path, { cache: "no-store" });
  check(response.ok, "Không đọc được " + path);
  return response.json();
}

// Evaluate the keywords used by lesson.schema.json. Cross-field checks live in readLesson.
function checkShape(value, rule = lessonSchema, path = "Bài") {
  if (rule.$ref)
    return checkShape(
      value,
      lessonSchema.$defs[rule.$ref.split("/").pop()],
      path,
    );
  if (rule.oneOf) {
    const match = rule.oneOf
      .map((r) => lessonSchema.$defs[r.$ref.split("/").pop()])
      .find((r) => {
        const kind = r.properties.type;
        return (kind.enum ?? [kind.const]).includes(value?.type);
      });
    check(match, path + ": loại bài tập không hợp lệ");
    return checkShape(value, match, path);
  }
  if (rule.const !== undefined)
    check(value === rule.const, path + ": cần " + rule.const);
  if (rule.enum)
    check(rule.enum.includes(value), path + ": giá trị không hợp lệ");
  if (!rule.type) return;
  const actual = Array.isArray(value)
    ? "array"
    : value === null
      ? "null"
      : typeof value;
  if (rule.type === "integer") {
    check(
      Number.isSafeInteger(value) && value >= rule.minimum,
      path + ": cần số nguyên dương",
    );
    return;
  }
  check(
    actual === rule.type,
    path +
      ": cần kiểu " +
      ({ object: "đối tượng", string: "chuỗi", array: "mảng" }[rule.type] ||
        rule.type),
  );
  if (rule.pattern)
    check(
      new RegExp(rule.pattern, "u").test(value),
      path + ": thiếu nội dung, chữ Hán hoặc dấu thanh, hoặc chứa ký tự cấm",
    );
  if (actual === "array") {
    check(
      value.length >= rule.minItems && (!rule.maxItems || value.length <= rule.maxItems),
      path + ": cần ít nhất " + rule.minItems + " mục",
    );
    value.forEach((item, i) =>
      checkShape(item, rule.items, path + "[" + i + "]"),
    );
  }
  if (actual === "object") {
    for (const key of rule.required)
      check(Object.hasOwn(value, key), path + ": thiếu " + key);
    for (const [key, item] of Object.entries(value)) {
      check(
        Object.hasOwn(rule.properties, key),
        path + ": trường không hỗ trợ " + key,
      );
      for (const dep of rule.dependentRequired?.[key] ?? [])
        check(Object.hasOwn(value, dep), path + ": thiếu " + dep);
      checkShape(item, rule.properties[key], path + "." + key);
    }
  }
}

// Non-security change marker, computed over the validated public document.
function contentRevision(doc) {
  let h = 2166136261;
  for (const char of JSON.stringify(doc))
    h = Math.imul(h ^ char.codePointAt(0), 16777619);
  return (h >>> 0).toString(16);
}
async function loadCatalog() {
  const [index, schema] = await Promise.all([
    jsonFile("data/lessons.json"),
    jsonFile("schemas/lesson.schema.json"),
  ]);
  lessonSchema = schema;
  check(
    Array.isArray(index) &&
      index.length &&
      index.every(
        (e) =>
          e &&
          slug.test(e.id) &&
          /^lesson-[a-z0-9_-]+\.json$/.test(e.file) &&
          clean(e.title),
      ) &&
      new Set(index.map((e) => e.id)).size === index.length,
    "Danh mục bài không hợp lệ",
  );
  const entries = await Promise.all(
    index.map(async ({ id, file, title }) => {
      try {
        const doc = await jsonFile("data/" + file);
        check(
          doc.lessonId === id && doc.title === title && doc.format === "boya-3",
          "ID, tiêu đề hoặc định dạng không khớp danh mục",
        );
        const { rows, exercises } = readLesson(JSON.stringify(doc));
        return {
          key: id,
          lessonId: id,
          revision: contentRevision(doc),
          title,
          level: doc.level || doc.source.pages,
          source: doc.source,
          name: doc.name,
          dialogues: doc.dialogues,
          words: rows,
          exercises,
        };
      } catch (err) {
        throw Error(file + ": " + err.message);
      }
    }),
  );
  const seen = new Set();
  for (const entry of entries) {
    for (const w of entry.words) {
      check(!seen.has(identity(w.word)), entry.key + ": trùng từ " + w.word);
      seen.add(identity(w.word));
    }
    catalog.set(entry.key, entry);
  }
}

// A numeric ID belongs to one browser. A catalog key identifies a published lesson.
function withCatalog(data) {
  check(
    data?.version === 2 && Array.isArray(data.lessons),
    "Bản sao không hợp lệ",
  );
  const hidden = data.hidden ?? [];
  check(
    Array.isArray(hidden) &&
      hidden.every((k) => typeof k === "string" && slug.test(k)),
    "Danh sách bài ẩn không hợp lệ",
  );
  const linked = new Set();
  const list = data.lessons.map((l) => {
    const oldFirst = !l.key && l.id === 1 && catalog.has("boya-01");
    const oldDiary =
      !l.key &&
      // Only the old bundled diary had structured uses. A v1 TXT lesson
      // may share the title and numeric ID without belonging to the catalog.
      l.words?.some((w) => w.uses?.length) &&
      catalog.has("boya-02") &&
      (l.title === catalog.get("boya-02").title ||
        l.title === "Bài 2: 一篇日记 · Yì piān rìjì · Một trang nhật ký");
    const promoted = !l.key && l.lessonId && catalog.has(l.lessonId);
    const key =
      l.key ||
      (promoted ? l.lessonId : null) ||
      (oldFirst ? "boya-01" : oldDiary ? "boya-02" : null);
    if (!key) return l;
    check(
      typeof key === "string" && slug.test(key) && !linked.has(key),
      "Mã bài trùng hoặc không hợp lệ",
    );
    linked.add(key);
    const entry = catalog.get(key);
    if (entry && l.edited === false)
      return { ...entry, id: l.id, edited: false, privateCopy: l.privateCopy };
    if (
      entry &&
      (promoted || (l.edited && l.revision && l.revision !== entry.revision))
    ) {
      return {
        ...entry,
        id: l.id,
        edited: false,
        privateCopy: { ...l, key, edited: true, privateCopy: undefined },
      };
    }
    if (!entry && l.edited === false && !l.words) return null;
    // Pre-catalog versions had no edit flag. Keep their words, title and edits.
    if (entry && !l.lessonId) {
      const words = l.words.map((w) => {
        const base = entry.words.find((b) => b.word === w.word);
        if (!base) return w;
        return {
          ...base,
          ...w,
          id: base.id,
          order: base.order,
          uses: w.uses ?? base.uses,
          examplePinyin:
            w.examplePinyin ||
            (w.exampleCn === base.exampleCn ? base.examplePinyin : ""),
        };
      });
      return {
        ...entry,
        ...l,
        key,
        edited: true,
        words,
        exercises: entry.exercises.filter((q) =>
          q.related.every((id) => words.some((w) => w.id === id)),
        ),
      };
    }
    return { ...l, key, edited: true };
  });
  const present = list.filter(Boolean);
  let id = Math.max(0, ...present.map((l) => l.id));
  for (const [key, entry] of catalog) {
    if (!linked.has(key) && !hidden.includes(key))
      present.push({ ...entry, id: ++id, edited: false });
  }
  return { ...data, hidden, lessons: present };
}

async function startStudio() {
  const banner = $("loading");
  try {
    await loadCatalog();
    initializeState();
    renderLessonTabs();
    renderExTypeBar();
    setModeButtons();
    renderCurrentView();
    document.body.inert = false;
    banner.hidden = true;
    document.body.dataset.ready = "true";
    detectServices();
  } catch (err) {
    banner.textContent =
      "Không thể mở thư viện. " +
      err.message +
      ". Dữ liệu đã lưu vẫn nguyên vẹn.";
  }
}

let services = { backend: false, ai: false };
async function detectServices() {
  // Pages has no API. A private server may explicitly advertise its capabilities.
  try {
    if (false) {
      const r = await fetch("api/status", { cache: "no-store" });
      if (r.ok) {
        const status = await r.json();
        services = {
          backend: status.backend === true,
          ai: status.backend === true && status.ai === true,
        };
      }
    }
  } catch {}
  for (const id of ["cloud", "assistant", "aiImport"]) {
    const b = $(id),
      enabled = id === "cloud" ? services.backend : services.ai;
    b.disabled = !enabled;
    b.textContent = b.dataset.label + (enabled ? "" : " · chưa cấu hình");
  }
  $("pdfOptions").hidden = !services.backend;
  $("upload").accept = services.backend
    ? ".txt,.csv,.json,.pdf,.docx,.doc,image/png,image/jpeg,image/webp"
    : ".txt,.csv,.json";
  $("formats").textContent = services.backend
    ? "JSON · TXT · CSV · PDF · Word · Ảnh"
    : "JSON · TXT · CSV";
  $("serviceNote").textContent = services.backend
    ? "PDF, Word và ảnh dùng máy chủ riêng. Kiểm tra kết quả trước khi lưu."
    : "PDF, Word và OCR chưa cấu hình. Hãy dùng ChatGPT bên ngoài để tạo JSON hoặc TXT.";
  document.body.dataset.services = "checked";
}
