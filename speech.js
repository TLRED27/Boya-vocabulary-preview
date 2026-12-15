"use strict";
// One owner for recognition, microphone diagnostics or a local recording.
let voiceSession = null,
  voiceURL = "",
  micState = "chưa kiểm tra",
  recognitionState = "chưa thử";
const recognitionAPI = () =>
  window.SpeechRecognition || window.webkitSpeechRecognition;
const voiceErrors = {
  "not-allowed": "Cho phép micro cho trang này rồi thử lại.",
  "service-not-allowed":
    "Dịch vụ nhận diện bị chặn. Kiểm tra quyền đọc chính tả hoặc dùng ghi âm.",
  "no-speech":
    "Không nhận diện được giọng nói. Chờ micro sẵn sàng rồi nói lại hoặc chọn Câu ví dụ.",
  "audio-capture":
    "Không mở được micro. Đóng ứng dụng đang dùng micro rồi thử lại.",
  network: "Kiểm tra mạng và dịch vụ nhận diện của trình duyệt.",
  aborted: "Phiên đã hủy. Bấm thử lại.",
  timeout: "Hết thời gian chờ. Hãy thử kiểm tra micro.",
  NotAllowedError: "Kiểm tra quyền micro trong cài đặt trang.",
  NotFoundError: "Không tìm thấy micro. Kiểm tra thiết bị âm thanh.",
  NotReadableError: "Micro đang bận. Đóng ứng dụng khác rồi thử lại.",
};
function voiceInfo() {
  $("voiceInfo").textContent = [
    "HTTPS · " + (location.protocol === "https:" ? "có" : "không"),
    "Nhận diện zh-CN · " + (recognitionAPI() ? "có API" : "không hỗ trợ"),
    "Micro · " + micState,
    "Dịch vụ · " + recognitionState,
  ].join("\n");
}
function voiceMessage(text) {
  $("voiceMatch").hidden = true;
  $("pronResult").classList.remove("hidden");
  $("pronResult").textContent = text;
  voiceInfo();
}
function clearClip() {
  const audio = $("voiceClip");
  audio.pause();
  audio.hidden = true;
  if (voiceURL) {
    audio.removeAttribute("src");
    audio.load();
    URL.revokeObjectURL(voiceURL);
    voiceURL = "";
  }
}
function endVoice(s, text) {
  if (voiceSession !== s) return;
  voiceSession = null;
  $("voiceClip").hidden = !voiceURL;
  clearTimeout(s.timer);
  clearInterval(s.interval);
  if (s.rec && !s.ended)
    try {
      s.rec.abort();
    } catch {}
  if (s.writer?.state === "recording")
    try {
      s.writer.stop();
    } catch {}
  s.stream?.getTracks().forEach((t) => t.stop());
  s.context?.close().catch(() => {});
  $("pronMic").textContent = "🎤 Thử lại";
  $("voiceRecord").textContent = "Ghi để nghe lại";
  for (const id of ["voiceRecord", "voiceCheck", "pronMic"])
    $(id).disabled = false;
  if (text) voiceMessage(text);
}
function resetVoice() {
  if (voiceSession) endVoice(voiceSession);
  window.speechSynthesis?.cancel();
  clearClip();
  voiceInfo();
  $("pronMic").textContent = "🎤 Bấm để nói";
}
$("voiceClip").addEventListener("play", () => window.speechSynthesis?.cancel());
window.addEventListener("pagehide", resetVoice);
document.addEventListener("visibilitychange", () => {
  if (document.hidden && voiceSession)
    endVoice(voiceSession, "Đã dừng micro khi rời trang. Hãy thử lại.");
});
function beginVoice(kind) {
  if (voiceSession) return;
  if (!window.isSecureContext) {
    voiceMessage("Mở trang bằng HTTPS để dùng micro.");
    return;
  }
  $("voiceClip").pause();
  const synth = window.speechSynthesis;
  if (synth?.speaking || synth?.pending) {
    synth.cancel();
    voiceMessage("Đã dừng giọng mẫu. Bấm lại để mở micro.");
    return;
  }
  const s = (voiceSession = { kind });
  $("voiceClip").hidden = true;
  $("voiceRecord").disabled = kind !== "record";
  $("voiceCheck").disabled = true;
  $("pronMic").disabled = kind === "record";
  if (kind === "record") $("voiceRecord").textContent = "Dừng ghi";
  else $("pronMic").textContent = "Dừng";
  voiceMessage("Đang chuẩn bị micro…");
  deadline(s, 15000);
  return s;
}
function deadline(s, ms, fn = () => voiceFailure(s, "timeout")) {
  clearTimeout(s.timer);
  s.timer = setTimeout(() => {
    if (voiceSession === s) fn();
  }, ms);
}
function voiceFailure(s, code) {
  if (voiceSession !== s) return;
  if (s.kind === "recognize") {
    finishRecognition(s, code);
    return;
  } else micState = "lỗi " + code;
  endVoice(
    s,
    (voiceErrors[code] || "Nhận diện hoặc thu âm thất bại. Vui lòng thử lại.") +
      " (" +
      code +
      ")",
  );
}
// Common traditional forms in the lessons. Unmapped characters remain visible.
const variants = Object.fromEntries(
  Array.from(
    "頭書買學習預復複記電腦場發設計氣業結婚鬧壓親聽說讀寫語漢國際網車話時間體鍛煉練題準確環境適應價進關門見這裡來媽個們還點過從會東歡愛貓歲師對開長請問謝為讓難與兩錢較覺單詞樣飯賣飯",
  ).map((c, i) => [
    c,
    "头书买学习预复复记电脑场发设计气业结婚闹压亲听说读写语汉国际网车话时间体锻炼练题准确环境适应价进关门见这里来妈个们还点过从会东欢爱猫岁师对开长请问谢为让难与两钱较觉单词样饭卖饭"[
      i
    ],
  ]),
);
function voiceNorm(text) {
  return Array.from(
    text.normalize("NFKC").replace(/[\s\p{P}]/gu, ""),
    (c) => variants[c] || c,
  ).join("");
}
// Normalized Levenshtein similarity, as in 5fe09a1, using one DP row.
function textMatch(target, transcript) {
  const a = Array.from(voiceNorm(target)),
    b = Array.from(voiceNorm(transcript));
  if (!a.length || !b.length) return null;
  const row = Array.from({ length: b.length + 1 }, (_, i) => i);
  for (let i = 1; i <= a.length; i++) {
    let diagonal = row[0];
    row[0] = i;
    for (let j = 1; j <= b.length; j++) {
      const previous = row[j];
      row[j] = Math.min(
        previous + 1,
        row[j - 1] + 1,
        diagonal + Number(a[i - 1] !== b[j - 1]),
      );
      diagonal = previous;
    }
  }
  return row[b.length] === 0
    ? 100
    : Math.min(
        99,
        Math.round(100 * (1 - row[b.length] / Math.max(a.length, b.length))),
      );
}
function displayMatch(s) {
  const groups = s.partial || s.final;
  const raw = groups.map((g) => g[0]).join("");
  const target = pronTxt(),
    percent = textMatch(target, raw);
  if (percent === null) return;
  const panel = $("voiceMatch");
  panel.hidden = false;
  const ring = $("matchRing");
  ring.style.setProperty("--amount", percent + "%");
  ring.setAttribute("aria-valuenow", percent);
  $("matchPercent").textContent = percent + "%";
  $("matchLabel").textContent = s.partial ? "Kết quả tạm" : "Khớp văn bản";
  panel.dataset.level =
    percent === 100 ? "good" : percent >= 50 ? "near" : "low";
  const py = $("pronPinyin").textContent;
  const label = (v, p) => (p ? v + " (" + p + ")" : v);
  $("matchTarget").textContent = label(target, py);
  $("matchHeard").textContent = label(raw, percent === 100 ? py : "");
  $("matchNote").textContent = voiceFeedback(target, groups);
  $("matchOther").textContent = groups.some((g) => g.length > 1)
    ? "Các phương án do trình duyệt trả về · " +
      groups.map((g) => g.join(" / ")).join(" · ")
    : "";
}
function voiceFeedback(target, groups) {
  const goal = voiceNorm(target);

  // Track prefix offsets across successive segments, including alternatives.
  let offsets = new Set([0]);
  for (const group of groups) {
    const next = new Set();
    for (const i of offsets)
      for (const raw of group) {
        const token = voiceNorm(raw);
        if (token && goal.startsWith(token, i)) next.add(i + token.length);
      }
    offsets = next;
  }
  const exact = goal && offsets.has(goal.length) && groups.length;
  const first = groups.map((g) => voiceNorm(g[0])).join("");
  const note = exact
    ? first === goal
      ? "Văn bản khớp. Chưa đánh giá thanh điệu."
      : "Có phương án khớp. Hãy nghe lại để đối chiếu."
    : goal.length > 1
      ? "Văn bản chưa khớp. Đối chiếu từng chữ rồi nghe mẫu và thử lại."
      : "Chưa khớp văn bản. Có thể là từ đồng âm. Hãy nghe mẫu và thử lại.";
  return note;
}
function pronRecord() {
  if (voiceSession) {
    const s = voiceSession;
    if (!s.rec) {
      endVoice(s, "Đã dừng kiểm tra.");
      return;
    }
    if (s.stopping) return;
    s.stopping = true;
    voiceMessage("Đang xử lý kết quả…");
    deadline(s, 8000, () => finishRecognition(s));
    try {
      s.rec.stop();
    } catch {
      finishRecognition(s);
    }
    return;
  }
  const API = recognitionAPI();
  if (!API) {
    voiceMessage("Trình duyệt chưa hỗ trợ nhận diện. Hãy ghi âm để nghe lại.");
    return;
  }
  const s = beginVoice("recognize");
  if (!s) return;
  recognitionState = "đang chờ";
  try {
    const rec = (s.rec = new API());
    rec.lang = "zh-CN";
    rec.continuous = false;
    rec.interimResults = true;
    try {
      rec.maxAlternatives = 5;
    } catch {}
    const active = (fn) => (e) => {
      if (voiceSession === s) fn(e);
    };
    rec.onstart = active(() => {
      if (!s.stopping) voiceMessage("Micro đã sẵn sàng. Mời bạn phát âm.");
    });
    rec.onaudiostart = active(() => {
      s.audio = true;
      micState = "đã mở kênh âm thanh";
      if (!s.stopping) {
        deadline(s, 25000);
        voiceMessage("Đang lắng nghe, mời bạn phát âm.");
      }
    });
    rec.onsoundstart = active(() => {
      s.sound = true;
      micState = "đã phát hiện âm thanh";
      voiceInfo();
    });
    rec.onspeechstart = active(() => {
      s.speech = true;
      micState = "đã nhận được giọng nói";
      voiceMessage("Đã nhận được giọng nói.");
    });
    rec.onspeechend = active(() => {
      if (!s.final) {
        voiceMessage(
          "Đang xử lý kết quả…" +
            (s.partial ? " " + s.partial.map((g) => g[0]).join("") : ""),
        );
        if (!s.stopping) deadline(s, 12000);
      }
    });
    rec.onresult = active((e) => {
      s.received = true;
      // Web Speech sends a snapshot. A blank interim tail must not discard a final word.
      const rows = Array.from(e.results || [], (r) => ({
        final: r.isFinal === true,
        group: Array.from(r, (a) => a.transcript?.trim()).filter(
          (t) => t && /[\p{L}\p{N}]/u.test(t),
        ),
      })).filter((r) => r.group.length);
      if (!rows.length) return;
      const finals = rows.filter((r) => r.final).map((r) => r.group);
      if (finals.length) s.final = finals;
      if (rows.some((r) => !r.final)) {
        s.partial = rows.map((r) => r.group);
        recognitionState = "có kết quả tạm";
        voiceMessage("Tạm nghe được · " + s.partial.map((g) => g[0]).join(""));
        return;
      }
      s.partial = null;
      recognitionState = "đã trả văn bản";
      voiceMessage("Đã có kết quả.");
      displayMatch(s);
      deadline(s, 4000, () => finishRecognition(s));
    });
    rec.onerror = active((e) => finishRecognition(s, e.error));
    rec.onend = active(() => {
      s.ended = true;
      finishRecognition(s);
    });
    rec.start();
  } catch (e) {
    voiceFailure(s, e.name);
  }
}
function finishRecognition(s, code) {
  if (voiceSession !== s) return;
  recognitionState =
    (s.partial
      ? "có kết quả tạm"
      : s.final
        ? "đã trả văn bản"
        : s.received
          ? "kết quả rỗng hoặc chỉ có dấu câu"
          : "không trả văn bản") + (code ? " (" + code + ")" : "");
  const reason = s.received
    ? "Trình duyệt trả kết quả trống hoặc không có chữ hay số."
    : s.speech || s.sound
      ? "Đã phát hiện âm thanh nhưng dịch vụ không trả văn bản."
      : s.audio
        ? "Kênh micro đã mở nhưng dịch vụ không trả văn bản."
        : "";
  const error = code
    ? (voiceErrors[code] || "Nhận diện thất bại, vui lòng thử lại.") +
      " (" +
      code +
      ")"
    : "";
  if (s.final || s.partial) {
    endVoice(
      s,
      [
        s.partial
          ? "Kết quả còn tạm thời. Tỷ lệ có thể thay đổi khi thử lại."
          : "",
        error,
      ]
        .filter(Boolean)
        .join(" ") || "Đã nhận được văn bản.",
    );
    displayMatch(s);
  } else
    endVoice(
      s,
      [
        reason,
        error || voiceErrors["no-speech"],
        "Từ ngắn có thể không được trình duyệt nhận ra.",
      ].join(" "),
    );
}
async function captureVoice(record) {
  if (voiceSession) {
    const s = voiceSession;
    if (s.kind === "record" && s.writer?.state === "recording") s.writer.stop();
    else if (s.kind === "record" && !s.writer) endVoice(s, "Đã hủy ghi âm.");
    return;
  }
  const Context = window.AudioContext || window.webkitAudioContext;
  if (
    !navigator.mediaDevices?.getUserMedia ||
    !(record ? window.MediaRecorder : Context)
  ) {
    voiceMessage(
      "Trình duyệt không hỗ trợ thao tác này. Kiểm tra HTTPS hoặc thử trình duyệt khác.",
    );
    return;
  }
  const s = beginVoice(record ? "record" : "test");
  if (!s) return;
  try {
    if (!record) {
      s.context = new Context();
      s.context.resume().catch((e) => voiceFailure(s, e.name));
    }
    const stream = await navigator.mediaDevices.getUserMedia({ audio: true });
    if (voiceSession !== s) {
      stream.getTracks().forEach((t) => t.stop());
      return;
    }
    s.stream = stream;
    micState = "đã cấp quyền";
    if (record) {
      clearClip();
      const writer = (s.writer = new MediaRecorder(stream)),
        chunks = [];
      writer.ondataavailable = (e) => {
        if (e.data.size) chunks.push(e.data);
      };
      writer.onerror = (e) => voiceFailure(s, e.error?.name || "audio-capture");
      writer.onstop = () => {
        if (voiceSession !== s) return;
        if (!chunks.length) {
          voiceFailure(s, "audio-capture");
          return;
        }
        const clip = $("voiceClip");
        voiceURL = URL.createObjectURL(
          new Blob(chunks, { type: chunks[0].type || writer.mimeType }),
        );
        clip.src = voiceURL;
        clip.hidden = false;
        endVoice(s, "Bấm phát để nghe lại rồi so với giọng mẫu.");
      };
      writer.start();
      voiceMessage("Đang ghi âm trên thiết bị, tối đa 20 giây.");
      deadline(s, 20000, () => {
        if (writer.state === "recording") writer.stop();
        deadline(s, 3000);
      });
      return;
    }
    const meter = s.context.createAnalyser();
    s.context.createMediaStreamSource(stream).connect(meter);
    const samples = new Uint8Array(meter.fftSize);
    voiceMessage("Đã cấp quyền. Hãy nói trong 5 giây để kiểm tra tín hiệu.");
    s.interval = setInterval(() => {
      meter.getByteTimeDomainData(samples);
      if (samples.some((v) => Math.abs(v - 128) > 4)) {
        micState = "đã cấp quyền, có tín hiệu";
        endVoice(
          s,
          "Micro có tín hiệu âm thanh. Bấm nói để thử dịch vụ nhận diện.",
        );
      }
    }, 100);
    deadline(s, 5000, () => {
      micState = "đã cấp quyền, chưa thấy tín hiệu";
      endVoice(s, "Chưa đo được âm thanh. Kiểm tra micro và thử nói gần hơn.");
    });
  } catch (e) {
    voiceFailure(s, e.name);
  }
}
