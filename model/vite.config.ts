import {defineConfig, type Connect} from 'vite';
import fs from 'node:fs';
import path from 'node:path';

// Dev-server endpoints for the compose / annotation page (compose.html):
//   the game screenshots in ../resources are served as /images/...
//   GET  /__list?dir=images|scenes|formations   file names (JSON names without .json)
//   GET/POST /__formation?name=x    read/save editable model formations
//   POST /__scene?name=x             write scenes/x.json (the request body)
//   POST /__scene?name=x&from=y      write scenes/x.json and remove scenes/y.json (rename)
//   POST /__save?name=x              write ../renders/x.png
const ROOT = import.meta.dirname;
const IMAGES = path.resolve(ROOT, '../resources/images');
const SCENES = path.resolve(ROOT, 'scenes');
const FORMATIONS = path.resolve(ROOT, 'formations');
const RENDERS = path.resolve(ROOT, '../renders');

const safe = (s: string | null, fallback: string) => (s || fallback).replace(/[^\w.-]/g, '_');

const body = (req: Connect.IncomingMessage) =>
  new Promise<Buffer>((resolve) => {
    const chunks: Buffer[] = [];
    req.on('data', (c: Buffer) => chunks.push(c));
    req.on('end', () => resolve(Buffer.concat(chunks)));
  });

export default defineConfig({
  publicDir: '../resources',
  build: {rolldownOptions: {input: {model: path.join(ROOT, 'index.html'), compose: path.join(ROOT, 'compose.html')}}},
  // scene files are written by the page itself: don't reload it when they change
  server: {watch: {ignored: ['**/scenes/**', '**/formations/**']}},
  plugins: [
    {
      name: 'compose-files',
      configureServer(server) {
        server.middlewares.use('/__list', (req, res) => {
          const url = new URL(req.url ?? '/', 'http://local');
          const kind = url.searchParams.get('dir');
          const scenes = kind === 'scenes' || kind === 'formations';
          const dir = kind === 'formations' ? FORMATIONS : scenes ? SCENES : IMAGES;
          fs.mkdirSync(dir, {recursive: true});
          const names = scenes
            ? fs.readdirSync(dir).filter((f) => f.endsWith('.json')).map((f) => f.slice(0, -5))
            : fs.readdirSync(dir).filter((f) => /\.(jpe?g|png|webp)$/i.test(f));
          res.setHeader('content-type', 'application/json');
          res.end(JSON.stringify(names.sort()));
        });
        // Named, versioned editable formations; no silent overwrite.
        server.middlewares.use('/__formation', async (req, res) => {
          const url = new URL(req.url ?? '/', 'http://local');
          const name = url.searchParams.get('name') ?? '';
          const send = (code: number, message: string) => { res.statusCode = code; res.end(message); };
          if (!/^[\p{L}\p{N}_-]{1,80}$/u.test(name)) { send(400, 'Invalid name: use letters, digits, _ or -'); return; }
          const file = path.join(FORMATIONS, name + '.json');
          try {
            if (req.method === 'GET') {
              if (!fs.existsSync(file)) { send(404, 'Formation not found'); return; }
              res.setHeader('content-type', 'application/json; charset=utf-8');
              res.end(fs.readFileSync(file)); return;
            }
            if (req.method !== 'POST') { send(405, 'Method not allowed'); return; }
            const data = await body(req);
            if (data.length > 1024 * 1024) { send(413, 'Formation too large'); return; }
            let parsed;
            try { parsed = JSON.parse(data.toString('utf8')); } catch { send(400, 'Invalid JSON'); return; }
            if (parsed?.version !== 1 || parsed.name !== name || !Array.isArray(parsed.figures) || !parsed.figures.length || parsed.figures.length > 30) {
              send(400, 'Invalid formation'); return;
            }
            fs.mkdirSync(FORMATIONS, {recursive: true});
            try { fs.writeFileSync(file, data, {flag: 'wx'}); }
            catch (e) {
              if ((e as NodeJS.ErrnoException).code === 'EEXIST') { send(409, 'Name already exists; choose a new name'); return; }
              throw e;
            }
            send(200, 'formations/' + name + '.json');
          } catch { send(500, 'Formation I/O failed'); }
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
