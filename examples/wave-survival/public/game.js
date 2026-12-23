// Night Swarm: multiplayer rules. Enemies swarm the nearest living player.
// Constants (no state) may live at the top level; everything the game remembers lives in state.

const ARENA_W = 900;
const ARENA_H = 600;
const PLAYER_R = 14;
const BASE_HP = 100;
const PLAYER_SPEED = 210;     // px per second
const BULLET_SPEED = 540;     // px per second
const BULLET_R = 4;
const DASH_DIST = 110;
const DASH_COOLDOWN = 1.5;    // seconds
const PICKUP_R = 40;
const WAVE_LENGTH = 20;       // seconds per wave

function clamp(v, lo, hi) { return Math.max(lo, Math.min(hi, v)); }

function freshPlayerStats(ctx) {
  return {
    x: ARENA_W / 2 + (ctx.random() - 0.5) * 200,
    y: ARENA_H / 2 + (ctx.random() - 0.5) * 200,
    hp: BASE_HP,
    level: 1,
    xp: 0,
    fireRate: 0.25,        // seconds between shots
    lastShotAt: -1,
    dashReady: 0,
    aim: 0,
    dead: false,
  };
}

function spawnEnemy(state, ctx, type) {
  const side = Math.floor(ctx.random() * 4);
  let x, y;
  if (side === 0) { x = ctx.random() * ARENA_W; y = -20; }
  else if (side === 1) { x = ctx.random() * ARENA_W; y = ARENA_H + 20; }
  else if (side === 2) { x = -20; y = ctx.random() * ARENA_H; }
  else { x = ARENA_W + 20; y = ctx.random() * ARENA_H; }
  const brute = type === 'brute';
  state.enemies[ctx.id()] = {
    x, y,
    r: brute ? 22 : 12,
    type,
    hp: brute ? 5 : 1,
    speed: brute ? 48 : 96 + ctx.random() * 60,
    damage: brute ? 48 : 24,  // hp per second while touching a player
  };
}

function gainXp(p) {
  p.xp += 1;
  if (p.xp >= p.level * 5) {
    p.xp = 0;
    p.level += 1;
    p.fireRate *= 0.88;
    p.hp = Math.min(BASE_HP, p.hp + 20);
  }
}

