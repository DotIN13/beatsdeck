#!/usr/bin/env node
/* ============================================================
   BeatsDeck renderer — drive a beat deck headlessly and render
   a narrated mp4 (screen + audio), captions and chapters.

     node cli/render.mjs <talk/index.html> [--out DIR] [--tts stub]
                          [--width 1920] [--height 1080] [--fps 60]
   ============================================================ */
import { chromium } from "playwright";
import http from "node:http";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { assembleVideo, buildAudio, mux, writeVtt, writeChapters, probeDuration } from "./compose.mjs";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const REPO_ROOT = path.resolve(__dirname, "..", "..");      // dir containing talks/ and beatsdeck/

/* ---------- args ---------- */
const argv = process.argv.slice(2);
const opts = { tts: "stub", width: 1920, height: 1080, fps: 60, scale: 1 };
let htmlArg = null;
for (let i = 0; i < argv.length; i++) {
  const a = argv[i];
  if (a === "--out") opts.out = argv[++i];
  else if (a === "--tts") opts.tts = argv[++i];
  else if (a === "--width") opts.width = +argv[++i];
  else if (a === "--height") opts.height = +argv[++i];
  else if (a === "--fps") opts.fps = +argv[++i];
  else if (a === "--scale") opts.scale = +argv[++i];
  else if (a === "--max-beats") opts.maxBeats = +argv[++i];
  else if (!a.startsWith("--")) htmlArg = a;
}
if (!htmlArg) { console.error("usage: node cli/render.mjs <talk/index.html> [--out DIR] [--tts stub]"); process.exit(1); }

const htmlPath = path.resolve(htmlArg);
const talkDir = path.dirname(htmlPath);
const outDir = path.resolve(opts.out || path.join(talkDir, "out"));
const framesDir = path.join(outDir, "frames");
fs.rmSync(framesDir, { recursive: true, force: true });
fs.mkdirSync(framesDir, { recursive: true });
const audioDir = path.join(outDir, "audio");
fs.mkdirSync(audioDir, { recursive: true });

/* ---------- tiny static server (repo root) ---------- */
const CT = { ".html": "text/html", ".js": "text/javascript", ".mjs": "text/javascript", ".css": "text/css", ".png": "image/png", ".jpg": "image/jpeg", ".svg": "image/svg+xml", ".json": "application/json", ".md": "text/plain", ".woff2": "font/woff2", ".ico": "image/x-icon" };
function serve(root) {
  const server = http.createServer((req, res) => {
    let p = decodeURIComponent((req.url || "/").split("?")[0]);
    if (p.endsWith("/")) p += "index.html";
    const fp = path.join(root, p);
    if (!fp.startsWith(root)) { res.writeHead(403); return res.end(); }
    fs.readFile(fp, (err, data) => {
      if (err) { res.writeHead(404); return res.end("not found"); }
      res.writeHead(200, { "Content-Type": CT[path.extname(fp).toLowerCase()] || "application/octet-stream" });
      res.end(data);
    });
  });
  return new Promise((r) => server.listen(0, "127.0.0.1", () => r({ server, port: server.address().port })));
}

