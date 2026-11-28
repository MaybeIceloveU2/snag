// Rooms, players, phases and scoring — without keeping anything in memory.
//
// Each room is one hash in a store (Redis on Vercel, memory locally):
//   core          JSON: questions, timing, current index, phase and when it started
//   p:<playerId>  JSON: one player (the id is secret; `handle` is public)
//   n:<name>      playerId — makes names unique without a race
//   a:<i>:<pid>   JSON: that player's answer to question i
//
// Nothing runs on a timer. Whenever anyone asks for the room, the current
// phase is worked out from timestamps (`evolve`), and scores are recomputed
// from the stored answers. That works on serverless hosts, where no process
// stays alive between requests, and players never overwrite each other.
//
// Phases: lobby → intro (read) → question (answer) → reveal → … → podium.

import { randomBytes, randomInt, timingSafeEqual } from 'node:crypto';

export const TIMING = {
  intro: Number(process.env.INTRO_MS || 3500),
  question: Number(process.env.QUESTION_MS || 20000),
  reveal: Number(process.env.REVEAL_MS || 10000),
};

export const AVATARS = ['🦊', '🐼', '🐸', '🐙', '🦉', '🐯', '🦄', '🐢', '🐝', '🦖', '🐧', '🐨'];
export const COLOURS = ['#ff5a4e', '#ffb400', '#19b37a', '#2f7bff', '#9b5cff', '#ff6fb5', '#00b8c4', '#7a8a00'];

const CODE_LETTERS = 'ABCDEFGHJKLMNPQRSTUVWXYZ';
const ROOM_TTL_S = 6 * 3600;
const MAX_PLAYERS = 60;

export class GameError extends Error {
  constructor(message, status = 400) {
    super(message);
    this.status = status;
  }
}

export function score(elapsedMs, limitMs) {
  // 500 for a correct answer plus up to 500 for speed.
  const left = Math.max(0, 1 - elapsedMs / limitMs);
  return 500 + Math.round(500 * left);
}

const key = (code) => `snag:room:${code}`;

/** Split a room hash into its parts. */
export function parseRoom(hash) {
  if (!hash?.core) return null;
  const core = JSON.parse(hash.core);
  const players = [];
  const answers = {}; // index -> { pid: {optionId, at} }
  for (const [field, value] of Object.entries(hash)) {
    if (field.startsWith('p:')) players.push(JSON.parse(value));
    else if (field.startsWith('a:')) {
      const [, i, pid] = field.split(':');
      (answers[i] ||= {})[pid] = JSON.parse(value);
    }
  }
  players.sort((a, b) => a.joinedAt - b.joinedAt);
  return { core, players, answers };
}

/**
 * Move the room forward to `now`. Pure: returns a new core.
 * A question ends early once every player has answered.
 */
export function evolve(core, players, answers, now) {
  const c = { ...core };
  const t = c.timing;
  for (let guard = 0; guard < 1000; guard++) {
    if (c.phase === 'intro') {
      const end = c.phaseAt + t.intro;
      if (now < end) break;
      Object.assign(c, { phase: 'question', phaseAt: end });
    } else if (c.phase === 'question') {
      const given = Object.values(answers[c.index] || {});
      const everyone = players.length > 0 && given.length >= players.length;
      const end = c.phaseAt + t.question;
      if (everyone) {
        const last = c.phaseAt + Math.max(...given.map((a) => a.at));
        Object.assign(c, { phase: 'reveal', phaseAt: Math.min(end, last) });
      } else if (now >= end) {
        Object.assign(c, { phase: 'reveal', phaseAt: end });
      } else break;
    } else if (c.phase === 'reveal') {
      const end = c.phaseAt + t.reveal;
      if (now < end) break;
      if (c.index + 1 >= c.questions.length) Object.assign(c, { phase: 'podium', phaseAt: end });
      else Object.assign(c, { phase: 'intro', phaseAt: end, index: c.index + 1 });
    } else break; // lobby, podium
  }
  return c;
}

