(function () {
  "use strict";

  window.BalanceLabSims = window.BalanceLabSims || {};

  const W = 880;
  const H = 380;

  // Approximate PRD constant C for nominal probability p
  function prngStepC(p) {
    // Smooth lookup / iterative solve matching Dota/Warcraft III PRD expectations
    const table = [
      [0.05, 0.0038], [0.10, 0.0147], [0.15, 0.0322], [0.20, 0.0557],
      [0.25, 0.0847], [0.30, 0.1189], [0.35, 0.1580], [0.40, 0.2015],
      [0.45, 0.2493], [0.50, 0.3021],
    ];
    for (let i = 0; i < table.length - 1; i++) {
      if (p <= table[i + 1][0]) {
        const t = (p - table[i][0]) / (table[i + 1][0] - table[i][0]);
        return table[i][1] + t * (table[i + 1][1] - table[i][1]);
      }
    }
    return p * 0.6;
  }

  const PRESETS = [
    {
      id: "norm_prng",
      label: "Честный PRNG",
      params: { mode: "prng", chance: 25, mult: 2.6, oneHpGuard: true },
    },
    {
      id: "pure_cube",
      label: "Жестокий кубик",
      params: { mode: "pure", chance: 25, mult: 2.6, oneHpGuard: false },
    },
    {
      id: "broken_crit",
      label: "Выпад убивает выбор",
      params: { mode: "pure", chance: 45, mult: 3.8, oneHpGuard: false },
    },
    {
      id: "deterministic",
      label: "Ноль случая",
      params: { mode: "deterministic", chance: 25, mult: 2.6, oneHpGuard: false },
    },
  ];

  const CONTROLS = [
    {
      key: "mode",
      type: "segmented",
      label: "Закон случайности (левая арена)",
      options: [
        { value: "prng", label: "PRNG страховка" },
        { value: "pure", label: "Чистый кубик" },
        { value: "xcom", label: "Бонус XCOM (+12%)" },
        { value: "deterministic", label: "Без случая" },
      ],
      help: "Справа всегда идет контрольная дуэль на PRNG для прямого сравнения",
    },
    {
      key: "chance",
      type: "range",
      label: "Шанс усиленного выпада",
      min: 10,
      max: 50,
      step: 5,
      unit: "%",
      help: "Вероятность сильного удара при выборе кнопки 2",
    },
    {
      key: "mult",
      type: "range",
      label: "Множитель выпада",
      min: 1.5,
      max: 4.0,
      step: 0.1,
      unit: "×",
      help: "Урон рискованного удара при успехе (база надежного — 10 урона)",
    },
    {
      key: "oneHpGuard",
      type: "segmented",
      label: "Страховка от гибели на 1 HP",
      options: [
        { value: true, label: "Включена (Dead Cells)" },
        { value: false, label: "Отключена" },
      ],
      help: "Спасает один раз за бой, оставляя 1 HP вместо мгновенной смерти",
    },
  ];

  function makeFighter(x, name, hp) {
    return { x, name, hp, maxHp: hp, anim: 0, guardUsed: false, prngMisses: 0, xcomBonus: 0 };
  }

  function makeArenaSide(x0, mode) {
    return {
      x0,
      mode,
      hero: makeFighter(x0 + 100, "Герой", 118),
      knight: makeFighter(x0 + 305, "Рыцарь", 108),
      turn: "hero",
      waitTimer: 0.35,
      log: [], // recent strikes: { crit: bool, dmg: number }
      streakHist: new Array(11).fill(0), // buckets 0..10+ misses before hit
      curMissStreak: 0,
      maxMissStreak: 0,
      status: "running",
      wins: 0,
      losses: 0,
      popups: [],
      choiceCounts: { safe: 0, risky: 0 },
    };
  }

  function createDuelState(params, isBot) {
    return {
      isBot: !!isBot,
      left: makeArenaSide(14, params.mode),
      right: makeArenaSide(454, "prng"),
      roundCooldown: 0,
      autoAdvanceTimer: 0,
    };
  }

  function rollHit(side, params, useRisky) {
    if (!useRisky) {
      side.choiceCounts.safe++;
      return { dmg: 10, crit: false, safeUsed: true };
    }
    side.choiceCounts.risky++;
    const p = params.chance / 100;
    const critDmg = Math.round(10 * params.mult);
    const missDmg = 6; // weak glancing hit on failed risky thrust

    if (side.mode === "deterministic") {
      // Exact average value, zero luck
      const ev = Math.round(missDmg * (1 - p) + critDmg * p);
      return { dmg: ev, crit: false, safeUsed: false };
    }

    let triggered = false;
    if (side.mode === "pure") {
      triggered = Math.random() < p;
    } else if (side.mode === "prng") {
      side.hero.prngMisses++;
      const pCur = Math.min(1, prngStepC(p) * side.hero.prngMisses);
      triggered = Math.random() < pCur;
      if (triggered) side.hero.prngMisses = 0;
    } else if (side.mode === "xcom") {
      const pCur = Math.min(0.95, p + side.hero.xcomBonus);
      triggered = Math.random() < pCur;
      if (triggered) side.hero.xcomBonus = 0;
      else side.hero.xcomBonus += 0.12;
    }

    if (triggered) {
      const b = Math.min(10, side.curMissStreak);
      side.streakHist[b]++;
      side.curMissStreak = 0;
      side.log.push({ crit: true, dmg: critDmg });
      if (side.log.length > 14) side.log.shift();
      return { dmg: critDmg, crit: true, safeUsed: false };
    } else {
      side.curMissStreak++;
      if (side.curMissStreak > side.maxMissStreak) side.maxMissStreak = side.curMissStreak;
      side.log.push({ crit: false, dmg: missDmg });
      if (side.log.length > 14) side.log.shift();
      return { dmg: missDmg, crit: false, safeUsed: false };
    }
  }

  function applyEnemyCounter(side, params) {
    // Knight alternates 11 and 14 dmg
    const raw = 11 + (Math.random() < 0.35 ? 3 : 0);
    let nextHp = side.hero.hp - raw;
    let guarded = false;
    if (nextHp <= 0 && params.oneHpGuard && !side.hero.guardUsed && side.hero.hp > 2) {
      nextHp = 1;
      side.hero.guardUsed = true;
      guarded = true;
    }
    side.hero.hp = Math.max(0, nextHp);
    side.hero.anim = -10;
    side.knight.anim = -14;
    side.popups.push({
      x: side.hero.x,
      y: 168,
      txt: guarded ? "1 HP щит" : "-" + raw,
      color: guarded ? "#4cc38a" : "#e5484d",
      life: 0.75,
    });
    if (side.hero.hp <= 0) {
      side.status = "lost";
      side.losses++;
    } else {
      side.turn = "hero";
    }
  }

  function executeHeroAction(side, params, useRisky) {
    if (side.status !== "running" || side.turn !== "hero") return;
    const res = rollHit(side, params, useRisky);
    side.knight.hp = Math.max(0, side.knight.hp - res.dmg);
    side.hero.anim = 14;
    side.knight.anim = 8;
    side.popups.push({
      x: side.knight.x,
      y: 168,
      txt: res.crit ? "×" + params.mult.toFixed(1) + " (" + res.dmg + ")" : (res.safeUsed ? res.dmg + " точно" : res.dmg + " срыв"),
      color: res.crit ? "#4cc38a" : (res.safeUsed ? "#38bdf8" : "#7a8296"),
      life: 0.75,
    });
    if (side.knight.hp <= 0) {
      side.status = "won";
      side.wins++;
    } else {
      side.turn = "knight";
      side.waitTimer = 0.28;
    }
  }

  function stepDuelSide(side, params, dt, actionChoice, allowAutoRematch) {
    side.hero.anim *= Math.pow(0.8, dt * 60);
    side.knight.anim *= Math.pow(0.8, dt * 60);
    for (let i = side.popups.length - 1; i >= 0; i--) {
      side.popups[i].y -= 24 * dt;
      side.popups[i].life -= dt;
      if (side.popups[i].life <= 0) side.popups.splice(i, 1);
    }

    if (side.status !== "running") {
      if (allowAutoRematch) {
        side.waitTimer += dt;
        if (side.waitTimer > 0.75) {
          side.hero.hp = 118;
          side.hero.guardUsed = false;
          side.hero.prngMisses = 0;
          side.hero.xcomBonus = 0;
          side.knight.hp = 108;
          side.turn = "hero";
          side.status = "running";
          side.waitTimer = 0.25;
        }
      }
      return;
    }

    if (side.turn === "knight") {
      side.waitTimer -= dt;
      if (side.waitTimer <= 0) {
        applyEnemyCounter(side, params);
      }
    } else if (actionChoice !== null) {
      side.waitTimer -= dt;
      if (side.waitTimer <= 0) {
        executeHeroAction(side, params, actionChoice);
      }
    }
  }

  function stepDuel(state, params, input, dt) {
    // Sync selected mode on left side whenever dropdown switches
    state.left.mode = params.mode;

    let leftChoice = null;
    if (state.isBot) {
      // Bot uses risky thrust mostly to showcase RNG/PRNG, falls back to safe strike to finish low HP knight
      leftChoice = state.left.knight.hp > 18;
    } else {
      if (input.attackSafe) {
        state.left.waitTimer = 0;
        leftChoice = false;
      } else if (input.attackRisky || input.space) {
        state.left.waitTimer = 0;
        leftChoice = true;
      }
    }

    // Right side always steps along with Left (mirrors bot rhythm or matches player pace)
    let rightChoice = null;
    if (state.isBot) {
      rightChoice = state.right.knight.hp > 18;
    } else if (leftChoice !== null) {
      state.right.waitTimer = 0;
      rightChoice = leftChoice;
    }

    stepDuelSide(state.left, params, dt, leftChoice, state.isBot);
    stepDuelSide(state.right, Object.assign({}, params, { mode: "prng" }), dt, rightChoice, state.isBot);
  }

  function renderDuelSide(ctx, side, title, accentCol, yTop) {
    const w = 412;
    const h = 352;
    ctx.fillStyle = "#11141c";
    ctx.fillRect(side.x0, yTop, w, h);
    ctx.strokeStyle = "rgba(238, 240, 245, 0.1)";
    ctx.lineWidth = 1;
    ctx.strokeRect(side.x0, yTop, w, h);

    // Header
    ctx.fillStyle = accentCol;
    ctx.font = "500 13px IBM Plex Sans, sans-serif";
    ctx.fillText(title, side.x0 + 16, yTop + 26);

    ctx.fillStyle = "#9098ad";
    ctx.font = "12px IBM Plex Mono, monospace";
    ctx.fillText("Побед " + side.wins + " / Пораж. " + side.losses, side.x0 + 250, yTop + 26);

    // Ground platform
    const gy = yTop + 224;
    ctx.strokeStyle = "rgba(238, 240, 245, 0.15)";
    ctx.beginPath();
    ctx.moveTo(side.x0 + 24, gy);
    ctx.lineTo(side.x0 + w - 24, gy);
    ctx.stroke();

    // Hero
    const hx = side.x0 + 100 + side.hero.anim;
    ctx.fillStyle = "#eef0f5";
    ctx.fillRect(hx - 14, gy - 54, 28, 54);
    ctx.fillStyle = "#38bdf8";
    ctx.fillRect(hx - 8, gy - 46, 16, 8);
    // Hero HP bar
    ctx.fillStyle = "#1a1e28";
    ctx.fillRect(side.x0 + 50, yTop + 62, 110, 10);
    ctx.fillStyle = side.hero.hp > 30 ? "#4cc38a" : "#e5484d";
    ctx.fillRect(side.x0 + 50, yTop + 62, (side.hero.hp / side.hero.maxHp) * 110, 10);
    ctx.fillStyle = "#eef0f5";
    ctx.font = "12px IBM Plex Mono, monospace";
    ctx.fillText("Герой " + side.hero.hp + " HP", side.x0 + 50, yTop + 54);

    // Knight
    const kx = side.x0 + 305 + side.knight.anim;
    ctx.fillStyle = "#e5484d";
    ctx.fillRect(kx - 18, gy - 68, 36, 68);
    ctx.fillStyle = "#eef0f5";
    ctx.fillRect(kx - 12, gy - 58, 12, 6);
    // Knight HP bar
    ctx.fillStyle = "#1a1e28";
    ctx.fillRect(side.x0 + 250, yTop + 62, 110, 10);
    ctx.fillStyle = "#e5484d";
    ctx.fillRect(side.x0 + 250, yTop + 62, (side.knight.hp / side.knight.maxHp) * 110, 10);
    ctx.fillStyle = "#eef0f5";
    ctx.fillText("Рыцарь " + side.knight.hp + " HP", side.x0 + 250, yTop + 54);

    // Popups
    ctx.textAlign = "center";
    ctx.font = "500 12px IBM Plex Mono, monospace";
    for (let i = 0; i < side.popups.length; i++) {
      const p = side.popups[i];
      ctx.globalAlpha = Math.max(0, p.life * 1.3);
      ctx.fillStyle = p.color;
      ctx.fillText(p.txt, p.x, p.y);
    }
    ctx.globalAlpha = 1;
    ctx.textAlign = "left";

    // Strike streak ribbon (dots showing miss droughts)
    ctx.fillStyle = "#b4bac8";
    ctx.font = "12px IBM Plex Sans, sans-serif";
    ctx.fillText("Рискованные выпады (макс. промахов подряд: " + side.maxMissStreak + ")", side.x0 + 16, yTop + 266);

    for (let i = 0; i < 14; i++) {
      const dx = side.x0 + 24 + i * 26;
      const dy = yTop + 296;
      const entry = side.log[i];
      ctx.fillStyle = entry ? (entry.crit ? "#4cc38a" : "#e5484d") : "#1a1e28";
      ctx.beginPath();
      ctx.arc(dx, dy, 8, 0, Math.PI * 2);
      ctx.fill();
      if (entry) {
        ctx.fillStyle = "#07080d";
        ctx.font = "500 10px IBM Plex Mono, monospace";
        ctx.textAlign = "center";
        ctx.fillText(entry.crit ? "✓" : "×", dx, dy + 3);
        ctx.textAlign = "left";
      }
    }

    if (side.status !== "running") {
      ctx.fillStyle = "rgba(7, 8, 13, 0.84)";
      ctx.fillRect(side.x0 + 80, yTop + 104, 252, 60);
      ctx.strokeStyle = side.status === "won" ? "#4cc38a" : "#e5484d";
      ctx.strokeRect(side.x0 + 80, yTop + 104, 252, 60);
      ctx.fillStyle = side.status === "won" ? "#4cc38a" : "#e5484d";
      ctx.font = "500 14px IBM Plex Sans, sans-serif";
      ctx.textAlign = "center";
      ctx.fillText(side.status === "won" ? "Рыцарь повержен" : "Герой проиграл дуэль", side.x0 + 206, yTop + 128);
      ctx.fillStyle = "#b4bac8";
      ctx.font = "12px IBM Plex Sans, sans-serif";
      ctx.fillText("Нажмите R или Заново", side.x0 + 206, yTop + 150);
      ctx.textAlign = "left";
    }
  }

  function renderDuel(ctx, w, h, state, params) {
    ctx.clearRect(0, 0, w, h);
    ctx.fillStyle = "#090b12";
    ctx.fillRect(0, 0, w, h);

    const names = {
      prng: "Левая арена: PRNG страховка",
      pure: "Левая арена: Чистый кубик",
      xcom: "Левая арена: Скрытая помощь XCOM",
      deterministic: "Левая арена: Ноль случая",
    };

    renderDuelSide(ctx, state.left, names[state.left.mode] || "Ваши правила", "#38bdf8", 14);
    renderDuelSide(ctx, state.right, "Правая арена: Эталон PRNG", "#4cc38a", 14);
  }

  function expectedRiskyDmg(params) {
    const p = params.chance / 100;
    const crit = 10 * params.mult;
    return 6 * (1 - p) + crit * p;
  }

  function diagnoseDuel(state, params) {
    const ev = expectedRiskyDmg(params);
    if (ev > 12.2) {
      return {
        tone: "bad",
        title: "Рискованный выпад ломает выбор (средний урон " + ev.toFixed(1) + " против 10)",
        text: "По формуле Сида Мейера кнопка 1 больше не нужна — выгоднее бездумно спамить кнопку 2.",
      };
    }
    if (params.mode === "pure") {
      return {
        tone: "warn",
        title: "Чистый кубик допускает полосы до 8–12 промахов",
        text: "Даже при честных " + params.chance + "% длинная череда срывов рушит ощущение контроля на левой арене.",
      };
    }
    if (params.mode === "deterministic") {
      return {
        tone: "warn",
        title: "Убран весь азарт (Alea = 0)",
        text: "Каждая атака бьет на ровно одну цифру — бой превращается в сухой арифметический пример.",
      };
    }
    return {
      tone: "good",
      title: "Выбор между надежностью и риском сбалансирован",
      text: "Надежный удар (10) и рискованный (" + ev.toFixed(1) + " в среднем) конкурируют, а длинный хвост промахов срезан.",
    };
  }

  function verifyDuel(params) {
    const ev = expectedRiskyDmg(params);
    if (ev > 12.2 || ev < 7.8) {
      return {
        pass: false,
        text: "Нарушен интересный выбор: средний урон рискованного удара (" + ev.toFixed(1) + ") слишком оторван от надежного (10). Подберите шанс/множитель ближе к паритету (8.0–12.0).",
      };
    }
    // Run 200 simulated risky duels on chosen law and verify miss tail
    const N = 200;
    let worstStreak = 0;
    let wins = 0;
    for (let i = 0; i < N; i++) {
      const side = makeArenaSide(0, params.mode);
      for (let t = 0; t < 40; t++) {
        executeHeroAction(side, params, side.knight.hp > 14);
        if (side.status === "won") { wins++; break; }
        applyEnemyCounter(side, params);
        if (side.status === "lost") break;
      }
      if (side.maxMissStreak > worstStreak) worstStreak = side.maxMissStreak;
    }
    const wr = (wins / N) * 100;
    const ok = params.mode !== "pure" && params.mode !== "deterministic" && wr >= 35 && wr <= 85 && worstStreak <= 10;
    let msg = "По " + N + " дуэлям: побед " + wr.toFixed(0) + "%, макс. серия промахов подряд: " + worstStreak + ". ";
    if (!ok) {
      if (params.mode === "pure") msg += "Чистый кубик дает серию из " + worstStreak + " неудач подряд — включите PRNG или бонус XCOM.";
      else if (params.mode === "deterministic") msg += "Без случайности пропадает напряжение выбора (Alea).";
      else if (wr < 35) msg += "Побед слишком мало (" + wr.toFixed(0) + "%). Включите страховку 1 HP или поднимите множитель.";
      else msg += "Слишком высокий перекос. Подкрутите шанс/множитель.";
    } else {
      msg += "Баланс чистый: случай радует игрока и не душит полосами промахов.";
    }
    return { pass: ok, text: msg };
  }

  window.BalanceLabSims.prng = {
    id: "prng",
    title: "Дуэль случая: чистый кубик против PRNG",
    subtitle: "Управляй бойцом слева (1 — точный удар на 10, 2 — риск) и сравнивай полосы промахов с эталоном справа",
    controlsHint: [
      { keys: ["1"], label: "Надежный удар (10)" },
      { keys: ["2", "Пробел"], label: "Рискованный выпад" },
    ],
    touchButtons: [
      { id: "attackSafe", label: "Надежный удар (1)" },
      { id: "attackRisky", label: "Рискованный выпад (2)" },
    ],
    presets: PRESETS,
    controls: CONTROLS,
    mission: "Сравните оба экрана и настройте риск так, чтобы средний урон выпада был 8–12, без полосы 10+ промахов и с 35–85% побед за 200 дуэлей",
    createState: createDuelState,
    step: stepDuel,
    render: renderDuel,
    diagnose: diagnoseDuel,
    verify: verifyDuel,
    getMetrics: function (state, params) {
      const ev = expectedRiskyDmg(params);
      return [
        {
          label: "Средний урон кнопки 2",
          val: ev.toFixed(1),
          ref: "кнопка 1 дает ровно 10.0",
          tone: ev > 12.2 || ev < 7.8 ? "is-bad" : "is-good",
        },
        {
          label: "Макс. промахов (Левая)",
          val: String(state.left.maxMissStreak),
          ref: "справа (PRNG): " + state.right.maxMissStreak,
          tone: state.left.maxMissStreak >= 7 ? "is-bad" : "is-good",
        },
        {
          label: "Счет дуэлей (Л / П)",
          val: state.left.wins + " / " + state.right.wins,
          ref: "поражений: " + state.left.losses + " / " + state.right.losses,
          tone: "",
        },
      ];
    },
    getChart: function (state, params) {
      const p = params.chance / 100;
      const histLeft = state.left.streakHist.slice();
      const histRight = state.right.streakHist.slice();

      // Use a fixed seed so preview shadow bars never flicker across animation frames
      const liveSum = histLeft.reduce((a, b) => a + b, 0);
      if (liveSum < 20) {
        let seed = 424242;
        const rnd = function () {
          seed = (1664525 * seed + 1013904223) >>> 0;
          return seed / 4294967296;
        };
        let mL = 0;
        let mR = 0;
        let prMissL = 0;
        let prMissR = 0;
        let xBonus = 0;
        for (let k = 0; k < 400; k++) {
          let hitL = false;
          if (state.left.mode === "deterministic") {
            hitL = (k % Math.max(1, Math.round(1 / p))) === 0;
          } else if (state.left.mode === "pure") {
            hitL = rnd() < p;
          } else if (state.left.mode === "prng") {
            prMissL++;
            hitL = rnd() < Math.min(1, prngStepC(p) * prMissL);
            if (hitL) prMissL = 0;
          } else {
            hitL = rnd() < Math.min(0.95, p + xBonus);
            if (hitL) xBonus = 0; else xBonus += 0.12;
          }
          if (hitL) { histLeft[Math.min(10, mL)]++; mL = 0; } else mL++;

          prMissR++;
          const hitR = rnd() < Math.min(1, prngStepC(p) * prMissR);
          if (hitR) { prMissR = 0; histRight[Math.min(10, mR)]++; mR = 0; } else mR++;
        }
      }

      const maxBucket = Math.max(10, ...histLeft, ...histRight);
      return {
        type: "bars",
        title: "Распределение длин серий промахов до сильного удара",
        sub: "Высокие столбцы на 7–10+ означают полосу неудач, которую игрок чувствует как обман",
        yMax: maxBucket,
        yUnit: "",
        labels: ["0", "1", "2", "3", "4", "5", "6", "7", "8", "9", "10+"],
        series: [
          { label: "Ваша система (Левая)", color: "#e5484d", data: histLeft },
          { label: "Эталон PRNG (Правая)", color: "#4cc38a", data: histRight },
        ],
      };
    },
  };
})();