/* ---------- transcript parser ---------- */
function parseTranscript(md) {
  const re = /<action\s+beat="([^"]+)"[^>]*>/g;
  const items = [];
  let m, last = null;
  while ((m = re.exec(md))) {
    if (last) last.end = m.index;
    last = { beat: m[1], start: re.lastIndex, end: md.length };
    items.push(last);
  }
  for (const it of items) {
    const text = md.slice(it.start, it.end).split("\n")
      .map((l) => l.trim())
      .filter((l) => l && !l.startsWith("#") && !l.startsWith("---") && !l.startsWith("<action") && !l.startsWith("|") && !l.startsWith("```"))
      .map((l) => l.replace(/^>\s?/, ""))
      .join(" ")
      .replace(/\*\*(.*?)\*\*/g, "$1").replace(/\*(.*?)\*/g, "$1")
      .replace(/`([^`]*)`/g, "$1").replace(/\[(.*?)\]\((.*?)\)/g, "$1")
      .replace(/\s+/g, " ").trim();
    it.text = text;
  }
  return items.map((i) => ({ beat: i.beat, text: i.text }));
}

const log = (...a) => console.log("·", ...a);

(async () => {
  const { server, port } = await serve(REPO_ROOT);
  const url = "http://127.0.0.1:" + port + "/" + path.relative(REPO_ROOT, htmlPath).split(path.sep).join("/");
  log("serving", REPO_ROOT, "->", url);

  const browser = await chromium.launch({ args: ["--force-color-profile=srgb", "--hide-scrollbars"] });

  /* ---------- Phase A: discover beats + transcript ---------- */
  const ctxA = await browser.newContext({ viewport: { width: opts.width, height: opts.height }, deviceScaleFactor: 1 });
  const pageA = await ctxA.newPage();
  await pageA.goto(url, { waitUntil: "load" });
  await pageA.waitForFunction(() => window.beatsdeck && window.beatsdeck.totalBeats > 0, null, { timeout: 30000 });
  await pageA.evaluate(() => window.beatsdeck.ready.then(() => true));
  let beats = await pageA.evaluate(() => window.beatsdeck.beats());
  const meta = await pageA.evaluate(() => window.beatsdeck.meta());
  await ctxA.close();
  log("beats:", beats.length, "| slides:", new Set(beats.map((b) => b.slideIndex)).size, "|", meta.title || meta.id);

  /* ---------- transcript: parse + validate ---------- */
  const tPath = path.join(talkDir, meta.transcript || "transcript.md");
  let cues = parseTranscript(fs.readFileSync(tPath, "utf8"));
  const a = beats.map((b) => b.id), b2 = cues.map((c) => c.beat);
  const mismatch = a.length !== b2.length || a.some((id, i) => id !== b2[i]);
  if (mismatch) {
    console.error("\nTRANSCRIPT/BEAT MISMATCH (" + a.length + " beats vs " + b2.length + " cues):");
    const n = Math.max(a.length, b2.length);
    for (let i = 0; i < n; i++) if (a[i] !== b2[i]) console.error("  #" + i + "  beat=" + (a[i] || "—") + "  cue=" + (b2[i] || "—"));
    await browser.close(); server.close(); process.exit(1);
  }
  log("transcript OK — 1:1 with beats");

  if (opts.maxBeats && opts.maxBeats < beats.length) {
    beats = beats.slice(0, opts.maxBeats);
    cues = cues.slice(0, opts.maxBeats);
    log("preview: limiting to first " + beats.length + " beats");
  }

  /* ---------- TTS (pluggable; default stub) ---------- */
  const ttsMod = await import(pathToFileURL(path.join(__dirname, "tts", opts.tts + ".mjs")).href);
  const ttsSegs = await ttsMod.default(cues.map((c) => ({ beat: c.beat, text: c.text })), { audioDir });
  const durByBeat = Object.fromEntries(ttsSegs.map((s) => [s.beat, s.duration]));
  const clipByBeat = Object.fromEntries(ttsSegs.map((s) => [s.beat, s.clip || null]));
  log("tts:", opts.tts, "— narration", ttsSegs.reduce((t, s) => t + s.duration, 0).toFixed(1) + "s");

  /* ---------- Phase B: drive + screencast ---------- */
  const ctxB = await browser.newContext({ viewport: { width: opts.width, height: opts.height }, deviceScaleFactor: 1 });
  const page = await ctxB.newPage();
  await page.goto(url, { waitUntil: "load" });
  await page.waitForFunction(() => window.beatsdeck && window.beatsdeck.totalBeats > 0, null, { timeout: 30000 });
  await page.evaluate(() => window.beatsdeck.ready.then(() => true));
  await page.evaluate(() => { window.beatsdeck.setMode("record"); });
  await page.evaluate(() => window.beatsdeck.reset());
  await page.waitForTimeout(250);

  const cdp = await ctxB.newCDPSession(page);
  const frames = [];
  cdp.on("Page.screencastFrame", async (e) => {
    frames.push({ buf: Buffer.from(e.data, "base64"), ts: e.metadata.timestamp });
    try { await cdp.send("Page.screencastFrameAck", { sessionId: e.sessionId }); } catch {}
  });
  await cdp.send("Page.startScreencast", { format: "jpeg", quality: 80, maxWidth: opts.width, maxHeight: opts.height, everyNthFrame: 1 });

  const PAD = 0.45;
  const segs = [];
  let offset = 0;
  for (const b of beats) {
    const t0 = Date.now();
    await page.evaluate((id) => window.beatsdeck.goToBeat(id), b.id);
    const animS = (Date.now() - t0) / 1000;
    const narr = (durByBeat[b.id] || 1.6) * opts.scale;
    const seg = Math.max(narr, animS) + PAD;
    await page.waitForTimeout(Math.max(PAD, seg - animS) * 1000);
    segs.push({ beat: b.id, slideIndex: b.slideIndex, label: b.label, kind: b.kind, start: offset, dur: seg, narrDur: narr, clip: clipByBeat[b.id], text: (cues.find((c) => c.beat === b.id) || {}).text || "" });
    offset += seg;
  }
  const total = offset;
  await cdp.send("Page.stopScreencast");
  await page.waitForTimeout(300);
  await browser.close();
  server.close();
  log("recorded", frames.length, "frames |", total.toFixed(1) + "s timeline");
  if (!frames.length) { console.error("no frames captured"); process.exit(1); }

  /* ---------- assemble video (normalize frame durations to timeline) ---------- */
  const base = frames[0].ts;
  const frameList = frames.map((f, k) => {
    const file = path.join(framesDir, "f" + String(k).padStart(5, "0") + ".jpg");
    fs.writeFileSync(file, f.buf);
    const dur = k < frames.length - 1 ? frames[k + 1].ts - frames[k].ts : Math.max(0.1, total - (f.ts - base));
    return { file, dur: Math.max(0.001, dur) };
  });
  const videoMp4 = path.join(outDir, "_video.mp4");
  log("encoding video…");
  await assembleVideo(frameList, path.join(outDir, "_frames.txt"), videoMp4, opts.fps);

  /* ---------- audio + mux ---------- */
  const audioWav = path.join(outDir, "_audio.wav");
  await buildAudio(segs, total, audioWav, outDir);
  const talkMp4 = path.join(outDir, "talk.mp4");
  log("muxing…");
  await mux(videoMp4, audioWav, talkMp4);

  /* ---------- captions, chapters, manifest ---------- */
  writeVtt(path.join(outDir, "talk.vtt"), segs);
  const chapters = segs.filter((s, i) => i === 0 || s.kind === "transition").map((s) => ({ start: s.start, title: s.label || s.beat }));
  writeChapters(path.join(outDir, "chapters.txt"), chapters);
  fs.writeFileSync(path.join(outDir, "manifest.json"), JSON.stringify({ meta, fps: opts.fps, width: opts.width, height: opts.height, total, beats: segs.map((s) => ({ beat: s.beat, start: +s.start.toFixed(3), dur: +s.dur.toFixed(3), narrDur: +s.narrDur.toFixed(3), kind: s.kind, label: s.label })) }, null, 2));

  /* ---------- cleanup + report ---------- */
  for (const f of [videoMp4, audioWav, path.join(outDir, "_frames.txt")]) fs.rmSync(f, { force: true });
  fs.rmSync(framesDir, { recursive: true, force: true });
  const dur = await probeDuration(talkMp4);
  const size = (fs.statSync(talkMp4).size / 1024 / 1024).toFixed(1);
  console.log("\n✓ rendered " + path.relative(process.cwd(), talkMp4));
  console.log("  " + size + " MB · " + (dur ? dur.toFixed(1) + "s" : "?") + " · " + opts.width + "×" + opts.height + "@" + opts.fps);
  console.log("  + talk.vtt (" + segs.filter((s) => s.text).length + " cues) · chapters.txt (" + chapters.length + ") · manifest.json");
})().catch((e) => { console.error(e); process.exit(1); });
