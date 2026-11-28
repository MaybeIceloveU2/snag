import { test } from 'node:test';
import assert from 'node:assert/strict';
import { Room, score } from '../src/game.mjs';
import { buildQuestions, cheaperWhere, mostExpensive, makeRand } from '../src/questions.mjs';
import { buildSampleBank } from '../src/sample.mjs';

const bank = buildSampleBank(new Date('2026-11-28T12:00:00Z'));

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
  // The question must not hint at the winner before the reveal.
  const mixed = [['a', 'gaming', 10], ['b', 'kitchen', 50], ['c', 'home', 20], ['d', 'phones', 30]]
    .map(([id, category, price]) => ({ id, category, title: id, image: `${id}.jpg`, prices: { DE: { price } } }));
  const q = mostExpensive(mixed, makeRand(2));
  assert.equal(q.answer, 'b');
  assert.equal(q.category.slug, 'mixed');
  assert.equal(q.image, null);
  assert.equal(q.productId, null);
});

test('a full game runs end to end with timers', () => {
  const timers = [];
  let now = 0;
  const room = new Room({
    code: 'TEST',
    questions: buildQuestions(bank.products, { count: 3, seed: 3, change30: () => 5 }),
    timing: { intro: 10, question: 1000, reveal: 10 },
    now: () => now,
    schedule: (fn, ms) => timers.push({ fn, at: now + ms }) && timers.length,
  });
  const runNext = () => {
    timers.sort((a, b) => a.at - b.at);
    const t = timers.shift();
    now = t.at;
    t.fn();
  };
  const a = room.join({ name: 'Ana', avatar: '🦊' });
  const b = room.join({ name: 'Ben', avatar: 'not-an-avatar', colour: 'javascript:alert(1)' });
  assert.throws(() => room.join({ name: 'ana' }), /already has that name/);
  assert.notEqual(room.players.get(b).avatar, 'not-an-avatar');
  assert.ok(room.players.get(b).colour.startsWith('#'));

  room.start();
  assert.equal(room.phase, 'intro');
  assert.equal(room.view().question.answer, undefined);
  runNext();
  assert.equal(room.phase, 'question');
  const q = room.questions[0];
  now += 100;
  room.answer(a, q.answer);
  assert.throws(() => room.answer(b, 'nope'), /not one of the options/);
  room.answer(b, q.options.find((o) => o.id !== q.answer).id);
  // Everyone answered, so it reveals straight away.
  assert.equal(room.phase, 'reveal');
  assert.equal(room.view(a).me.last.correct, true);
  assert.equal(room.view(a).question.answer, q.answer);
  assert.equal(room.players.get(a).score, score(100, 1000));
  assert.equal(room.players.get(b).score, 0);

  // Standings show a public handle, never the secret id used to answer.
  assert.ok(room.view().players.every((p) => !('id' in p) && p.handle));
  assert.ok(!JSON.stringify(room.view()).includes(a));

  while (room.phase !== 'podium') runNext();
  assert.equal(room.standings()[0].name, 'Ana');
  assert.throws(() => room.join({ name: 'Late' }), /finished/);
});

test('live questions slot in after the current one', () => {
  const room = new Room({ code: 'LIVE', questions: buildQuestions(bank.products, { count: 3, seed: 9 }), schedule: () => 0 });
  room.join({ name: 'A' });
  room.start();
  const fresh = [{ id: 'new:1', options: [{ id: 'x' }], answer: 'x' }];
  assert.equal(room.insertQuestions(fresh), 1);
  assert.equal(room.questions[1].id, 'new:1');
  assert.equal(room.insertQuestions(fresh), 0);
});
