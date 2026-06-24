/* BeatsDeck — composition helpers (ffmpeg, captions, chapters) */
import { spawn } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import ffmpegPath from "ffmpeg-static";

export function ff(args) {
  return new Promise((resolve, reject) => {
    const p = spawn(ffmpegPath, args, { stdio: ["ignore", "ignore", "pipe"] });
    let err = "";
    p.stderr.on("data", (d) => { err += d.toString(); });
    p.on("error", reject);
    p.on("close", (code) => (code === 0 ? resolve() : reject(new Error("ffmpeg exited " + code + "\n" + err.slice(-1500)))));
  });
}

/* Assemble a variable-fps stream of jpeg frames into a CFR H.264 mp4.
   frames: [{ file, dur }] (dur in seconds, already normalized). */
export async function assembleVideo(frames, listFile, outMp4, fps) {
  const lines = [];
  for (const f of frames) {
    lines.push("file '" + f.file.replace(/\\/g, "/") + "'");
    lines.push("duration " + f.dur.toFixed(4));
  }
  // concat demuxer needs the final file repeated (last duration is otherwise ignored)
  if (frames.length) lines.push("file '" + frames[frames.length - 1].file.replace(/\\/g, "/") + "'");
  fs.writeFileSync(listFile, lines.join("\n"));
  await ff([
    "-y", "-f", "concat", "-safe", "0", "-i", listFile,
    "-vf", "fps=" + fps + ",format=yuv420p",
    "-c:v", "libx264", "-preset", "medium", "-crf", "20",
    outMp4,
  ]);
}

export async function buildSilentAudio(outWav, seconds) {
  await ff([
    "-y", "-f", "lavfi", "-i", "anullsrc=channel_layout=stereo:sample_rate=44100",
    "-t", seconds.toFixed(3), "-c:a", "pcm_s16le", outWav,
  ]);
}

/* Build an audio track from per-beat clips placed at segment starts,
   padded with silence to each segment length. Falls back to full silence
   when no clips are present (stub TTS). segs: [{ start, dur, clip? }] */
export async function buildAudio(segs, total, outWav, workDir) {
  const haveClips = segs.some((s) => s.clip);
  if (!haveClips) { await buildSilentAudio(outWav, total); return; }
  // amix each clip at its offset over a silent bed
  const inputs = ["-f", "lavfi", "-t", total.toFixed(3), "-i", "anullsrc=channel_layout=stereo:sample_rate=44100"];
  const filters = [];
  const labels = ["[0:a]"];
  let idx = 1;
  for (const s of segs) {
    if (!s.clip) continue;
    inputs.push("-i", s.clip);
    filters.push(`[${idx}:a]adelay=${Math.round(s.start * 1000)}|${Math.round(s.start * 1000)}[a${idx}]`);
    labels.push(`[a${idx}]`);
    idx++;
  }
  filters.push(`${labels.join("")}amix=inputs=${labels.length}:normalize=0[mix]`);
  await ff(["-y", ...inputs, "-filter_complex", filters.join(";"), "-map", "[mix]", "-t", total.toFixed(3), "-c:a", "pcm_s16le", outWav]);
}

export async function mux(videoMp4, audioWav, outMp4) {
  await ff(["-y", "-i", videoMp4, "-i", audioWav, "-c:v", "copy", "-c:a", "aac", "-b:a", "160k", "-shortest", outMp4]);
}

/* Read media duration by parsing ffmpeg stderr (avoids an ffprobe dependency). */
export function probeDuration(file) {
  return new Promise((resolve) => {
    const p = spawn(ffmpegPath, ["-i", file], { stdio: ["ignore", "ignore", "pipe"] });
    let err = "";
    p.stderr.on("data", (d) => { err += d.toString(); });
    p.on("close", () => {
      const m = err.match(/Duration:\s*(\d+):(\d+):(\d+\.\d+)/);
      resolve(m ? (+m[1]) * 3600 + (+m[2]) * 60 + parseFloat(m[3]) : null);
    });
  });
}

function fmt(s, sep) {
  const h = Math.floor(s / 3600), m = Math.floor((s % 3600) / 60), sec = s % 60;
  return String(h).padStart(2, "0") + ":" + String(m).padStart(2, "0") + sep + sec.toFixed(3).padStart(6, "0");
}

export function writeVtt(file, cues) {
  let out = "WEBVTT\n\n";
  cues.forEach((c, i) => {
    if (!c.text) return;
    out += (i + 1) + "\n" + fmt(c.start, ":") + " --> " + fmt(c.start + c.narrDur, ":") + "\n" + c.text + "\n\n";
  });
  fs.writeFileSync(file, out);
}

export function writeChapters(file, chapters) {
  const out = chapters.map((c) => fmt(c.start, ":").slice(0, 8) + "  " + c.title).join("\n") + "\n";
  fs.writeFileSync(file, out);
}
