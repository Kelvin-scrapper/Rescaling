// Live H.264 conversion of Rescaling clip videos.
//
// Rescaling stores clips as H.265 (HEVC) MP4, which many browsers (Chrome on
// most Windows PCs) cannot play. When the browser can't, the dashboard asks
// for /devices/clip-stream instead: ffmpeg reads the clip from Rescaling,
// converts it to 540p H.264 as it goes, and the bytes go straight to the
// browser. Nothing is written to disk.
//
// <video> can't send an Authorization header, so instead of a login token the
// link carries an HMAC of the Rescaling URL: only URLs this API handed to a
// signed-in user can be streamed, and they stop working when Rescaling's own
// signed link expires (within the hour).
const crypto = require('crypto');
const { spawn } = require('child_process');

const ASSET_HOST = 'https://assets.rescaling.ai/';
const MAX_RUNNING = Number(process.env.CLIP_CONVERSIONS) || 3;
let running = 0;

// FFMPEG_PATH if set; else the bundled ffmpeg-static binary (a dev
// dependency, for local runs on Windows); else `ffmpeg` on the PATH (the
// Docker image installs it).
function ffmpegPath() {
  if (process.env.FFMPEG_PATH) return process.env.FFMPEG_PATH;
  try {
    return require('ffmpeg-static') || 'ffmpeg';
  } catch {
    return 'ffmpeg';
  }
}

const secret = () => process.env.JWT_SECRET;
const sign = (url) => crypto.createHmac('sha256', secret()).update(`clip:${url}`).digest('base64url');

function streamPath(url) {
  if (!url || !url.startsWith(ASSET_HOST)) return null;
  return `/devices/clip-stream?u=${encodeURIComponent(url)}&s=${sign(url)}`;
}

function validSignature(url, sig) {
  const want = Buffer.from(sign(url));
  const got = Buffer.from(String(sig || ''));
  return want.length === got.length && crypto.timingSafeEqual(want, got);
}

// GET /devices/clip-stream?u=<rescaling url>&s=<signature>
function clipStream(req, res) {
  const url = typeof req.query.u === 'string' ? req.query.u : '';
  if (!url.startsWith(ASSET_HOST)) return res.status(400).json({ error: 'Not a Rescaling clip link' });
  if (!validSignature(url, req.query.s)) return res.status(403).json({ error: 'Invalid clip link' });
  const expires = Number(new URL(url).searchParams.get('Expires'));
  if (expires && expires * 1000 < Date.now()) return res.status(410).json({ error: 'Clip link expired: reopen the clip' });
  if (running >= MAX_RUNNING) {
    res.set('Retry-After', '10');
    return res.status(503).json({ error: 'Too many videos converting right now, try again in a moment' });
  }

  running += 1;
  let done = false;
  const finish = () => { if (!done) { done = true; running -= 1; } };

  const ff = spawn(ffmpegPath(), [
    '-hide_banner', '-loglevel', 'error',
    '-i', url,
    '-an',
    '-vf', 'scale=-2:540',
    '-c:v', 'libx264', '-preset', 'veryfast', '-crf', '27', '-pix_fmt', 'yuv420p',
    '-movflags', 'frag_keyframe+empty_moov+default_base_moof',
    '-f', 'mp4', 'pipe:1',
  ], { stdio: ['ignore', 'pipe', 'pipe'] });

  let stderr = '';
  ff.stderr.on('data', (d) => { stderr = (stderr + d).slice(-2000); });

  ff.on('error', (err) => {
    finish();
    console.warn('[clips] ffmpeg could not start:', err.code || err.message);
    if (!res.headersSent) {
      res.status(501).json({ error: 'Video conversion is not available on this server (ffmpeg is not installed)' });
    } else res.end();
  });

  // Send headers only once ffmpeg produces output, so a failure before that
  // still gets a proper error status.
  ff.stdout.once('data', (chunk) => {
    res.writeHead(200, { 'Content-Type': 'video/mp4', 'Cache-Control': 'no-store' });
    res.write(chunk);
    ff.stdout.pipe(res);
  });

  ff.on('close', (code) => {
    finish();
    if (code && code !== 255) console.warn(`[clips] ffmpeg exited ${code}: ${stderr.trim().split('\n').pop() || ''}`);
    if (!res.headersSent) res.status(502).json({ error: 'Could not convert this clip' });
    else res.end();
  });

  // Viewer closed the clip or moved on: stop converting.
  res.on('close', () => { if (ff.exitCode === null) ff.kill('SIGKILL'); });
}

module.exports = { streamPath, clipStream, validSignature };
