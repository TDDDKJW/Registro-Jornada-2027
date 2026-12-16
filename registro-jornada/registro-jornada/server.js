// Servidor de Registro de Jornada. Sin dependencias: node server.js
const http = require('http'), fs = require('fs'), path = require('path'), crypto = require('crypto');
const PORT = process.env.PORT || 3000;
const ADMIN_TOKEN = process.env.ADMIN_TOKEN || 'cambia-este-token';
const DATA = path.join(__dirname, 'data');
const LOG = path.join(DATA, 'registros.jsonl');
const CFG = path.join(DATA, 'config.json');
const FOTOS = path.join(DATA, 'fotos');
const PUB = path.join(__dirname, 'public');
const CERO = '0'.repeat(64);
const sha = s => crypto.createHash('sha256').update(s).digest('hex');

fs.mkdirSync(DATA, { recursive: true });
fs.mkdirSync(FOTOS, { recursive: true });
if (!fs.existsSync(CFG)) fs.writeFileSync(CFG, JSON.stringify({
  maquinas: ['Excavadora 01', 'Retroexcavadora 02', 'Motoconformadora 03'],
  operadores: { OP001: { nombre: 'Operador Demo', pin: '1234' } }
}, null, 2));
if (!fs.existsSync(LOG)) fs.writeFileSync(LOG, '');
const config = () => JSON.parse(fs.readFileSync(CFG, 'utf8'));

const hashRegistro = r => sha(JSON.stringify([r.id, r.operador, r.maquina, r.tipo, r.ts, r.tzo,
  r.lat, r.lon, r.prec, r.nota, r.seq, r.prev, r.offset, r.edadOffset, r.fotoTs, r.fotoHash]));

let filas = [], porOperador = {}, ids = new Set(), ultimoServidor = CERO;
function cargar() {
  filas = fs.readFileSync(LOG, 'utf8').split('\n').filter(Boolean).map(l => JSON.parse(l));
  porOperador = {}; ids = new Set(); ultimoServidor = CERO;
  for (const f of filas) {
    ids.add(f.id);
    porOperador[f.operador] = { seq: f.seq, hash: f.hash, ts: f.ts };
    ultimoServidor = f.shash;
  }
}
cargar();

function aceptar(op, r, ahora) {
  if (ids.has(r.id)) return { ok: true, repetido: true };
  const est = porOperador[op] || { seq: 0, hash: CERO, ts: null };
  if (r.operador !== op) return { ok: false, motivo: 'operador distinto' };
  if (r.seq !== est.seq + 1) return { ok: false, motivo: `secuencia esperada ${est.seq + 1}, llegó ${r.seq}` };
  if (r.prev !== est.hash) return { ok: false, motivo: 'cadena rota (prev no coincide)' };
  if (hashRegistro(r) !== r.hash) return { ok: false, motivo: 'hash inválido (registro alterado)' };
  const t = Date.parse(r.ts);
  if (isNaN(t)) return { ok: false, motivo: 'fecha inválida' };
  const esJornada = r.tipo === 'ENTRADA' || r.tipo === 'SALIDA';
  if (esJornada && !/^[0-9a-f]{64}$/.test(r.fotoHash || '')) return { ok: false, motivo: 'falta la foto del registro' };
  const alertas = [];
  if (esJornada) {
    const tf = r.fotoTs ? Date.parse(r.fotoTs) : NaN;
    if (isNaN(tf)) alertas.push('FOTO_SIN_FECHA');
    else if (Math.abs(tf - t) > 120000) alertas.push('FOTO_DESFASE');
  }
  if (t > ahora + 120000) alertas.push('FECHA_FUTURA');
  if (est.ts && t < Date.parse(est.ts)) alertas.push('RETROCESO_RELOJ');
  if (r.tipo !== 'ACUERDO' && r.lat == null) alertas.push('SIN_GPS');
  const fila = { ...r, recibido: new Date(ahora).toISOString(), retrasoSeg: Math.round((ahora - t) / 1000), alertas, sprev: ultimoServidor };
  fila.shash = sha(ultimoServidor + JSON.stringify(fila));
  fs.appendFileSync(LOG, JSON.stringify(fila) + '\n');
  filas.push(fila); ids.add(r.id); ultimoServidor = fila.shash;
  porOperador[op] = { seq: r.seq, hash: r.hash, ts: r.ts };
  return { ok: true };
}