function phaseEndsAt(core) {
  const t = core.timing;
  return { intro: core.phaseAt + t.intro, question: core.phaseAt + t.question, reveal: core.phaseAt + t.reveal }[core.phase] ?? null;
}

/** Scores, streaks and last results for every player, from the stored answers. */
export function tally(core, players, answers) {
  const revealedUpTo = core.phase === 'reveal' || core.phase === 'podium' ? core.index : core.index - 1;
  const rows = players.map((p) => ({ ...p, score: 0, streak: 0, last: null }));
  for (let i = 0; i <= revealedUpTo; i++) {
    const q = core.questions[i];
    if (!q) continue;
    for (const p of rows) {
      const a = answers[i]?.[p.id];
      const correct = a?.optionId === q.answer;
      const points = correct ? score(a.at, core.timing.question) : 0;
      p.score += points;
      p.streak = correct ? p.streak + 1 : 0;
      if (i === revealedUpTo) p.last = { answered: Boolean(a), correct, points, optionId: a?.optionId ?? null };
    }
  }
  rows.sort((a, b) => b.score - a.score || a.name.localeCompare(b.name));
  return rows.map((p, i) => ({ ...p, rank: i + 1 }));
}

function sameSecret(a, b) {
  const x = Buffer.from(String(a || ''));
  const y = Buffer.from(String(b || ''));
  return x.length === y.length && timingSafeEqual(x, y);
}

export class Rooms {
  constructor({ store, timing = TIMING, now = () => Date.now() }) {
    this.store = store;
    this.timing = timing;
    this.now = now;
  }

  async create(questions) {
    let code;
    for (let i = 0; i < 20; i++) {
      code = Array.from({ length: 4 }, () => CODE_LETTERS[randomInt(CODE_LETTERS.length)]).join('');
      const core = {
        code,
        hostToken: randomBytes(16).toString('hex'),
        questions,
        timing: this.timing,
        createdAt: this.now(),
        index: -1,
        phase: 'lobby',
        phaseAt: this.now(),
      };
      // Only take a code with nothing left under it, so a new game never
      // inherits players or answers from an old one with the same code.
      if (Object.keys(await this.store.hgetall(key(code))).length) continue;
      if (await this.store.hsetnx(key(code), 'core', JSON.stringify(core))) {
        await this.store.expire(key(code), ROOM_TTL_S);
        return core;
      }
    }
    throw new GameError('Could not find a free game code. Try again.', 503);
  }

  /** Load a room and bring it up to date. Saves the new phase if it moved. */
  async load(code) {
    code = String(code || '').toUpperCase();
    const room = parseRoom(await this.store.hgetall(key(code)));
    if (!room) throw new GameError(`No game with code ${code}. Check the code on the big screen.`, 404);
    const next = evolve(room.core, room.players, room.answers, this.now());
    if (next.phase !== room.core.phase || next.index !== room.core.index) {
      await this.store.hset(key(code), 'core', JSON.stringify(next));
    }
    room.core = next;
    return room;
  }

  async save(core) {
    await this.store.hset(key(core.code), 'core', JSON.stringify(core));
  }

  async host(code, token) {
    const room = await this.load(code);
    if (!sameSecret(token, room.core.hostToken)) throw new GameError('Only the host screen can do that.', 403);
    return room;
  }

  async join(code, { name, avatar, colour }) {
    const room = await this.load(code);
    if (room.core.phase === 'podium') throw new GameError('This game has finished.');
    if (room.players.length >= MAX_PLAYERS) throw new GameError('This game is full.');
    const clean = String(name || '').trim().slice(0, 16);
    if (!clean) throw new GameError('Type a name to join.');
    const id = randomBytes(12).toString('hex');
    if (!(await this.store.hsetnx(key(room.core.code), `n:${clean.toLowerCase()}`, id))) {
      throw new GameError('Someone in this room already has that name.');
    }
    const n = room.players.length;
    const player = {
      id, // secret: only this player's phone knows it
      handle: randomBytes(6).toString('hex'), // public
      name: clean,
      avatar: AVATARS.includes(avatar) ? avatar : AVATARS[n % AVATARS.length],
      colour: COLOURS.includes(colour) ? colour : COLOURS[n % COLOURS.length],
      joinedAt: this.now(),
    };
    await this.store.hset(key(room.core.code), `p:${id}`, JSON.stringify(player));
    return id;
  }

