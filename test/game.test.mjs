import { test } from 'node:test';
import assert from 'node:assert/strict';
import { Rooms, score, evolve } from '../src/game.mjs';
import { MemoryStore } from '../src/kv.mjs';
import { buildQuestions, cheaperWhere, mostExpensive, makeRand } from '../src/questions.mjs';
import { buildSampleBank } from '../src/sample.mjs';

const bank = buildSampleBank(new Date('2026-11-28T12:00:00Z'));
const timing = { intro: 10, question: 1000, reveal: 10 };

function clockRooms() {
  const clock = { t: 1_000_000 };
  const rooms = new Rooms({ store: new MemoryStore(), timing, now: () => clock.t });
  return { rooms, clock };
}

test('scoring gives 500 for correct plus up to 500 for speed', () => {
  assert.equal(score(0, 20000), 1000);
  assert.equal(score(10000, 20000), 750);
  assert.equal(score(30000, 20000), 500);
});

test('questions have one valid answer and never leak ties', () => {
  const qs = buildQuestions(bank.products, { count: 20, seed: 7, change30: () => -4 });
  assert.equal(qs.length, 20);
  assert.equal(new Set(qs.map((q) => q.id)).size, 20);
  for (const q of qs) {
    assert.ok(q.options.some((o) => o.id === q.answer), q.id);
    assert.ok(q.options.length >= 2 && q.options.length <= 6);
    assert.ok(q.category?.name);
  }
  assert.deepEqual(new Set(qs.map((q) => q.type)), new Set(['cheaper-where', 'guess-price', 'buy-or-wait', 'count-shops', 'most-expensive']));
});

test('category filter limits questions to those categories', () => {
  const qs = buildQuestions(bank.products, { count: 6, seed: 1, categories: ['gaming'] });
  assert.ok(qs.length >= 3);
  assert.ok(qs.every((q) => q.category.slug === 'gaming'));
});

test('cheaper-where refuses ties and products in fewer than 3 countries', () => {
  assert.equal(cheaperWhere({ id: 'a', category: 'other', prices: { DE: { price: 1 }, AT: { price: 2 } } }), null);
  assert.equal(cheaperWhere({ id: 'a', category: 'other', prices: { DE: { price: 1 }, AT: { price: 1 }, FR: { price: 3 } } }), null);
  assert.equal(cheaperWhere({ id: 'a', category: 'other', title: 'T', prices: { DE: { price: 2 }, AT: { price: 1 }, FR: { price: 3 } } }).answer, 'AT');
  const tie = [1, 2, 3, 4].map((i) => ({ id: `p${i}`, category: 'other', title: `P${i}`, prices: { DE: { price: i > 2 ? 9 : i } } }));
  assert.equal(mostExpensive(tie, makeRand(1)), null);
  const mixed = [['a', 'gaming', 10], ['b', 'kitchen', 50], ['c', 'home', 20], ['d', 'phones', 30]]
    .map(([id, category, price]) => ({ id, category, title: id, image: `${id}.jpg`, prices: { DE: { price } } }));
  const q = mostExpensive(mixed, makeRand(2));
  assert.equal(q.answer, 'b');
  assert.equal(q.category.slug, 'mixed');
  assert.equal(q.image, null);
  assert.equal(q.productId, null);
});

test('phases move forward from timestamps alone', () => {
  const core = { questions: [{}, {}], timing, index: 0, phase: 'intro', phaseAt: 0 };
  assert.equal(evolve(core, [], {}, 5).phase, 'intro');
  assert.deepEqual((({ phase, phaseAt }) => ({ phase, phaseAt }))(evolve(core, [], {}, 10)), { phase: 'question', phaseAt: 10 });
  // intro 10 + question 1000 + reveal 10 → second intro at 1020
  const later = evolve(core, [], {}, 1025);
  assert.deepEqual([later.index, later.phase, later.phaseAt], [1, 'intro', 1020]);
  assert.equal(evolve(core, [], {}, 10_000).phase, 'podium');
  // Everyone answered → reveal at the last answer, not at the deadline.
  const q = { ...core, phase: 'question', phaseAt: 0 };
  const early = evolve(q, [{ id: 'x' }], { 0: { x: { optionId: 'a', at: 300 } } }, 305);
  assert.deepEqual([early.phase, early.phaseAt], ['reveal', 300]);
});

