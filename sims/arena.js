(function () {
  "use strict";

  window.BalanceLabSims = window.BalanceLabSims || {};

  const W = 880;
  const H = 380;

  // Deterministic meadow decor tufts & pebbles
  const DECOR = [];
  for (let i = 0; i < 28; i++) {
    DECOR.push({
      x: 42 + ((i * 197) % (W - 84)),
      y: 42 + ((i * 113) % (H - 84)),
      kind: i % 3 === 0 ? "stone" : "grass",
    });
  }

  function calcEffectiveDmg(rawDmg, armor, mode) {
    if (mode === "flat") {
      return Math.max(0, rawDmg - armor);
    }
    return rawDmg * (100 / (100 + armor));
  }

  function calcTTK(hp, armor, mode, dmg, fireRate) {
    const perShot = calcEffectiveDmg(dmg, armor, mode);
    if (perShot <= 0.01) return Infinity;
    return hp / (perShot / fireRate);
  }

  const PRESETS = [
    {
      id: "norm",
      label: "Норма",
      params: { dmg: 10, fireRate: 0.44, armorMode: "diminishing", armor: 35, priceMult: 1.32, gold: 8, restSec: 3.5 },
    },
    {
      id: "flat_zero",
      label: "Броня глушит в ноль",
      params: { dmg: 9, fireRate: 0.24, armorMode: "flat", armor: 15, priceMult: 1.2, gold: 7, restSec: 3.0 },
    },
    {
      id: "snowball",
      label: "Слишком богат",
      params: { dmg: 18, fireRate: 0.22, armorMode: "diminishing", armor: 10, priceMult: 1.0, gold: 24, restSec: 2.5 },
    },
    {
      id: "no_breather",
      label: "Без пауз и скучно",
      params: { dmg: 6, fireRate: 0.85, armorMode: "diminishing", armor: 60, priceMult: 1.4, gold: 4, restSec: 0 },
    },
  ];

  const CONTROLS = [
    {
      key: "dmg",
      type: "range",
      label: "Урон выстрела",
      min: 4,
      max: 34,
      step: 1,
      unit: "",
      help: "Сколько снимает одно попадание",
    },
    {
      key: "fireRate",
      type: "range",
      label: "Пауза между выстрелами",
      min: 0.14,
      max: 1.1,
      step: 0.04,
      unit: " с",
      help: "Меньше пауза — чаще летит стрела",
    },
    {
      key: "armorMode",
      type: "segmented",
      label: "Как работает броня",
      options: [
        { value: "diminishing", label: "Смягчает (%)" },
        { value: "flat", label: "Вычитает в лоб" },
      ],
      help: "Вычитание обнуляет слабые быстрые выстрелы",
    },
    {
      key: "armor",
      type: "range",
      label: "Броня рыцаря и босса",
      min: 0,
      max: 70,
      step: 5,
      unit: "",
      help: "Насколько крепкий щит у сильных врагов",
    },
    {
      key: "gold",
      type: "range",
      label: "Монеты с врага",
      min: 2,
      max: 25,
      step: 1,
      unit: "",
      help: "Сколько падает за каждого слизня",
    },
    {
      key: "priceMult",
      type: "range",
      label: "Наценка в лавке",
      min: 1.0,
      max: 1.7,
      step: 0.05,
      unit: "×",
      help: "Во сколько раз дорожает каждая новая покупка",
    },
    {
      key: "restSec",
      type: "range",
      label: "Пауза на лавку",
      min: 0,
      max: 6,
      step: 0.5,
      unit: " с",
      help: "Сколько секунд дается на передышку между волнами",
    },
  ];

  function createArenaState(params, isBot) {
    return {
      isBot: !!isBot,
      player: {
        x: W / 2,
        y: H / 2,
        aimAngle: 0,
        hp: 120,
        maxHp: 120,
        gold: 0,
        bonusDmg: 0,
        fireMult: 1,
        fireCd: 0,
        dashCd: 0,
        dashTimer: 0,
        invuln: 0,
      },
      wave: 1,
      waveTime: 0,
      phase: "combat",
      shopTimer: 0,
      shopCost: 22,
      purchases: 0,
      spawnAcc: 0,
      bossSpawned: false,
      bossSpawnTime: 0,
      bossKillTime: 0,
      enemies: [],
      bullets: [],
      coins: [],
      popups: [],
      elapsed: 0,
      chartPoints: [{ t: 0, income: 0, price: 22 }],
      lastChartT: -2,
      shopButtonsRects: [],
    };
  }

  function spawnEnemy(state, kind, params) {
    const side = Math.floor(Math.random() * 4);
    let x = 20;
    let y = 20;
    if (side === 0) { x = Math.random() * W; y = -16; }
    else if (side === 1) { x = W + 16; y = Math.random() * H; }
    else if (side === 2) { x = Math.random() * W; y = H + 16; }
    else { x = -16; y = Math.random() * H; }

    if (kind === "slime") {
      state.enemies.push({ kind: "slime", x, y, r: 13, hp: 30, maxHp: 30, armor: 0, speed: 125, dmg: 14, atkCd: 0, reward: params.gold, phase: Math.random() * 6 });
    } else if (kind === "knight") {
      state.enemies.push({ kind: "knight", x, y, r: 17, hp: 80, maxHp: 80, armor: params.armor, speed: 94, dmg: 22, atkCd: 0, reward: params.gold * 2, phase: Math.random() * 6 });
    } else {
      state.bossSpawned = true;
      state.bossSpawnTime = state.elapsed;
      state.enemies.push({ kind: "boss", x: W / 2, y: 26, r: 27, hp: 520, maxHp: 520, armor: params.armor, speed: 122, dmg: 28, atkCd: 0, reward: params.gold * 8, phase: 0 });
    }
  }

  function buyUpgrade(state, idx, params) {
    if (state.player.gold < state.shopCost) return false;
    state.player.gold -= state.shopCost;
    state.purchases++;
    state.shopCost = Math.round(state.shopCost * params.priceMult);
    if (idx === 0) state.player.bonusDmg += 4;
    else if (idx === 1) state.player.fireMult *= 1.22;
    else state.player.hp = Math.min(state.player.maxHp + 20, state.player.hp + 35);
    return true;
  }

  function stepArena(state, params, input, dt) {
    if (state.phase === "won" || state.phase === "lost") return;

    state.elapsed += dt;
    const pl = state.player;

    if (pl.invuln > 0) pl.invuln -= dt;
    if (pl.dashCd > 0) pl.dashCd -= dt;
    if (pl.dashTimer > 0) pl.dashTimer -= dt;
    if (pl.fireCd > 0) pl.fireCd -= dt;

    if (state.phase === "shop") {
      state.shopTimer -= dt;
      if (state.isBot) {
        while (pl.gold >= state.shopCost) {
          const choice = state.purchases % 3 === 0 ? 0 : (state.purchases % 3 === 1 ? 1 : (pl.hp < 85 ? 2 : 0));
          buyUpgrade(state, choice, params);
        }
      } else {
        if (input.buy1) buyUpgrade(state, 0, params);
        if (input.buy2) buyUpgrade(state, 1, params);
        if (input.buy3) buyUpgrade(state, 2, params);
        if (input.clickedCanvas) {
          for (let bi = 0; bi < state.shopButtonsRects.length; bi++) {
            const b = state.shopButtonsRects[bi];
            if (input.mouseX >= b.x && input.mouseX <= b.x + b.w && input.mouseY >= b.y && input.mouseY <= b.y + b.h) {
              buyUpgrade(state, bi, params);
            }
          }
        }
      }
      if (state.shopTimer <= 0 || input.skipShop) {
        state.wave++;
        state.waveTime = 0;
        state.phase = "combat";
        if (state.wave === 3) spawnEnemy(state, "boss", params);
      }
      return;
    }

    state.waveTime += dt;

    let mx = 0;
    let my = 0;
    if (state.isBot) {
      let dangerX = 0;
      let dangerY = 0;
      for (let i = 0; i < state.enemies.length; i++) {
        const e = state.enemies[i];
        const dx = pl.x - e.x;
        const dy = pl.y - e.y;
        const dist = Math.hypot(dx, dy) || 1;
        if (dist < 145) {
          const w = (145 - dist) / dist;
          dangerX += dx * w;
          dangerY += dy * w;
        }
      }
      if (Math.hypot(dangerX, dangerY) > 10) {
        mx = dangerX;
        my = dangerY;
        if (pl.dashCd <= 0 && Math.hypot(dangerX, dangerY) > 100) {
          pl.dashTimer = 0.16;
          pl.dashCd = 2.6;
          pl.invuln = 0.25;
        }
      } else if (state.coins.length > 0) {
        mx = state.coins[0].x - pl.x;
        my = state.coins[0].y - pl.y;
      } else {
        mx = W / 2 - pl.x;
        my = H / 2 - pl.y;
      }
    } else {
      if (input.left) mx -= 1;
      if (input.right) mx += 1;
      if (input.up) my -= 1;
      if (input.down) my += 1;
      if (input.space && pl.dashCd <= 0) {
        pl.dashTimer = 0.16;
        pl.dashCd = 2.2;
        pl.invuln = 0.24;
      }
    }

    const mLen = Math.hypot(mx, my);
    if (mLen > 0) {
      const baseSpeed = state.isBot ? 185 : 215;
      const speed = pl.dashTimer > 0 ? 500 : baseSpeed;
      pl.x = Math.max(26, Math.min(W - 26, pl.x + (mx / mLen) * speed * dt));
      pl.y = Math.max(26, Math.min(H - 26, pl.y + (my / mLen) * speed * dt));
    }

    const waveDuration = state.wave === 1 ? 14 : (state.wave === 2 ? 16 : 999);
    if (state.wave < 3 && state.waveTime >= waveDuration) {
      if (state.enemies.length <= 2 || state.waveTime >= waveDuration + 4) {
        state.enemies = [];
        if (params.restSec >= 0.4) {
          state.phase = "shop";
          state.shopTimer = params.restSec;
        } else {
          state.wave++;
          state.waveTime = 0;
          if (state.wave === 3) spawnEnemy(state, "boss", params);
        }
        return;
      }
    } else if (state.waveTime < waveDuration) {
      state.spawnAcc += dt;
      const interval = state.wave === 1 ? 1.5 : (state.wave === 2 ? 1.35 : 3.2);
      if (state.spawnAcc >= interval && state.enemies.length < 18) {
        state.spawnAcc = 0;
        if (state.wave === 1) spawnEnemy(state, "slime", params);
        else if (state.wave === 2) spawnEnemy(state, Math.random() < 0.45 ? "knight" : "slime", params);
        else if (state.enemies.length < 5) spawnEnemy(state, "slime", params);
      }
    }

    const curFireInterval = Math.max(0.08, params.fireRate / pl.fireMult);
    if (pl.fireCd <= 0 && (state.enemies.length > 0 || (!state.isBot && input.mouseDown))) {
      let tx = input.hasMouse && !state.isBot ? input.mouseX : pl.x + 1;
      let ty = input.hasMouse && !state.isBot ? input.mouseY : pl.y;
      if (state.enemies.length > 0 && (state.isBot || !input.hasMouse)) {
        let best = state.enemies[0];
        let bestD = Infinity;
        for (let i = 0; i < state.enemies.length; i++) {
          const d = Math.hypot(state.enemies[i].x - pl.x, state.enemies[i].y - pl.y);
          if (d < bestD) { bestD = d; best = state.enemies[i]; }
        }
        tx = best.x;
        ty = best.y;
      }
      const adx = tx - pl.x;
      const ady = ty - pl.y;
      const alen = Math.hypot(adx, ady) || 1;
      pl.aimAngle = Math.atan2(ady, adx);
      state.bullets.push({
        x: pl.x + (adx / alen) * 14,
        y: pl.y + (ady / alen) * 14,
        vx: (adx / alen) * 520,
        vy: (ady / alen) * 520,
        dmg: params.dmg + pl.bonusDmg,
        life: 1.5,
      });
      pl.fireCd = curFireInterval;
    }

    for (let bi = state.bullets.length - 1; bi >= 0; bi--) {
      const b = state.bullets[bi];
      b.x += b.vx * dt;
      b.y += b.vy * dt;
      b.life -= dt;
      let hit = false;
      for (let ei = state.enemies.length - 1; ei >= 0; ei--) {
        const e = state.enemies[ei];
        if (Math.hypot(b.x - e.x, b.y - e.y) <= e.r + 5) {
          const dealt = calcEffectiveDmg(b.dmg, e.armor, params.armorMode);
          e.hp -= dealt;
          hit = true;
          if (state.popups.length < 24) {
            state.popups.push({
              x: e.x + (Math.random() - 0.5) * 14,
              y: e.y - e.r - 4,
              txt: dealt <= 0.05 ? "0 блок" : "-" + Math.round(dealt),
              color: dealt <= 0.05 ? "#64748b" : "#1f1b16",
              life: 0.55,
            });
          }
          if (e.hp <= 0) {
            state.coins.push({ x: e.x, y: e.y, val: e.reward });
            if (e.kind === "boss") {
              state.bossKillTime = state.elapsed - state.bossSpawnTime;
              state.enemies.splice(ei, 1);
              state.phase = "won";
              return;
            }
            state.enemies.splice(ei, 1);
          }
          break;
        }
      }
      if (hit || b.life <= 0) state.bullets.splice(bi, 1);
    }

    for (let ei = 0; ei < state.enemies.length; ei++) {
      const e = state.enemies[ei];
      if (e.atkCd > 0) e.atkCd -= dt;
      e.phase += dt * 7;
      const dx = pl.x - e.x;
      const dy = pl.y - e.y;
      const d = Math.hypot(dx, dy) || 1;
      e.x += (dx / d) * e.speed * dt;
      e.y += (dy / d) * e.speed * dt;
      if (d <= e.r + 14 && e.atkCd <= 0 && pl.invuln <= 0) {
        pl.hp -= e.dmg;
        pl.invuln = 0.45;
        e.atkCd = 0.85;
        state.popups.push({ x: pl.x, y: pl.y - 18, txt: "-" + e.dmg, color: "#dc2626", life: 0.65 });
        if (pl.hp <= 0) {
          pl.hp = 0;
          state.phase = "lost";
          return;
        }
      }
    }

    for (let ci = state.coins.length - 1; ci >= 0; ci--) {
      const c = state.coins[ci];
      const d = Math.hypot(c.x - pl.x, c.y - pl.y);
      if (d < 62) {
        c.x += ((pl.x - c.x) / (d || 1)) * 280 * dt;
        c.y += ((pl.y - c.y) / (d || 1)) * 280 * dt;
      }
      if (d < 22) {
        pl.gold += c.val;
        state.coins.splice(ci, 1);
      }
    }

    for (let pi = state.popups.length - 1; pi >= 0; pi--) {
      state.popups[pi].y -= 26 * dt;
      state.popups[pi].life -= dt;
      if (state.popups[pi].life <= 0) state.popups.splice(pi, 1);
    }

    if (state.elapsed - state.lastChartT >= 2) {
      state.lastChartT = state.elapsed;
      state.chartPoints.push({
        t: Math.round(state.elapsed),
        income: Math.min(200, pl.gold),
        price: Math.min(200, state.shopCost),
      });
    }
  }

  function renderArena(ctx, w, h, state, params, input) {
    ctx.clearRect(0, 0, w, h);

    // Warm sunny meadow background
    ctx.fillStyle = "#e3f2d7";
    ctx.fillRect(0, 0, w, h);

    // Subtle wooden border fence
    ctx.strokeStyle = "#b08968";
    ctx.lineWidth = 10;
    ctx.strokeRect(5, 5, w - 10, h - 10);

    // Grass tufts and small pebbles
    for (let i = 0; i < DECOR.length; i++) {
      const d = DECOR[i];
      if (d.kind === "stone") {
        ctx.fillStyle = "#d5ccb8";
        ctx.beginPath();
        ctx.ellipse(d.x, d.y, 7, 4, 0, 0, Math.PI * 2);
        ctx.fill();
      } else {
        ctx.strokeStyle = "#97c87e";
        ctx.lineWidth = 2;
        ctx.beginPath();
        ctx.moveTo(d.x - 4, d.y + 3);
        ctx.lineTo(d.x - 6, d.y - 4);
        ctx.moveTo(d.x, d.y + 3);
        ctx.lineTo(d.x, d.y - 6);
        ctx.moveTo(d.x + 4, d.y + 3);
        ctx.lineTo(d.x + 6, d.y - 4);
        ctx.stroke();
      }
    }

    // Coins with bright center shine
    for (let i = 0; i < state.coins.length; i++) {
      const c = state.coins[i];
      ctx.fillStyle = "rgba(31, 27, 22, 0.14)";
      ctx.beginPath();
      ctx.ellipse(c.x, c.y + 6, 6, 3, 0, 0, Math.PI * 2);
      ctx.fill();
      ctx.fillStyle = "#f59e0b";
      ctx.beginPath();
      ctx.arc(c.x, c.y, 6, 0, Math.PI * 2);
      ctx.fill();
      ctx.fillStyle = "#fef08a";
      ctx.beginPath();
      ctx.arc(c.x - 1.5, c.y - 1.5, 2.2, 0, Math.PI * 2);
      ctx.fill();
    }

    // Enemies with cute clear silhouettes
    for (let i = 0; i < state.enemies.length; i++) {
      const e = state.enemies[i];
      const bob = Math.sin(e.phase) * 2;
      // Contact shadow
      ctx.fillStyle = "rgba(31, 27, 22, 0.16)";
      ctx.beginPath();
      ctx.ellipse(e.x, e.y + e.r - 1, e.r * 0.9, e.r * 0.42, 0, 0, Math.PI * 2);
      ctx.fill();

      if (e.kind === "slime") {
        ctx.fillStyle = "#4ade80";
        ctx.strokeStyle = "#15803d";
        ctx.lineWidth = 2;
        ctx.beginPath();
        ctx.arc(e.x, e.y + bob, e.r, 0, Math.PI * 2);
        ctx.fill();
        ctx.stroke();
        // Cute eyes
        ctx.fillStyle = "#1f1b16";
        ctx.beginPath();
        ctx.arc(e.x - 4, e.y - 2 + bob, 2, 0, Math.PI * 2);
        ctx.arc(e.x + 4, e.y - 2 + bob, 2, 0, Math.PI * 2);
        ctx.fill();
      } else if (e.kind === "knight") {
        ctx.fillStyle = "#475569";
        ctx.strokeStyle = "#1e293b";
        ctx.lineWidth = 2;
        ctx.beginPath();
        ctx.arc(e.x, e.y + bob, e.r, 0, Math.PI * 2);
        ctx.fill();
        ctx.stroke();
        // Visor + steel shield
        ctx.fillStyle = "#e2e8f0";
        ctx.fillRect(e.x - 8, e.y - 4 + bob, 16, 4);
        ctx.fillStyle = "#94a3b8";
        ctx.strokeStyle = "#334155";
        ctx.lineWidth = 1.5;
        ctx.beginPath();
        ctx.arc(e.x + 12, e.y + 3 + bob, 8, 0, Math.PI * 2);
        ctx.fill();
        ctx.stroke();
      } else {
        // Boss with golden crown
        ctx.fillStyle = "#dc2626";
        ctx.strokeStyle = "#7f1d1d";
        ctx.lineWidth = 2.5;
        ctx.beginPath();
        ctx.arc(e.x, e.y + bob, e.r, 0, Math.PI * 2);
        ctx.fill();
        ctx.stroke();
        // Golden crown
        ctx.fillStyle = "#facc15";
        ctx.beginPath();
        ctx.moveTo(e.x - 14, e.y - e.r + 4 + bob);
        ctx.lineTo(e.x - 10, e.y - e.r - 9 + bob);
        ctx.lineTo(e.x - 3, e.y - e.r - 1 + bob);
        ctx.lineTo(e.x, e.y - e.r - 12 + bob);
        ctx.lineTo(e.x + 3, e.y - e.r - 1 + bob);
        ctx.lineTo(e.x + 10, e.y - e.r - 9 + bob);
        ctx.lineTo(e.x + 14, e.y - e.r + 4 + bob);
        ctx.closePath();
        ctx.fill();
        // Angry eyes
        ctx.fillStyle = "#fef08a";
        ctx.fillRect(e.x - 10, e.y - 5 + bob, 6, 4);
        ctx.fillRect(e.x + 4, e.y - 5 + bob, 6, 4);
      }

      // Crisp HP bar
      const bw = e.r * 2 + 6;
      ctx.fillStyle = "rgba(31, 27, 22, 0.2)";
      ctx.fillRect(e.x - bw / 2, e.y - e.r - 14, bw, 5);
      ctx.fillStyle = e.kind === "boss" ? "#dc2626" : "#15803d";
      ctx.fillRect(e.x - bw / 2, e.y - e.r - 14, Math.max(0, (e.hp / e.maxHp) * bw), 5);
    }

    // Warm bright bolts
    for (let i = 0; i < state.bullets.length; i++) {
      const b = state.bullets[i];
      ctx.fillStyle = "#ea580c";
      ctx.beginPath();
      ctx.arc(b.x, b.y, 5, 0, Math.PI * 2);
      ctx.fill();
      ctx.fillStyle = "#fef08a";
      ctx.beginPath();
      ctx.arc(b.x, b.y, 2.5, 0, Math.PI * 2);
      ctx.fill();
    }

    // Hero with blue cape and pointing staff
    const pl = state.player;
    ctx.fillStyle = "rgba(31, 27, 22, 0.16)";
    ctx.beginPath();
    ctx.ellipse(pl.x, pl.y + 13, 12, 5, 0, 0, Math.PI * 2);
    ctx.fill();

    ctx.fillStyle = pl.invuln > 0 ? "#93c5fd" : "#2563eb";
    ctx.strokeStyle = "#1e3a8a";
    ctx.lineWidth = 2;
    ctx.beginPath();
    ctx.arc(pl.x, pl.y, 13, 0, Math.PI * 2);
    ctx.fill();
    ctx.stroke();

    ctx.fillStyle = "#fef3c7";
    ctx.beginPath();
    ctx.arc(pl.x, pl.y - 2, 6, 0, Math.PI * 2);
    ctx.fill();

    // Pointer weapon stick
    ctx.strokeStyle = "#7c2d12";
    ctx.lineWidth = 3;
    ctx.beginPath();
    ctx.moveTo(pl.x + Math.cos(pl.aimAngle) * 8, pl.y + Math.sin(pl.aimAngle) * 8);
    ctx.lineTo(pl.x + Math.cos(pl.aimAngle) * 20, pl.y + Math.sin(pl.aimAngle) * 20);
    ctx.stroke();

    if (!state.isBot && input.hasMouse && state.phase === "combat") {
      ctx.strokeStyle = "rgba(37, 99, 235, 0.55)";
      ctx.lineWidth = 1.5;
      ctx.beginPath();
      ctx.arc(input.mouseX, input.mouseY, 10, 0, Math.PI * 2);
      ctx.stroke();
    }

    // Floating damage numbers
    ctx.font = "600 12px IBM Plex Mono, monospace";
    ctx.textAlign = "center";
    for (let i = 0; i < state.popups.length; i++) {
      const p = state.popups[i];
      ctx.globalAlpha = Math.max(0, p.life * 1.6);
      ctx.fillStyle = p.color;
      ctx.fillText(p.txt, p.x, p.y);
    }
    ctx.globalAlpha = 1;
    ctx.textAlign = "left";

    // Top HUD pill
    ctx.fillStyle = "rgba(255, 255, 255, 0.94)";
    ctx.fillRect(14, 14, 344, 40);
    ctx.strokeStyle = "rgba(31, 27, 22, 0.14)";
    ctx.lineWidth = 1;
    ctx.strokeRect(14, 14, 344, 40);
    ctx.fillStyle = "#15803d";
    ctx.font = "500 12px IBM Plex Mono, monospace";
    ctx.fillText("HP " + Math.round(pl.hp) + "/" + pl.maxHp, 24, 38);
    ctx.fillStyle = "#b45309";
    ctx.fillText("Монеты: " + pl.gold, 128, 38);
    ctx.fillStyle = "#2563eb";
    ctx.fillText("Волна " + state.wave + "/3", 252, 38);

    // Clean light shop panel
    state.shopButtonsRects = [];
    if (state.phase === "shop") {
      ctx.fillStyle = "rgba(255, 255, 255, 0.96)";
      ctx.fillRect(120, 88, w - 240, 198);
      ctx.strokeStyle = "#2563eb";
      ctx.lineWidth = 2;
      ctx.strokeRect(120, 88, w - 240, 198);

      ctx.fillStyle = "#1f1b16";
      ctx.font = "500 16px IBM Plex Sans, sans-serif";
      ctx.textAlign = "center";
      ctx.fillText("Передышка (" + state.shopTimer.toFixed(1) + " с) — монет: " + pl.gold, w / 2, 120);
      ctx.textAlign = "left";

      const opts = [
        { k: "1", title: "+4 к урону" },
        { k: "2", title: "Стрелять быстрее" },
        { k: "3", title: "Полечиться +35 HP" },
      ];
      for (let i = 0; i < 3; i++) {
        const bx = 148 + i * 198;
        const by = 146;
        const bw = 184;
        const bh = 96;
        state.shopButtonsRects.push({ x: bx, y: by, w: bw, h: bh });
        const canBuy = pl.gold >= state.shopCost;
        ctx.fillStyle = canBuy ? "#f5f2eb" : "#faf8f4";
        ctx.fillRect(bx, by, bw, bh);
        ctx.strokeStyle = canBuy ? "#15803d" : "rgba(31, 27, 22, 0.14)";
        ctx.lineWidth = 1.5;
        ctx.strokeRect(bx, by, bw, bh);

        ctx.fillStyle = "#2563eb";
        ctx.font = "500 12px IBM Plex Mono, monospace";
        ctx.fillText("Кнопка " + opts[i].k, bx + 14, by + 24);
        ctx.fillStyle = "#1f1b16";
        ctx.font = "500 13px IBM Plex Sans, sans-serif";
        ctx.fillText(opts[i].title, bx + 14, by + 50);
        ctx.fillStyle = canBuy ? "#b45309" : "#766d61";
        ctx.font = "500 12px IBM Plex Mono, monospace";
        ctx.fillText("Цена: " + state.shopCost, bx + 14, by + 76);
      }
    }

    if (state.phase === "won" || state.phase === "lost") {
      ctx.fillStyle = "rgba(255, 255, 255, 0.96)";
      ctx.fillRect(w / 2 - 205, h / 2 - 54, 410, 108);
      ctx.strokeStyle = state.phase === "won" ? "#15803d" : "#dc2626";
      ctx.lineWidth = 2;
      ctx.strokeRect(w / 2 - 205, h / 2 - 54, 410, 108);
      ctx.fillStyle = state.phase === "won" ? "#15803d" : "#dc2626";
      ctx.font = "500 17px IBM Plex Sans, sans-serif";
      ctx.textAlign = "center";
      ctx.fillText(state.phase === "won" ? "Босс побежден" : "Герой проиграл", w / 2, h / 2 - 18);
      ctx.fillStyle = "#1f1b16";
      ctx.font = "13px IBM Plex Sans, sans-serif";
      ctx.fillText(
        state.phase === "won"
          ? "Бой с боссом шел " + state.bossKillTime.toFixed(1) + " с, покупок: " + state.purchases
          : "Продержались " + state.elapsed.toFixed(1) + " с до волны " + state.wave,
        w / 2,
        h / 2 + 12
      );
      ctx.textAlign = "left";
    }
  }

  function diagnoseArena(state, params) {
    const knightTTK = calcTTK(80, params.armor, params.armorMode, params.dmg, params.fireRate);
    const bossTTK = calcTTK(520, params.armor, params.armorMode, params.dmg, params.fireRate);

    if (!isFinite(knightTTK) || !isFinite(bossTTK)) {
      return {
        tone: "bad",
        title: "Броня полностью гасит выстрелы",
        text: "Урон " + params.dmg + " меньше брони " + params.armor + ", поэтому по рыцарям летит ноль. Переключите броню на смягчение или поднимите урон.",
      };
    }
    if (params.restSec < 0.8) {
      return {
        tone: "warn",
        title: "Нет паузы между волнами",
        text: "Игрок не успевает зайти в лавку и выдохнуть — бой превращается в сплошную беготню.",
      };
    }
    if (params.priceMult <= 1.08 && params.gold >= 15) {
      return {
        tone: "warn",
        title: "Слишком быстрый разгон в лавке",
        text: "Дешевые улучшения быстро превращают героя в пулемет — босс падает за секунду.",
      };
    }
    if (bossTTK > 40) {
      return {
        tone: "bad",
        title: "Босс бьется слишком долго (" + bossTTK.toFixed(0) + " с)",
        text: "Долгая возня с одной полоской жизни утомляет. Удобно, когда босс держится 15–32 секунды.",
      };
    }
    return {
      tone: "good",
      title: "Бой и цены в порядке",
      text: "Рыцарь падает примерно за " + knightTTK.toFixed(1) + " с, а босс рассчитан на " + bossTTK.toFixed(1) + " с до покупок в лавке.",
    };
  }

  function verifyArena(params) {
    const bossTTK = calcTTK(520, params.armor, params.armorMode, params.dmg, params.fireRate);
    if (!isFinite(bossTTK)) {
      return {
        pass: false,
        text: "Не прошло: при вычитании брони (" + params.armor + ") выстрелы на " + params.dmg + " урона вообще не пробивают рыцарей и босса.",
      };
    }
    const N = 200;
    let wins = 0;
    let totalBossT = 0;
    for (let i = 0; i < N; i++) {
      const sim = createArenaState(params, true);
      for (let s = 0; s < 3600; s++) {
        stepArena(sim, params, {}, 1 / 30);
        if (sim.phase === "won" || sim.phase === "lost") break;
      }
      if (sim.phase === "won") {
        wins++;
        totalBossT += sim.bossKillTime;
      }
    }
    const wr = (wins / N) * 100;
    const avgBoss = wins > 0 ? totalBossT / wins : 0;
    const ok = wr >= 35 && wr <= 85 && avgBoss >= 10 && avgBoss <= 35 && params.restSec >= 1.5;
    let msg = "Побед над боссом: " + wr.toFixed(0) + "% из " + N;
    if (wins > 0) msg += ", средний бой с боссом — " + avgBoss.toFixed(1) + " с. ";
    else msg += ". ";
    if (!ok) {
      if (params.restSec < 1.5) msg += "Добавьте паузу между волнами хотя бы на 1.5 секунды.";
      else if (wr < 35) msg += "Слишком трудно: поднимите урон или снизьте броню.";
      else if (avgBoss < 10) msg += "Босс умирает за " + avgBoss.toFixed(1) + " с — поднимите наценку в лавке или броню.";
      else if (avgBoss > 35) msg += "Бой тянется дольше 35 с — поднимите урон или скорострельность.";
      else msg += "Слишком просто (" + wr.toFixed(0) + "% побед): уменьшите монеты или добавьте брони.";
    } else {
      msg += "Хорошо: волны не душат, лавка помогает, а босс чувствуется серьезным.";
    }
    return { pass: ok, text: msg };
  }

  window.BalanceLabSims.arena = {
    id: "arena",
    title: "Арена волн: броня и цены в лавке",
    subtitle: "Уходите от врагов, собирайте монеты и усиливайтесь в передышках до босса 3-й волны",
    controlsHint: [
      { keys: ["W", "A", "S", "D"], label: "Бег" },
      { keys: ["Пробел"], label: "Рывок" },
      { keys: ["Мышь"], label: "Прицел и покупки" },
    ],
    touchButtons: [
      { id: "left", label: "Влево (A)" },
      { id: "right", label: "Вправо (D)" },
      { id: "up", label: "Вверх (W)" },
      { id: "down", label: "Вниз (S)" },
      { id: "space", label: "Рывок" },
    ],
    presets: PRESETS,
    controls: CONTROLS,
    mission: "Сделайте так, чтобы выстрелы пробивали броню, пауза была от 1.5 с, а из 200 боев выигрывали 35–85% за 10–35 с на боссе",
    createState: createArenaState,
    step: stepArena,
    render: renderArena,
    diagnose: diagnoseArena,
    verify: verifyArena,
    getMetrics: function (state, params) {
      const dps = (params.dmg + state.player.bonusDmg) / (params.fireRate / state.player.fireMult);
      const kTTK = calcTTK(80, params.armor, params.armorMode, params.dmg + state.player.bonusDmg, params.fireRate / state.player.fireMult);
      const bTTK = calcTTK(520, params.armor, params.armorMode, params.dmg + state.player.bonusDmg, params.fireRate / state.player.fireMult);
      return [
        {
          label: "Урон в секунду",
          val: dps.toFixed(1),
          ref: "в начале " + (params.dmg / params.fireRate).toFixed(1),
          tone: "",
        },
        {
          label: "Сколько бьем рыцаря",
          val: isFinite(kTTK) ? kTTK.toFixed(1) + " с" : "Не пробить",
          ref: "удобно 3–8 с",
          tone: !isFinite(kTTK) || kTTK > 12 ? "is-bad" : (kTTK < 1.8 ? "is-warn" : "is-good"),
        },
        {
          label: "Сколько бьем босса",
          val: isFinite(bTTK) ? bTTK.toFixed(1) + " с" : "0 урона",
          ref: "ориентир 15–32 с",
          tone: !isFinite(bTTK) || bTTK > 40 ? "is-bad" : (bTTK < 8 ? "is-warn" : "is-good"),
        },
      ];
    },
    getChart: function (state) {
      const pts = state.chartPoints.length > 0 ? state.chartPoints : [{ t: 0, income: 0, price: 22 }];
      const maxX = Math.max(40, pts[pts.length - 1].t);
      return {
        title: "Монеты в кармане против цен в лавке",
        sub: "Если монеты сильно обгоняют цену — игрок быстро становится непобедимым",
        yMax: 200,
        yUnit: "",
        xMax: maxX,
        xLabels: ["0 с", Math.round(maxX / 2) + " с", maxX + " с"],
        series: [
          { label: "Монеты", color: "#d97706", data: pts.map((p) => ({ x: p.t, y: p.income })) },
          { label: "Цена в лавке", color: "#dc2626", data: pts.map((p) => ({ x: p.t, y: p.price })) },
        ],
      };
    },
  };
})();
