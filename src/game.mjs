// Rooms, players, phases and scoring. Everything lives in memory.
//
// Phases: lobby → intro (read the question) → question (answer) → reveal
// (answer and standings) → … → podium. After the host starts, timers drive
// the game; it reveals early once every player has answered.

import { randomBytes, randomInt } from 'node:crypto';

export const TIMING = {
  intro: Number(process.env.INTRO_MS || 3500),
  question: Number(process.env.QUESTION_MS || 20000),
  reveal: Number(process.env.REVEAL_MS || 10000),
};

export const AVATARS = ['🦊', '🐼', '🐸', '🐙', '🦉', '🐯', '🦄', '🐢', '🐝', '🦖', '🐧', '🐨'];
export const COLOURS = ['#ff5a4e', '#ffb400', '#19b37a', '#2f7bff', '#9b5cff', '#ff6fb5', '#00b8c4', '#7a8a00'];

const CODE_LETTERS = 'ABCDEFGHJKLMNPQRSTUVWXYZ';

// Game timers should not keep the process alive on their own (the HTTP server does that).
function unrefTimeout(fn, ms) {
  const t = setTimeout(fn, ms);
  t.unref?.();
  return t;
}

export function score(elapsedMs, limitMs) {
  // 500 for a correct answer plus up to 500 for speed.
  const left = Math.max(0, 1 - elapsedMs / limitMs);
  return 500 + Math.round(500 * left);
}

export class Room {
  constructor({ code, questions, timing = TIMING, onChange = () => {}, now = () => Date.now(), schedule = unrefTimeout }) {
    this.code = code;
    this.hostToken = randomBytes(16).toString('hex');
    this.questions = questions;
    this.timing = timing;
    this.players = new Map();
    this.phase = 'lobby';
    this.index = -1;
    this.phaseEndsAt = null;
    this.answers = new Map();
    this.version = 0;
    this.onChange = onChange;
    this.now = now;
    this.schedule = schedule;
    this.timer = null;
    this.createdAt = now();
  }

  touch() {
    this.version += 1;
    this.onChange(this);
  }

  join({ name, avatar, colour }) {
    if (this.phase === 'podium') throw new Error('This game has finished.');
    const clean = String(name || '').trim().slice(0, 16);
    if (!clean) throw new Error('Type a name to join.');
    if ([...this.players.values()].some((p) => p.name.toLowerCase() === clean.toLowerCase())) {
      throw new Error('Someone in this room already has that name.');
    }
    const id = randomBytes(8).toString('hex');
    this.players.set(id, {
      id, // secret: only this player's phone knows it
      handle: randomBytes(6).toString('hex'), // public: safe to show to everyone
      name: clean,
      avatar: AVATARS.includes(avatar) ? avatar : AVATARS[this.players.size % AVATARS.length],
      colour: COLOURS.includes(colour) ? colour : COLOURS[this.players.size % COLOURS.length],
      score: 0,
      streak: 0,
      last: null,
    });
    this.touch();
    return id;
  }

  start() {
    if (this.phase !== 'lobby') return;
    if (!this.questions.length) throw new Error('No questions yet. Build a question bank first.');
    this.next();
  }

  next() {
    clearTimeout(this.timer);
    if (this.index + 1 >= this.questions.length) return this.setPhase('podium', null);
    this.index += 1;
    this.answers = new Map();
    this.setPhase('intro', this.timing.intro, () => {
      this.questionStartedAt = this.now();
      this.setPhase('question', this.timing.question, () => this.reveal());
    });
  }

  setPhase(phase, ms, after) {
    clearTimeout(this.timer);
    this.phase = phase;
    this.phaseEndsAt = ms == null ? null : this.now() + ms;
    if (ms != null && after) this.timer = this.schedule(after, ms);
    this.touch();
  }

