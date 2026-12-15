"use strict";
const extraKeys = [
  "collocations",
  "grammar",
  "comparisons",
  "mistakes",
  "notes",
];
const drillNames = {
  meaning: "Chọn nghĩa",
  hanzi: "Chọn chữ Hán",
  pinyin: "Nhập Pinyin",
  gap: "Điền từ",
  collocation: "Kết hợp từ",
  sentence: "Sắp xếp câu",
  confusion: "Phân biệt từ",
  zh_vi: "Trung → Việt",
  translation: "Việt → Trung",
  dictation: "Nghe viết",
  context: "Tình huống thực tế",
};
function lessonInfo(l) {
  if (!l.lessonId) return {};
  for (const key of ["lessonId", "name", "source"])
    if (l[key] !== undefined)
      checkShape(l[key], lessonSchema.properties[key], key);
  return { lessonId: l.lessonId, source: l.source, name: l.name };
}
const showTriple = (t) => [t.cn, t.pinyin, t.vi].join(" · ");
function deepNotes(w) {
  const groups = [
    ["Cụm từ", w.collocations?.map(showTriple)],
    [
      "Ngữ pháp",
      w.grammar?.map((g) => showTriple(g.pattern) + "\n" + g.explanation),
    ],
    [
      "Phân biệt",
      w.comparisons?.map((c) => showTriple(c.term) + "\n" + c.difference),
    ],
    [
      "Lỗi thường gặp",
      w.mistakes?.map(
        (m) =>
          "✗ " +
          showTriple(m.wrong) +
          "\n✓ " +
          showTriple(m.correction) +
          "\n" +
          m.explanation,
      ),
    ],
    ["Lưu ý", w.notes],
  ];
  return groups
    .filter(([, items]) => items?.length)
    .map(
      ([label, items]) =>
        "<p><b>" + label + "</b>\n" + escapeHTML(items.join("\n")) + "</p>",
    )
    .join("");
}
function verifyUpdate(target, words) {
  const incoming = new Map(words.map((w) => [identity(w.word), w.id]));
  for (const w of target.words) {
    const id = incoming.get(identity(w.word));
    check(!id || w.id === id, "Cần giữ ID " + w.id + " của " + w.word);
  }
  for (const l of lessons)
    if (l.id !== target.id)
      for (const w of l.words) {
        check(
          !incoming.has(identity(w.word)) && !words.some((x) => x.id === w.id),
          "Trùng từ hoặc ID với " + l.title + ": " + w.word,
        );
      }
}
function exportLesson(l) {
  check(
    l.words.every((w) => w.uses?.length),
    "Cần bổ sung cách dùng và hai ví dụ cho từng từ trước khi xuất bài chuẩn. Sao lưu vẫn giữ toàn bộ dữ liệu.",
  );
  const doc = {
    format: "boya-3",
    ...lessonInfo(l),
    title: l.title,
    level: l.level || undefined,
    words: l.words.map((w) => {
      const item = {};
      for (const k of Object.keys(lessonSchema.$defs.word.properties))
        if (w[k]) item[k] = w[k];
      if (w.exampleCn)
        item.example = {
          cn: w.exampleCn,
          pinyin: w.examplePinyin,
          vi: w.exampleVi,
        };
      return item;
    }),
    exercises: l.exercises,
  };
  const raw = JSON.stringify(doc, null, 2);
  readLesson(raw);
  const link = document.createElement("a");
  link.download = l.lessonId + ".json";
  link.href = URL.createObjectURL(
    new Blob([raw], { type: "application/json" }),
  );
  link.click();
  setTimeout(() => URL.revokeObjectURL(link.href), 10000);
}
function validateTasks(list, words, prefix) {
  const ids = new Set();
  for (const [i, q] of list.entries()) {
    checkShape(
      q,
      lessonSchema.properties.exercises.items,
      "exercises[" + i + "]",
    );
    check(
      !ids.has(q.id) && (!prefix || q.id.startsWith(prefix + "-")),
      "ID bài tập trùng hoặc sai: " + q.id,
    );
    ids.add(q.id);
    if (q.speaking)
      check(
        q.type === "translation",
        q.id + ": tình huống luyện nói cần câu translation",
      );
    check(
      new Set(q.related).size === q.related.length &&
        q.related.every((id) => words.some((w) => w.id === id)),
      q.id + ": từ liên quan không tồn tại hoặc trùng",
    );
    if (q.options) {
      const labels = q.options.map((o) =>
        identity(q.type === "meaning" ? o.vi : o.cn),
      );
      check(
        new Set(labels).size === labels.length &&
          q.options.filter((o) => showTriple(o) === showTriple(q.answer))
            .length === 1,
        q.id +
          ": đáp án phải khớp đúng một lựa chọn và các lựa chọn phải khác nhau",
      );
    }
    if (q.parts)
      check(
        new Set(q.parts.map((x) => x.cn)).size === q.parts.length &&
          norm(q.parts.map((x) => x.cn).join("")) === norm(q.answer.cn),
        q.id + ": các cụm không khớp đáp án hoặc bị lặp",
      );
    if (q.type === "gap")
      check(
        q.prompt.cn.includes("___"),
        q.id + ": đánh dấu chỗ trống bằng ___",
      );
  }
  return list;
}
// Adapter for the four original practice tabs. Stored JSON stays unchanged.
function classicExercise(l, q) {
  if (!q.related) return q;
  const focus = l.words.find((w) => w.id === q.related[0]).word;
  const result = { ...q, focus };
  if (q.options)
    return {
      ...result,
      question: q.question + (q.prompt ? "\n" + q.prompt.cn : ""),
      options: q.options.map((o) => ({
        ...o,
        text: o.cn + " (" + o.pinyin + ")",
        correct: showTriple(o) === showTriple(q.answer),
      })),
    };
  if (q.parts)
    return {
      ...result,
      words: q.parts.map((p) => p.cn),
      answer: q.parts.map((p) => p.cn).join(""),
      translation: q.answer.vi,
      samplePinyin: q.answer.pinyin,
    };
  return {
    ...result,
    vietnamese: q.answer.vi,
    sampleCn: q.answer.cn,
    samplePinyin: q.answer.pinyin,
    answers: [q.answer, ...(q.alternatives || [])].map((a) => a.cn),
  };
}
const asTerm = (w) => ({ cn: w.word, pinyin: w.pinyin, vi: w.meaning });
function translationTerms(q, words = current().words) {
  const han = (s) => (s || "").replace(/[^\p{Script=Han}]/gu, "");
  const target = han(q.sampleCn || q.answer?.cn);
  const answers = [
    target,
    ...(q.answers || []).map(han),
    ...(q.alternatives || []).map((a) => han(a.cn)),
  ].filter(Boolean);
  const full = (t) => t?.cn && t.pinyin && t.vi;
  // Allow separable verbs and discontinuous patterns in authored hints.
  function fits(t) {
    if (!full(t)) return false;
    const key = han(t.cn);
    if (!key || answers.some((a) => key.includes(a))) return false;
    let pos = 0;
    for (const ch of key) {
      pos = target.indexOf(ch, pos);
      if (pos < 0) return false;
      pos++;
    }
    return true;
  }
  const focus = (q.related || [])
    .map((id) => words.find((w) => w.id === id))
    .filter(Boolean);
  if (!focus.length && q.focus)
    focus.push(...words.filter((w) => w.word === q.focus));
  const terms = (w) => [
    asTerm(w),
    ...(w.collocations || []),
    ...(w.uses || []).map((u) => u.phrase),
  ];
  const explicit = (q.hints || [])
    .map((h) =>
      typeof h === "string"
        ? words
            .flatMap(terms)
            .find((t) => full(t) && (t.cn === h || t.pinyin === h))
        : h,
    )
    .filter(fits);
  if (explicit.length) return explicit;
  const result = [];
  for (const w of focus) {
    const key = han(w.word);
    if (!key) continue;
    if (key === target) {
      // A word-only question needs context without printing the solution.
      const phrase = [...terms(w), w.example].find(
        (t) => full(t) && t.cn.includes(key) && han(t.cn) !== key,
      );
      if (phrase)
        result.push({ ...phrase, cn: phrase.cn.replaceAll(key, "___") });
      else if (key.length > 1 && full(asTerm(w)))
        result.push({ ...asTerm(w), cn: key.slice(0, -1) + "___" });
    } else {
      const term = terms(w).find(fits);
      if (term) result.push(term);
    }
  }
  if (!result.length) {
    const match = words
      .map(asTerm)
      .filter((t) => fits(t) && target.includes(han(t.cn)))
      .sort((a, b) => b.cn.length - a.cn.length)[0];
    if (match) result.push(match);
  }
  return result;
}

