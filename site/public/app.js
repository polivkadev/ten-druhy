// Recorder for "Hej Druhý" takes: records up to 3 s per take, converts to 16 kHz mono 16-bit WAV
// in the browser, and sends the takes to /api/recordings. Strings come from window.T (per language).
(() => {
  const T = window.T || {};
  const $ = (id) => document.getElementById(id);
  const form = $("rec"); if (!form) return;
  const recBtn = $("recbtn"), sendBtn = $("sendbtn"), list = $("takes");
  const recState = $("recstate"), sendState = $("sendstate");
  const age = $("age"), parentRow = $("parentrow");
  const MAX_TAKES = 12, TAKE_MS = 3000;
  const takes = []; // { wav: Blob, url: string }
  let stream = null, recorder = null, timer = null;

  age.addEventListener("change", () => { parentRow.hidden = age.value !== "under-15"; });

  function wavFrom(samples, rate) {
    const buf = new ArrayBuffer(44 + samples.length * 2), v = new DataView(buf);
    const w = (o, s) => [...s].forEach((c, i) => v.setUint8(o + i, c.charCodeAt(0)));
    w(0, "RIFF"); v.setUint32(4, 36 + samples.length * 2, true); w(8, "WAVE"); w(12, "fmt ");
    v.setUint32(16, 16, true); v.setUint16(20, 1, true); v.setUint16(22, 1, true);
    v.setUint32(24, rate, true); v.setUint32(28, rate * 2, true); v.setUint16(32, 2, true); v.setUint16(34, 16, true);
    w(36, "data"); v.setUint32(40, samples.length * 2, true);
    for (let i = 0; i < samples.length; i++) {
      const s = Math.max(-1, Math.min(1, samples[i]));
      v.setInt16(44 + i * 2, s < 0 ? s * 0x8000 : s * 0x7fff, true);
    }
    return new Blob([buf], { type: "audio/wav" });
  }

  async function toWav16k(blob) {
    const ctx = new AudioContext();
    const decoded = await ctx.decodeAudioData(await blob.arrayBuffer());
    ctx.close();
    const len = Math.min(Math.ceil(decoded.duration * 16000), 16000 * 4);
    const off = new OfflineAudioContext(1, len, 16000);
    const src = off.createBufferSource(); src.buffer = decoded; src.connect(off.destination); src.start();
    const out = (await off.startRendering()).getChannelData(0);
    let peak = 0; for (const x of out) peak = Math.max(peak, Math.abs(x));
    return { wav: wavFrom(out, 16000), peak };
  }

  function render() {
    list.replaceChildren(...takes.map((t, i) => {
      const li = document.createElement("li");
      li.append(`${T.take} ${i + 1}`);
      const play = document.createElement("button"); play.type = "button"; play.textContent = T.play;
      play.onclick = () => new Audio(t.url).play();
      const del = document.createElement("button"); del.type = "button"; del.textContent = T.del;
      del.onclick = () => { URL.revokeObjectURL(t.url); takes.splice(i, 1); render(); };
      li.append(play, del); return li;
    }));
    sendBtn.disabled = takes.length === 0;
  }

  async function start() {
    if (takes.length >= MAX_TAKES) { recState.textContent = T.max; return; }
    try {
      stream = stream || await navigator.mediaDevices.getUserMedia({ audio: { echoCancellation: false, noiseSuppression: false, autoGainControl: false } });
    } catch { recState.textContent = T.mic; return; }
    const chunks = [];
    recorder = new MediaRecorder(stream);
    recorder.ondataavailable = (e) => e.data.size && chunks.push(e.data);
    recorder.onstop = async () => {
      clearTimeout(timer);
      recBtn.textContent = T.start; recBtn.classList.remove("rec");
      try {
        const { wav, peak } = await toWav16k(new Blob(chunks, { type: recorder.mimeType }));
        if (peak < 0.02) { recState.textContent = T.quiet; return; }
        takes.push({ wav, url: URL.createObjectURL(wav) }); render();
        recState.textContent = T.ready;
      } catch { recState.textContent = T.fail; }
    };
    recorder.start();
    recBtn.textContent = T.stop; recBtn.classList.add("rec");
    recState.textContent = T.recording;
    timer = setTimeout(() => recorder && recorder.state === "recording" && recorder.stop(), TAKE_MS);
  }

  recBtn.addEventListener("click", () => {
    if (recorder && recorder.state === "recording") recorder.stop(); else start();
  });

  form.addEventListener("submit", async (e) => {
    e.preventDefault();
    if (!takes.length) { sendState.textContent = T.none; return; }
    if (!$("consent").checked) { sendState.textContent = T.consent; return; }
    if (age.value === "under-15" && !$("parent").checked) { sendState.textContent = T.parent; return; }
    const fd = new FormData();
    takes.forEach((t, i) => fd.append(`take-${i + 1}`, t.wav, `take-${i + 1}.wav`));
    fd.append("consent", "yes");
    fd.append("parent", $("parent").checked ? "yes" : "no");
    for (const k of ["voice", "age", "distance"]) fd.append(k, $(k).value);
    fd.append("lang", document.documentElement.lang);
    sendBtn.disabled = true; sendState.textContent = T.sending;
    try {
      const r = await fetch("/api/recordings", { method: "POST", body: fd });
      const j = await r.json().catch(() => ({}));
      if (r.status === 429) { sendState.textContent = T.rate; sendBtn.disabled = false; return; }
      if (!r.ok || !j.ok) { sendState.textContent = T.fail; sendBtn.disabled = false; return; }
      takes.splice(0).forEach((t) => URL.revokeObjectURL(t.url)); render();
      sendState.textContent = T.thanks.replace("{id}", j.id);
    } catch { sendState.textContent = T.fail; sendBtn.disabled = false; }
  });
})();
