import {defineConfig, type Connect} from 'vite';
import fs from 'node:fs';
import path from 'node:path';

// Dev-server endpoints for the compose / annotation page (compose.html):
//   the game screenshots in ../resources are served as /images/...
//   GET  /__list?dir=images|scenes   file names (scenes without .json)
//   POST /__scene?name=x             write scenes/x.json (the request body)
//   POST /__scene?name=x&from=y      write scenes/x.json and remove scenes/y.json (rename)
//   POST /__save?name=x              write ../renders/x.png
const IMAGES = path.resolve(__dirname, '../resources/images');
const SCENES = path.resolve(__dirname, 'scenes');
const RENDERS = path.resolve(__dirname, '../renders');

const safe = (s: string | null, fallback: string) => (s || fallback).replace(/[^\w.-]/g, '_');

const body = (req: Connect.IncomingMessage) =>
  new Promise<Buffer>((resolve) => {
    const chunks: Buffer[] = [];
    req.on('data', (c: Buffer) => chunks.push(c));
    req.on('end', () => resolve(Buffer.concat(chunks)));
  });

export default defineConfig({
  publicDir: '../resources',
  // scene files are written by the page itself: don't reload it when they change
  server: {watch: {ignored: ['**/scenes/**']}},
  plugins: [
    {
      name: 'compose-files',
      configureServer(server) {
        server.middlewares.use('/__list', (req, res) => {
          const url = new URL(req.url ?? '/', 'http://local');
          const scenes = url.searchParams.get('dir') === 'scenes';
          const dir = scenes ? SCENES : IMAGES;
          fs.mkdirSync(dir, {recursive: true});
          const names = scenes
            ? fs.readdirSync(dir).filter((f) => f.endsWith('.json')).map((f) => f.slice(0, -5))
            : fs.readdirSync(dir).filter((f) => /\.(jpe?g|png|webp)$/i.test(f));
          res.setHeader('content-type', 'application/json');
          res.end(JSON.stringify(names.sort()));
        });
        server.middlewares.use('/__scene', async (req, res) => {
          if (req.method !== 'POST') {
            res.statusCode = 405;
            res.end();
            return;
          }
          const url = new URL(req.url ?? '/', 'http://local');
          const name = safe(url.searchParams.get('name'), 'scene');
          const from = url.searchParams.get('from');
          fs.mkdirSync(SCENES, {recursive: true});
          const file = path.join(SCENES, `${name}.json`);
          fs.writeFileSync(file, await body(req));
          if (from && safe(from, '') !== name) fs.rmSync(path.join(SCENES, `${safe(from, '')}.json`), {force: true});
          res.end(file);
        });
        server.middlewares.use('/__save', async (req, res) => {
          if (req.method !== 'POST') {
            res.statusCode = 405;
            res.end();
            return;
          }
          const url = new URL(req.url ?? '/', 'http://local');
          const name = safe(url.searchParams.get('name'), 'render');
          fs.mkdirSync(RENDERS, {recursive: true});
          const file = path.join(RENDERS, name.endsWith('.png') ? name : `${name}.png`);
          fs.writeFileSync(file, await body(req));
          res.end(file);
        });
      },
    },
  ],
});
