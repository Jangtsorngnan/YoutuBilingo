import { createServer } from "node:http";
import { readFile } from "node:fs/promises";
import { buildPlayer } from "./build-player.mjs";

await buildPlayer();
const files = new Map([["/", ["../字幕工作台.html", "text/html; charset=utf-8"]],
  ["/player.html", ["../extension/player.html", "text/html; charset=utf-8"]],
  ["/player.css", ["../extension/player.css", "text/css; charset=utf-8"]],
  ["/player-bundle.js", ["../extension/player-bundle.js", "text/javascript; charset=utf-8"]]]);
createServer(async (request, response) => {
  const entry = files.get(new URL(request.url, "http://127.0.0.1").pathname);
  if (!entry) { response.writeHead(404); response.end(); return; }
  try { response.writeHead(200, { "Content-Type": entry[1], "Cache-Control": "no-store" }); response.end(await readFile(new URL(entry[0], import.meta.url))); }
  catch { response.writeHead(500); response.end(); }
}).listen(8766, "127.0.0.1", () => console.log("字幕工作台预览：http://127.0.0.1:8766/；仅本机可访问"));