function verificar() {
  let sprev = CERO; const opEst = {}; const errores = [];
  filas.forEach((f, i) => {
    const { shash, ...resto } = f;
    if (f.sprev !== sprev || sha(sprev + JSON.stringify(resto)) !== shash) errores.push(`línea ${i + 1}: cadena del servidor rota`);
    sprev = shash;
    const e = opEst[f.operador] || { seq: 0, hash: CERO };
    if (f.seq !== e.seq + 1 || f.prev !== e.hash) errores.push(`línea ${i + 1}: cadena de ${f.operador} rota`);
    if (hashRegistro(f) !== f.hash) errores.push(`línea ${i + 1}: registro alterado`);
    opEst[f.operador] = { seq: f.seq, hash: f.hash };
  });
  let fotosFaltantes = 0;
  for (const f of filas) {
    if (!f.fotoHash) continue;
    const fp = path.join(FOTOS, f.id + '.jpg');
    if (!fs.existsSync(fp)) { fotosFaltantes++; continue; }
    if (sha(fs.readFileSync(fp)) !== f.fotoHash) errores.push(`foto de ${f.id}: no coincide con su hash (alterada)`);
  }
  return { registros: filas.length, integro: errores.length === 0, fotosFaltantes, errores };
}

const esc = s => String(s ?? '').replace(/[&<>"]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));
const csv = () => {
  const cols = ['operador', 'seq', 'tipo', 'maquina', 'ts', 'tzo', 'lat', 'lon', 'prec', 'nota', 'fotoTs', 'fotoHash', 'recibido', 'retrasoSeg', 'alertas', 'hash'];
  const q = v => '"' + String(Array.isArray(v) ? v.join('|') : v ?? '').replace(/"/g, '""') + '"';
  return '\uFEFF' + [cols.join(','), ...filas.map(f => cols.map(c => q(f[c])).join(','))].join('\n');
};

const MIME = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript', '.json': 'application/json', '.svg': 'image/svg+xml' };
const json = (res, code, o) => { res.writeHead(code, { 'Content-Type': 'application/json', 'Cache-Control': 'no-store' }); res.end(JSON.stringify(o)); };
const cuerpo = req => new Promise((ok, no) => { let b = ''; req.on('data', d => { b += d; if (b.length > 2e6) req.destroy(); }); req.on('end', () => { try { ok(JSON.parse(b || '{}')); } catch (e) { no(e); } }); });
const auth = (c, id, pin) => c.operadores[id] && c.operadores[id].pin === String(pin);

http.createServer(async (req, res) => {
  const u = new URL(req.url, 'http://x');
  try {
    if (u.pathname === '/api/hora') return json(res, 200, { ahora: Date.now() });
    if (req.method === 'POST' && u.pathname === '/api/registro') {
      const { id, nombre, pin } = await cuerpo(req);
      const idLimpio = String(id || '').trim().toUpperCase().replace(/[^A-Z0-9_-]/g, '');
      const nombreLimpio = String(nombre || '').trim();
      const pinLimpio = String(pin || '').trim();
      if (!idLimpio || idLimpio.length < 2) return json(res, 400, { error: 'El ID debe tener al menos 2 letras o números.' });
      if (!nombreLimpio) return json(res, 400, { error: 'Escribe tu nombre completo.' });
      if (!/^\d{4,6}$/.test(pinLimpio)) return json(res, 400, { error: 'El PIN debe ser de 4 a 6 números.' });
      const c = config();
      if (c.operadores[idLimpio]) return json(res, 409, { error: 'Ese ID ya está ocupado. Elige otro.' });
      c.operadores[idLimpio] = { nombre: nombreLimpio, pin: pinLimpio };
      fs.writeFileSync(CFG, JSON.stringify(c, null, 2));
      return json(res, 200, { id: idLimpio, nombre: nombreLimpio, maquinas: c.maquinas, ahora: Date.now(), ultimo: { seq: 0, hash: CERO } });
    }
    if (req.method === 'POST' && u.pathname === '/api/login') {
      const { id, pin } = await cuerpo(req), c = config();
      if (!auth(c, id, pin)) return json(res, 401, { error: 'ID o PIN incorrecto' });
      return json(res, 200, { nombre: c.operadores[id].nombre, maquinas: c.maquinas, ahora: Date.now(), ultimo: porOperador[id] || { seq: 0, hash: CERO } });
    }
    if (req.method === 'POST' && u.pathname === '/api/foto') {
      const c = config(), id = req.headers['x-id'], rid = u.searchParams.get('id') || '';
      if (!auth(c, id, req.headers['x-pin'])) return json(res, 401, { error: 'ID o PIN incorrecto' });
      if (!/^[0-9a-f-]{36}$/.test(rid)) return json(res, 400, { error: 'id inválido' });
      const fila = filas.find(f => f.id === rid);
      if (!fila || fila.operador !== id) return json(res, 404, { error: 'registro no encontrado (envía primero el registro)' });
      const bufs = []; let n = 0;
      for await (const d of req) { n += d.length; if (n > 4e6) return json(res, 413, { error: 'foto muy grande' }); bufs.push(d); }
      const foto = Buffer.concat(bufs);
      if (sha(foto) !== fila.fotoHash) return json(res, 422, { error: 'la foto no coincide con el registro' });
      const fp = path.join(FOTOS, rid + '.jpg');
      if (!fs.existsSync(fp)) fs.writeFileSync(fp, foto, { flag: 'wx' });
      return json(res, 200, { ok: true });
    }
    if (req.method === 'POST' && u.pathname === '/api/sync') {
      const { id, pin, registros = [] } = await cuerpo(req), c = config();
      if (!auth(c, id, pin)) return json(res, 401, { error: 'ID o PIN incorrecto' });
      const ahora = Date.now(), aceptados = [], rechazados = [];
      for (const r of registros.sort((a, b) => a.seq - b.seq)) {
        const x = aceptar(id, r, ahora);
        x.ok ? aceptados.push(r.id) : rechazados.push({ id: r.id, motivo: x.motivo });
        if (!x.ok) break;
      }
      return json(res, 200, { aceptados, rechazados, ahora });
    }
    if (u.pathname.startsWith('/admin')) {
      if (u.searchParams.get('token') !== ADMIN_TOKEN) { res.writeHead(401); return res.end('No autorizado'); }
      if (u.pathname === '/admin.csv') { res.writeHead(200, { 'Content-Type': 'text/csv; charset=utf-8', 'Content-Disposition': 'attachment; filename="registro-jornada.csv"' }); return res.end(csv()); }
      if (u.pathname.startsWith('/admin/foto/')) {
        const rid = u.pathname.split('/').pop().replace(/[^0-9a-f-]/g, ''), fp = path.join(FOTOS, rid + '.jpg');
        if (!fs.existsSync(fp)) { res.writeHead(404); return res.end('Sin foto'); }
        res.writeHead(200, { 'Content-Type': 'image/jpeg', 'Cache-Control': 'private, no-store' }); return fs.createReadStream(fp).pipe(res);
      }
      if (u.pathname === '/admin/verificar') return json(res, 200, verificar());
      const v = verificar(), t = u.searchParams.get('token');
      const filasHtml = [...filas].reverse().slice(0, 500).map(f => `<tr class="${f.alertas.length ? 'al' : ''}"><td>${esc(f.operador)}</td><td>${esc(f.tipo)}</td><td>${esc(f.maquina)}</td><td>${esc(f.ts)}</td><td>${esc(f.fotoTs || '—')}</td><td>${f.fotoHash ? `<a href="/admin/foto/${esc(f.id)}?token=${encodeURIComponent(t)}" target=_blank>ver</a>` : '—'}</td><td>${esc(f.recibido)}</td><td>${f.retrasoSeg}s</td><td>${f.lat != null ? esc(f.lat + ', ' + f.lon) : '—'}</td><td>${esc(f.alertas.join(', '))}</td></tr>`).join('');
      res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' });
      return res.end(`<!doctype html><meta charset=utf-8><meta name=viewport content="width=device-width,initial-scale=1"><title>Admin · Registro de jornada</title><style>body{font:14px system-ui;margin:16px}table{border-collapse:collapse;width:100%}td,th{border:1px solid #ccc;padding:4px 6px;text-align:left}.al{background:#fff3cd}.ok{color:#0a7d33}.mal{color:#b00020}</style><h1>Registro de jornada</h1><p>Integridad de la cadena: <b class="${v.integro ? 'ok' : 'mal'}">${v.integro ? 'ÍNTEGRA' : 'ROTA'}</b> (${v.registros} registros, ${v.fotosFaltantes} fotos por llegar) · <a href="/admin.csv?token=${encodeURIComponent(t)}">Descargar CSV</a></p>${v.errores.map(e => `<p class=mal>${esc(e)}</p>`).join('')}<div style="overflow-x:auto"><table><tr><th>Operador<th>Tipo<th>Máquina<th>Hora del celular<th>Hora de la foto<th>Foto<th>Recibido por servidor<th>Retraso<th>GPS<th>Alertas</tr>${filasHtml}</table></div>`);
    }
    let p = u.pathname === '/' ? '/index.html' : u.pathname;
    const f = path.normalize(path.join(PUB, p));
    if (!f.startsWith(PUB) || !fs.existsSync(f) || fs.statSync(f).isDirectory()) { res.writeHead(404); return res.end('No encontrado'); }
    res.writeHead(200, { 'Content-Type': MIME[path.extname(f)] || 'application/octet-stream', 'Cache-Control': 'no-cache' });
    fs.createReadStream(f).pipe(res);
  } catch (e) { json(res, 400, { error: 'solicitud inválida' }); }
}).listen(PORT, () => console.log(`Registro de jornada en http://localhost:${PORT}  (admin: /admin?token=${ADMIN_TOKEN})`));
