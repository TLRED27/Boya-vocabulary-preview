"use strict";
const speaking = (() => {
  const esc = (v) => escapeHTML(String(v));
  const resultNames = {
    ok: "Chính xác",
    near: "Gần khớp",
    different: "Chưa khớp",
    review: "Cần đối chiếu",
  };
  const presets = {
    Dễ: [],
    "Trung bình": ["pinyin", "vi", "all"],
    Khó: ["cn", "pinyin", "vi", "all"],
  };
  const labels = {
    cn: "Ẩn chữ Hán",
    pinyin: "Ẩn Pinyin",
    vi: "Ẩn nghĩa Việt",
    pinHint: "Ẩn phiên âm Pinyin",
    viHint: "Ẩn nghĩa tiếng Việt của từ gợi ý",
    all: "Ẩn toàn bộ từ gợi ý",
  };
  const chars = (s) => s.replace(/[^\p{Script=Han}]/gu, "");
  function validate(doc) {
    const ids = new Set(),
      words = new Set(doc.words.map((w) => w.id));
    for (const d of doc.dialogues || []) {
      for (const node of [d, ...d.turns.flatMap((t) => [t.ryan, t.lucia])]) {
        check(!ids.has(node.id), "ID hội thoại trùng " + node.id);
        ids.add(node.id);
        if (node.related)
          check(
            node.related.every((id) => words.has(id)),
            node.id + " tham chiếu sai bài",
          );
      }
      for (const { lucia: q } of d.turns) {
        const answers = [q.answer, ...q.alternatives].map((t) => chars(t.cn));
        const hints = q.hints.map((t) => chars(t.cn));
        check(
          !answers.some(
            (a) =>
              hints.some((h) => h.includes(a)) || hints.join("").includes(a),
          ),
          q.id + " gợi ý tiết lộ đáp án",
        );
      }
    }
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
          : score >= 75
            ? "near"
            : score < 30 || expected.includes(input)
              ? "different"
              : "review",
      matched: q.hints
        .filter((t) => {
          // Match the fixed parts of patterns like 既…又… in order.
          const parts = t.cn.split(/…+/).map(voiceNorm).filter(Boolean);
          let cursor = 0;
          return parts.length && parts.every((part, i) => {
            const at = input.indexOf(part, cursor + (i ? 1 : 0));
            if (at < 0) return false;
            cursor = at + part.length;
            return true;
          });
        })
        .map((t) => t.cn),
    };
  }

  let lesson, story, run, key, prefs, active, phase, ttsFailure;
  const root = () => $("dialogue");
  const row = () => story.turns[run.done.length];
  const read = (name, fallback) => {
    try {
      return JSON.parse(localStorage.getItem(name)) ?? fallback;
    } catch {
      return fallback;
    }
  };
  function store(name, value) {
    try {
      localStorage.setItem(name, JSON.stringify(value));
    } catch {
      showToast("Không thể lưu hội thoại. Kiểm tra dung lượng trình duyệt.");
    }
  }
  const persist = () => store(key, run);
  const fresh = () => ({ done: [], turn: { tries: 0 } });
  function close() {
    const old = active;
    active = null;
    lesson = null;
    clearTimeout(old?.timer);
    if (old?.tts) window.speechSynthesis?.cancel();
    try {
      old?.rec?.abort();
    } catch {}
  }
  function open(l, choice) {
    close();
    lesson = l;
    if (!l.dialogues?.length) {
      $("exerciseContainer").textContent =
        "Bài này chưa có nội dung Dạng 5. Hãy nhập JSON có hội thoại Ryan và Lucia.";
      return;
    }
    const base = KEY + "_chat_" + l.lessonId;
    prefs = read(KEY + "_chatOptions", { speed: 1, hide: [] });
    if (!Array.isArray(prefs?.hide) || ![0.75, 1, 1.25].includes(prefs.speed))
      prefs = { speed: 1, hide: [] };
    story =
      l.dialogues.find((d) => d.id === (choice || read(base, null))) ||
      l.dialogues[0];
    store(base, story.id);
    key =
      base +
      "_" +
      story.id +
      "_" +
      contentRevision(story.turns.map((t) => [t.ryan.id, t.lucia.id]));
    run = read(key, fresh());
    if (
      !Array.isArray(run?.done) ||
      run.done.length > story.turns.length ||
      !run.turn
    )
      run = fresh();
    $("exerciseContainer").innerHTML = `<section id="dialogue">
 <select id="storyList" aria-label="Chọn hội thoại">${l.dialogues.map((d) => `<option value="${esc(d.id)}" ${story === d ? "selected" : ""}>${esc(d.title)}</option>`).join("")}</select>
 <p>${esc(story.context)}</p>
 <div class="chatLine"><label>Hỗ trợ <select id="chatMode">${[...Object.keys(presets), "Tùy chỉnh"].map((k) => `<option>${k}</option>`).join("")}</select></label>
 <label>Tốc độ <select id="chatSpeed">${[0.75, 1, 1.25].map((v) => `<option value="${v}">${v === 1 ? "1.0" : v}×</option>`).join("")}</select></label></div>
 ${["Ryan", "Lucia"]
   .map(
     (name, i) =>
       `<fieldset><legend>${name}</legend><div class="chatLine">${Object.keys(
         labels,
       )
         .slice(i * 3, i * 3 + 3)
         .map(
           (k) =>
             `<label><input type="checkbox" data-hide="${k}"> ${labels[k]}</label>`,
         )
         .join("")}</div></fieldset>`,
   )
   .join("")}
 <div id="chatRound"></div></section>`;
    $("storyList").onchange = (e) => open(l, e.target.value);
    $("chatMode").onchange = (e) => {
      prefs.hide = [...(presets[e.target.value] || prefs.hide)];
      apply();
    };
    $("chatSpeed").value = prefs.speed;
    $("chatSpeed").onchange = (e) => {
      prefs.speed = Number(e.target.value);
      apply();
    };
    for (const el of root().querySelectorAll("[data-hide]"))
      el.onchange = () => {
        prefs.hide = [...root().querySelectorAll("[data-hide]:checked")].map(
          (x) => x.dataset.hide,
        );
        apply();
      };
    render();
  }
  function apply() {
    const hidden = prefs.hide;
    $("chatMode").value =
      Object.keys(presets).find(
        (k) =>
          presets[k].length === hidden.length &&
          presets[k].every((x) => hidden.includes(x)),
      ) || "Tùy chỉnh";
    for (const e of root().querySelectorAll("[data-hide]"))
      e.checked = hidden.includes(e.dataset.hide);
    for (const e of root().querySelectorAll("[data-support]"))
      e.hidden = hidden.includes(e.dataset.support);
    store(KEY + "_chatOptions", prefs);
  }
  const badge = (name) =>
    `<b class="person"><span>${name === "Ryan" ? "👨🏻" : "👩🏻"}</span> ${name}</b>`;
  function ryan(i) {
    const line = story.turns[i].ryan.line;
    return `<article class="ryan">${badge("Ryan")}<button data-play="${i}" aria-label="Nghe Ryan lượt ${i + 1}">🔊 Nghe</button>
 ${["cn", "pinyin", "vi"].map((k) => `<p data-support="${k}">${esc(line[k])}</p>`).join("")}
 <details><summary>Xem lại lời Ryan</summary>${esc(showTriple(line))}</details></article>`;
  }
  function transcript(turn, i) {
    const q = story.turns[i].lucia;
    return `<div class="past" data-weak="${weak(turn)}">${ryan(i)}<article class="lucia">${badge("Lucia")}
 <p>${turn.skipped ? "Đã bỏ qua" : esc(turn.raw)} · ${turn.skipped ? "" : turn.mode === "voice" ? "Micro" : "Văn bản"}</p>
 <p>${turn.skipped ? "" : resultNames[turn.status]} ${turn.viewed ? "· Đã xem mẫu" : ""}</p>
 <details><summary>Đối chiếu lượt ${i + 1}</summary>${esc(showTriple(q.answer))}<p>${esc(q.explanation)}</p></details></article></div>`;
  }
  function weak(t) {
    return t.mode !== "voice" || t.status !== "ok" || t.assisted || t.tries > 1;
  }
  function summary() {
    const rows = run.done,
      count = (f) => rows.filter(f).length;
    const voice = (t) => t.mode === "voice",
      correct = (t) => voice(t) && t.status === "ok";
    const n = count(voice),
      accepted = count(correct),
      applied = new Set(),
      retry = new Set();
    rows.forEach((t, i) => {
      const q = story.turns[i].lucia;
      q.related.forEach((id) => {
        const word = lesson.words.find((w) => w.id === id);
        if (!word) return;
        const target = chars(word.word);
        if (correct(t) && voiceNorm(t.raw).includes(target)) applied.add(word);
        else retry.add(word);
      });
    });
    const list = (set) =>
      [...set].map((w) => esc(showTriple(asTerm(w)))).join("<br>") || "Chưa có";
    return `<h3>Hoàn thành hội thoại</h3><p>Đã trả lời ${count((t) => !t.skipped)}/${rows.length} · Bỏ qua ${count((t) => t.skipped)} · Văn bản ${count((t) => t.mode === "text")}</p>
 <p>Chấp nhận ${accepted}/${n} lượt nói ${n ? "(" + Math.round((accepted / n) * 100) + "%)" : "· Chưa có dữ liệu"}</p>
 <p>Đúng ngay lần đầu ${count((t) => correct(t) && !weak(t))} · Đúng sau khi thử lại ${count((t) => correct(t) && t.tries > 1)} · Đúng lần đầu có trợ giúp ${count((t) => correct(t) && t.tries === 1 && t.assisted)}</p>
 <p>${["near", "different", "review"].map((k) => resultNames[k] + " " + count((t) => voice(t) && t.status === k)).join(" · ")}</p>
 <p>Đã xem đáp án ${count((t) => t.viewed)} · Xem trước khi trả lời ${count((t) => t.assisted)} · Gặp lỗi nhận diện ${count((t) => t.error)}</p>
 <details><summary>Đã vận dụng (${applied.size})</summary>${list(applied)}</details>
 <details><summary>Cần luyện lại (${retry.size})</summary>${list(retry)}</details>
 <div class="chatLine"><button id="repeatChat">Luyện lại toàn bộ</button><label><input type="checkbox" id="weakOnly"> Chỉ xem lượt cần ôn</label><button id="chatHome">Danh sách bài học</button></div>`;
  }
  function render() {
    const n = run.done.length,
      total = story.turns.length,
      t = row(),
      q = t?.lucia;
    ttsFailure = false;
    $("chatRound").innerHTML =
      `<strong>${t ? "Lượt " + (n + 1) : "Đã kết thúc " + n}/${total}</strong><progress max="${total}" value="${n}"></progress>
 ${t ? "" : summary()}<div id="chatLog" tabindex="0" aria-label="Lịch sử hội thoại">${run.done.map(transcript).join("")}${t ? ryan(n) : ""}</div>
 <p id="chatStatus" role="status"></p>
 <button id="readInstead" hidden>Đã đọc lời Ryan · Trả lời</button>
 ${
   t
     ? `<article class="lucia" id="myTurn" hidden>${badge("Lucia")}<h3>${esc(q.prompt)}</h3>
 <div data-support="all"><b>Từ/cấu trúc gợi ý</b><div class="hintTerms">${q.hints.map((h) => `<span class="hintTerm"><strong>${esc(h.cn)}</strong><span data-support="pinHint">${esc(h.pinyin)}</span><span data-support="viHint">${esc(h.vi)}</span></span>`).join("")}</div></div></article>
 <button id="chatMic" disabled>🎙 Bắt đầu nói</button>
 <section id="chatTools" hidden>
 <details id="typeInstead"><summary>Trả lời bằng văn bản</summary><form><input aria-label="Câu trả lời tiếng Trung" required maxlength="500"><button>Đối chiếu</button></form></details>
 <div id="chatFeedback" aria-live="polite"></div>
 <div class="chatLine"><button id="seeModel">Xem đáp án mẫu</button><button id="playModel">Nghe đáp án mẫu</button></div>
 <div id="chatAnswer" hidden></div><button id="chatNext">Tiếp tục hội thoại →</button></section>
 <button id="skipChat">Bỏ qua lượt này</button><small>Tiến độ và câu trả lời được lưu trên trình duyệt. Dịch vụ nhận diện có thể xử lý âm thanh qua mạng.</small>`
     : ""
 }`;
    apply();
    const log = $("chatLog");
    if (t) log.scrollTop = log.scrollHeight;
    for (const b of log.querySelectorAll("[data-play]"))
      b.onclick = () => speak(+b.dataset.play);
    if (!t) {
      $("repeatChat").onclick = () => {
        run = fresh();
        persist();
        render();
      };
      $("weakOnly").onchange = (e) => {
        log
          .querySelectorAll('[data-weak="false"]')
          .forEach((el) => (el.hidden = e.target.checked));
        log.scrollTop = 0;
      };
      $("chatHome").onclick = () => switchMode("vocab");
      update("finished");
      return;
    }
    $("readInstead").onclick = () => {
      if (ttsFailure && !active) unlock();
    };
    $("chatMic").onclick = () =>
      phase === "listening" ? active.stop() : listen();
    $("seeModel").onclick = () => reveal(true);
    $("playModel").onclick = () => {
      reveal(true);
      speak(-1);
    };
    $("chatNext").onclick = () => advance(false);
    $("skipChat").onclick = () => advance(true);
    $("typeInstead").querySelector("form").onsubmit = (e) => {
      e.preventDefault();
      if (!active && run.turn.ready)
        answer(e.target.querySelector("input").value, "text");
    };
    if (run.turn.raw) feedback();
    update(run.turn.raw ? "result" : run.turn.ready ? "ready" : "waiting");
  }

  function advance(skip) {
    if (active || (!skip && !run.turn.raw)) return;
    const log = $("chatLog");
    const reading = log.scrollHeight - log.clientHeight - log.scrollTop > 40;
    const position = log.scrollTop;
    const t = run.turn;
    run.done.push(
      skip
        ? {
            skipped: true,
            viewed: t.viewed,
            assisted: t.assisted,
            error: t.error,
          }
        : t,
    );
    run.turn = { tries: 0 };
    persist();
    render();
    if (reading && row()) $("chatLog").scrollTop = position;
    else if (row()) $("chatLog").scrollIntoView({ block: "center" });
    else $("chatRound").scrollIntoView({ block: "start" });
  }
  function reveal(manual) {
    const q = row().lucia,
      t = run.turn;
    if (manual) {
      t.viewed = true;
      if (!t.tries) t.assisted = true;
      persist();
    }
    $("chatAnswer").innerHTML =
      `<b>Đáp án mẫu</b><p>${esc(showTriple(q.answer))}</p><p>${esc(q.explanation)}</p>
 ${q.alternatives.length ? "<b>Cách nói khác</b>" : ""}${q.alternatives.map((a) => `<p>${esc(showTriple(a))}</p>`).join("")}`;
    $("chatAnswer").hidden = false;
  }
  function feedback() {
    const t = run.turn,
      q = row().lucia,
      r = evaluate(q, t.raw);
    $("chatFeedback").innerHTML =
      `<p>${t.mode === "voice" ? "Máy nhận diện" : "Văn bản"} · <strong>${esc(t.raw)}</strong></p>
 <b>${resultNames[r.status]}</b><p>Mức độ khớp nội dung ${r.score}%</p>
 <small>Chỉ so sánh văn bản, không chấm phát âm, thanh điệu hay độ lưu loát. Cách nói khác có thể vẫn đúng.</small>
 ${r.score === 100 ? "" : `<p>Mẫu gần nhất · ${esc(r.closest)}</p><p>Khác biệt · ${esc(r.heard || "∅")} → ${esc(r.missing || "∅")}</p>`}
 <p>Trọng tâm · ${q.hints.map((h) => esc(showTriple(h)) + (r.matched.includes(h.cn) ? " ✓" : "")).join("<br>")}</p>`;
    reveal(false);
  }
  function answer(raw, mode) {
    const r = evaluate(row().lucia, raw);
    if (!r) return;
    const t = run.turn;
    t.tries++;
    Object.assign(t, { raw, mode, status: r.status });
    persist();
    feedback();
    update("result");
  }
  function unlock() {
    ttsFailure = false;
    run.turn.ready = true;
    persist();
    update(run.turn.raw ? "result" : "ready");
  }
  function update(next, message) {
    phase = next;
    const busy = !!active,
      t = run.turn;
    root().dataset.phase = phase;
    $("chatStatus").textContent =
      message ||
      {
        waiting: "Nhấn loa để nghe Ryan trước.",
        playing: "Ryan đang nói…",
        sample: "Đang phát đáp án…",
        ready: "Đến lượt bạn trả lời.",
        listening: "Đang nghe Lucia…",
        processing: "Đang xử lý kết quả…",
        result: "Đã có kết quả. Bạn có thể nói lại hoặc tiếp tục.",
        finished: "Toàn bộ hội thoại",
      }[phase];
    root()
      .querySelectorAll("button,form input")
      .forEach((el) => (el.disabled = busy));
    if (!row()) return;
    $("myTurn").hidden = $("chatTools").hidden = !t.ready;
    $("readInstead").hidden = !ttsFailure;
    $("chatNext").disabled = busy || !t.raw;
    const mic = $("chatMic");
    mic.disabled =
      phase !== "listening" && (busy || !t.ready || !recognitionAPI());
    mic.textContent =
      phase === "listening"
        ? "■ Dừng nói"
        : t.raw || t.error
          ? "🎙 Nói lại"
          : "🎙 Bắt đầu nói";
    if (t.ready && !busy && !recognitionAPI()) {
      $("chatStatus").textContent +=
        " Trình duyệt không hỗ trợ nhận diện. Hãy trả lời bằng văn bản.";
      $("typeInstead").open = true;
    }
  }
  function speak(index) {
    if (active) return;
    const current = index === run.done.length,
      previous = phase,
      s = (active = { tts: true });
    const synth = window.speechSynthesis;
    update(index === -1 ? "sample" : "playing");
    function finish(ok) {
      if (active !== s) return;
      clearTimeout(s.timer);
      active = null;
      if (ok && current) {
        root().querySelector('[data-play="' + index + '"]').textContent =
          "🔊 Nghe lại";
        return unlock();
      }
      if (!ok && current && !run.turn.ready) {
        ttsFailure = true;
        const button = root().querySelector('[data-play="' + index + '"]');
        button.textContent = "🔊 Thử lại";
        button.parentElement.querySelector("details").open = true;
      }
      update(
        previous,
        ok ? "" : "Không phát được trọn câu. Hãy thử lại hoặc đọc lời thoại.",
      );
    }
    try {
      const u = (s.utterance = new SpeechSynthesisUtterance(
        index === -1 ? row().lucia.answer.cn : story.turns[index].ryan.line.cn,
      ));
      u.lang = "zh-CN";
      u.rate = prefs.speed;
      const voices = (synth.getVoices?.() || []).filter((v) =>
        /^zh[-_](cn|hans)/i.test(v.lang),
      );
      const voice =
        voices.find((v) =>
          /yunxi|yunjian|kangkang|yunyang|tingting male|li-mu|男|\bmale\b/i.test(
            v.name,
          ),
        ) || voices[0];
      if (voice) u.voice = voice;
      u.onend = () => finish(true);
      u.onerror = () => finish(false);
      // The watchdog reports failure only. Elapsed time never grants microphone access.
      s.timer = setTimeout(() => {
        if (active !== s) return;
        finish(false);
        synth.cancel();
      }, 45000);
      synth.speak(u);
    } catch {
      finish(false);
    }
  }
  function listen() {
    if (active || !run.turn.ready || !recognitionAPI()) return;
    if (window.speechSynthesis?.speaking || window.speechSynthesis?.pending) {
      update(phase, "Hãy chờ phát âm kết thúc.");
      return;
    }
    const s = (active = {});
    const t = run.turn;
    $("chatAnswer").hidden = true;
    $("chatFeedback").textContent = "";
    function finish(error) {
      if (active !== s) return;
      active = null;
      clearTimeout(s.timer);
      if (error || !voiceNorm(s.raw || "")) {
        try {
          s.rec?.abort();
        } catch {}
        t.error = true;
        persist();
        if (t.raw) feedback();
        const msg =
          !error || error === "no-speech"
            ? "Không nhận diện được lời nói."
            : voiceErrors[error] || "Không mở được micro.";
        update(
          t.raw ? "result" : "ready",
          "Lỗi nhận diện · " + msg + " Không tính điểm.",
        );
        $("typeInstead").open = true;
        return;
      }
      answer(s.raw, "voice");
    }
    function processing() {
      if (active !== s || s.stopping) return;
      s.stopping = true;
      update("processing");
      clearTimeout(s.timer);
      s.timer = setTimeout(() => finish("timeout"), 8000);
    }
    s.stop = () => {
      processing();
      try {
        s.rec.stop();
      } catch {
        finish("aborted");
      }
    };
    try {
      const API = recognitionAPI(),
        rec = (s.rec = new API());
      rec.lang = "zh-CN";
      rec.continuous = false;
      rec.interimResults = false;
      rec.onstart = () => {
        if (active === s && !s.stopping) update("listening");
      };
      rec.onspeechend = processing;
      rec.onresult = (e) => {
        if (active !== s) return;
        s.raw = Array.from(e.results)
          .filter((x) => x.isFinal !== false)
          .map((x) => x[0]?.transcript || "")
          .join("");
        if (s.raw) processing();
      };
      rec.onerror = (e) => finish(e.error || "aborted");
      rec.onend = () => finish();
      update("listening", "Đang mở micro…");
      s.timer = setTimeout(s.stop, 30000);
      rec.start();
    } catch (e) {
      finish(e.name);
    }
  }
  function interrupt() {
    if (!active) return;
    const l = lesson;
    close();
    open(l);
  }
  window.addEventListener("pagehide", interrupt);
  document.addEventListener("visibilitychange", () => {
    if (document.hidden) interrupt();
  });
  return { open, close, validate, evaluate };
})();
