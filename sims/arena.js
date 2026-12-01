(function () {
  "use strict";

  window.BalanceLabSims = window.BalanceLabSims || {};

  const W = 880;
  const H = 380;

  function calcEffectiveDmg(rawDmg, armor, mode) {
    if (mode === "flat") {
      return Math.max(0, rawDmg - armor);
    }
    return rawDmg * (100 / (100 + armor));
  }

  function calcTTK(hp, armor, mode, dmg, fireRate) {
    const dps = dmg / fireRate;
    const perShot = calcEffectiveDmg(dmg, armor, mode);
    if (perShot <= 0.01) return Infinity;
    const realDps = perShot / fireRate;
    return hp / realDps;
  }

  const PRESETS = [
    {
      id: "norm",
      label: "Эталон",
      params: { dmg: 10, fireRate: 0.44, armorMode: "diminishing", armor: 35, priceMult: 1.32, gold: 8, restSec: 3.5 },
    },
    {
      id: "flat_zero",
      label: "Броня режет в ноль",
      params: { dmg: 9, fireRate: 0.24, armorMode: "flat", armor: 15, priceMult: 1.2, gold: 7, restSec: 3.0 },
    },
    {
      id: "snowball",
      label: "Снежный ком",
      params: { dmg: 18, fireRate: 0.22, armorMode: "diminishing", armor: 10, priceMult: 1.0, gold: 24, restSec: 2.5 },
    },
    {
      id: "no_breather",
      label: "Нет передышки и тягучий бой",
      params: { dmg: 6, fireRate: 0.85, armorMode: "diminishing", armor: 60, priceMult: 1.4, gold: 4, restSec: 0 },
    },
  ];

  const CONTROLS = [
    {
      key: "dmg",
      type: "range",
      label: "Урон за выстрел",
      min: 4,
      max: 34,
      step: 1,
      unit: "",
      help: "Базовый урон снаряда героя до вычета брони",
    },
    {
      key: "fireRate",
      type: "range",
      label: "Пауза выстрела",
      min: 0.14,
      max: 1.1,
      step: 0.04,
      unit: " с",
      help: "Вместе с уроном задает урон героя в секунду (DPS)",
    },
    {
      key: "armorMode",
      type: "segmented",
      label: "Формула брони",
      options: [
        { value: "diminishing", label: "Потолок 100/(100+B)" },
        { value: "flat", label: "Вычитание Урон−B" },
      ],
      help: "Вычитание обнуляет слабые частые атаки; потолок режет процентно",
    },
    {
      key: "armor",
      type: "range",
      label: "Броня рыцаря и босса",
      min: 0,
      max: 70,
      step: 5,
      unit: "",
      help: "Увеличивает реальное здоровье (EHP) элитных врагов",
    },
    {
      key: "gold",
      type: "range",
      label: "Золото с врага",
      min: 2,
      max: 25,
      step: 1,
      unit: "",
      help: "Источник экономики; задает скорость покупки усилений",
    },
    {
      key: "priceMult",
      type: "range",
      label: "Рост цены в лавке",
      min: 1.0,
      max: 1.7,
      step: 0.05,
      unit: "×",
      help: "Экспонента цены после каждой покупки улучшения",
    },
    {
      key: "restSec",
      type: "range",
      label: "Передышка и лавка",
      min: 0,
      max: 6,
      step: 0.5,
      unit: " с",
      help: "Окно тишины между волнами: задает волновой ритм",
    },
  ];

  function createArenaState(params, isBot) {
    return {
      isBot: !!isBot,
      player: {
        x: W / 2,
        y: H / 2,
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
      phase: "combat", // combat | shop | won | lost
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
      state.enemies.push({ kind: "slime", x, y, r: 12, hp: 30, maxHp: 30, armor: 0, speed: 125, dmg: 14, atkCd: 0, reward: params.gold });
    } else if (kind === "knight") {
      state.enemies.push({ kind: "knight", x, y, r: 16, hp: 80, maxHp: 80, armor: params.armor, speed: 94, dmg: 22, atkCd: 0, reward: params.gold * 2 });
    } else {
      state.bossSpawned = true;
      state.bossSpawnTime = state.elapsed;
      state.enemies.push({ kind: "boss", x: W / 2, y: 26, r: 26, hp: 520, maxHp: 520, armor: params.armor, speed: 122, dmg: 28, atkCd: 0, reward: params.gold * 8 });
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

    // Shop breather phase between waves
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

    // Movement vector (manual or smart kiting bot)
    let mx = 0;
    let my = 0;
    if (state.isBot) {
      // Steer away from close enemies, toward coins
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
      pl.x = Math.max(24, Math.min(W - 24, pl.x + (mx / mLen) * speed * dt));
      pl.y = Math.max(24, Math.min(H - 24, pl.y + (my / mLen) * speed * dt));
    }

    // Spawning enemies per wave
    const waveDuration = state.wave === 1 ? 14 : (state.wave === 2 ? 16 : 999);
    if (state.wave < 3 && state.waveTime >= waveDuration) {
      // Transition to breather / shop once wave timer hits and most mobs cleared or force breather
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

    // Firing toward mouse (manual) or nearest enemy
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
      state.bullets.push({
        x: pl.x,
        y: pl.y,
        vx: (adx / alen) * 520,
        vy: (ady / alen) * 520,
        dmg: params.dmg + pl.bonusDmg,
        life: 1.5,
      });
      pl.fireCd = curFireInterval;
    }

    // Update bullets & hits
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
              txt: dealt <= 0.05 ? "0 блок" : Math.round(dealt).toString(),
              color: dealt <= 0.05 ? "#7a8296" : "#eef0f5",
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
      if (hit || b.life <= 0) {
        state.bullets.splice(bi, 1);
      }
    }

    // Update enemies
    for (let ei = 0; ei < state.enemies.length; ei++) {
      const e = state.enemies[ei];
      if (e.atkCd > 0) e.atkCd -= dt;
      const dx = pl.x - e.x;
      const dy = pl.y - e.y;
      const d = Math.hypot(dx, dy) || 1;
      e.x += (dx / d) * e.speed * dt;
      e.y += (dy / d) * e.speed * dt;
      if (d <= e.r + 14 && e.atkCd <= 0 && pl.invuln <= 0) {
        pl.hp -= e.dmg;
        pl.invuln = 0.45;
        e.atkCd = 0.85;
        state.popups.push({ x: pl.x, y: pl.y - 18, txt: "-" + e.dmg, color: "#e5484d", life: 0.65 });
        if (pl.hp <= 0) {
          pl.hp = 0;
          state.phase = "lost";
          return;
        }
      }
    }

    // Coin pickups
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
    ctx.fillStyle = "#090b12";
    ctx.fillRect(0, 0, w, h);

    // Subtle tile grid
    ctx.strokeStyle = "rgba(238, 240, 245, 0.04)";
    ctx.lineWidth = 1;
    for (let gx = 40; gx < w; gx += 40) {
      ctx.beginPath(); ctx.moveTo(gx, 0); ctx.lineTo(gx, h); ctx.stroke();
    }
    for (let gy = 40; gy < h; gy += 40) {
      ctx.beginPath(); ctx.moveTo(0, gy); ctx.lineTo(w, gy); ctx.stroke();
    }

    // Coins
    for (let i = 0; i < state.coins.length; i++) {
      const c = state.coins[i];
      ctx.fillStyle = "#e5a93c";
      ctx.beginPath();
      ctx.arc(c.x, c.y, 5, 0, Math.PI * 2);
      ctx.fill();
    }

    // Enemies
    for (let i = 0; i < state.enemies.length; i++) {
      const e = state.enemies[i];
      ctx.fillStyle = e.kind === "slime" ? "#4cc38a" : (e.kind === "knight" ? "#38bdf8" : "#e5484d");
      ctx.beginPath();
      ctx.arc(e.x, e.y, e.r, 0, Math.PI * 2);
      ctx.fill();
      if (e.armor > 0) {
        ctx.strokeStyle = "#eef0f5";
        ctx.lineWidth = 2;
        ctx.stroke();
      }
      // Enemy HP bar
      const bw = e.r * 2 + 6;
      ctx.fillStyle = "#1a1e28";
      ctx.fillRect(e.x - bw / 2, e.y - e.r - 10, bw, 4);
      ctx.fillStyle = e.kind === "boss" ? "#e5484d" : "#eef0f5";
      ctx.fillRect(e.x - bw / 2, e.y - e.r - 10, Math.max(0, (e.hp / e.maxHp) * bw), 4);
    }

    // Bullets
    ctx.fillStyle = "#eef0f5";
    for (let i = 0; i < state.bullets.length; i++) {
      const b = state.bullets[i];
      ctx.beginPath();
      ctx.arc(b.x, b.y, 4, 0, Math.PI * 2);
      ctx.fill();
    }

    // Player
    const pl = state.player;
    ctx.fillStyle = pl.invuln > 0 ? "#a3a9b8" : "#eef0f5";
    ctx.beginPath();
    ctx.arc(pl.x, pl.y, 13, 0, Math.PI * 2);
    ctx.fill();
    ctx.strokeStyle = "#38bdf8";
    ctx.lineWidth = 2;
    ctx.stroke();

    // Reticle in manual mode
    if (!state.isBot && input.hasMouse && state.phase === "combat") {
      ctx.strokeStyle = "rgba(56, 189, 248, 0.55)";
      ctx.lineWidth = 1.2;
      ctx.beginPath();
      ctx.arc(input.mouseX, input.mouseY, 10, 0, Math.PI * 2);
      ctx.stroke();
    }

    // Floating damage numbers
    ctx.font = "500 12px IBM Plex Mono, monospace";
    ctx.textAlign = "center";
    for (let i = 0; i < state.popups.length; i++) {
      const p = state.popups[i];
      ctx.globalAlpha = Math.max(0, p.life * 1.6);
      ctx.fillStyle = p.color;
      ctx.fillText(p.txt, p.x, p.y);
    }
    ctx.globalAlpha = 1;
    ctx.textAlign = "left";

    // HUD top bar
    ctx.fillStyle = "rgba(7, 8, 13, 0.8)";
    ctx.fillRect(14, 14, 340, 42);
    ctx.strokeStyle = "rgba(238, 240, 245, 0.12)";
    ctx.strokeRect(14, 14, 340, 42);
    ctx.fillStyle = "#eef0f5";
    ctx.font = "500 12px IBM Plex Mono, monospace";
    ctx.fillText("HP " + Math.round(pl.hp) + "/" + pl.maxHp, 24, 39);
    ctx.fillStyle = "#e5a93c";
    ctx.fillText("Монеты: " + pl.gold, 128, 39);
    ctx.fillStyle = "#38bdf8";
    ctx.fillText("Волна " + state.wave + "/3", 252, 39);

    // Shop breather overlay
    state.shopButtonsRects = [];
    if (state.phase === "shop") {
      ctx.fillStyle = "rgba(7, 8, 13, 0.88)";
      ctx.fillRect(120, 88, w - 240, 198);
      ctx.strokeStyle = "#38bdf8";
      ctx.lineWidth = 1.5;
      ctx.strokeRect(120, 88, w - 240, 198);

      ctx.fillStyle = "#eef0f5";
      ctx.font = "500 16px IBM Plex Sans, sans-serif";
      ctx.textAlign = "center";
      ctx.fillText("Передышка и лавка (" + state.shopTimer.toFixed(1) + " с) — монет: " + pl.gold, w / 2, 120);
      ctx.textAlign = "left";

      const opts = [
        { k: "1", title: "+4 к урону" },
        { k: "2", title: "+22% скорострельности" },
        { k: "3", title: "Лечение +35 HP" },
      ];
      for (let i = 0; i < 3; i++) {
        const bx = 148 + i * 198;
        const by = 146;
        const bw = 184;
        const bh = 96;
        state.shopButtonsRects.push({ x: bx, y: by, w: bw, h: bh });
        const canBuy = pl.gold >= state.shopCost;
        ctx.fillStyle = canBuy ? "#1a1e28" : "#11141c";
        ctx.fillRect(bx, by, bw, bh);
        ctx.strokeStyle = canBuy ? "#4cc38a" : "rgba(238, 240, 245, 0.12)";
        ctx.strokeRect(bx, by, bw, bh);

        ctx.fillStyle = "#38bdf8";
        ctx.font = "500 12px IBM Plex Mono, monospace";
        ctx.fillText("Клавиша " + opts[i].k, bx + 14, by + 24);
        ctx.fillStyle = "#eef0f5";
        ctx.font = "500 13px IBM Plex Sans, sans-serif";
        ctx.fillText(opts[i].title, bx + 14, by + 50);
        ctx.fillStyle = canBuy ? "#e5a93c" : "#7a8296";
        ctx.font = "500 12px IBM Plex Mono, monospace";
        ctx.fillText("Цена: " + state.shopCost, bx + 14, by + 76);
      }
    }

    if (state.phase === "won" || state.phase === "lost") {
      ctx.fillStyle = "rgba(7, 8, 13, 0.86)";
      ctx.fillRect(w / 2 - 200, h / 2 - 54, 400, 108);
      ctx.strokeStyle = state.phase === "won" ? "#4cc38a" : "#e5484d";
      ctx.strokeRect(w / 2 - 200, h / 2 - 54, 400, 108);
      ctx.fillStyle = state.phase === "won" ? "#4cc38a" : "#e5484d";
      ctx.font = "500 17px IBM Plex Sans, sans-serif";
      ctx.textAlign = "center";
      ctx.fillText(state.phase === "won" ? "Босс 3-й волны повержен" : "Герой пал на арене", w / 2, h / 2 - 18);
      ctx.fillStyle = "#eef0f5";
      ctx.font = "13px IBM Plex Sans, sans-serif";
      ctx.fillText(
        state.phase === "won"
          ? "Бой с боссом длился " + state.bossKillTime.toFixed(1) + " с, покупок в лавке: " + state.purchases
          : "Продержался " + state.elapsed.toFixed(1) + " с до волны " + state.wave,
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
        title: "Броня обнуляет урон выстрелов",
        text: "При вычитании (Урон " + params.dmg + " − Броня " + params.armor + ") выстрелы дают 0 урона. Переключите формулу на мягкий потолок или поднимите урон.",
      };
    }
    if (params.restSec < 0.8) {
      return {
        tone: "warn",
        title: "Волны идут без передышки",
        text: "Игрок не успевает тратить монеты и переводить дыхание — кривая напряжения превращается в ровный изматывающий поток.",
      };
    }
    if (params.priceMult <= 1.08 && params.gold >= 15) {
      return {
        tone: "warn",
        title: "Сильный снежный ком в лавке",
        text: "Дешевые улучшения и высокий доход разгоняют урон в разы за 30 секунд — босс теряет напряжение.",
      };
    }
    if (bossTTK > 40) {
      return {
        tone: "bad",
        title: "Босс слишком живучий (TTK " + bossTTK.toFixed(0) + " с)",
        text: "Долгий бой без смены фаз утомляет игрока. Держите ориентир TTK босса в пределах 16–32 с.",
      };
    }
    return {
      tone: "good",
      title: "Боевая таблица и ритм сбалансированы",
      text: "Рыцарь держится " + knightTTK.toFixed(1) + " с, босс рассчитан на " + bossTTK.toFixed(1) + " с (без учета улучшений из лавки).",
    };
  }

  function verifyArena(params) {
    const bossTTK = calcTTK(520, params.armor, params.armorMode, params.dmg, params.fireRate);
    if (!isFinite(bossTTK)) {
      return {
        pass: false,
        text: "Провал проверки: формула «Вычитание» при текущем уроне (" + params.dmg + ") и броне (" + params.armor + ") обнуляет атаки по рыцарям и боссу.",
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
    let msg = "Побед над боссом: " + wr.toFixed(0) + "% из " + N + " прогонов";
    if (wins > 0) msg += ", среднее время босса: " + avgBoss.toFixed(1) + " с. ";
    else msg += ". ";
    if (!ok) {
      if (params.restSec < 1.5) msg += "Нет передышки (менее 1.5 с) — добавьте окно магазина.";
      else if (wr < 35) msg += "Слишком тяжело: поднимите урон или снизьте броню врагов.";
      else if (avgBoss < 10) msg += "Босс лопается за " + avgBoss.toFixed(1) + " с (снежный ком). Поднимите множитель цены или броню.";
      else if (avgBoss > 35) msg += "Бой затянулся дольше 35 с — поднимите базовый DPS.";
      else msg += "Слишком легко (" + wr.toFixed(0) + "% побед): уменьшите награду золотом или поднимите броню врагов.";
    } else {
      msg += "Итог в норме: волны держат темп, лавка работает, босс ощущается серьезно.";
    }
    return { pass: ok, text: msg };
  }

  window.BalanceLabSims.arena = {
    id: "arena",
    title: "Арена волн: TTK, броня и лавка",
    subtitle: "Уклоняйся от врагов, собирай золото и закупайся на передышке перед боссом 3-й волны",
    controlsHint: [
      { keys: ["W", "A", "S", "D"], label: "Движение" },
      { keys: ["Пробел"], label: "Рывок" },
      { keys: ["Мышь"], label: "Прицел и покупка" },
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
    mission: "Добейтесь, чтобы броня не обнуляла урон, а в 200 прогонах игрок побеждал 35–85% при длине боя с боссом 10–35 с и передышкой от 1.5 с",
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
          label: "Текущий урон в сек (DPS)",
          val: dps.toFixed(1),
          ref: "старт " + (params.dmg / params.fireRate).toFixed(1),
          tone: "",
        },
        {
          label: "Время на рыцаря (TTK)",
          val: isFinite(kTTK) ? kTTK.toFixed(1) + " с" : "Бесконечно",
          ref: "норма 3–8 с",
          tone: !isFinite(kTTK) || kTTK > 12 ? "is-bad" : (kTTK < 1.8 ? "is-warn" : "is-good"),
        },
        {
          label: "Расчет на босса (520 HP)",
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
        title: "Экономика забега: накопление монет против цены улучшения",
        sub: "Если цена (красная) растет медленнее монет — возникает инфляция «снежного кома»",
        yMax: 200,
        yUnit: "",
        xMax: maxX,
        xLabels: ["0 с", Math.round(maxX / 2) + " с", maxX + " с"],
        series: [
          {
            label: "Монеты в кармане",
            color: "#e5a93c",
            data: pts.map((p) => ({ x: p.t, y: p.income })),
          },
          {
            label: "Цена в лавке",
            color: "#e5484d",
            data: pts.map((p) => ({ x: p.t, y: p.price })),
          },
        ],
      };
    },
  };
})();