const hintLabels = {
  pinyin: "Ẩn phiên âm Pinyin",
  vi: "Ẩn nghĩa tiếng Việt",
  all: "Ẩn toàn bộ từ gợi ý",
};
let hiddenHints;
function translationHelp(q, terms = translationTerms(q)) {
  if (!hiddenHints) {
    try {
      hiddenHints = JSON.parse(localStorage.getItem(KEY + "_translationHints"));
    } catch {}
    if (
      !hiddenHints ||
      typeof hiddenHints !== "object" ||
      Array.isArray(hiddenHints)
    )
      hiddenHints = {};
  }
  const controls = Object.entries(hintLabels)
    .map(
      ([k, label]) =>
        `<label><input type="checkbox" data-mask="${k}" ${hiddenHints[k] ? "checked" : ""}> ${label}</label>`,
    )
    .join("");
  const hints = terms
    .map(
      (t) =>
        `<span class="hintTerm"><strong class="cn">${escapeHTML(t.cn)}</strong>${["pinyin", "vi"].map((k) => `<span data-part="${k}" ${hiddenHints[k] ? "hidden" : ""}>${escapeHTML(t[k])}</span>`).join("")}</span>`,
    )
    .join("");
  return `<section class="translationHelp"><div class="hintControls">${controls}</div>
 <div data-part="all" ${hiddenHints.all ? "hidden" : ""}><b>Từ/cấu trúc gợi ý</b><div class="hintTerms">${hints || "Chưa có gợi ý phù hợp."}</div></div></section>`;
}
document.addEventListener("change", ({ target }) => {
  if (!target.matches(".translationHelp input[data-mask]")) return;
  hiddenHints[target.dataset.mask] = target.checked;
  try {
    localStorage.setItem(
      KEY + "_translationHints",
      JSON.stringify(hiddenHints),
    );
  } catch {}
  for (const section of document.querySelectorAll(".translationHelp")) {
    section
      .querySelectorAll("[data-mask]")
      .forEach((el) => (el.checked = !!hiddenHints[el.dataset.mask]));
    section
      .querySelectorAll("[data-part]")
      .forEach((el) => (el.hidden = !!hiddenHints[el.dataset.part]));
  }
});

