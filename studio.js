"use strict";
const KEY = "preview_boya_studio_v2",
  fields = {
    word: "Chữ Hán",
    pinyin: "Pinyin có dấu",
    meaning: "Nghĩa tiếng Việt",
    exampleCn: "Ví dụ",
    exampleVi: "Dịch ví dụ",
    naturalUsage: "Cách dùng",
    emoji: "Biểu tượng (emoji, ví dụ 📚)",
    examplePinyin: "Pinyin ví dụ",
    pos: "Từ loại",
    core: "Nghĩa cốt lõi",
    usage: "Các cách dùng • mỗi cách kèm ví dụ, Pinyin và dịch",
    phrases: "Cụm từ • Hán / Pinyin / Việt",
    compare: "Phân biệt từ gần nghĩa",
    errors: "Lỗi thường gặp",
  };
function escapeHTML(value) {
  return String(value)
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll('"', "&quot;");
}
function handlerArg(s) {
  return escapeHTML(JSON.stringify(s));
}
function detailsFor(w) {
  const uses = w.uses;
  const lessonNotes =
    uses
      ?.map(
        (u, i) =>
          `<section class="usage-note"><b>${i + 1}. ${escapeHTML(u.phrase.cn)}</b> · ${escapeHTML(u.phrase.pinyin)} · ${escapeHTML(u.phrase.vi)}<p>${escapeHTML(u.context)}</p>${u.examples.map((ex) => `<p><button type="button" onclick="speakChinese(${handlerArg(ex.cn)})" aria-label="Nghe ví dụ">🔊</button> ${escapeHTML(ex.cn)}<br><em>${escapeHTML(ex.pinyin)}</em><br>${escapeHTML(ex.vi)}</p>`).join("")}</section>`,
      )
      .join("") || "";
  const rows = Object.keys(fields)
    .slice(9)
    .filter((k) => w[k])
    .map((k) => `<p><b>${fields[k]}</b>\n${escapeHTML(w[k])}</p>`);
  rows.push(deepNotes(w));
  return (lessonNotes || rows.some(Boolean)) && !hideMeaning && !hidePinyin
    ? `<details><summary>Học sâu</summary>${lessonNotes}${rows.join("")}</details>`
    : "";
}
function check(ok, message) {
  if (!ok) throw Error(message);
}
function clean(s = "") {
  check(
    typeof s === "string" && !s.includes("<"),
    "Dữ liệu văn bản không hợp lệ hoặc chứa dấu <",
  );
  return s.trim();
}
const identity = (s) => s.normalize("NFKC").replace(/\s/g, "");
function wordData(w, legacy = false) {
  const result = Object.fromEntries(
    Object.keys(fields).map((k) => [k, clean(w[k])]),
  );
  check(
    result.word &&
      (legacy ||
        (/\p{Script=Han}/u.test(result.word) &&
          result.pinyin &&
          result.meaning)),
    "Cần chữ Hán, Pinyin và nghĩa Việt: " + result.word,
  );
  if (w.uses !== undefined) {
    result.uses = validateUses(w.uses);
    if (!legacy)
      check(
        result.pos && result.core && tone(result.pinyin),
        "Thiếu từ loại, nghĩa cốt lõi hoặc Pinyin có dấu: " + w.word,
      );
    const ex = w.example ? triple(w.example) : result.uses[0].examples[0];
    if (!result.exampleCn)
      Object.assign(result, {
        exampleCn: ex.cn,
        examplePinyin: ex.pinyin,
        exampleVi: ex.vi,
      });
    if (!result.naturalUsage) result.naturalUsage = result.uses[0].context;
  }
  for (const key of [
    "id",
    "order",
    "image",
    "imageAlt",
    "imagePrompt",
    "collocations",
    "grammar",
    "comparisons",
    "mistakes",
    "notes",
  ]) {
    if (w[key] === undefined) continue;
    checkShape(w[key], lessonSchema.$defs.word.properties[key], key);
    result[key] = w[key];
  }
  return result;
}
// A v1 TXT import can have the same numeric tab ID as a published lesson.
// Compare the actual vocabulary, never the tab position or the title alone.
function retireDiary(list, records, archive) {
  const official = list.find(
    (l) => l.key === "boya-02" && l.lessonId === "boya-02",
  );
  if (
    !official ||
    official.title !== "Bài 2 · Một trang nhật ký" ||
    official.source?.lesson !== 2 ||
    official.words.length !== 30
  )
    return list;
  const headword = (w) => {
    const han = identity(w.word).replace(/[^\p{Script=Han}]/gu, "");
    return han === "老" ? "老是" : han;
  };
  const targets = new Map(official.words.map((w) => [headword(w), w]));
  return list.filter((l) => {
    if (
      l.key ||
      l.lessonId ||
      l.words.length !== 30 ||
      !/^Bài2[-–—·:：]一篇日记$/iu.test(identity(l.title))
    )
      return true;
    const matches = l.words.map((w) => targets.get(headword(w)));
    // Allow minor transcription differences. Never guess the ID of an unmatched word.
    if (new Set(matches.filter(Boolean)).size < 27) return true;
    const saved = {};
    l.words.forEach((w, i) => {
      const old = records[w.id],
        target = matches[i];
      if (!old) return;
      saved[w.id] = old;
      if (!target) return;
      const current = records[target.id];
      records[target.id] = current
        ? {
            ...current,
            ok: current.ok + old.ok,
            wrong: current.wrong + old.wrong,
          }
        : old;
      delete records[w.id];
    });
    archive.push({ lesson: l, records: saved });
    return false;
  });
}
function validate(data) {
  data = withCatalog(data);
  check(
    data.version === 2 && Array.isArray(data.lessons) && data.lessons.length,
    "Bản sao không hợp lệ",
  );
  const ids = new Set();
  const list = data.lessons.map((l) => {
    check(
      Number.isSafeInteger(l.id) &&
        l.id > 0 &&
        !ids.has(l.id) &&
        clean(l.title) &&
        Array.isArray(l.words) &&
        l.words.length,
      "Bài không hợp lệ",
    );
    ids.add(l.id);
    return {
      id: l.id,
      title: l.title,
      level: clean(l.level),
      ...(l.key
        ? {
            key: l.key,
            edited: l.edited,
            revision: catalog.get(l.key)?.revision,
            privateCopy: l.privateCopy,
          }
        : {}),
      ...lessonInfo(l),
      words: l.words.map((w, i) =>
        wordData(
          {
            ...w,
            order: w.order ?? i + 1,
            id: w.id ?? "local-" + crypto.randomUUID(),
          },
          true,
        ),
      ),
      exercises: validateExercises(l.exercises ?? [], l.words),
    };
  });
  const records = Object.create(null);
  for (const [k, r] of Object.entries(data.records)) {
    check(
      ["ok", "wrong", "due", "level"].every(
        (f) => Number.isSafeInteger(r[f]) && r[f] >= 0,
      ) && r.level <= 6,
      "Thống kê không hợp lệ",
    );
    records[k] = r;
  }
  const wordIds = new Set(),
    lessonIds = new Set();
  for (const lesson of list) {
    if (lesson.lessonId) {
      check(!lessonIds.has(lesson.lessonId), "Trùng ID bài " + lesson.lessonId);
      lessonIds.add(lesson.lessonId);
    }
    for (const w of lesson.words) {
      check(!wordIds.has(w.id), "Trùng ID từ " + w.id);
      wordIds.add(w.id);
      const old = identity(w.word);
      if (!records[w.id] && records[old]) {
        records[w.id] = records[old];
        delete records[old];
      }
    }
  }
  const diaryArchive = [...(data.diaryArchive ?? [])];
  const active = retireDiary(list, records, diaryArchive);
  return {
    version: 2,
    lessons: active,
    records,
    hidden: data.hidden,
    ...(diaryArchive.length ? { diaryArchive } : {}),
  };
}
let state,
  source,
  locked = false;
