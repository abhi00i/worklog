// Records one spoken turn with noise suppression and decides when the speaker has finished.
// The microphone stays open for the whole conversation, so later turns start at once.

export async function openMic() {
  const stream = await navigator.mediaDevices.getUserMedia({ audio: { noiseSuppression: true, echoCancellation: true, autoGainControl: true, channelCount: 1 } });
  const context = new AudioContext();
  await context.resume();
  const meter = context.createAnalyser();
  meter.fftSize = 1024;
  context.createMediaStreamSource(stream).connect(meter);
  const data = new Float32Array(meter.fftSize);
  const level = () => {
    meter.getFloatTimeDomainData(data);
    return Math.sqrt(data.reduce((s, v) => s + v * v, 0) / data.length);
  };
  const type = ["audio/webm;codecs=opus", "audio/mp4", "audio/ogg"].find((t) => MediaRecorder.isTypeSupported(t)) ?? "";
  let current: MediaRecorder | null = null;
  let timer: ReturnType<typeof setInterval> | undefined;

  return {
    name: stream.getAudioTracks()[0]?.label ?? "",
    /** Resolves with the recording, or null if nobody spoke. */
    turn: (onReady: () => void) => new Promise<Blob | null>((done) => {
      const rec = new MediaRecorder(stream, type ? { mimeType: type } : undefined);
      const chunks: Blob[] = [];
      let floor = Math.min(level(), 0.03), peak = 0, loud = 0, silent = 0, time = 0, spoke = false;
      current = rec;
      rec.ondataavailable = (e) => chunks.push(e.data);
      rec.onstop = () => { clearInterval(timer); done(spoke ? new Blob(chunks, { type: rec.mimeType }) : null); };
      rec.start();
      onReady();
      timer = setInterval(() => {
        const v = level();
        time += 100;
        // speech is clearly above the room noise, and not far below the speaker's own loudest
        const speaking = v > Math.max(0.015, floor * 2.5, peak * 0.2);
        if (speaking) { loud += 100; silent = 0; peak = Math.max(peak, v); if (loud >= 200) spoke = true; }
        else { silent += 100; floor = floor * 0.9 + v * 0.1; }
        if ((spoke && silent >= 1200) || (!spoke && time >= 7000) || time >= 15000) rec.stop();
      }, 100);
    }),
    close: () => {
      clearInterval(timer);
      if (current && current.state !== "inactive") { current.onstop = null; current.stop(); }
      stream.getTracks().forEach((t) => t.stop());
      context.close().catch(() => {});
    },
  };
}

export async function transcribe(audio: Blob, lang: string, confirm: boolean): Promise<string> {
  const r = await fetch(`/api/voice/transcribe?lang=${lang.slice(0, 2)}&confirm=${confirm}`, {
    method: "POST", credentials: "same-origin",
    headers: { "Content-Type": audio.type, "X-Requested-With": "worklog" }, body: audio,
  });
  if (!r.ok) throw new Error("The speech service did not respond");
  return (await r.json()).text;
}