function generateDrills(l, type) {
  const distractors = lessons
    .slice(0, lessons.indexOf(l) + 1)
    .flatMap((x) => x.words);
  const out = [];
  for (const w of l.words) {
    const term = asTerm(w),
      use = w.uses?.[0];
    const example =
      w.exampleCn && w.examplePinyin && w.exampleVi
        ? { cn: w.exampleCn, pinyin: w.examplePinyin, vi: w.exampleVi }
        : use?.examples[0];
    const q = {
      id: "auto-" + type + "-" + w.id,
      type,
      related: [w.id],
      answer: term,
      question: drillNames[type],
      explanation: w.core || w.naturalUsage || w.meaning,
    };
    if (
      ["meaning", "hanzi", "context", "collocation", "confusion"].includes(type)
    ) {
      let wrong = sh(
        distractors.filter((v) => v.word !== w.word && v.meaning !== w.meaning),
      ).map(asTerm);
      if (type === "meaning") q.question = "Từ này có nghĩa là gì?";
      if (type === "context") {
        if (!use) continue;
        q.question = "Chọn từ phù hợp. " + use.context;
        q.explanation = showTriple(use.examples[0]);
      }
      if (type === "collocation") {
        if (!use) continue;
        q.question = "Chọn cụm diễn đạt “" + use.phrase.vi + "”.";
        q.answer = use.phrase;
        wrong = sh(distractors.filter((v) => v !== w && v.uses?.length)).map(
          (v) => v.uses[0].phrase,
        );
        q.explanation = use.context;
      }
      if (type === "confusion") {
        const comparison = w.comparisons?.[0];
        if (!comparison) continue;
        q.question = "Chọn từ diễn đạt “" + term.vi + "”.";
        wrong = [comparison.term];
        q.explanation = comparison.difference;
      }
      const choices = [q.answer];
      for (const t of wrong) {
        if (choices.every((c) => c.cn !== t.cn && c.vi !== t.vi))
          choices.push(t);
        if (choices.length === 4) break;
      }
      if (choices.length < 2) continue;
      q.options = sh(choices);
    } else if (type === "gap") {
      const key = stripW(w.word);
      if (!key || !example?.cn.includes(key)) continue;
      q.prompt = { ...example, cn: example.cn.replaceAll(key, "___") };
      q.answer = { ...term, cn: key };
      q.explanation = showTriple(example);
    } else if (type === "sentence") {
      const parts = chunk(w);
      if (!example || !parts) continue;
      q.answer = example;
      q.bank = parts;
    } else if (["translation", "zh_vi", "dictation"].includes(type))
      q.answer = example || term;
    out.push(q);
  }
  return out;
}
function drillPool(type, source) {
  const l = current();
  const authored = l.exercises.filter((q) => q.related && q.type === type);
  return source === "authored"
    ? authored
    : source === "auto"
      ? generateDrills(l, type)
      : authored.concat(generateDrills(l, type));
}
function matchText(text, type) {
  const value = text.normalize("NFC").toLowerCase().trim();
  return type === "zh_vi"
    ? value.replace(/[.!?]+$/, "").replace(/\s+/g, " ")
    : norm(value);
}
function markChoice(el, correct, chosen) {
  if (correct || chosen) el.dataset.verdict = correct ? "right" : "wrong";
}
function reviewHeading(ok) {
  return (
    '<strong class="verdict ' +
    (ok ? "success" : "failure") +
    '">' +
    (ok ? "Chính xác!" : "Bạn trả lời chưa chính xác theo đáp án mẫu.") +
    "</strong>"
  );
}
function reviewLine(label, value) {
  return value
    ? '<div class="reviewLine">' +
        (label ? "<b>" + escapeHTML(label) + " · </b>" : "") +
        escapeHTML(value) +
        "</div>"
    : "";
}
function reviewExample(ex) {
  if (!ex) return "";
  return (
    '<div class="reviewExample"><b>' +
    escapeHTML(ex.cn) +
    "</b><span>" +
    escapeHTML(ex.pinyin) +
    "</span>" +
    escapeHTML(ex.vi) +
    "</div>"
  );
}
function openDrills() {
  panel(
    "Luyện tập theo dạng",
    '<div class="actions"><select id="drillType" aria-label="Dạng bài">' +
      options(drillNames) +
      '</select><select id="drillSource" aria-label="Nguồn"><option value="both">Tất cả</option><option value="authored">Soạn sẵn</option><option value="auto">Tự tạo</option></select></div><div id="drillTask"></div>',
  );
  let queue = [],
    index = 0;
  function reset() {
    queue = drillPool($("drillType").value, $("drillSource").value);
    index = 0;
    render();
  }
  function render() {
    const box = $("drillTask"),
      q = queue[index];
    $("status").textContent = "";
    if (!q) {
      box.textContent = queue.length
        ? "Đã hoàn thành lượt này."
        : "Bài này chưa có đủ dữ liệu cho dạng đã chọn.";
      return;
    }
    const t = q.type,
      a = q.answer,
      field = t === "zh_vi" ? "vi" : t === "pinyin" ? "pinyin" : "cn";
    const cue =
      q.prompt?.cn ??
      ({
        meaning: a.cn,
        hanzi: a.vi,
        pinyin: a.cn,
        translation: a.vi,
        zh_vi: a.cn,
        sentence: a.vi,
      }[t] ||
        "");
    box.innerHTML = `<div class="drillMeta"><span>Câu ${index + 1}/${queue.length}</span><span>${escapeHTML(drillNames[t])} · ${q.id.startsWith("auto-") ? "Tự tạo" : "Soạn sẵn"}</span></div>
    <progress aria-label="Tiến trình" value="${index + 1}" max="${queue.length}"></progress>
    <article>${escapeHTML(cue)}</article><div class="drillQuestion">${escapeHTML(q.question)}</div>
    <div id="drillInput"></div><div id="drillResult" aria-live="polite"></div>`;
    if (t === "translation") {
      box
        .querySelector(".drillQuestion")
        .insertAdjacentHTML("afterend", translationHelp(q));
    } else if (q.hints?.length) {
      const hints = document.createElement("details");
      hints.innerHTML =
        "<summary>Gợi ý</summary>" +
        q.hints.map((t) => "<p>" + escapeHTML(showTriple(t)) + "</p>").join("");
      box.querySelector("article").after(hints);
    }
    const input = $("drillInput");
    let scored = false;
    function submit(text, option) {
      if (scored) return;
      check(text.trim(), "Hãy trả lời trước khi chấm.");
      const ok = [a, ...(q.alternatives || [])].some((ans) =>
        option
          ? showTriple(ans) === showTriple(option)
          : matchText(ans[field], t) === matchText(text, t),
      );
      const w = current().words.find((w) => w.id === q.related[0]);
      grade(w, ok);
      scored = true;
      $("status").textContent = "";
      for (const el of input.querySelectorAll("button,textarea"))
        el.disabled = true;
      const valid = [a, ...(q.alternatives || [])];
      q.options?.forEach((o, i) =>
        markChoice(
          $("choice" + i),
          valid.some((v) => showTriple(v) === showTriple(o)),
          o === option,
        ),
      );
      const phrase = w.uses?.[0]?.phrase;
      const example =
        phrase && phrase.cn !== a.cn ? phrase : w.uses?.[0]?.examples[0];
      const detail = [
        ...(t === "translation" ? [] : q.hints || []),
        ...(q.parts || q.options || []),
      ];
      const result = $("drillResult");
      result.innerHTML =
        reviewHeading(ok) +
        reviewLine("Bạn trả lời", option ? showTriple(option) : text) +
        reviewLine(
          ["translation", "zh_vi"].includes(t) ? "Đáp án mẫu" : "Đáp án đúng",
          a.cn + " (" + a.pinyin + ") — " + a.vi,
        ) +
        reviewLine("Đáp án khác", valid.slice(1).map(showTriple).join(" / ")) +
        reviewLine("", option?.feedback) +
        reviewLine("", q.explanation) +
        reviewLine("", q.prompt && showTriple(q.prompt)) +
        reviewExample(example?.cn !== a.cn ? example : null) +
        (detail.length
          ? "<details><summary>Đối chiếu các cụm và lựa chọn</summary>" +
            detail.map((o) => reviewLine("", showTriple(o))).join("") +
            "</details>"
          : "") +
        button("advance", "Câu tiếp theo", true);
      bind("advance", () => {
        index++;
        render();
        $("panel").scrollTop = 0;
      });
    }
    if (q.options) {
      input.innerHTML = q.options
        .map((o, i) =>
          button(
            "choice" + i,
            String.fromCharCode(65 + i) +
              ". " +
              escapeHTML(t === "meaning" ? o.vi : o.cn),
          ),
        )
        .join("");
      q.options.forEach((o, i) => bind("choice" + i, () => submit(o.cn, o)));
    } else if (t === "sentence") {
      const bank = sh(q.bank || q.parts.map((p) => p.cn)),
        selected = [];
      input.innerHTML =
        "<p id='draftAnswer'></p>" +
        bank.map((v, i) => button("part" + i, escapeHTML(v))).join("") +
        button("clearParts", "Làm lại") +
        button("markDrill", "Chấm bài", true);
      bank.forEach((v, i) =>
        bind("part" + i, () => {
          selected.push(v);
          $("part" + i).disabled = true;
          $("draftAnswer").textContent = selected.join("");
        }),
      );
      bind("clearParts", render);
      bind("markDrill", () => submit(selected.join("")));
    } else {
      input.innerHTML =
        (t === "dictation" ? button("listenDrill", "🔊 Nghe câu") : "") +
        '<textarea id="written" aria-label="Câu trả lời"></textarea>' +
        button("markDrill", "Chấm bài", true);
      if (t === "dictation") bind("listenDrill", () => speakChinese(a.cn));
      bind("markDrill", () => submit($("written").value));
    }
  }
  $("drillType").onchange = $("drillSource").onchange = reset;
  reset();
}