export default {
  name: 'Night Swarm',
  maxPlayers: 8,

  input: {
    left: false,
    right: false,
    up: false,
    down: false,
    fire: false,
    aim: { default: 0, min: -3.15, max: 3.15 },
  },

  setup(ctx) {
    return { players: {}, enemies: {}, bullets: {}, gems: {}, wave: 1, waveStart: 0, lastSpawn: 0, over: false, finalWave: 0 };
  },

  join(state, player, ctx) {
    const stats = freshPlayerStats(ctx);
    stats.name = player.name;
    stats.score = 0;
    // Someone joining after the game ended waits for the next restart.
    if (state.over) stats.dead = true;
    state.players[player.id] = stats;
  },

  leave(state, playerId, ctx) {
    // Enemies pick their target each tick from living players, so nothing else refers to this player.
    delete state.players[playerId];
  },

  update(state, inputs, ctx) {
    if (state.over) return;
    const dt = ctx.dt;

    // Players: move, aim and fire.
    for (const [id, p] of Object.entries(state.players)) {
      if (p.dead) continue;
      const i = inputs[id] || {};
      p.aim = typeof i.aim === 'number' ? i.aim : p.aim;
      const dx = (i.right ? 1 : 0) - (i.left ? 1 : 0);
      const dy = (i.down ? 1 : 0) - (i.up ? 1 : 0);
      const len = Math.hypot(dx, dy) || 1;
      p.x = clamp(p.x + dx / len * PLAYER_SPEED * dt, PLAYER_R, ARENA_W - PLAYER_R);
      p.y = clamp(p.y + dy / len * PLAYER_SPEED * dt, PLAYER_R, ARENA_H - PLAYER_R);
      if (i.fire && ctx.time - p.lastShotAt >= p.fireRate) {
        p.lastShotAt = ctx.time;
        state.bullets[ctx.id()] = {
          x: p.x, y: p.y,
          vx: Math.cos(p.aim) * BULLET_SPEED,
          vy: Math.sin(p.aim) * BULLET_SPEED,
          owner: id,
        };
      }
    }

    // Waves and spawning. Nothing spawns while no one is alive to chase.
    if (ctx.time - state.waveStart > WAVE_LENGTH) { state.wave += 1; state.waveStart = ctx.time; }
    const anyoneAlive = Object.values(state.players).some(p => !p.dead);
    if (anyoneAlive && ctx.time - state.lastSpawn > Math.max(0.2, 1 - state.wave * 0.08)) {
      state.lastSpawn = ctx.time;
      spawnEnemy(state, ctx, ctx.random() < state.wave * 0.05 ? 'brute' : 'bat');
    }

    // Enemies chase the nearest living player and damage them on contact.
    for (const e of Object.values(state.enemies)) {
      let target = null;
      let best = Infinity;
      for (const p of Object.values(state.players)) {
        if (p.dead) continue;
        const d = Math.hypot(p.x - e.x, p.y - e.y);
        if (d < best) { best = d; target = p; }
      }
      if (!target) continue;
      const a = Math.atan2(target.y - e.y, target.x - e.x);
      e.x += Math.cos(a) * e.speed * dt;
      e.y += Math.sin(a) * e.speed * dt;
      if (Math.hypot(target.x - e.x, target.y - e.y) < PLAYER_R + e.r) {
        target.hp -= e.damage * dt;
      }
    }

    // Bullets: move, then hit the first enemy they touch.
    for (const b of Object.values(state.bullets)) {
      b.x += b.vx * dt;
      b.y += b.vy * dt;
    }
    for (const [bid, b] of Object.entries(state.bullets)) {
      for (const [eid, e] of Object.entries(state.enemies)) {
        if (Math.hypot(b.x - e.x, b.y - e.y) < BULLET_R + e.r) {
          delete state.bullets[bid];
          e.hp -= 1;
          if (e.hp <= 0) {
            const owner = state.players[b.owner];
            if (owner) owner.score += e.type === 'brute' ? 50 : 10;
            state.gems[ctx.id()] = { x: e.x, y: e.y };
            ctx.emit('kill', { x: e.x, y: e.y, brute: e.type === 'brute' });
            delete state.enemies[eid];
          }
          break;
        }
      }
      if (state.bullets[bid] && (b.x < -10 || b.x > ARENA_W + 10 || b.y < -10 || b.y > ARENA_H + 10)) {
        delete state.bullets[bid];
      }
    }

    // Gems: the first living player nearby collects them.
    for (const [gid, g] of Object.entries(state.gems)) {
      for (const p of Object.values(state.players)) {
        if (!p.dead && Math.hypot(p.x - g.x, p.y - g.y) < PICKUP_R) {
          gainXp(p);
          delete state.gems[gid];
          break;
        }
      }
    }

    // Deaths and game over.
    for (const p of Object.values(state.players)) {
      if (!p.dead && p.hp <= 0) {
        p.dead = true;
        p.hp = 0;
      }
    }
    const players = Object.values(state.players);
    if (players.length > 0 && !players.some(p => !p.dead)) {
      state.over = true;
      state.finalWave = state.wave;
    }
  },

  actions: {
    dash(state, playerId, payload, ctx) {
      const p = state.players[playerId];
      if (!p) ctx.reject('not in the game');
      if (p.dead) ctx.reject('you are dead');
      if (ctx.time < p.dashReady) ctx.reject('dash is recharging');
      p.x = clamp(p.x + Math.cos(p.aim) * DASH_DIST, PLAYER_R, ARENA_W - PLAYER_R);
      p.y = clamp(p.y + Math.sin(p.aim) * DASH_DIST, PLAYER_R, ARENA_H - PLAYER_R);
      p.dashReady = ctx.time + DASH_COOLDOWN;
    },

    restart(state, playerId, payload, ctx) {
      if (!state.over) ctx.reject('the game is still running');
      state.enemies = {};
      state.bullets = {};
      state.gems = {};
      state.wave = 1;
      state.waveStart = ctx.time;
      state.lastSpawn = ctx.time;
      state.over = false;
      state.finalWave = 0;
      for (const id of Object.keys(state.players)) {
        const old = state.players[id];
        state.players[id] = { ...freshPlayerStats(ctx), name: old.name, score: 0 };
      }
    },
  },

  invariants: {
    playersInArena: state => Object.values(state.players).every(p =>
      Number.isFinite(p.x) && Number.isFinite(p.y) && p.hp >= 0),
  },

  bot(state, me, ctx) {
    const p = state.players[me];
    if (!p) return {};
    if (state.over) return { input: {}, actions: [['restart', null]] };
    if (p.dead) return { input: {} };

    // A reckless player: charges the nearest enemy and fires only now and then.
    let target = null;
    let best = Infinity;
    for (const e of Object.values(state.enemies)) {
      const d = Math.hypot(e.x - p.x, e.y - p.y);
      if (d < best) { best = d; target = e; }
    }
    const aim = target ? Math.atan2(target.y - p.y, target.x - p.x) : p.aim;
    const actions = [];
    if (ctx.random() < 0.03) actions.push(['dash', null]);
    return {
      input: {
        left: !!target && target.x < p.x,
        right: !!target && target.x > p.x,
        up: !!target && target.y < p.y,
        down: !!target && target.y > p.y,
        fire: ctx.random() < 0.15,
        aim,
      },
      actions,
    };
  },
};
