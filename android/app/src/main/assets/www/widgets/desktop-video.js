// Bounded, paired WebM playback. The caller owns the AbortController and widget permission.
const TYPES = { vp8: 'video/webm; codecs="vp8"', h264: 'video/mp4; codecs="avc1.42E028"' };
export const desktopVideoSupported = (codec = 'vp8') => typeof MediaSource !== 'undefined' && !!TYPES[codec] && MediaSource.isTypeSupported(TYPES[codec]);
const once = (target, event, signal) => new Promise((resolve, reject) => {
  const clean = () => { target.removeEventListener(event, done); target.removeEventListener('error', fail); signal.removeEventListener('abort', abort); };
  const done = () => { clean(); resolve(); };
  const fail = () => { clean(); reject(new Error('Video decoder failed')); };
  const abort = () => { clean(); reject(new DOMException('Aborted', 'AbortError')); };
  if (signal.aborted) { abort(); return; }
  target.addEventListener(event, done, { once: true }); target.addEventListener('error', fail, { once: true }); signal.addEventListener('abort', abort, { once: true });
});
export async function streamDesktopVideo(video, url, headers, signal, codec = 'vp8') {
  const type = TYPES[codec]; if (!desktopVideoSupported(codec)) throw new Error('Unsupported video codec');
  const media = new MediaSource(), objectUrl = URL.createObjectURL(media);
  let reader = null, buffer = null;
  video.src = objectUrl;
  const cancel = () => { if (reader) reader.cancel().catch(() => {}); };
  signal.addEventListener('abort', cancel, { once: true });
  try {
    await once(media, 'sourceopen', signal);
    const response = await fetch(url, { headers, signal, cache: 'no-store' });
    if (!response.ok || !response.body?.getReader) throw new Error('Video stream unavailable');
    reader = response.body.getReader(); buffer = media.addSourceBuffer(type);
    while (!signal.aborted) {
      let deadline;
      let packet;
      try {
        packet = await Promise.race([reader.read(), new Promise((_, reject) => { deadline = setTimeout(() => reject(new Error('Video stream stalled')), 5000); })]);
      } finally { clearTimeout(deadline); }
      const { value, done } = packet;
      if (done) throw new Error('Video stream ended');
      if (!value?.byteLength) continue;
      if (buffer.updating) await once(buffer, 'updateend', signal);
      buffer.appendBuffer(value); await once(buffer, 'updateend', signal);
      if (buffer.buffered.length) {
        const end = buffer.buffered.end(buffer.buffered.length - 1);
        if (end - video.currentTime > .45) video.currentTime = Math.max(buffer.buffered.start(0), end - .15);
        if (video.paused && !signal.aborted) video.play().catch(() => {});
        // Keep only a short history; do not accumulate a recording in memory.
        if (video.currentTime > 3 && buffer.buffered.start(0) < video.currentTime - 2) {
          buffer.remove(0, video.currentTime - 2); await once(buffer, 'updateend', signal);
        }
      }
    }
  } finally {
    signal.removeEventListener('abort', cancel);
    if (reader) { try { await reader.cancel(); } catch (_) {} }
    try { if (buffer?.updating) buffer.abort(); } catch (_) {}
    video.pause(); video.removeAttribute('src'); video.load(); URL.revokeObjectURL(objectUrl);
  }
}
