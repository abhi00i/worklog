// One microphone stream per conversation: a live level for the sound bar, noise suppression,
// and a decision on when the speaker has finished. Nothing here may wait for ever.

const within = <T,>(ms: number, p: Promise<T>, message: string) =>
  Promise.race([p, new Promise<T>((_, no) => setTimeout(() => no(new Error(message)), ms))]);

export async function openMic(onLevel: (v: number) => void) {
  const context = new AudioContext(); // made at once, while the tap still counts
  context.resume().catch(() => {});
  const asked = navigator.mediaDevices.getUserMedia({ audio: { noiseSuppression: true, echoCancellation: true, autoGainControl: true, channelCount: 1 } });
  const stream = await within(15000, asked, "The microphone did not open. Allow it for this site and tap Speak again.");
  const meter = context.createAnalyser();
  meter.fftSize = 1024;
  context.createMediaStreamSource(stream).connect(meter);
  const data = new Float32Array(meter.fftSize);
  let now = 0;
  let listen: ((v: number) => void) | null = null;
  const tick = setInterval(() => {
    meter.getFloatTimeDomainData(data);
    now = Math.sqrt(data.reduce((s, v) => s + v * v, 0) / data.length);
    onLevel(Math.min(1, now * 12));
    listen?.(now);
  }, 100);
  const type = ["audio/webm;codecs=opus", "audio/mp4", "audio/ogg"].find((t) => MediaRecorder.isTypeSupported(t)) ?? "";
  let current: MediaRecorder | null = null;

  return {
    name: stream.getAudioTracks()[0]?.label ?? "",
    /** Resolves with the recording, or null if nobody spoke. */
    turn: (onReady: () => void, confirm: boolean) => new Promise<Blob | null>((done) => {
      const rec = new MediaRecorder(stream, type ? { mimeType: type } : undefined);
      const chunks: Blob[] = [];
      const recent: number[] = [];
      let peak = 0, max = 0, loud = 0, silent = 0, time = 0, spoke = false;
      let guard: ReturnType<typeof setTimeout>;
      current = rec;
      const finish = () => { listen = null; clearTimeout(guard); if (rec.state !== "inactive") rec.stop(); };
      rec.ondataavailable = (e) => chunks.push(e.data);
      // A soft voice must not be thrown away: the task is sent if there was any sound, and the speech
      // service decides. A level of exactly 0 means the meter is not working. Yes/no needs clear speech.
      rec.onstop = () => done(spoke || max === 0 || max > (confirm ? 0.012 : 0.004) ? new Blob(chunks, { type: rec.mimeType }) : null);
      context.resume().catch(() => {}); // phones may pause it while the app is talking
      rec.start();
      onReady();
      guard = setTimeout(finish, 12000);
      listen = (v) => {
        time += 100;
        max = Math.max(max, v);
        recent.push(v);
        if (recent.length > 30) recent.shift();
        // the quietest recent moment is the room noise; speech has to stand clear of it
        const speaking = v > Math.max(0.008, Math.min(...recent) * 2.2, peak * 0.25);
        if (speaking) { loud += 100; silent = 0; peak = Math.max(peak, v); spoke = loud >= 100; /* a quick "yes" may be a single sample */ }
        else silent += 100;
        if ((spoke && silent >= (confirm ? 900 : 1300)) || (!spoke && time >= 7000)) finish();
      };
    }),
    close: () => {
      listen = null;
      clearInterval(tick);
      if (current && current.state !== "inactive") { current.onstop = null; current.stop(); }
      stream.getTracks().forEach((t) => t.stop());
      context.close().catch(() => {});
      onLevel(0);
    },
  };
}

export async function transcribe(audio: Blob, lang: string, confirm: boolean): Promise<string> {
  const r = await within(20000, fetch(`/api/voice/transcribe?lang=${lang.slice(0, 2)}&confirm=${confirm}`, {
    method: "POST", credentials: "same-origin",
    headers: { "Content-Type": audio.type, "X-Requested-With": "worklog" }, body: audio,
  }), "The speech service is too slow");
  if (!r.ok) throw new Error("The speech service did not respond");
  return (await r.json()).text;
}
