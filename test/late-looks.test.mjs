// The three big character packs load only when something wears them; the cast stands in until then.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import vm from 'node:vm';
const read = (f) => fs.readFileSync(new URL(`../${f}`, import.meta.url), 'utf8');

// cast.js alone, in a page whose script tags run the real files, or fail while `down` is set.
function page() {
  const net = { asked: [], down: false, told: 0 }, ctx = vm.createContext({ lateLooks: () => net.told++ });
  ctx.document = { createElement: () => ({ remove() {} }), head: { append: (el) => { net.asked.push(el.src); setImmediate(() => { if (net.down) return el.onerror(); vm.runInContext(read(el.src.slice(1)), ctx); el.onload(); }); } } };
  vm.runInContext(/^const esc = .*$/m.exec(read('ui/room.js'))[0], ctx); // room.js's own, as on the page
  vm.runInContext(read('ui/cast.js'), ctx); return { ctx, net };
}
const ann = { id: 'ann', name: 'Ann', role: 'Demo', look: 'notionists' };

test('the page itself carries none of the three packs', () => {
  for (const g of ['avataaars', 'notionists', 'lorelei']) assert.ok(!new RegExp(`<script[^>]+gen/${g}`).test(read('ui/index.html')), g);
});
test('a stand-in names its squiggle until the art is here, and the art comes once', async () => {
  const { ctx, net } = page();
  assert.match(ctx.avatarSVG(ctx.persona(ann), undefined, 'u_'), /^\s*<svg data-late="ann" data-uid="u_"/); assert.equal(net.told, 1);
  const [a, b] = await Promise.all([ctx.wantGen('notionists'), ctx.wantGen('notionists')]); assert.deepEqual([a, b], [true, true]);
  assert.deepEqual(net.asked, ['/ui/gen/notionists-parts.js', '/ui/gen/notionists.js']);
  const p = ctx.persona(ann); assert.equal(p.gen, 'notionists'); assert.ok(!ctx.avatarSVG(p).includes('data-late'));
  assert.equal(await ctx.wantGen('notionists'), true); assert.equal(net.asked.length, 2);
});
test('art that fails to load is asked for again', async () => {
  const { ctx, net } = page(); net.down = true;
  assert.equal(await ctx.wantGen('lorelei'), false); assert.equal(ctx.persona({ ...ann, look: 'lorelei' }).gen, 'cast');
  net.down = false; assert.equal(await ctx.wantGen('lorelei'), true); assert.equal(ctx.persona({ ...ann, look: 'lorelei' }).gen, 'lorelei');
});
test('a room whose default is a late pack marks only those without a look of their own', async () => {
  const { ctx } = page(); ctx.roomGen('avataaars'); const bare = { id: 'bo', name: 'Bo', role: 'Demo' };
  assert.equal(ctx.persona(bare).late, 'bo'); assert.ok(!ctx.persona({ ...bare, look: 'cast' }).late);
  await ctx.wantGen('avataaars'); ctx.roomGen('avataaars'); assert.equal(ctx.persona(bare).gen, 'avataaars');
});
test('a name that is no pack loads nothing', async () => {
  const { ctx, net } = page(); for (const g of ['nope', '__proto__', '../x', '']) assert.equal(await ctx.wantGen(g), false); assert.equal(net.asked.length, 0);
});