function initializeState() {
  const first = catalog.values().next().value;
  const initial = {
    version: 2,
    lessons: [{ ...first, id: 1, edited: false }],
    records: {},
  };
  try {
    source = localStorage.getItem(KEY);
    state = validate(
      source !== null
        ? JSON.parse(source)
        : {
            ...initial,
            lessons: initial.lessons.concat(
              JSON.parse(localStorage.getItem(CUSTOM_KEY) || "[]") || [],
            ),
          },
    );
  } catch {
    locked = true;
    state = validate(initial);
    alert("Không đọc được dữ liệu. Đã khóa ghi để bảo vệ bản gốc.");
  }
  lessons = state.lessons;
  currentLessonId = lessons[0].id;
}
// Only the browser cache uses references. Export and synchronization include full lessons.
function localSnapshot(data) {
  return JSON.stringify({
    ...data,
    lessons: data.lessons.map((l) =>
      l.key && l.edited === false
        ? { id: l.id, key: l.key, edited: false, privateCopy: l.privateCopy }
        : l,
    ),
  });
}
function save(next, keepCopy = false) {
  check(
    !locked && localStorage.getItem(KEY) === source,
    "Dữ liệu thay đổi hoặc bị khóa. Tải lại trang trước khi lưu.",
  );
  const valid = validate(next),
    json = localSnapshot(valid);
  if (keepCopy) localStorage.setItem(KEY + "_previous", localSnapshot(state));
  localStorage.setItem(KEY, json);
  source = json;
  state = valid;
  lessons = valid.lessons;
}
const current = () => lessons.find((l) => l.id === currentLessonId);
function replaceData(next, id, copy = false) {
  save(next, copy);
  Object.keys(exCache).forEach((k) => delete exCache[k]);
  searchQuery = $("globalSearchInput").value = "";
  currentMode = "vocab";
  setModeButtons();
  selectLesson(id ?? lessons[0].id);
  $("panel").close();
}
function panel(title, html) {
  $("content").innerHTML =
    `<h2>${escapeHTML(title)}</h2>${html}<output id="status" role="status"></output>`;
  if (!$("panel").open) $("panel").showModal();
  $("panel").scrollTop = 0;
}
function bind(id, fn, event = "onclick") {
  $(id)[event] = async (e) => {
    try {
      await fn(e);
    } catch (err) {
      if ($("panel").open) $("status").textContent = err.message;
      else alert(err.message);
    }
  };
}
const button = (id, text, primary = false) =>
  `<button id="${id}" class="${primary ? "primary" : ""}">${text}</button>`;