  async start(code, token) {
    const { core } = await this.host(code, token);
    if (core.phase !== 'lobby') return;
    if (!core.questions.length) throw new GameError('No questions yet. Build a question bank first.');
    await this.save({ ...core, phase: 'intro', index: 0, phaseAt: this.now() });
  }

  /** Host skips ahead: reveal now, or go to the next question now. */
  async skip(code, token) {
    const { core } = await this.host(code, token);
    const now = this.now();
    if (core.phase === 'intro') return this.save({ ...core, phase: 'question', phaseAt: now });
    if (core.phase === 'question') return this.save({ ...core, phase: 'reveal', phaseAt: now });
    if (core.phase === 'reveal') {
      if (core.index + 1 >= core.questions.length) return this.save({ ...core, phase: 'podium', phaseAt: now });
      return this.save({ ...core, phase: 'intro', index: core.index + 1, phaseAt: now });
    }
  }

  async answer(code, playerId, optionId) {
    const { core, players } = await this.load(code);
    if (!players.some((p) => p.id === playerId)) throw new GameError('You are not in this room. Join again.');
    if (core.phase !== 'question') throw new GameError('Answers are closed.');
    const q = core.questions[core.index];
    if (!q.options.some((o) => o.id === optionId)) throw new GameError('That is not one of the options.');
    const at = this.now() - core.phaseAt;
    // First answer wins; a second tap is ignored.
    await this.store.hsetnx(key(core.code), `a:${core.index}:${playerId}`, JSON.stringify({ optionId, at }));
  }

  /** Slot fresh questions in right after the current one. */
  async insert(code, token, questions) {
    const { core } = await this.host(code, token);
    const known = new Set(core.questions.map((q) => q.id));
    const fresh = questions.filter((q) => !known.has(q.id));
    const list = [...core.questions];
    list.splice(core.index + 1, 0, ...fresh);
    await this.save({ ...core, questions: list });
    return fresh.length;
  }

  /** What one viewer may see. The answer stays hidden until the reveal. */
  async view(code, playerId = null) {
    const { core, players, answers } = await this.load(code);
    const q = core.questions[core.index] || null;
    const showAnswer = core.phase === 'reveal' || core.phase === 'podium';
    const given = answers[core.index] || {};
    const counts = {};
    if (q && showAnswer) for (const a of Object.values(given)) counts[a.optionId] = (counts[a.optionId] || 0) + 1;
    const ranked = tally(core, players, answers);
    const me = playerId ? ranked.find((p) => p.id === playerId) : null;
    const answered = Object.keys(given).length;
    return {
      code: core.code,
      version: `${core.index}:${core.phase}:${players.length}:${answered}:${core.questions.length}`,
      phase: core.phase,
      phaseEndsAt: phaseEndsAt(core),
      serverNow: this.now(),
      index: core.index,
      total: core.questions.length,
      question:
        q && core.phase !== 'lobby'
          ? {
              id: q.id,
              type: q.type,
              title: q.title,
              image: q.image,
              category: q.category,
              sample: q.sample,
              prompt: q.prompt,
              options: q.options,
              answer: showAnswer ? q.answer : undefined,
              reveal: showAnswer ? q.reveal : undefined,
              detail: showAnswer ? q.detail : undefined,
              counts: showAnswer ? counts : undefined,
            }
          : null,
      answered,
      players: ranked.map(({ rank, handle, name, avatar, colour, score: s, streak }) => ({ rank, handle, name, avatar, colour, score: s, streak })),
      me: me
        ? {
            handle: me.handle,
            name: me.name,
            avatar: me.avatar,
            colour: me.colour,
            score: me.score,
            answered: Boolean(given[me.id]),
            myAnswer: given[me.id]?.optionId ?? null,
            last: showAnswer ? me.last : null,
          }
        : null,
    };
  }
}
