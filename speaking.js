"use strict";
const speaking = (() => {
  const levels = [
    "Hỗn hợp",
    "Nói cụm từ",
    "Nói câu hoàn chỉnh",
    "Phản xạ theo tình huống",
  ];
  const esc = (text) => escapeHTML(String(text));
  function questions(l) {
    const out = [],
      seen = new Set();
    function add(
      level,
      w,
      answer,
      explanation,
      task = {},
      prompt = answer?.vi,
    ) {
      if (
        !answer?.cn ||
        !answer.pinyin ||
        !answer.vi ||
        !prompt ||
        /[一-鿿]/.test(prompt) ||
        /[…_]|\.{2}|某人|某事/.test(answer.cn)
      )
        return;
      const id = level + ":" + voiceNorm(answer.cn);
      const alternatives = [
        ...(task.alternatives || []),
        ...(task.speaking?.alternatives || []),
      ];
      if (seen.has(id)) return;
      const item = {
        level,
        id,
        answer,
        alternatives,
        explanation,
        prompt,
        w,
        hints: task.hints,
        // A parenthesized optional syllable can be absent in the spoken form.
        optional:
          w.word.includes("（") && !answer.cn.includes(voiceNorm(w.word)),
        related: task.related || [w.id],
        focus: w.word,
      };
      seen.add(id);
      out.push(item);
    }
    for (const q of l.exercises || []) {
      if (q.type !== "translation" || !q.answer?.cn) continue;
      const w = l.words.find((w) => w.id === q.related?.[0]);
      if (!w) continue;
      add(2, w, q.answer, q.explanation, q);
      if (q.speaking) add(3, w, q.answer, q.explanation, q, q.speaking.prompt);
    }
    for (const w of l.words) {
      const uses = w.uses || [],
        context = w.naturalUsage || w.core || w.meaning;
      const phrases = [
        ...uses.map((u) => u.phrase),
        ...(w.collocations || []),
        ...(w.grammar || []).map((g) => g.pattern),
      ];
      const phrase = phrases.find(
        (p) =>
          p?.cn &&
          voiceNorm(p.cn) !== voiceNorm(w.word) &&
          Array.from(w.word.replace(/（.*?）/g, ""))
            .filter((c) => /\p{Script=Han}/u.test(c))
            .every((c) => p.cn.includes(c)) &&
          !/[…_。！？＋+]|\.{2}|某人|某事/.test(p.cn),
      );
      add(
        1,
        w,
        phrase || asTerm(w),
        uses.find((u) => u.phrase === phrase)?.context || context,
      );
      for (const u of uses)
        for (const a of u.examples || []) add(2, w, a, u.context);
      add(
        2,
        w,
        { cn: w.exampleCn, pinyin: w.examplePinyin, vi: w.exampleVi },
        context,
      );
    }
    // Older lessons can supply a situation through the usage context.
    if (!out.some((q) => q.level === 3)) {
      for (const w of l.words)
        for (const u of w.uses || []) {
          const a = u.examples?.[0];
          if (a && u.context)
            add(
              3,
              w,
              a,
              u.context,
              {},
              u.context + " Hãy diễn đạt ý sau theo cách của bạn. " + a.vi,
            );
        }
    }
    return out;
  }
  function evaluate(q, raw) {
    const input = voiceNorm(raw);
    if (!input) return null;
    const options = [q.answer, ...q.alternatives]
      .map((t) => ({ t, score: textMatch(t.cn, raw) }))
      .sort((a, b) => b.score - a.score);
    const { t, score } = options[0],
      expected = voiceNorm(t.cn);
    let i = 0,
      end = 0;
    while (i < input.length && i < expected.length && input[i] === expected[i])
      i++;
    while (
      end < Math.min(input.length, expected.length) - i &&
      input.at(-1 - end) === expected.at(-1 - end)
    )
      end++;
    const missing = expected.slice(i, expected.length - end),
      heard = input.slice(i, input.length - end);
    return {
      score,
      missing,
      heard,
      closest: t.cn,
      status:
        input === expected
          ? "ok"
          : expected.includes(input)
            ? "partial"
            : "review",
      focus: input.includes(voiceNorm(q.w.word)),
    };
  }
  let bank,
    round,
    key,
    session,
    url,
    owner,
    take = 0;
  function saveRound() {
    try {
      localStorage.setItem(key, JSON.stringify(round));
    } catch {
      showToast("Không thể lưu lượt luyện nói trên thiết bị này.");
    }
  }
  function open(l) {
    owner = l.id;
    key = KEY + "_speaking_" + (l.lessonId || l.key || l.id);
    bank = questions(l);
    try {
      round = JSON.parse(localStorage.getItem(key));
    } catch {
      round = null;
    }
    if (
      !Array.isArray(round?.ids) ||
      !Array.isArray(round.results) ||
      !round.ids.every((id) => bank.some((q) => q.id === id)) ||
      round.results.length > round.ids.length
    )
      round = null;
    if (!round) start(0, 10);
    else render();
  }
  function start(level, count, repeat) {
    const groups = [1, 2, 3]
      .filter((n) => !level || level === n)
      .map((n) => sh(bank.filter((q) => q.level === n)));
    const ids = [];
    while (groups.some((g) => g.length))
      for (const g of groups) if (g.length) ids.push(g.pop().id);
    round = {
      level,
      count,
      ids: repeat || ids.slice(0, count || ids.length),
      results: [],
      pending: null,
    };
    saveRound();
    render();
  }
  const get = (id) => bank.find((q) => q.id === id);
  function summary(box) {
    const rows = round.results;
    const retry = round.ids.filter(
      (_, i) => rows[i]?.status !== "ok" || rows[i]?.mode !== "voice",
    );
    const words = [
      ...new Set(retry.map((id) => showTriple(asTerm(get(id).w)))),
    ];
    box.innerHTML =
      `<h3>Hoàn thành · ${rows.length} câu</h3>` +
      ["voice", "text"]
        .map((mode) => {
          const entries = rows.filter((r) => r?.mode === mode),
            count = (s) => entries.filter((r) => r.status === s).length;
          if (!entries.length) return "";
          return `<p><b>${mode === "voice" ? "Luyện nói" : "Luyện dịch bằng văn bản"} · ${entries.length} câu</b><br>Đúng theo mẫu ${count("ok")} · Chưa khớp ${count("partial")} · Cần đối chiếu ${count("review")}<br>Được chấp nhận ${Math.round((100 * count("ok")) / entries.length)}%</p>`;
        })
        .join("") +
      `<p>Bỏ qua ${rows.filter((r) => !r).length} câu</p>` +
      (retry.length
        ? `<b>Cần luyện nói lại</b><ul>${words.map((w) => `<li>${esc(w)}</li>`).join("")}</ul><button id="oralRetry">Luyện lại ${retry.length} câu</button>`
        : "");
    if (retry.length)
      $("oralRetry").onclick = () => start(round.level, round.count, retry);
  }
  function render() {
    cleanup();
    const n = round.results.length,
      total = round.ids.length;
    $("exerciseContainer").innerHTML = `<section class="oral">
 <div class="oralSettings"><label>Cấp độ<select id="oralLevel">${levels.map((s, i) => `<option value="${i}" ${i === round.level ? "selected" : ""}>${i ? i + " · " : ""}${s}</option>`).join("")}</select></label>
 <label>Số câu<select id="oralCount">${[5, 10, 20, 0].map((c) => `<option value="${c}" ${c === round.count ? "selected" : ""}>${c || "Tất cả"}</option>`).join("")}</select></label>
 <button id="oralStart">Lượt mới</button></div><div id="oralBody"></div></section>`;
    $("oralStart").onclick = () =>
      start(+$("oralLevel").value, +$("oralCount").value);
    const box = $("oralBody");
    if (!total) {
      box.textContent = "Bài này chưa có đủ dữ liệu cho cấp độ đã chọn.";
      return;
    }
    if (n === total) {
      summary(box);
      return;
    }
    const q = get(round.ids[n]);
    let hints =
      q.optional &&
      q.answer.cn.includes(q.w.word.split("（")[0]) &&
      !q.hints?.length
        ? [asTerm(q.w)]
        : translationTerms(q);
    // Individual hints can also reveal the whole sentence when concatenated.
    const joined = voiceNorm(hints.map((h) => h.cn).join(""));
    if (
      hints.length > 1 &&
      [q.answer, ...q.alternatives].some((a) => voiceNorm(a.cn) === joined)
    )
      hints = hints.slice(0, -1);
    box.innerHTML = `<div class="oralMeta">Câu ${n + 1}/${total} · ${levels[q.level]}</div>
 <progress max="${total}" value="${n + 1}"></progress>
 <h3>${esc(q.prompt)}</h3>${translationHelp(q, hints)}
 <label id="oralRecordLabel"><input type="checkbox" id="oralRecord"> Ghi âm để nghe lại trên thiết bị</label>
 <button id="oralMic">🎙 Bắt đầu nói</button>
 <p id="oralState" role="status"></p>
 <small>Hãy trả lời bằng tiếng Trung. Trình duyệt có thể gửi âm thanh đến dịch vụ nhận diện của nhà cung cấp.</small>
 <div id="oralClip" hidden>Nghe lại giọng của tôi<audio controls></audio></div>
 <details id="oralText"><summary>Luyện dịch bằng văn bản</summary>
 <form><input aria-label="Bản dịch tiếng Trung" required maxlength="500"><button>Kiểm tra bản dịch</button></form></details>
 <div id="oralFeedback" aria-live="polite"></div>
 <div class="oralActions"><button id="oralReveal">Xem đáp án mẫu</button><button id="oralListen">Nghe đáp án mẫu</button></div>
 <div id="oralModel" hidden></div><button id="oralNext">Câu tiếp theo →</button>`;
    const mic = $("oralMic"),
      status = $("oralState"),
      form = $("oralText").querySelector("form");
    $("oralRecordLabel").hidden = !(
      window.MediaRecorder && navigator.mediaDevices?.getUserMedia
    );
    $("oralRecord").checked = !!round.record;
    $("oralRecord").onchange = () => {
      round.record = $("oralRecord").checked;
      saveRound();
    };
    const show = () => {
      $("oralModel").hidden = false;
    };
    $("oralModel").innerHTML =
      `<b>Đáp án mẫu</b><p>${esc(showTriple(q.answer))}</p><p>${esc(q.explanation)}</p>` +
      (q.alternatives.length
        ? "<b>Cách nói khác</b>" +
          q.alternatives.map((t) => `<p>${esc(showTriple(t))}</p>`).join("")
        : "");
    $("oralReveal").onclick = show;
    $("oralListen").onclick = () => {
      if (!session) {
        $("oralClip").querySelector("audio").pause();
        speakChinese(q.answer.cn);
      }
    };
    function respond(raw, mode) {
      const r = evaluate(q, raw);
      if (!r) return;
      round.pending = { mode, status: r.status };
      saveRound();
      $("oralFeedback").innerHTML =
        `<p>${mode === "voice" ? "Máy nhận diện" : "Luyện dịch bằng văn bản"} · <strong>${esc(raw)}</strong></p>
 <b>${r.status === "ok" ? "Khớp đáp án được chấp nhận" : r.status === "partial" ? "Chưa khớp đầy đủ · Hãy đối chiếu thêm" : "Cần đối chiếu thêm"}</b>
 <p>Khớp nội dung ${r.score}% · Chỉ so văn bản, chưa đánh giá phát âm, thanh điệu hay ngữ pháp tự do.</p>
 <p>Trọng tâm · ${esc(showTriple(asTerm(q.w)))} ${r.focus ? "✓" : ""}</p>` +
        (r.score === 100
          ? ""
          : `<p>Mẫu gần nhất · ${esc(r.closest)}<br>Phần khác biệt · ${esc(r.heard || "∅")} → ${esc(r.missing || "∅")}</p>`);
      show();
    }
    form.onsubmit = (e) => {
      e.preventDefault();
      if (!session) respond(form.querySelector("input").value, "text");
    };
    if (!recognitionAPI()) {
      $("oralRecordLabel").hidden = true;
      mic.disabled = true;
      status.textContent =
        "Trình duyệt không hỗ trợ nhận diện giọng nói. Bạn có thể luyện dịch bằng văn bản.";
      $("oralText").open = true;
    }
    if (round.pending)
      status.textContent +=
        " Đã lưu kết quả câu này. Bạn có thể thử lại hoặc chuyển câu.";
    mic.onclick = () => (session ? session.stop() : listen(respond));
    $("oralNext").onclick = () => {
      round.results.push(round.pending);
      round.pending = null;
      saveRound();
      render();
    };
  }

  function cleanup() {
    const clip = $("oralClip");
    if (clip) {
      clip.querySelector("audio").pause();
      delete clip.dataset.take;
    }
    const old = session;
    session = null;
    if (old) {
      clearTimeout(old.timer);
      try {
        old.rec.abort();
      } catch {}
      old.stream?.getTracks().forEach((t) => t.stop());
    }
    if (url) {
      URL.revokeObjectURL(url);
      url = null;
    }
  }
  function close() {
    if (owner == null) return;
    owner = null;
    cleanup();
    window.speechSynthesis?.cancel();
  }
  function listen(respond) {
    cleanup();
    const mic = $("oralMic"),
      state = $("oralState"),
      clip = $("oralClip"),
      audio = clip.querySelector("audio");
    audio.pause();
    clip.hidden = true;
    window.speechSynthesis?.cancel();
    $("oralModel").hidden = true;
    $("oralFeedback").textContent = "";
    const s = (session = {});
    const chunks = [];
    function finish(error) {
      if (session !== s) return;
      session = null;
      clearTimeout(s.timer);
      if (error)
        try {
          s.rec.abort();
        } catch {}
      try {
        if (s.writer?.state === "recording") s.writer.stop();
      } catch {}
      $("oralRecord").disabled = false;
      s.stream?.getTracks().forEach((t) => t.stop());
      mic.textContent = "🎙 Nói lại";
      mic.disabled = false;
      $("oralListen").disabled = false;
      if (error || !voiceNorm(s.raw || "")) {
        state.textContent =
          (error === "no-speech" || !error
            ? "Chưa nhận diện được lời nói."
            : voiceErrors[error] || "Không thể nhận diện giọng nói.") +
          " Không tính điểm. Hãy thử lại hoặc nhập văn bản.";
        $("oralText").open = true;
        return;
      }
      state.textContent = "Đã nhận diện.";
      respond(s.raw, "voice");
    }
    function processing() {
      if (session !== s || s.stopping) return;
      s.stopping = true;
      mic.disabled = true;
      state.textContent = "Đang xử lý…";
      clearTimeout(s.timer);
      s.timer = setTimeout(() => finish(s.raw ? null : "timeout"), 6000);
    }
    s.stop = () => {
      processing();
      try {
        s.rec.stop();
      } catch {
        finish("aborted");
      }
    };
    state.textContent = "Đang mở micro…";
    mic.textContent = "■ Kết thúc lượt nói";
    $("oralListen").disabled = true;
    $("oralRecord").disabled = true;
    try {
      const API = recognitionAPI(),
        rec = (s.rec = new API());
      rec.lang = "zh-CN";
      rec.continuous = false;
      rec.interimResults = false;
      rec.onstart = () => {
        if (session !== s || s.stopping) return;
        state.textContent = "Đang nghe…";
        // Recording is optional. Never wait for it before starting recognition.
        if (
          $("oralRecord").checked &&
          window.MediaRecorder &&
          navigator.mediaDevices?.getUserMedia
        ) {
          navigator.mediaDevices
            .getUserMedia({ audio: true })
            .then((stream) => {
              if (session !== s || s.stopping) {
                stream.getTracks().forEach((t) => t.stop());
                return;
              }
              s.stream = stream;
              const writer = (s.writer = new MediaRecorder(stream));
              writer.ondataavailable = (e) => {
                if (e.data.size) chunks.push(e.data);
              };
              writer.onstop = () => {
                if (
                  !chunks.length ||
                  !clip.isConnected ||
                  session ||
                  clip.dataset.take !== s.take
                )
                  return;
                url = URL.createObjectURL(
                  new Blob(chunks, { type: chunks[0].type || writer.mimeType }),
                );
                audio.src = url;
                clip.hidden = false;
              };
              writer.start();
            })
            .catch(() => s.stream?.getTracks().forEach((t) => t.stop()));
        }
      };
      s.take = clip.dataset.take = String(++take);
      rec.onspeechend = processing;
      rec.onresult = (e) => {
        if (session !== s) return;
        s.raw = Array.from(e.results)
          .filter((r) => r.isFinal !== false)
          .map((r) => r[0]?.transcript || "")
          .join("");
        if (s.raw) processing();
      };
      rec.onerror = (e) => finish(e.error || "aborted");
      rec.onend = () => finish();
      s.timer = setTimeout(s.stop, 30000);
      rec.start();
    } catch (e) {
      finish(e.name);
    }
  }
  window.addEventListener("pagehide", () => {
    if (owner != null) {
      render();
    }
  });
  document.addEventListener("visibilitychange", () => {
    if (document.hidden && session) session.stop();
  });
  return { open, close, questions, evaluate };
})();