function editLesson(index) {
  const l = structuredClone(current());
  function update() {
    if (l.key) l.edited = true;
    replaceData(
      { ...state, lessons: lessons.map((x) => (x.id === l.id ? l : x)) },
      l.id,
      true,
    );
  }
  if (index !== undefined) {
    const w = l.words[index] || {};
    panel(
      w.word || "Thêm từ",
      Object.entries(fields)
        .map(
          ([k, label]) =>
            `<label>${label}<textarea rows="${["usage", "compare", "errors"].includes(k) ? 3 : 1}" id="f_${k}">${escapeHTML(w[k] || "")}</textarea></label>`,
        )
        .join("") +
        (w.uses || l.lessonId
          ? `<label>Cách dùng chi tiết (JSON)<textarea id="structured" rows="9">${escapeHTML(JSON.stringify(w.uses || [], null, 2))}</textarea></label>`
          : "") +
        (l.lessonId
          ? `<label>Chi tiết bổ sung (JSON)<textarea id="extras" rows="8">${escapeHTML(JSON.stringify(Object.fromEntries(extraKeys.map((k) => [k, w[k] || []])), null, 2))}</textarea></label>`
          : "") +
        button("apply", "Lưu từ", true) +
        (w.word ? button("remove", "Xóa từ") : ""),
    );
    bind("apply", () => {
      const next = wordData(
        Object.fromEntries(
          Object.keys(fields).map((k) => [k, $("f_" + k).value]),
        ),
      );
      check(
        !lessons.some((x) =>
          x.words.some(
            (a, i) =>
              (x.id !== l.id || i !== index) &&
              identity(a.word) === identity(next.word),
          ),
        ),
        "Từ đã tồn tại",
      );
      if (l.lessonId) {
        const extras = JSON.parse($("extras").value);
        check(
          Object.keys(extras).every((k) => extraKeys.includes(k)),
          "Trường chi tiết không hỗ trợ",
        );
        for (const k of extraKeys) {
          checkShape(extras[k], lessonSchema.$defs.word.properties[k], k);
          next[k] = extras[k];
        }
      }
      if (w.uses || (l.lessonId && $("structured").value.trim() !== "[]")) {
        next.uses = validateUses(JSON.parse($("structured").value));
        check(
          next.core &&
            next.pos &&
            tone(next.pinyin) &&
            next.exampleCn &&
            next.exampleVi &&
            tone(next.examplePinyin),
          "Cần đủ từ loại, nghĩa cốt lõi, Pinyin và ví dụ.",
        );
      }
      if (w.word !== next.word)
        for (const q of l.exercises)
          if (q.focus === w.word) q.focus = next.word;
      l.words[index] = {
        ...w,
        ...next,
        id: w.id || (l.lessonId || "local") + "-" + crypto.randomUUID(),
        order: w.order ?? Math.max(...l.words.map((x) => x.order)) + 1,
      };
      update();
    });
    if (w.word)
      bind("remove", () => {
        check(l.words.length > 1, "Hãy xóa cả bài nếu chỉ còn một từ.");
        if (confirm("Xóa " + w.word + "?")) {
          l.words.splice(index, 1);
          for (const d of l.dialogues || [])
            for (const { ryan, lucia } of d.turns)
              for (const role of [ryan, lucia])
                role.related = role.related.filter((id) => id !== w.id);
          l.exercises = l.exercises.filter(
            (q) => q.focus !== w.word && !q.related?.includes(w.id),
          );
          update();
        }
      });
    return;
  }
  panel(
    "Quản lý bài đang chọn",
    `<label>Tên bài<input id="name" value="${escapeHTML(l.title)}"></label>` +
      (l.lessonId ? button("exportLesson", "Xuất bài JSON") : "") +
      button("rename", "Đổi tên") +
      button("delete", "Xóa bài") +
      button("add", "Thêm từ", true) +
      "<p>Chọn từ để chỉnh sửa. Thao tác chỉ thay đổi bản trên thiết bị này.</p>" +
      l.words
        .map((w, i) => button("edit" + i, escapeHTML(emo(w) + " " + w.word)))
        .join("") +
      "<hr>" +
      button("undo", "Khôi phục bản trước lần sửa gần nhất"),
  );
  if (l.lessonId) bind("exportLesson", () => exportLesson(l));
  bind("undo", () => {
    const previous = localStorage.getItem(KEY + "_previous");
    check(previous, "Chưa có bản trước");
    if (confirm("Thay cả thư viện và tiến độ?"))
      replaceData(JSON.parse(previous), null, true);
  });
  bind("rename", () => {
    l.title = clean($("name").value);
    update();
  });
  bind("delete", () => {
    check(lessons.length > 1, "Cần giữ ít nhất một bài");
    if (confirm("Xóa bài " + l.title + "?"))
      replaceData(
        {
          ...state,
          hidden: l.key ? [...state.hidden, l.key] : state.hidden,
          lessons: lessons.filter((x) => x.id !== l.id),
        },
        null,
        true,
      );
  });
  bind("add", () => editLesson(l.words.length));
  l.words.forEach((_, i) => bind("edit" + i, () => editLesson(i)));
}
bind("manage", () => editLesson());
bind("backup", () => {
  const a = document.createElement("a");
  a.download = "boya-" + Date.now() + ".json";
  a.href = URL.createObjectURL(
    new Blob([JSON.stringify(state, null, 2)], { type: "application/json" }),
  );
  a.click();
  setTimeout(() => URL.revokeObjectURL(a.href), 10000);
});
bind(
  "restore",
  async (e) => {
    const f = e.target.files[0];
    if (!f) return;
    e.target.value = "";
    const data = validate(JSON.parse(await f.text()));
    if (
      confirm(
        "Thay thư viện và tiến độ bằng " +
          data.lessons.length +
          " bài từ bản sao?",
      )
    )
      replaceData(data, null, true);
  },
  "onchange",
);
function csv(line) {
  const parts = [];
  let value = "",
    quoted = false;
  for (let i = 0; i < line.length; i++) {
    const c = line[i];
    if (c === '"') {
      if (quoted && line[i + 1] === '"') {
        value += '"';
        i++;
      } else quoted = !quoted;
    } else if (c === "," && !quoted) {
      parts.push(value);
      value = "";
    } else value += c;
  }
  check(!quoted, "Thiếu dấu ngoặc kép");
  return [...parts, value];
}
function parseWords(raw) {
  if (/^[\[{]/.test(raw)) {
    const obj = JSON.parse(raw),
      rows = obj.words || obj;
    check(
      Array.isArray(rows),
      "Cần mảng từ hoặc {words:[…]}. Dùng Khôi phục cho bản sao.",
    );
    return rows.map((w, i) => {
      if (obj.format === "boya-2") check(w.uses, "Thiếu uses ở từ " + (i + 1));
      return wordData(w);
    });
  }
  return raw
    .split(/\r?\n/)
    .filter((l) => l.trim())
    .map((line, i) => {
      const parts = line.includes("|")
        ? line.split("|")
        : line.includes("\t")
          ? line.split("\t")
          : csv(line);
      check(
        parts.length <= Object.keys(fields).length,
        "Quá nhiều cột ở dòng " + (i + 1),
      );
      return wordData(
        Object.fromEntries(Object.keys(fields).map((k, j) => [k, parts[j]])),
      );
    });
}
async function decodeText(file) {
  try {
    return new TextDecoder("utf-8", { fatal: true }).decode(
      await file.arrayBuffer(),
    );
  } catch {
    throw Error("Không đọc được tệp. Hãy lưu lại với mã hóa UTF-8.");
  }
}
async function handleFileUpload(e) {
  const f = e.target.files[0];
  if (!f) return;
  e.target.value = "";
  try {
    check(f.size <= 128 * 1024 * 1024, "Tệp tối đa 128 MB");
    const pdf = /\.pdf$/i.test(f.name);
    let route = "extract";
    if (pdf) {
      const first = Number($("firstPage").value),
        last = Number($("lastPage").value);
      check(
        Number.isInteger(first) &&
          first > 0 &&
          (!$("lastPage").value ||
            (Number.isInteger(last) && last >= first && last - first < 20)),
        "Kiểm tra phạm vi trang (1–20 trang/lượt)",
      );
      route +=
        "?start=" +
        first +
        (last ? "&end=" + last : "") +
        "&scan=" +
        $("scan").checked;
    }
    $("updateImport").hidden = true;
    $("reviewRows").replaceChildren();
    $("ocrInfo").textContent = "";
    const before = $("rawVocabInput").value;
    $("importHint").textContent = "Đang đọc…";
    const raw = /\.(txt|csv|json)$/i.test(f.name)
      ? await decodeText(f)
      : await request(route, f);
    check(
      before === $("rawVocabInput").value,
      "Nội dung đã thay đổi. Vui lòng chọn lại tệp.",
    );
    $("rawVocabInput").value = raw;
    if (pdf || /\.(png|jpe?g|webp)$/i.test(f.name)) {
      $("ocrInfo").textContent =
        "Bản trích thô · " +
        raw.split("\n").length +
        " dòng. Loại tiêu đề và sửa từng dòng trước khi kiểm tra. " +
        (pdf
          ? "Trang " +
            $("firstPage").value +
            "–" +
            ($("lastPage").value || "cuối")
          : "");
      $("rawVocabInput").focus();
    }
    if (/\.json$/i.test(f.name)) {
      const { meta } = readLesson(raw.trim());
      $("newLessonTitle").value = meta.title || f.name.replace(/\.[^.]+$/, "");
      previewRows();
    } else if (!$("newLessonTitle").value)
      $("newLessonTitle").value = f.name.replace(/\.[^.]+$/, "");
    $("importHint").textContent =
      "Đã đọc. Kiểm tra và chỉnh các cột trước khi lưu.";
  } catch (err) {
    $("importHint").textContent = err.message;
    $("importHint").scrollIntoView({ block: "center" });
  }
}
async function processImportedLesson(update = false) {
  try {
    const raw = $("rawVocabInput").value.trim();
    const { rows, meta, exercises } = readLesson(raw);
    const target =
      meta.lessonId && lessons.find((l) => l.lessonId === meta.lessonId);
    if (update) {
      check(
        target && previewed === raw,
        "Hãy xem trước lại nội dung cập nhật.",
      );
      verifyUpdate(target, rows);
      if (
        !confirm(
          "Thay nội dung “" +
            target.title +
            "” trên thiết bị này? Các từ cùng ID giữ tiến độ. Bản trước được lưu để hoàn tác.",
        )
      )
        return;
      await illustrations.savePack(meta, rows, raw);
      const next = {
        ...target,
        ...lessonInfo(meta),
        title: clean($("newLessonTitle").value) || meta.title,
        level: meta.level || meta.source.pages,
        words: rows,
        exercises,
        edited: true,
      };
      replaceData(
        {
          ...state,
          lessons: lessons.map((l) => (l.id === target.id ? next : l)),
        },
        target.id,
        true,
      );
      closeImportModal();
      $("rawVocabInput").value = $("newLessonTitle").value = "";
      $("reviewRows").replaceChildren();
      return;
    }
    check(
      !target,
      "ID bài đã tồn tại. Hãy xem trước và chọn Cập nhật theo ID nếu muốn thay bài.",
    );
    const seen = new Set(
      lessons.flatMap((l) => l.words.map((w) => identity(w.word))),
    );
    const words = rows.filter((w) => {
      const key = identity(w.word);
      if (seen.has(key)) return false;
      seen.add(key);
      return true;
    });
    check(
      words.length,
      "Không có từ mới. Đã bỏ qua " + rows.length + " từ trùng.",
    );
    const id = Math.max(...lessons.map((l) => l.id)) + 1;
    const title =
      clean($("newLessonTitle").value) || clean(meta.title) || "Bài " + id;
    if (rows.length !== words.length && (meta.format || exercises.length))
      throw Error("Có từ trùng. Dùng xem trước để sửa, chưa lưu bài.");

    await illustrations.savePack(meta, words, raw);
    replaceData(
      {
        ...state,
        lessons: [
          ...lessons,
          {
            id,
            title,
            ...lessonInfo(meta),
            level: clean(meta.level) || "Tự học",
            words,
            exercises,
          },
        ],
      },
      id,
      true,
    );
    closeImportModal();
    $("reviewRows").replaceChildren();
    $("ocrInfo").textContent = "";
    $("rawVocabInput").value = $("newLessonTitle").value = "";
    showToast(
      "Đã thêm " +
        words.length +
        " từ • Bỏ qua " +
        (rows.length - words.length) +
        " từ trùng",
    );
  } catch (err) {
    $("importHint").textContent = err.message;
    $("importHint").scrollIntoView({ block: "center" });
  }
}
try {
  document.documentElement.classList.toggle(
    "dark",
    localStorage.getItem("preview_boya_dark") === "1",
  );
} catch {}
bind("theme", () =>
  localStorage.setItem(
    "preview_boya_dark",
    document.documentElement.classList.toggle("dark") ? "1" : "0",
  ),
);
// Lịch ôn tính theo từng từ, độc lập với thứ tự bài.
const record = (w) =>
  state.records[w.id] || { ok: 0, wrong: 0, due: 0, level: 0 };
function grade(w, correct) {
  const r = record(w),
    level = correct ? Math.min(6, r.level + 1) : 0;
  const due = Date.now() + [10 / 1440, 1, 3, 7, 14, 30, 60][level] * 86400000;
  save({
    ...state,
    records: {
      ...state.records,
      [w.id]: {
        level,
        due,
        ok: r.ok + Number(correct),
        wrong: r.wrong + Number(!correct),
      },
    },
  });
}
const modes = {
  card: "Flashcard",
  listen: "Nghe và viết",
  gap: "Điền từ",
  translate: "Dịch Trung → Việt",
  reverse: "Dịch Việt → Trung",
};
const filters = {
  all: "Tất cả",
  due: "Đến hạn & từ mới",
  weak: "Chưa thuộc",
  errors: "Đã sai (nhiều nhất trước)",
};
const options = (obj) =>
  Object.entries(obj)
    .map(([k, v]) => `<option value="${k}">${v}</option>`)
    .join("");
function study() {
  panel(
    "Ôn tập • " + current().title,
    `<p id="progress"></p><div class="actions"><select aria-label="Dạng bài" id="kind">${options(modes)}</select><select aria-label="Phạm vi" id="scope">${options(filters)}</select></div>
 <label><input type="checkbox" id="noPin" checked> Ẩn Pinyin</label><label><input type="checkbox" id="noVi" checked> Ẩn nghĩa</label>
 <div id="task"></div>`,
  );
  let queue = [];
  function reset() {
    const mode = $("kind").value,
      scope = $("scope").value;
    queue = current().words.filter((w) => {
      const r = record(w);
      if (
        mode === "gap" &&
        (!stripW(w.word) || !w.exampleCn.includes(stripW(w.word)))
      )
        return false;
      return {
        all: true,
        due: r.due <= Date.now(),
        weak: r.level < 2,
        errors: r.wrong > 0,
      }[scope];
    });
    if (scope === "errors")
      queue.sort((a, b) => record(b).wrong - record(a).wrong);
    render();
  }
  function render() {
    const list = current().words.map(record);
    const total = (k) => list.reduce((n, r) => n + r[k], 0);
    $("progress").textContent =
      `Đã học ${list.filter((r) => r.due).length}/${list.length} • Đúng ${total("ok")} • Sai ${total("wrong")} • Cần ôn ${list.filter((r) => r.due <= Date.now()).length}`;
    const w = queue[0],
      mode = $("kind").value;
    if (!w) {
      $("task").innerHTML =
        "<p>Không còn từ phù hợp cho lượt này.</p>" +
        button("again", "Bắt đầu lại");
      bind("again", reset);
      return;
    }
    const quiz = ["gap", "listen"].includes(mode);
    const prompt = {
      card: w.word,
      listen: "",
      gap: w.exampleCn.replaceAll(stripW(w.word), "___"),
      translate: w.exampleCn || w.word,
      reverse: w.exampleVi || w.meaning,
    }[mode];
    $("task").innerHTML = `<article><strong>${escapeHTML(prompt)}</strong>
 <p id="pinHint" hidden>${escapeHTML(mode === "translate" ? w.examplePinyin : w.pinyin)}</p>
 <p id="viHint" hidden>${escapeHTML(w.meaning)}</p>
 ${button("play", "🔊 Nghe từ")}</article>
 ${mode === "card" ? "" : '<textarea id="response" placeholder="Nhập câu trả lời"></textarea>'}
 <div id="result">${button("reveal", quiz ? "Chấm bài" : "Xem đáp án", true)}</div>`;
    function hints() {
      $("pinHint").hidden = $("noPin").checked;
      $("viHint").hidden = $("noVi").checked;
    }
    $("noPin").onchange = $("noVi").onchange = hints;
    hints();
    bind("play", () => speakChinese(stripW(w.word)));
    function next() {
      queue.shift();
      render();
    }
    bind("reveal", () => {
      const ok = quiz && norm($("response").value) === norm(stripW(w.word));
      if (quiz) {
        check($("response").value.trim(), "Hãy nhập đáp án");
        grade(w, ok);
      }
      $("status").textContent = "";
      $("result").innerHTML =
        `<p><b>${quiz ? (ok ? "Chính xác" : "Chưa đúng") : "Đối chiếu và tự đánh giá"}</b></p>
 <p>${[w.word, w.pinyin, w.pos, w.meaning, w.naturalUsage, w.exampleCn, w.examplePinyin, w.exampleVi].filter(Boolean).map(escapeHTML).join("\n")}</p>` +
        (quiz
          ? button("next", "Tiếp theo", true)
          : button("miss", "Chưa thuộc") + button("known", "Đã nhớ", true));
      if (quiz) bind("next", next);
      else {
        bind("miss", () => {
          grade(w, false);
          next();
        });
        bind("known", () => {
          grade(w, true);
          next();
        });
      }
    });
  }
  $("kind").onchange = $("scope").onchange = reset;
  reset();
}
bind("study", study);

// Máy chủ cá nhân. Mã truy cập chỉ tồn tại trong bộ nhớ của trang.
let token = "",
  revision = null;
async function request(route, body) {
  check(
    route === "ai" ? services.ai : services.backend,
    "Dịch vụ chưa cấu hình",
  );
  const send = () =>
    fetch("api/" + route, {
      method: "POST",
      headers: { "X-Studio": "2", Authorization: "Bearer " + token },
      body: body instanceof Blob ? body : JSON.stringify(body),
    });
  let res = await send();
  if (res.status === 401) {
    token = prompt("Mã truy cập máy chủ Studio (không nhập API key)") || "";
    check(token, "Đã hủy");
    res = await send();
  }
  check(
    res.headers.get("Content-Type")?.includes("application/json"),
    "Cần chạy server.py và cấu hình dịch vụ.",
  );
  const data = await res.json();
  check(res.ok, data.error || "Dịch vụ không khả dụng");
  return data.result;
}
bind("cloud", () => {
  panel(
    "Đồng bộ cá nhân",
    "<p>Dùng cùng máy chủ Studio trên hai thiết bị. Tải về trước khi sửa trên máy khác. Đồng bộ cả thư viện và tiến độ, không tự gộp. Nên sao lưu trước.</p>" +
      button("pull", "Tải về") +
      button("push", "Tải lên", true),
  );
  bind("pull", async () => {
    const before = source,
      remote = await request("read", {});
    check(before === source, "Dữ liệu vừa thay đổi");
    if (!remote.data) {
      revision = 0;
      $("status").textContent = "Máy chủ trống";
      return;
    }
    if (confirm("Thay dữ liệu máy này bằng bản trên máy chủ?")) {
      replaceData(remote.data, null, true);
      revision = remote.revision;
      localStorage.setItem(KEY + "_revision", revision);
    }
  });
  bind("push", async () => {
    check(
      !locked && source === localStorage.getItem(KEY),
      "Tải lại trang trước khi đồng bộ.",
    );
    const version =
      revision ?? Number(localStorage.getItem(KEY + "_revision") || 0);
    if (!confirm("Gửi toàn bộ dữ liệu lên máy chủ cá nhân?")) return;
    const result = await request("write", { revision: version, data: state });
    revision = result.revision;
    localStorage.setItem(KEY + "_revision", revision);
    $("status").textContent = "Đã lưu phiên bản " + revision;
  });
});
bind("assistant", () => {
  panel(
    "Trợ lý AI",
    '<p>Gửi nội dung nhập bên dưới tới OpenAI qua máy chủ Studio. Có thể mất phí. Hãy kiểm tra lại kết quả.</p><select id="intent"><option value="correct">Sửa câu</option><option value="explain">Giải thích từ</option><option value="quiz">Tạo bài tập</option></select><textarea rows="4" id="promptText"></textarea>' +
      button("ask", "Gửi AI", true),
  );
  bind("ask", async () => {
    $("status").textContent = "Đang xử lý…";
    const el = $("status");
    el.textContent = await request("ai", {
      action: $("intent").value,
      text: $("promptText").value,
    });
  });
});
bind("aiImport", async () => {
  const raw = $("rawVocabInput").value;
  if (
    !confirm(
      "Gửi văn bản này qua máy chủ tới OpenAI để tạo bài? Có thể mất phí.",
    )
  )
    return;
  const result = await request("ai", { action: "lesson", text: raw });
  const words = parseWords(result.trim());
  check(raw === $("rawVocabInput").value, "Nội dung đã thay đổi");
  $("rawVocabInput").value = JSON.stringify(words, null, 2);
});

function optionHints(text) {
  return text.replace(/(\([^()\u4e00-\u9fff]+\))$/, "<span data-pin>$1</span>");
}
function questionHints(text) {
  return text
    .replace(/^(Từ "[^"]+" )(\([^()]+\))/, "$1<span data-pin>$2</span>")
    .replace(/(\(Nghĩa: .*\))$/, "<span data-vi>$1</span>");
}
function maskExercise(reveal = false) {
  for (const [attr, id] of [
    ["pin", "maskPin"],
    ["vi", "maskVi"],
  ]) {
    $("exerciseContainer")
      .querySelectorAll("[data-" + attr + "]")
      .forEach((el) => (el.hidden = !reveal && $(id).checked));
  }
}
function finishExercise(q, correct, box) {
  maskExercise(true);
  const w = current().words.find((w) => w.word === q.focus);
  if (!w) return;
  if (!box.dataset.scored) {
    try {
      grade(w, correct);
      box.dataset.scored = "true";
    } catch (err) {
      alert(err.message);
    }
  }
  const feedback = document.createElement("p");
  feedback.textContent = [
    w.word,
    w.pinyin,
    w.meaning,
    w.exampleCn,
    w.examplePinyin,
    w.exampleVi,
  ]
    .filter(Boolean)
    .join(" • ");
  box.append(feedback);
  if (q.explanation && q.type !== "translation") {
    const extra = document.createElement("p");
    extra.style.whiteSpace = "pre-line";
    extra.textContent = [
      q.explanation,
      ...(q.parts || q.options).map((o) => [o.cn, o.pinyin, o.vi].join(" · ")),
      q.samplePinyin,
    ]
      .filter(Boolean)
      .join("\n");
    box.append(extra);
  }
}

function tone(s) {
  return /[āáǎàēéěèīíǐìōóǒòūúǔùǖǘǚǜ]/iu.test(s.normalize("NFC"));
}
function triple(obj) {
  const cn = clean(obj?.cn),
    pinyin = clean(obj?.pinyin),
    vi = clean(obj?.vi);
  check(
    /\p{Script=Han}/u.test(cn) && tone(pinyin) && vi,
    "Cần đủ cn, pinyin có dấu, vi cho " + cn,
  );
  return { cn, pinyin, vi };
}
function validateUses(uses) {
  check(Array.isArray(uses) && uses.length, "Thiếu danh sách cách dùng");
  return uses.map((u, i) => {
    const context = clean(u.context),
      phrase = triple(u.phrase);
    check(
      context && Array.isArray(u.examples) && u.examples.length >= 2,
      "Cách dùng " + (i + 1) + " cần hoàn cảnh và hai ví dụ",
    );
    const examples = u.examples.map(triple);
    check(
      new Set(examples.map((x) => identity(x.cn))).size === examples.length,
      "Ví dụ không được trùng",
    );
    return { phrase, context, examples };
  });
}
function validateExercises(list, words) {
  check(Array.isArray(list), "Bài tập phải là mảng");
  if (list.some((q) => q?.related)) return validateTasks(list, words);
  return list.map((q) => {
    const focus = clean(q.focus),
      explanation = clean(q.explanation);
    check(
      ["translation", "context", "collocation", "sentence"].includes(q.type) &&
        explanation &&
        words.some((w) => w.word === focus),
      "Kiểm tra loại bài, từ trọng tâm và giải thích",
    );
    if (q.type === "context" || q.type === "collocation") {
      const question = clean(q.question);
      check(
        question && Array.isArray(q.options) && q.options.length >= 2,
        "Cần câu hỏi và ít nhất hai lựa chọn",
      );
      const options = q.options.map((o) => {
        const entry = triple(o),
          feedback = clean(o.feedback);
        check(
          typeof o.correct === "boolean" && feedback,
          "Cần correct và feedback cho từng đáp án",
        );
        return {
          ...entry,
          text: entry.cn + " (" + entry.pinyin + ")",
          correct: o.correct,
          feedback,
        };
      });
      check(
        options.filter((o) => o.correct).length === 1 &&
          new Set(options.map((o) => identity(o.cn))).size === options.length,
        "Cần đúng một đáp án đúng và các lựa chọn khác nhau",
      );
      return { type: q.type, focus, question, options, explanation };
    }
    const { cn, vi, pinyin } = triple({
      cn: q.sampleCn,
      vi: q.vietnamese,
      pinyin: q.samplePinyin,
    });
    if (q.type === "sentence") {
      check(
        Array.isArray(q.parts) && q.parts.length >= 2,
        "Cần hai cụm trở lên",
      );
      const parts = q.parts.map(triple),
        words = parts.map((p) => p.cn);
      check(
        new Set(words).size === words.length &&
          norm(words.join("")) === norm(cn),
        "Các cụm cần khác nhau và ghép đúng câu mẫu",
      );
      return {
        type: q.type,
        focus,
        question: "Sắp xếp thành câu",
        parts,
        words,
        answer: words.join(""),
        translation: vi,
        vietnamese: vi,
        sampleCn: cn,
        samplePinyin: pinyin,
        explanation,
      };
    }
    return {
      type: "translation",
      focus,
      vietnamese: vi,
      sampleCn: cn,
      samplePinyin: pinyin,
      answers: [...new Set([cn, ...(q.answers ?? []).map((a) => clean(a))])],
      explanation,
      hints: q.hints?.length ? q.hints.map((a) => clean(a)) : [focus],
    };
  });
}
function readLesson(raw) {
  let meta = {};
  if (/^[{\[]/.test(raw)) {
    try {
      const parsed = JSON.parse(raw);
      if (!Array.isArray(parsed)) meta = parsed;
    } catch (err) {
      throw Error(
        "JSON không hợp lệ. Kiểm tra dấu phẩy, ngoặc và dấu nháy kép. " +
          err.message,
      );
    }
  }
  if (meta.format === "boya-3") {
    checkShape(meta);
    for (const w of meta.words)
      if (w.image)
        check(
          w.image === illustrations.pathFor(meta.source.lesson, w.id),
          "Ảnh không đúng bài hoặc ID • " + w.id,
        );
    const seen = new Set(),
      ids = new Set(),
      orders = new Set();
    const rows = meta.words
      .map((w) => {
        check(!seen.has(identity(w.word)), "Trùng từ " + w.word);
        check(
          !ids.has(w.id) && w.id.startsWith(meta.lessonId + "-"),
          "ID từ trùng hoặc sai tiền tố: " + w.id,
        );
        check(!orders.has(w.order), "Trùng thứ tự từ " + w.order);
        seen.add(identity(w.word));
        ids.add(w.id);
        orders.add(w.order);
        return wordData(w);
      })
      .sort((a, b) => a.order - b.order);
    speaking.validate(meta);
    return {
      meta,
      rows,
      exercises: validateTasks(meta.exercises ?? [], rows, meta.lessonId),
    };
  }
  check(
    !meta.lessonId &&
      !meta.source &&
      !meta.words?.some?.((w) => w.id || w.order || w.collocations),
    "Thiếu format boya-3 hoặc sai phiên bản",
  );
  const rows = parseWords(raw);
  check(rows.length, "Bài chưa có từ");
  check(!meta.format || meta.format === "boya-2", "Phiên bản JSON chưa hỗ trợ");
  if (meta.format === "boya-2") {
    const names = new Set();
    for (const w of rows) {
      check(!names.has(identity(w.word)), "Trùng từ trong bài: " + w.word);
      names.add(identity(w.word));
    }
    check(
      rows.every((w) => w.exampleCn && w.exampleVi && tone(w.examplePinyin)),
      "Ví dụ cần đủ chữ Hán, Pinyin có dấu và dịch",
    );
  }
  return {
    meta,
    rows,
    exercises: validateExercises(meta.exercises ?? [], rows),
  };
}

bind("published", () => {
  panel(
    "Thư viện GitHub",
    "<p>Bài được phát hành cùng website. Tiến độ và bài tự nhập chỉ lưu trên trình duyệt này.</p>" +
      Array.from(catalog, ([key, lesson]) => {
        const local = lessons.find((l) => l.key === key);
        return (
          "<p>" +
          escapeHTML(lesson.title) +
          " · " +
          lesson.words.length +
          " từ</p>" +
          button("go-" + key, local ? "Mở bài" : "Hiện lại bài", true) +
          (local?.edited ? button("reset-" + key, "Dùng bản GitHub") : "") +
          (local?.privateCopy
            ? button("private-" + key, "Mở lại bản riêng")
            : "")
        );
      }).join(""),
  );
  for (const [key, lesson] of catalog) {
    const local = lessons.find((l) => l.key === key);
    if (local?.privateCopy)
      bind("private-" + key, () => {
        if (
          !confirm(
            "Chuyển sang bản riêng đã lưu? Bạn có thể trở lại bản GitHub từ thư viện.",
          )
        )
          return;
        const copy = {
          ...local.privateCopy,
          id: local.id,
          key,
          edited: true,
          revision: lesson.revision,
          privateCopy: undefined,
        };
        replaceData(
          {
            ...state,
            lessons: lessons.map((l) => (l.id === local.id ? copy : l)),
          },
          local.id,
          true,
        );
      });
    function restore() {
      const id = local?.id ?? Math.max(...lessons.map((l) => l.id)) + 1;
      const fresh = {
        ...lesson,
        id,
        edited: false,
        privateCopy: local?.edited
          ? { ...local, privateCopy: undefined }
          : undefined,
      };
      replaceData(
        {
          ...state,
          hidden: state.hidden.filter((k) => k !== key),
          lessons: local
            ? lessons.map((l) => (l.id === id ? fresh : l))
            : [...lessons, fresh],
        },
        id,
        true,
      );
    }
    bind("go-" + key, () => {
      if (!local) return restore();
      $("panel").close();
      searchQuery = $("globalSearchInput").value = "";
      switchMode("vocab");
      selectLesson(local.id);
    });
    if (local?.edited)
      bind("reset-" + key, () => {
        if (
          confirm(
            "Thay chỉnh sửa của bài này bằng bản GitHub? Tiến độ được giữ. Nên sao lưu trước.",
          )
        )
          restore();
      });
  }
});
bind("pages2", () => {
  $("firstPage").value = 27;
  $("lastPage").value = 29;
  $("scan").checked = true;
  $("importHint").textContent = "Bây giờ hãy chọn PDF đầy đủ.";
});
let previewed = "";
bind("updateImport", () => processImportedLesson(true));
function previewRows() {
  $("updateImport").hidden = true;
  previewed = "";
  const box = $("reviewRows");
  box.replaceChildren();
  try {
    const raw = $("rawVocabInput").value.trim();
    const { rows, meta, exercises } = readLesson(raw);
    const target =
      meta.lessonId && lessons.find((l) => l.lessonId === meta.lessonId);
    if (target) {
      verifyUpdate(target, rows);
      const old = new Map(target.words.map((w) => [w.id, w]));
      const retained = rows.filter((w) => old.has(w.id)).length;
      const changes = rows
        .filter((w) => old.has(w.id) && old.get(w.id).word !== w.word)
        .map((w) => old.get(w.id).word + " → " + w.word);
      const msg = document.createElement("p");
      msg.textContent =
        "Cập nhật " +
        target.title +
        " · Giữ " +
        retained +
        " ID · Thêm " +
        (rows.length - retained) +
        " · Bỏ " +
        (old.size - retained) +
        " · " +
        changes.join(", ");
      box.append(msg);
      previewed = raw;
      $("updateImport").hidden = false;
    }
    const seen = new Set(
      lessons
        .filter((l) => l !== target)
        .flatMap((l) => l.words.map((w) => identity(w.word))),
    );
    const header = document.createElement("b");
    header.textContent =
      rows.length +
      " mục · " +
      (exercises.length
        ? exercises.length + " bài tập soạn sẵn"
        : "Tự tạo bài tập");
    box.append(header);
    for (const [i, w] of rows.entries()) {
      const p = document.createElement("p");
      p.textContent = [
        i + 1,
        w.word,
        w.pinyin,
        w.meaning,
        seen.has(identity(w.word)) ? "TRÙNG" : "",
      ].join(" ");
      seen.add(identity(w.word));
      box.append(p);
      if (w.uses) {
        const detail = document.createElement("details");
        detail.innerHTML =
          "<summary>" +
          w.uses.length +
          " cách dùng · Xem chi tiết</summary>" +
          w.uses
            .map(
              (u) =>
                "<p>" +
                [showTriple(u.phrase), u.context, ...u.examples.map(showTriple)]
                  .map(escapeHTML)
                  .join("<br>") +
                "</p>",
            )
            .join("") +
          deepNotes(w);
        box.append(detail);
      }
    }
    if (meta.lessonId && exercises.length) {
      const detail = document.createElement("details");
      detail.innerHTML =
        "<summary>Xem bài tập và đáp án</summary>" +
        exercises
          .map(
            (q) =>
              "<p>" +
              [q.id, q.question, showTriple(q.answer), q.explanation]
                .map(escapeHTML)
                .join("<br>") +
              "</p>",
          )
          .join("");
      box.append(detail);
    }
  } catch (e) {
    box.textContent = e.message;
  }
  box.scrollIntoView({ block: "nearest" });
}
bind("previewRows", previewRows);
$("rawVocabInput").oninput = () => {
  $("reviewRows").replaceChildren();
  $("updateImport").hidden = true;
};
bind("drills", openDrills);