  answer(playerId, optionId) {
    const player = this.players.get(playerId);
    if (!player) throw new Error('You are not in this room. Join again.');
    if (this.phase !== 'question') throw new Error('Answers are closed.');
    if (this.answers.has(playerId)) return;
    const q = this.questions[this.index];
    if (!q.options.some((o) => o.id === optionId)) throw new Error('That is not one of the options.');
    this.answers.set(playerId, { optionId, at: this.now() - this.questionStartedAt });
    this.touch();
    if (this.answers.size >= this.players.size) this.reveal();
  }

  reveal() {
    if (this.phase !== 'question') return;
    const q = this.questions[this.index];
    for (const p of this.players.values()) {
      const a = this.answers.get(p.id);
      const correct = a?.optionId === q.answer;
      const points = correct ? score(a.at, this.timing.question) : 0;
      p.streak = correct ? p.streak + 1 : 0;
      p.score += points;
      p.last = { answered: Boolean(a), correct, points, optionId: a?.optionId ?? null };
    }
    this.setPhase('reveal', this.timing.reveal, () => this.next());
  }

  /** Slot fresh questions in right after the current one. */
  insertQuestions(questions) {
    const known = new Set(this.questions.map((q) => q.id));
    const fresh = questions.filter((q) => !known.has(q.id));
    this.questions.splice(this.index + 1, 0, ...fresh);
    this.touch();
    return fresh.length;
  }

  standings() {
    return [...this.players.values()]
      .sort((a, b) => b.score - a.score || a.name.localeCompare(b.name))
      .map(({ handle, name, avatar, colour, score, streak }, i) => ({ rank: i + 1, handle, name, avatar, colour, score, streak }));
  }

  /** What one viewer is allowed to see. The answer stays hidden until the reveal. */
  view(playerId = null) {
    const q = this.questions[this.index] || null;
    const showAnswer = this.phase === 'reveal' || this.phase === 'podium';
    const counts = {};
    if (q && showAnswer) for (const a of this.answers.values()) counts[a.optionId] = (counts[a.optionId] || 0) + 1;
    const me = playerId ? this.players.get(playerId) : null;
    return {
      code: this.code,
      version: this.version,
      phase: this.phase,
      phaseEndsAt: this.phaseEndsAt,
      serverNow: this.now(),
      index: this.index,
      total: this.questions.length,
      question:
        q && this.phase !== 'lobby'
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
      answered: this.answers.size,
      players: this.standings(),
      me: me
        ? {
            handle: me.handle,
            name: me.name,
            avatar: me.avatar,
            colour: me.colour,
            score: me.score,
            answered: this.answers.has(me.id),
            myAnswer: this.answers.get(me.id)?.optionId ?? null,
            last: showAnswer ? me.last : null,
          }
        : null,
    };
  }

  close() {
    clearTimeout(this.timer);
  }
}

export class Rooms {
  constructor() {
    this.rooms = new Map();
    this.listeners = new Map();
  }

  create(questions, opts = {}) {
    let code;
    do code = Array.from({ length: 4 }, () => CODE_LETTERS[randomInt(CODE_LETTERS.length)]).join('');
    while (this.rooms.has(code));
    const room = new Room({ code, questions, ...opts, onChange: (r) => this.emit(r) });
    this.rooms.set(code, room);
    this.sweep();
    return room;
  }

  get(code) {
    return this.rooms.get(String(code || '').toUpperCase()) || null;
  }

  subscribe(code, fn) {
    const set = this.listeners.get(code) || new Set();
    set.add(fn);
    this.listeners.set(code, set);
    return () => set.delete(fn);
  }

  emit(room) {
    for (const fn of this.listeners.get(room.code) || []) fn(room);
  }

  /** Drop rooms older than six hours. */
  sweep(now = Date.now()) {
    for (const [code, room] of this.rooms) {
      if (now - room.createdAt > 6 * 3600_000) {
        room.close();
        this.rooms.delete(code);
        this.listeners.delete(code);
      }
    }
  }
}
