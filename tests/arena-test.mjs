// Повторяемые проверки совместимости «Супергерои: 20 миссий» с IU Arena.
// Запуск:  cd tests && npm i && npm test            (проверяет ../index.html)
//          node arena-test.mjs путь/к/index.html     (проверить другой файл, напр. чистую копию коммита)
// Оригинал для сравнения берётся из git: ORIG_REF (по умолчанию 4de349d — версия до правок для Arena).
// Код тестов не входит в игру. IUArena в разделе «прогресс» — ЛОКАЛЬНАЯ ИМИТАЦИЯ, не стенд IU.
import { chromium } from 'playwright';
import fs from 'node:fs';
import path from 'node:path';
import { execSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(HERE, '..');
const ARENA_FILE = path.resolve(process.argv[2] || path.join(ROOT, 'index.html'));
const ORIG_REF = process.env.ORIG_REF || '4de349d';
const ORIGINAL = execSync(`git show ${ORIG_REF}:index.html`, { cwd: ROOT }).toString('utf8');
const ARENA = fs.readFileSync(ARENA_FILE, 'utf8');
const OUT = path.join(HERE, 'out');
fs.mkdirSync(OUT, { recursive: true });

const results = [];
async function step(name, fn, onFail) {
  const t = Date.now();
  try { const note = await fn(); results.push(['PASS', name, note || '']); console.log('PASS', name, note || ''); }
  catch (e) { results.push(['FAIL', name, String(e.message || e).split('\n')[0]]); console.log('FAIL', name, e.message); if (onFail) await onFail(); }
  finally { if (Date.now() - t > 20000) console.log('   (' + ((Date.now() - t) / 1000 | 0) + ' c)'); }
}
const assert = (c, m) => { if (!c) throw Error(m); };

// ---------- 1. Статика файла для Arena ----------
async function staticChecks() {
  await step('статика: размер ≤ 16 МиБ, UTF-8', () => {
    const size = Buffer.byteLength(ARENA);
    assert(size < 16 * 1024 * 1024, 'size ' + size);
    assert(/<meta charset="utf-8">/i.test(ARENA), 'charset');
    return size + ' байт';
  });
  await step('статика: локальные ссылки существуют, регистр точный, файлов ≤ 96', () => {
    const refs = [...ARENA.matchAll(/\s(?:src|href)=["']?([^"'\s>]+)/gi), ...ARENA.matchAll(/url\(\s*["']?([^"')]+)/gi)]
      .map(m => m[1]).filter(u => !u.startsWith('data:') && !u.startsWith('#'));
    const dir = path.dirname(ARENA_FILE);
    for (const r of refs) {
      assert(!/^[a-z]+:|^\/\//i.test(r), 'внешняя ссылка ' + r);
      assert(!/\s/.test(r) && /^[\x21-\x7e]+$/.test(r), 'имя файла ' + r);
      const parts = r.split('/'); let d = dir;
      for (const p of parts) { assert(fs.readdirSync(d).includes(p), 'нет файла (или регистр) ' + r); d = path.join(d, p); }
    }
    assert(refs.length + 1 <= 96, 'files');
    return (refs.length + 1) + ' файл(ов)';
  });
  await step('статика: нет сети, eval, модулей, iframe, форм, воркеров', () => {
    const bad = [[/https?:\/\//, 'абсолютный URL'], [/\bfetch\s*\(/, 'fetch'], [/WebSocket/, 'WebSocket'], [/XMLHttpRequest/, 'XHR'],
      [/\beval\s*\(/, 'eval'], [/new\s+Function/, 'new Function'], [/\bWorker\s*\(/, 'Worker'], [/serviceWorker/, 'serviceWorker'],
      [/<iframe/i, 'iframe'], [/<form/i, 'form'], [/\bimport\s*\(/, 'import()'], [/^\s*import\s/m, 'import'], [/type=["']?module/i, 'module'],
      [/<script[^>]*\basync\b/i, 'async script'], [/setTimeout\(\s*["'`]/, 'строковый таймер'], [/<link[^>]*(manifest|preconnect|icon)/i, 'manifest/preconnect/icon'],
      [/window\.open|location\.href\s*=/, 'переход']];
    const found = bad.filter(([re]) => re.test(ARENA)).map(b => b[1]);
    assert(!found.length, found.join(', '));
  });
  await step('статика: data-iu-start и IUArenaTest на месте', () => {
    assert(/data-iu-start/.test(ARENA), 'data-iu-start');
    assert(/globalThis\.IUArenaTest\s*=/.test(ARENA), 'IUArenaTest');
    assert(/iuPlaying/.test(ARENA), 'iuPlaying');
  });
}

// ---------- 2. checkLaunch из справки IU (без изменений) ----------
async function checkLaunch(browser, html, touch) {
  const viewport = touch ? {width:390,height:844} : {width:1280,height:720}
  const ctx = await browser.newContext({viewport, hasTouch:touch, isMobile:touch, offline:true, serviceWorkers:'block'})
  try {
    const page = await ctx.newPage(), issues = []
    page.setDefaultTimeout(5000)
    page.on('pageerror', e => issues.push(e.name))
    page.on('dialog', d => { issues.push('dialog'); d.dismiss().catch(()=>{}) })
    await ctx.route('**/*', route => { issues.push('external'); return route.abort() })
    await page.setContent('<meta name="viewport" content="width=device-width, initial-scale=1"><body style="margin:0"><iframe sandbox="allow-scripts allow-pointer-lock" style="border:0;width:100vw;height:100vh"></iframe>')
    const [f] = await Promise.all([
      page.waitForEvent('framenavigated', {predicate: frame => frame.url()==='about:srcdoc'}),
      page.locator('iframe').evaluate((f, code) => { f.srcdoc = code }, html)
    ])
    await f.waitForLoadState()
    const state = () => f.evaluate(async () => {
      const value = await globalThis.IUArenaTest.state()
      if (!['string','number','boolean'].includes(typeof value)) throw Error('state')
      return String(value).slice(0,512)
    })
    const before = await state()
    const start = f.locator('[data-iu-start]').first()
    const r = await start.count() ? await start.boundingBox() : null
    const x = r ? r.x+r.width/2 : viewport.width/2
    const y = r ? r.y+r.height/2 : viewport.height/2
    if (touch) await page.touchscreen.tap(x,y)
    else { await page.mouse.click(x,y); await page.keyboard.press('ArrowRight') }
    await page.waitForTimeout(700)
    if (before === await state()) issues.push('input')
    if (await f.evaluate(() => document.documentElement.scrollWidth > innerWidth+5)) issues.push('width')
    if (issues.length) throw Error(viewport.width+' '+issues.join(', '))
    return before + ' → ' + await state()
  } finally { await ctx.close() }
}

// ---------- 3. checkParity из задания (без изменений) ----------
async function checkParity(original, arena) {
  async function inspect(page) {
    const controls = await page.evaluate(() => Array.from(
      document.querySelectorAll('button,select,[role="button"]')
    ).filter(e => e.checkVisibility({visibilityProperty:true,opacityProperty:true}))
      .map(e => (e.id || e.getAttribute('aria-label') || e.innerText.trim()) +
        (e.options ? '/' + e.options.length : '') + (e.disabled ? '/disabled' : '')));
    const cdp = await page.context().newCDPSession(page);
    const gl = [];
    try {
      for (const type of ['WebGLRenderingContext','WebGL2RenderingContext']) {
        const {result} = await cdp.send('Runtime.evaluate',{expression:'window.'+type+'?.prototype'});
        if (!result.objectId) continue;
        const {objects} = await cdp.send('Runtime.queryObjects',{prototypeObjectId:result.objectId});
        const list = await cdp.send('Runtime.callFunctionOn',{
          objectId:objects.objectId,returnByValue:true,
          functionDeclaration:'function(){return this.filter(g => !g.isContextLost() && g.canvas?.isConnected && g.canvas.checkVisibility({visibilityProperty:true,opacityProperty:true})).map(g => g.canvas.id || "canvas")}'
        });
        if (list.exceptionDetails) throw Error('Cannot inspect WebGL');
        gl.push(...list.result.value.map(id => type + '/' + id));
      }
    } finally { await cdp.detach(); }
    return [...gl,...controls];
  }
  const expected = await inspect(original), actual = await inspect(arena);
  if (!expected.length) throw Error('Add checks for this scene');
  const missing = expected.filter(key => {
    const i = actual.indexOf(key);
    if (i < 0) return true;
    actual.splice(i,1);
    return false;
  });
  if (missing.length) throw Error('Compare with original: ' + missing.join(', '));
}

// ---------- помощники ----------
// Программный WebGL в тестовом Chromium даёт ~8–14 кадров/с; шаг игры ограничен 0,033 с, поэтому удержания длиннее.
const HOLD = 2000;
const VPS = { desktop: { viewport: { width: 1280, height: 720 }, touch: false }, mobile: { viewport: { width: 390, height: 844 }, touch: true } };

async function open(browser, html, vpName, host, init) {
  const { viewport, touch } = VPS[vpName];
  const ctx = await browser.newContext({ viewport, hasTouch: touch, isMobile: touch, serviceWorkers: 'block' });
  if (init) await init(ctx);
  const errors = [];
  await ctx.route('**/*', r => {
    const u = r.request().url();
    if (u === `http://${host}/` || u === `http://${host}/index.html`) return r.fulfill({ body: html, contentType: 'text/html; charset=utf-8' });
    errors.push('external ' + u); return r.abort();
  });
  const page = await ctx.newPage();
  page.on('pageerror', e => errors.push('pageerror ' + e.message));
  page.on('console', m => { if (m.type() === 'error') errors.push('console ' + m.text()); });
  page.on('dialog', d => { errors.push('dialog'); d.dismiss().catch(() => {}); });
  await page.goto(`http://${host}/`);
  await page.waitForTimeout(400);
  return { ctx, page, errors, touch, viewport };
}
const press = async (w, loc) => { const l = w.page.locator(loc).first(); await l.scrollIntoViewIfNeeded(); w.touch ? await l.tap() : await l.click(); };
const g = (w, fn, arg) => w.page.evaluate(fn, arg); // только чтение состояния игры
const running = w => g(w, () => run);
// В настоящем браузере первый Esc снимает захват указателя и не доходит до страницы.
// Программный Esc в headless Chromium захват не снимает, поэтому повторяем поведение браузера через exitPointerLock.
const browserEsc = w => w.page.evaluate(() => { if (document.pointerLockElement) { document.exitPointerLock(); return true; } return false; });
async function backToMenu(w) {
  for (let k = 0; k < 3 && await running(w); k++) { if (!await browserEsc(w)) await w.page.keyboard.press('Escape'); await w.page.waitForTimeout(150); }
  if (await g(w, () => !run && document.getElementById('menu').style.display === 'none')) { // экран результата: нажатие → меню
    if (w.touch) { const T = await touchApi(w); await T.drag(3, 200, 600, 0, 0); await T.detach(); } else await w.page.mouse.click(640, 360);
    await w.page.waitForTimeout(200);
  }
  assert(!await running(w), 'не вышли в меню');
  await w.page.evaluate(() => { const m = document.getElementById('menu'); m.scrollTop = 0; });
}
async function both(O, A, fn) { return Promise.all([fn(O), fn(A)]); }
const recover = (O, A) => both(O, A, w => backToMenu(w).catch(() => {}));
async function scene(O, A, vp, name) {
  await both(O, A, w => w.page.waitForTimeout(250));
  await O.page.screenshot({ path: path.join(OUT, `${vp}-${name}-original.png`) });
  await A.page.screenshot({ path: path.join(OUT, `${vp}-${name}-arena.png`) });
  await checkParity(O.page, A.page);
}
const objs = w => g(w, () => [MS[MI][2], STARS.length, RG.length, DRS.length, !!EN, !!PER, !!HOSP, !!BEAC, MO.night || 0, MO.fog || 0, MO.grav || 1, MO.time || 0].join('|'));
const snap = w => g(w, () => ({ x: P.x, y: P.y, z: P.z, yaw, pit, vy: V.y, tr: TR.length, rope: !!rope, msg, lock: document.pointerLockElement === gcv, res, run }));

// Касания через CDP (настоящий сенсорный ввод в Chromium)
async function touchApi(w) {
  const cdp = await w.ctx.newCDPSession(w.page);
  const active = new Map();
  const send = (type, changed) => cdp.send('Input.dispatchTouchEvent', { type, touchPoints: type === 'touchEnd' || type === 'touchCancel' ? [...active.values()] : [...active.values()] });
  return {
    async down(id, x, y) { active.set(id, { x, y, id }); await send('touchStart'); },
    async move(id, x, y) { active.set(id, { x, y, id }); await send('touchMove'); },
    // CDP: touchEnd отпускает ВСЕ пальцы, поэтому один палец отпускаем через touchMove с оставшимися точками.
    async up(id) { active.delete(id); await cdp.send('Input.dispatchTouchEvent', active.size ? { type: 'touchMove', touchPoints: [...active.values()] } : { type: 'touchEnd', touchPoints: [] }); },
    async drag(id, x, y, dx, dy) { await this.down(id, x, y); await this.move(id, x + dx / 2, y + dy / 2); await this.move(id, x + dx, y + dy); await this.up(id); },
    detach: () => cdp.detach(),
  };
}
async function center(w, sel) { const b = await w.page.locator(sel).boundingBox(); return [b.x + b.width / 2, b.y + b.height / 2]; }

// Бот: настоящий ввод (мышь или касания). Позицию читает только для наведения, как глаза игрока.
// Реактивная тяга всегда даёт ускорение 55, поэтому бот включает и выключает её, зависает над маяком и садится на крышу.
async function botClimb(w, maxSec = 300) {
  const k = w.touch ? .006 : .0025;
  const cx = w.viewport.width * .5, cy = w.viewport.height * .42;
  let T, rp, mx = cx, my = cy, down = false, finger = false, fx = cx, fy = cy;
  if (w.touch) { T = await touchApi(w); rp = await center(w, '#tb button[data-k=rp]'); }
  else await w.page.mouse.move(mx, my);
  const thrust = async on => {
    if (on === down) return; down = on;
    if (w.touch) on ? await T.down(1, rp[0], rp[1]) : await T.up(1);
    else on ? await w.page.mouse.down() : await w.page.mouse.up();
  };
  const st = () => g(w, () => ({ vx: V.x, vy: V.y, vz: V.z, x: P.x, y: P.y, z: P.z, yaw, pit, b: BEAC, run, res, tm }));
  let s = await st();
  const t0 = Date.now();
  while (s.run && Date.now() - t0 < maxSec * 1000) {
    const B = s.b, hd = Math.hypot(B.x - s.x, B.z - s.z);
    // Ниже крыши рядом с домом: смотреть на дом круто вверх — тяга прижимает к стене и поднимает над крышей.
    const low = s.y < B.y + 1 && hd < 30;
    const tx = B.x, ty = B.y + (hd > 3 ? 10 : 0), tz = B.z;
    const dx = tx - s.x, dyv = ty - s.y, dz = tz - s.z, dist = Math.hypot(dx, dyv, dz) || 1, sp = Math.min(w.touch ? 18 : 30, dist * .5);
    const gain = w.touch ? 1.4 : 2;
    const a = [gain * (dx / dist * sp - s.vx), gain * (dyv / dist * sp - s.vy), gain * (dz / dist * sp - s.vz)];
    const c = [a[0], a[1] - 3.6, a[2]], cl = Math.hypot(...c) || 1, cf = c.map(v => v / cl);
    const on = Math.hypot(a[0] - 55 * cf[0], a[1] - 55 * cf[1] - 3.6, a[2] - 55 * cf[2]) < Math.hypot(a[0], a[1] + 30, a[2]);
    let want = Math.atan2(cf[0], cf[2]), wp = Math.max(-1.15, Math.min(1.15, Math.asin(Math.max(-1, Math.min(1, cf[1])))));
    if (low) { want = Math.atan2(B.x - s.x, B.z - s.z); wp = 1.15; }
    let d = want - s.yaw; d = Math.atan2(Math.sin(d), Math.cos(d));
    const lim = w.touch ? 150 : 200;
    const px = Math.max(-lim, Math.min(lim, -d / k)), py = Math.max(-lim, Math.min(lim, -(wp - s.pit) / k));
    if (Math.abs(px) + Math.abs(py) > 1) {
      if (w.touch) { // палец обзора лежит на экране и сдвигается одним событием; у края — переставляем
        let nx = fx + px, ny = fy + py;
        if (!finger || nx < 20 || nx > w.viewport.width - 20 || ny < 120 || ny > w.viewport.height - 160) {
          if (finger) await T.up(2);
          fx = cx; fy = cy; await T.down(2, fx, fy); finger = true; nx = fx + px; ny = fy + py;
        }
        fx = nx; fy = ny; await T.move(2, fx, fy);
      }
      else { mx += px; my += py; await w.page.mouse.move(mx, my); }
    }
    await thrust((on || low) && Math.abs(d) < .5);
    if (process.env.BOT_DEBUG && Math.random() < .1) console.log('bot', s.tm.toFixed(1), 'P', s.x | 0, s.y | 0, s.z | 0, 'hd', hd | 0, 'yaw', s.yaw.toFixed(2), 'want', want.toFixed(2), 'pit', s.pit.toFixed(2), wp.toFixed(2), 'on', on, down);
    await w.page.waitForTimeout(100);
    s = await st();
  }
  await thrust(false);
  if (w.touch) { if (finger) await T.up(2); await T.detach(); }
  return s;
}

// ---------- 4. Парное сравнение оригинала и Arena ----------
async function parity(browser, vp) {
  const O = await open(browser, ORIGINAL, vp, 'original.test');
  const A = await open(browser, ARENA, vp, 'arena.test');
  try {
    await step(`${vp}: меню`, () => scene(O, A, vp, '01-menu'));
    await step(`${vp}: выбор героя`, async () => {
      await both(O, A, w => press(w, '#hg > div:nth-child(2)'));
      const h = await both(O, A, w => g(w, () => HI));
      assert(h[0] === 1 && h[1] === 1, 'HI ' + h);
      await scene(O, A, vp, '02-hero');
      await both(O, A, w => press(w, '#hg > div:nth-child(1)'));
    });
    for (let i = 0; i < (process.env.SKIP_MISSIONS ? 0 : 20); i++) {
      await step(`${vp}: миссия ${i + 1}`, async () => {
        await both(O, A, w => press(w, `#mg > div:nth-child(${i + 1})`));
        await both(O, A, w => w.page.waitForTimeout(500));
        const r = await both(O, A, running);
        assert(r[0] && r[1], 'не запустилась ' + r);
        const ob = await both(O, A, objs);
        assert(ob[0] === ob[1], 'объекты в canvas: ' + ob.join(' ≠ '));
        await scene(O, A, vp, `m${String(i + 1).padStart(2, '0')}`);
        await both(O, A, backToMenu);
        return ob[1];
      }, () => recover(O, A));
    }
    // Управление в одной и той же миссии
    await step(`${vp}: управление (движение, прыжок, обзор, суперсила, эффект следа)`, async () => {
      await both(O, A, w => press(w, '#hg > div:nth-child(2)')); // Стальной Сокол — реактивный полёт со следом
      await both(O, A, w => press(w, '#mg > div:nth-child(1)'));
      await both(O, A, w => w.page.waitForTimeout(300));
      const res = await both(O, A, async w => {
        const out = {}; let a = await snap(w), b;
        if (w.touch) {
          const T = await touchApi(w);
          const [fx, fy] = await center(w, '#tb button[data-k=fw]'); await T.down(1, fx, fy); await w.page.waitForTimeout(HOLD); await T.up(1);
          b = await snap(w); out.move = Math.hypot(b.x - a.x, b.z - a.z) > 1;
          const [jx, jy] = await center(w, '#tb button[data-k=jp]'); await T.down(1, jx, jy); await w.page.waitForTimeout(400); await T.up(1);
          b = await snap(w); out.jump = b.y > a.y + .3 || b.vy > 0;
          a = await snap(w); await T.drag(2, 200, 420, 120, 0); b = await snap(w); out.lookR = b.yaw < a.yaw;
          a = b; await T.drag(2, 200, 420, -120, 0); b = await snap(w); out.lookL = b.yaw > a.yaw;
          await T.drag(2, 200, 420, 0, -100); // взгляд вверх: реактивный полёт идёт по направлению камеры
          await w.page.waitForTimeout(800); a = await snap(w);
          const [rx, ry] = await center(w, '#tb button[data-k=rp]'); await T.down(1, rx, ry); await w.page.waitForTimeout(HOLD * 2);
          b = await snap(w); await T.up(1); out.power = b.y > a.y + 1; out.trail = b.tr > 0;
          await T.detach();
        } else {
          await w.page.keyboard.down('KeyW'); await w.page.waitForTimeout(HOLD); await w.page.keyboard.up('KeyW');
          b = await snap(w); out.move = Math.hypot(b.x - a.x, b.z - a.z) > 1;
          await w.page.keyboard.press('Space'); await w.page.waitForTimeout(400); b = await snap(w); out.jump = b.y > a.y + .3 || b.vy > 0;
          await w.page.keyboard.press('KeyV'); out.view = await g(w, () => view); await w.page.keyboard.press('KeyV');
          await w.page.mouse.move(640, 360); await w.page.mouse.down(); await w.page.mouse.up(); // клик по canvas — захват указателя
          out.lock = (await snap(w)).lock;
          // поворот в обе стороны далеко за край экрана
          a = await snap(w); for (let q = 0; q < 6; q++) await w.page.mouse.move(640 + 300 * (q + 1), 360); b = await snap(w); out.lookR = b.yaw < a.yaw - .5;
          a = b; for (let q = 0; q < 12; q++) await w.page.mouse.move(2440 - 300 * (q + 1), 360); b = await snap(w); out.lookL = b.yaw > a.yaw + .5;
          await w.page.mouse.move(640, 360); await w.page.mouse.move(640, 160); // взгляд вверх: реактивный полёт идёт по направлению камеры
          await w.page.waitForTimeout(800); a = await snap(w);
          await w.page.mouse.down(); await w.page.waitForTimeout(HOLD * 2); b = await snap(w); await w.page.mouse.up();
          out.power = b.y > a.y + 1; out.trail = b.tr > 0;
          if (!await browserEsc(w)) await w.page.keyboard.press('Escape'); await w.page.waitForTimeout(150);
          const s2 = await snap(w); out.escUnlock = !s2.lock; out.runAfterEsc = s2.run;
          if (s2.run) { await w.page.mouse.click(640, 360); await w.page.waitForTimeout(150); out.relock = (await snap(w)).lock; }
        }
        return out;
      });
      const [o, a] = res.map(r => JSON.stringify(r));
      assert(o === a, 'оригинал ' + o + ' / arena ' + a);
      const bad = Object.entries(res[1]).filter(([k, v]) => v === false && !['relock', 'escUnlock', 'lock'].includes(k));
      assert(!bad.length, 'не работает: ' + bad.map(b => b[0]));
      await scene(O, A, vp, 'controls');
      await both(O, A, backToMenu);
      return a;
    }, () => recover(O, A));
    // Настоящий эпизод: «На вершину!» реактивным героем, победа, экран результата, повторный старт
    await step(`${vp}: эпизод «На вершину!» — победа, результат, повторный старт`, async () => {
      // По очереди: на программном WebGL две страницы сразу дают слишком мало кадров.
      // До 3 попыток, как у игрока: после «Время вышло» — нажатие → список миссий → старт заново.
      const tries = [0, 0];
      const play = async (w, n) => {
        let e;
        for (let t = 1; t <= 3; t++) {
          tries[n] = t;
          await press(w, '#mg > div:nth-child(11)'); await w.page.waitForTimeout(300);
          e = await botClimb(w);
          if (e.res === 'win') break;
          await backToMenu(w);
        }
        return e;
      };
      // Пока играет одна страница, вторую замораживаем (CDP), чтобы она не отнимала кадры у программного WebGL.
      const freeze = async (w, on) => { const c = await w.ctx.newCDPSession(w.page); await c.send('Page.setWebLifecycleState', { state: on ? 'frozen' : 'active' }); await c.detach(); };
      await freeze(A, true); const eO = await play(O, 0); await freeze(A, false);
      await freeze(O, true); const eA = await play(A, 1); await freeze(O, false);
      const end = [eO, eA];
      assert(end[0].res === 'win' && end[1].res === 'win', 'результат ' + end.map(e => e.res));
      const rec = await both(O, A, w => g(w, () => SAVE[10]));
      assert(rec[0] > 0 && rec[1] > 0, 'рекорд не записан ' + rec);
      assert(await g(A, () => document.documentElement.dataset.iuPlaying) === 'false', 'iuPlaying после финиша');
      await scene(O, A, vp, 'win');
      // повторный старт: нажатие → список миссий → снова «На вершину!»
      await both(O, A, async w => { if (w.touch) { const T = await touchApi(w); await T.drag(3, 200, 600, 0, 0); await T.detach(); } else await w.page.mouse.click(640, 360); });
      await both(O, A, w => w.page.waitForTimeout(300));
      const mv = await both(O, A, w => g(w, () => document.getElementById('menu').style.display));
      assert(mv[0] === 'block' && mv[1] === 'block', 'меню после финиша ' + mv);
      const card = await A.page.locator('#mg > div:nth-child(11)').innerText();
      assert(/рекорд/.test(card), 'в карточке нет рекорда');
      await scene(O, A, vp, 'after-win-menu');
      await both(O, A, w => press(w, '#mg > div:nth-child(11)'));
      await both(O, A, w => w.page.waitForTimeout(300));
      const r = await both(O, A, running);
      assert(r[0] && r[1], 'повторный старт');
      await scene(O, A, vp, 'restart');
      await both(O, A, backToMenu);
      return 'время ' + rec.join(' / ') + ' c, попыток ' + tries.join(' / ');
    }, () => recover(O, A));
    await step(`${vp}: кнопка «☰ Миссии» и флаг iuPlaying (arena)`, async () => {
      await press(A, '#play');
      await A.page.waitForTimeout(300);
      assert(await g(A, () => document.documentElement.dataset.iuPlaying) === 'true', 'iuPlaying в игре');
      assert(await A.page.locator('#mb').isVisible(), 'кнопка не видна');
      await browserEsc(A); await A.page.waitForTimeout(150); // на компьютере: Esc снимает захват указателя, игра продолжается
      assert(await running(A), 'игра остановилась после снятия захвата');
      await press(A, '#mb'); await A.page.waitForTimeout(200);
      assert(await g(A, () => !run && document.getElementById('menu').style.display === 'block'), 'не вернулась в меню');
      assert(await g(A, () => document.documentElement.dataset.iuPlaying) === 'false', 'iuPlaying в меню');
    });
    await step(`${vp}: без ошибок в консоли (оригинал и arena)`, () => {
      const key = e => e.replace(/0x[0-9a-f]+/gi, '');
      const pre = new Set(O.errors.map(key)), fresh = A.errors.filter(e => !pre.has(key(e)));
      assert(!fresh.length, 'arena (нет в оригинале): ' + fresh.slice(0, 3).join('; '));
      return pre.size ? 'то же в оригинале (было до правок): ' + [...pre].map(e => e.slice(0, 70)).join('; ') : '';
    });
  } finally { await O.ctx.close(); await A.ctx.close(); }
}

// ---------- 5. Прогресс ----------
// ИМИТАЦИЯ IUArena: storage в памяти теста. sync — снимок + запись, async — все вызовы идут в общее хранилище теста.
function iuInit(store, async) {
  return async ctx => {
    await ctx.exposeBinding('__iuGet', (_, k) => store.has(k) ? store.get(k) : null);
    await ctx.exposeBinding('__iuSet', (_, k, v) => { store.set(k, v); return true; });
    await ctx.addInitScript(({ data, async }) => {
      const m = new Map(Object.entries(data)), L = {};
      globalThis.IUArena = {
        gameId: 'imitation-game', playerId: 'imitation-player',
        storage: {
          getItem: k => async ? window.__iuGet(k) : (m.has(k) ? m.get(k) : null),
          setItem: (k, v) => { m.set(k, String(v)); const p = window.__iuSet(k, String(v)).then(() => (L.saved || []).forEach(f => f({ rev: 1 }))); return async ? p : undefined; },
        },
        on: (e, f) => { (L[e] = L[e] || []).push(f); },
      };
    }, { data: Object.fromEntries(store), async });
  };
}
async function progress(browser) {
  await step('прогресс без IUArena (GitHub Pages): localStorage как раньше, новое окно', async () => {
    const w = await open(browser, ARENA, 'desktop', 'pages.test');
    try {
      await press(w, '#hg > div:nth-child(4)');
      const p1 = await g(w, () => IUArenaTest.progress());
      const ls = await g(w, () => localStorage.getItem('sw20h'));
      assert(ls === '3', 'sw20h ' + ls);
      const p2 = await w.ctx.newPage(); await p2.goto('http://pages.test/'); await p2.waitForTimeout(300);
      const after = await p2.evaluate(() => IUArenaTest.progress());
      assert(after === p1, p1 + ' ≠ ' + after);
      // старый формат читает и оригинальная версия (прогресс автора не теряется)
      const p3 = await w.ctx.newPage();
      await w.ctx.unroute('**/*');
      await w.ctx.route('**/*', r => r.request().url().startsWith('http://pages.test/') ? r.fulfill({ body: ORIGINAL, contentType: 'text/html; charset=utf-8' }) : r.abort());
      await p3.goto('http://pages.test/'); await p3.waitForTimeout(300);
      assert(await p3.evaluate(() => HI) === 3, 'оригинал не видит выбор');
      return after;
    } finally { await w.ctx.close(); }
  });
  for (const async of [false, true]) {
    const tag = async ? 'async' : 'sync';
    await step(`прогресс в Arena [ИМИТАЦИЯ ${tag}]: save → новое окно до первого нажатия`, async () => {
      const store = new Map();
      const w = await open(browser, ARENA, 'mobile', 'arena.test', iuInit(store, async));
      let p1;
      try {
        await w.page.waitForTimeout(200);
        await press(w, '#hg > div:nth-child(5)');
        assert(await g(w, () => IUArenaTest.save()) === true, 'save()');
        p1 = await g(w, () => IUArenaTest.progress());
        const raw = JSON.parse(store.get('progress.v1'));
        assert(raw.v === 1 && raw.hero === 4, 'progress.v1 ' + store.get('progress.v1'));
        assert(await g(w, () => { try { return localStorage.length } catch (e) { return 0 } }) === 0, 'localStorage тронут в Arena');
      } finally { await w.ctx.close(); }
      const w2 = await open(browser, ARENA, 'desktop', 'arena.test', iuInit(store, async));
      try {
        const p2 = await g(w2, () => IUArenaTest.progress());
        assert(p2 === p1, p1 + ' ≠ ' + p2);
        return p2;
      } finally { await w2.ctx.close(); }
    });
  }
  await step('прогресс [ИМИТАЦИЯ]: второй игрок не видит прогресс первого', async () => {
    const a = new Map([['progress.v1', JSON.stringify({ v: 1, best: { 0: 40 }, hero: 7 })]]), b = new Map();
    const wa = await open(browser, ARENA, 'desktop', 'arena.test', iuInit(a, true));
    const wb = await open(browser, ARENA, 'desktop', 'arena.test', iuInit(b, true));
    try {
      const pa = await g(wa, () => IUArenaTest.progress()), pb = await g(wb, () => IUArenaTest.progress());
      assert(pa === 'hero:7;best:0=40' && pb === 'hero:0;best:', pa + ' / ' + pb);
      return pa + ' / ' + pb;
    } finally { await wa.ctx.close(); await wb.ctx.close(); }
  });
  await step('прогресс [ИМИТАЦИЯ]: старая вкладка не стирает рекорд, записанный с другого устройства', async () => {
    const s = new Map();
    const w = await open(browser, ARENA, 'desktop', 'arena.test', iuInit(s, true));
    try {
      s.set('progress.v1', JSON.stringify({ v: 1, best: { 0: 50, 4: 99 }, hero: 2 })); // запись с другого устройства
      await press(w, '#hg > div:nth-child(6)');                                       // старая вкладка меняет героя
      await w.page.waitForTimeout(300);
      const o = JSON.parse(s.get('progress.v1'));
      assert(o.best[0] === 50 && o.best[4] === 99 && o.hero === 5, JSON.stringify(o));
    } finally { await w.ctx.close(); }
  });
  await step('прогресс [ИМИТАЦИЯ]: неизвестная версия не перезаписывается, плохие значения отбрасываются', async () => {
    const fut = JSON.stringify({ v: 2, best: { 0: 1 }, hero: 3, extra: 1 });
    const s = new Map([['progress.v1', fut]]);
    const w = await open(browser, ARENA, 'desktop', 'arena.test', iuInit(s, true));
    try { await press(w, '#hg > div:nth-child(2)'); await w.page.waitForTimeout(300); assert(s.get('progress.v1') === fut, 'перезаписано'); }
    finally { await w.ctx.close(); }
    const s2 = new Map([['progress.v1', JSON.stringify({ v: 1, best: { 0: -5, 3: 30, 99: 1, 5: 'x' }, hero: 77 })]]);
    const w2 = await open(browser, ARENA, 'desktop', 'arena.test', iuInit(s2, false));
    try { const p = await g(w2, () => IUArenaTest.progress()); assert(p === 'hero:0;best:3=30', p); return p; }
    finally { await w2.ctx.close(); }
  });
  await step('награда [ИМИТАЦИЯ]: победа в Arena пишет рекорд, медленный повтор его не ухудшает', async () => {
    const s = new Map();
    const w = await open(browser, ARENA, 'desktop', 'arena.test', iuInit(s, true));
    try {
      await press(w, '#hg > div:nth-child(2)');
      await press(w, '#mg > div:nth-child(11)'); await w.page.waitForTimeout(300);
      const e = await botClimb(w); assert(e.res === 'win', 'нет победы');
      await w.page.waitForTimeout(300);
      const t = JSON.parse(s.get('progress.v1')).best[10]; assert(t > 0, 'нет рекорда');
      s.set('progress.v1', JSON.stringify({ v: 1, best: { 10: 3 }, hero: 1 })); // лучший результат с другого устройства
      await w.page.mouse.click(640, 360); await w.page.waitForTimeout(300);          // экран результата → список миссий
      await press(w, '#hg > div:nth-child(2)'); await w.page.waitForTimeout(300);
      assert(JSON.parse(s.get('progress.v1')).best[10] === 3, 'рекорд ухудшен');
      return 'рекорд ' + t + ' c';
    } finally { await w.ctx.close(); }
  });
}

// ---------- запуск ----------
// Отдельный чистый Chromium на каждый раздел: долгие сессии программного WebGL в одном браузере нестабильны.
async function section(fn) { const browser = await chromium.launch(); try { await fn(browser); } finally { await browser.close(); } }
console.log('Arena-файл:', ARENA_FILE, '\nОригинал:', ORIG_REF + ':index.html');
const only = (process.env.ONLY || 'static,launch,desktop,mobile,progress').split(',');
if (only.includes('static')) await staticChecks();
if (only.includes('launch')) await section(async browser => {
  await step('checkLaunch 1280×720 (мышь)', () => checkLaunch(browser, ARENA, false));
  await step('checkLaunch 390×844 (касание)', () => checkLaunch(browser, ARENA, true));
});
if (only.includes('desktop')) await section(b => parity(b, 'desktop'));
if (only.includes('mobile')) await section(b => parity(b, 'mobile'));
if (only.includes('progress')) await section(progress);
const fails = results.filter(r => r[0] === 'FAIL');
console.log(`\nИтог: ${results.length - fails.length} PASS, ${fails.length} FAIL. Снимки: ${OUT}`);
process.exit(fails.length ? 1 : 0);
