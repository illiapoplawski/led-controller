// Web Bluetooth only works on https or localhost, so serve the page locally.
import { createServer } from 'node:http';
import { readFile } from 'node:fs/promises';

const FILES = {
  '/': ['index.html', 'text/html'],
  '/app.js': ['app.js', 'text/javascript'],
  '/fade.js': ['fade.js', 'text/javascript'],
  '/strip.js': ['strip.js', 'text/javascript'],
};
const PORT = 8065;

const server = createServer(async (req, res) => {
  const file = FILES[req.url.split('?')[0]];
  if (!file) return res.writeHead(404).end();
  const body = await readFile(new URL(`docs/${file[0]}`, import.meta.url));
  res.writeHead(200, { 'Content-Type': `${file[1]}; charset=utf-8`, 'Cache-Control': 'no-store' }).end(body);
});
server.on('error', (e) => {
  console.error(e.code === 'EADDRINUSE' ? `Already running: http://localhost:${PORT}` : e);
  process.exitCode = 1;
});
server.listen(PORT, '127.0.0.1', () =>
  console.log(`Open http://localhost:${PORT} in Edge or Chrome. Leave this window open.`));