test('a full game runs end to end through the store', async () => {
  const { rooms, clock } = clockRooms();
  const questions = buildQuestions(bank.products, { count: 3, seed: 3, change30: () => 5 });
  const { code, hostToken } = await rooms.create(questions);
  const a = await rooms.join(code, { name: 'Ana', avatar: '🦊' });
  const b = await rooms.join(code, { name: 'Ben', avatar: 'not-an-avatar', colour: 'javascript:alert(1)' });
  await assert.rejects(rooms.join(code, { name: 'ana' }), /already has that name/);
  const ben = (await rooms.view(code, b)).me;
  assert.ok(ben.colour.startsWith('#'));

  await assert.rejects(rooms.start(code, 'wrong'), /Only the host/);
  await rooms.start(code, hostToken);
  let v = await rooms.view(code, a);
  assert.equal(v.phase, 'intro');
  assert.equal(v.question.answer, undefined);

  clock.t += timing.intro;
  v = await rooms.view(code, a);
  assert.equal(v.phase, 'question');
  const q = questions[0];
  clock.t += 100;
  await rooms.answer(code, a, q.answer);
  await rooms.answer(code, a, q.options.find((o) => o.id !== q.answer).id); // second tap ignored
  await assert.rejects(rooms.answer(code, b, 'nope'), /not one of the options/);
  await rooms.answer(code, b, q.options.find((o) => o.id !== q.answer).id);

  // Everyone answered, so it reveals straight away.
  v = await rooms.view(code, a);
  assert.equal(v.phase, 'reveal');
  assert.equal(v.me.last.correct, true);
  assert.equal(v.question.answer, q.answer);
  assert.equal(v.me.score, score(100, timing.question));
  assert.equal((await rooms.view(code, b)).me.score, 0);

  // Standings show a public handle, never the secret id used to answer.
  assert.ok(v.players.every((p) => !('id' in p) && p.handle));
  assert.ok(!JSON.stringify(v).includes(a));

  clock.t += 10_000;
  v = await rooms.view(code, a);
  assert.equal(v.phase, 'podium');
  assert.equal(v.players[0].name, 'Ana');
  await assert.rejects(rooms.join(code, { name: 'Late' }), /finished/);
});

test('host can skip ahead and insert live questions after the current one', async () => {
  const { rooms } = clockRooms();
  const { code, hostToken } = await rooms.create(buildQuestions(bank.products, { count: 3, seed: 9 }));
  await rooms.join(code, { name: 'A' });
  await rooms.start(code, hostToken);
  await rooms.skip(code, hostToken);
  assert.equal((await rooms.view(code)).phase, 'question');
  await rooms.skip(code, hostToken);
  assert.equal((await rooms.view(code)).phase, 'reveal');
  const fresh = [{ id: 'new:1', options: [{ id: 'x' }], answer: 'x' }];
  assert.equal(await rooms.insert(code, hostToken, fresh), 1);
  assert.equal(await rooms.insert(code, hostToken, fresh), 0);
  await rooms.skip(code, hostToken);
  const v = await rooms.view(code);
  assert.equal(v.index, 1);
  assert.equal(v.question.id, 'new:1');
});

test('a new game never reuses a code that still has leftover data', async () => {
  const store = new MemoryStore();
  const rooms = new Rooms({ store, timing });
  // Leftover player rows under every code but one: create must pick the clean one.
  const taken = new Set();
  const realHsetnx = store.hsetnx.bind(store);
  let attempts = 0;
  store.hgetall = async (k) => {
    attempts += 1;
    return attempts < 3 ? { 'p:old': '{}' } : {};
  };
  store.hsetnx = async (k, f, v) => {
    taken.add(k);
    return realHsetnx(k, f, v);
  };
  const room = await rooms.create(buildQuestions(bank.products, { count: 3, seed: 1 }));
  assert.equal(attempts, 3);
  assert.equal(taken.size, 1);
  assert.match(room.code, /^[A-Z]{4}$/);
});

test('unknown room codes give a clear 404', async () => {
  const { rooms } = clockRooms();
  await assert.rejects(rooms.view('ZZZZ'), (err) => err.status === 404 && /No game with code ZZZZ/.test(err.message));
});
