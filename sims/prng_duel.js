(function () {
  "use strict";

  window.BalanceLabSims = window.BalanceLabSims || {};

  function prngStepC(p) {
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
      label: "Норма со страховкой",
      params: { mode: "prng", chance: 25, mult: 2.6, oneHpGuard: true },
    },
    {
      id: "pure_cube",
      label: "Обычный кубик",
      params: { mode: "pure", chance: 25, mult: 2.6, oneHpGuard: false },
    },
    {
      id: "broken_crit",
      label: "Кнопка 2 ломает игру",
      params: { mode: "pure", chance: 45, mult: 3.8, oneHpGuard: false },
    },
    {
      id: "deterministic",
      label: "Совсем без удачи",
      params: { mode: "deterministic", chance: 25, mult: 2.6, oneHpGuard: false },
    },
  ];

  const CONTROLS = [
    {
      key: "mode",
      type: "segmented",
      label: "Как считаем удачу слева",
      options: [
        { value: "prng", label: "Со страховкой" },
        { value: "pure", label: "Чистый кубик" },
        { value: "xcom", label: "Помощь +12%" },
        { value: "deterministic", label: "Всегда среднее" },
      ],
      help: "Справа всегда идет эталон со страховкой — удобно сравнивать",
    },
    {
      key: "chance",
      type: "range",
      label: "Шанс сильного выпада",
      min: 10,
      max: 50,
      step: 5,
      unit: "%",
      help: "Как часто проходит мощный удар с кнопки 2",
    },
    {
      key: "mult",
      type: "range",
      label: "Сила выпада",
      min: 1.5,
      max: 4.0,
      step: 0.1,
      unit: "×",
      help: "Во сколько раз сильнее удар при успехе (кнопка 1 всегда дает 10)",
    },
    {
      key: "oneHpGuard",
      type: "segmented",
      label: "Спасение на 1 HP",
      options: [
        { value: true, label: "Включено" },
        { value: false, label: "Выключено" },
      ],
      help: "Один раз за бой оставляет 1 HP вместо мгновенного проигрыша",
    },
  ];

  function makeFighter(x, name, hp) {
    return { x, name, hp, maxHp: hp, anim: 0, slash: 0, slashCrit: false, guardUsed: false, prngMisses: 0, xcomBonus: 0 };
  }

  function makeArenaSide(x0, mode) {
    return {
      x0,
      mode,
      hero: makeFighter(x0 + 100, "Герой", 118),
      knight: makeFighter(x0 + 305, "Рыцарь", 108),
      turn: "hero",
      waitTimer: 0.35,
      log: [],
      streakHist: new Array(11).fill(0),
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
    const missDmg = 6;

    if (side.mode === "deterministic") {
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
    const raw = 11 + (Math.random() < 0.35 ? 3 : 0);
    let nextHp = side.hero.hp - raw;
    let guarded = false;
    if (nextHp <= 0 && params.oneHpGuard && !side.hero.guardUsed && side.hero.hp > 2) {
      nextHp = 1;
      side.hero.guardUsed = true;
      guarded = true;
    }
    side.hero.hp = Math.max(0, nextHp);
    side.hero.anim = -12;
    side.knight.anim = -18;
    side.knight.slash = 0.25;
    side.popups.push({
      x: side.hero.x,
      y: 145,
      txt: guarded ? "Спас 1 HP" : "-" + raw,
      color: guarded ? "#15803d" : "#dc2626",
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
    side.hero.anim = 18;
    side.hero.slash = 0.28;
    side.hero.slashCrit = res.crit;
    side.knight.anim = 10;
    side.popups.push({
      x: side.knight.x,
      y: 145,
      txt: res.crit ? "Сильно -" + res.dmg : (res.safeUsed ? "-" + res.dmg : "Срыв -" + res.dmg),
      color: res.crit ? "#15803d" : (res.safeUsed ? "#2563eb" : "#766d61"),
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
    if (side.hero.slash > 0) side.hero.slash = Math.max(0, side.hero.slash - dt);
    if (side.knight.slash > 0) side.knight.slash = Math.max(0, side.knight.slash - dt);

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
      if (side.waitTimer <= 0) applyEnemyCounter(side, params);
    } else if (actionChoice !== null) {
      side.waitTimer -= dt;
      if (side.waitTimer <= 0) executeHeroAction(side, params, actionChoice);
    }
  }

  function stepDuel(state, params, input, dt) {
    state.left.mode = params.mode;

    let leftChoice = null;
    if (state.isBot) {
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
    const gy = yTop + 224;

    // Bright daylight arena box
    ctx.fillStyle = "#e6f4fc";
    ctx.fillRect(side.x0, yTop, w, gy - yTop);
    ctx.fillStyle = "#dcefd1";
    ctx.fillRect(side.x0, gy, w, yTop + h - gy);

    // Stone courtyard floor strip
    ctx.fillStyle = "#e5dfd2";
    ctx.fillRect(side.x0 + 16, gy - 4, w - 32, 16);
    ctx.strokeStyle = "rgba(31, 27, 22, 0.14)";
    ctx.lineWidth = 1;
    ctx.strokeRect(side.x0, yTop, w, h);

    // Top white label strip
    ctx.fillStyle = "rgba(255, 255, 255, 0.92)";
    ctx.fillRect(side.x0 + 1, yTop + 1, w - 2, 36);
    ctx.fillStyle = accentCol;
    ctx.font = "500 13px IBM Plex Sans, sans-serif";
    ctx.fillText(title, side.x0 + 14, yTop + 24);

    ctx.fillStyle = "#585046";
    ctx.font = "500 12px IBM Plex Mono, monospace";
    ctx.fillText("Побед " + side.wins + " : " + side.losses, side.x0 + 296, yTop + 24);

    // Hero figure (blue cloak, helmet, sword)
    const hx = side.x0 + 104 + side.hero.anim;
    ctx.fillStyle = "rgba(31, 27, 22, 0.14)";
    ctx.beginPath();
    ctx.ellipse(hx, gy + 2, 18, 5, 0, 0, Math.PI * 2);
    ctx.fill();

    // Cape & tunic
    ctx.fillStyle = "#1d4ed8";
    ctx.fillRect(hx - 14, gy - 48, 26, 46);
    ctx.fillStyle = "#93c5fd";
    ctx.fillRect(hx - 8, gy - 44, 14, 18);
    // Head
    ctx.fillStyle = "#fde68a";
    ctx.beginPath();
    ctx.arc(hx, gy - 58, 10, 0, Math.PI * 2);
    ctx.fill();
    // Sword
    ctx.strokeStyle = "#cbd5e1";
    ctx.lineWidth = 4;
    ctx.beginPath();
    ctx.moveTo(hx + 12, gy - 32);
    ctx.lineTo(hx + 36, gy - 50);
    ctx.stroke();

    // Hero swing arc
    if (side.hero.slash > 0) {
      ctx.strokeStyle = side.hero.slashCrit ? "#f59e0b" : "#2563eb";
      ctx.lineWidth = side.hero.slashCrit ? 5 : 3;
      ctx.beginPath();
      ctx.arc(side.x0 + 285, gy - 38, 36, -1.1, 0.9);
      ctx.stroke();
    }

    // Hero HP bar
    ctx.fillStyle = "#ffffff";
    ctx.fillRect(side.x0 + 42, yTop + 62, 120, 11);
    ctx.fillStyle = side.hero.hp > 32 ? "#16a34a" : "#dc2626";
    ctx.fillRect(side.x0 + 42, yTop + 62, (side.hero.hp / side.hero.maxHp) * 120, 11);
    ctx.strokeStyle = "rgba(31, 27, 22, 0.18)";
    ctx.strokeRect(side.x0 + 42, yTop + 62, 120, 11);
    ctx.fillStyle = "#1f1b16";
    ctx.font = "500 12px IBM Plex Mono, monospace";
    ctx.fillText("Герой " + side.hero.hp + " HP", side.x0 + 42, yTop + 55);

    // Knight figure (crimson plume, steel armor, shield)
    const kx = side.x0 + 304 + side.knight.anim;
    ctx.fillStyle = "rgba(31, 27, 22, 0.14)";
    ctx.beginPath();
    ctx.ellipse(kx, gy + 2, 22, 5, 0, 0, Math.PI * 2);
    ctx.fill();

    // Red helmet plume
    ctx.fillStyle = "#dc2626";
    ctx.beginPath();
    ctx.arc(kx + 4, gy - 76, 8, 0, Math.PI * 2);
    ctx.fill();
    // Armor body & helm
    ctx.fillStyle = "#475569";
    ctx.fillRect(kx - 17, gy - 58, 34, 56);
    ctx.fillStyle = "#64748b";
    ctx.fillRect(kx - 13, gy - 72, 26, 16);
    ctx.fillStyle = "#fef08a";
    ctx.fillRect(kx - 11, gy - 66, 12, 4);
    // Round steel shield
    ctx.fillStyle = "#cbd5e1";
    ctx.strokeStyle = "#334155";
    ctx.lineWidth = 2;
    ctx.beginPath();
    ctx.arc(kx - 16, gy - 30, 13, 0, Math.PI * 2);
    ctx.fill();
    ctx.stroke();

    if (side.knight.slash > 0) {
      ctx.strokeStyle = "#dc2626";
      ctx.lineWidth = 3.5;
      ctx.beginPath();
      ctx.arc(side.x0 + 126, gy - 36, 32, 2.2, 4.1);
      ctx.stroke();
    }

    // Knight HP bar
    ctx.fillStyle = "#ffffff";
    ctx.fillRect(side.x0 + 244, yTop + 62, 120, 11);
    ctx.fillStyle = "#dc2626";
    ctx.fillRect(side.x0 + 244, yTop + 62, (side.knight.hp / side.knight.maxHp) * 120, 11);
    ctx.strokeStyle = "rgba(31, 27, 22, 0.18)";
    ctx.strokeRect(side.x0 + 244, yTop + 62, 120, 11);
    ctx.fillStyle = "#1f1b16";
    ctx.fillText("Рыцарь " + side.knight.hp + " HP", side.x0 + 244, yTop + 55);

    // Floating damage numbers
    ctx.textAlign = "center";
    ctx.font = "600 12px IBM Plex Mono, monospace";
    for (let i = 0; i < side.popups.length; i++) {
      const p = side.popups[i];
      ctx.globalAlpha = Math.max(0, p.life * 1.3);
      ctx.fillStyle = p.color;
      ctx.fillText(p.txt, p.x, p.y);
    }
    ctx.globalAlpha = 1;
    ctx.textAlign = "left";

    // White tray at bottom for hit/miss dots
    ctx.fillStyle = "rgba(255, 255, 255, 0.9)";
    ctx.fillRect(side.x0 + 10, yTop + 248, w - 20, 92);
    ctx.strokeStyle = "rgba(31, 27, 22, 0.1)";
    ctx.strokeRect(side.x0 + 10, yTop + 248, w - 20, 92);

    ctx.fillStyle = "#585046";
    ctx.font = "500 12px IBM Plex Sans, sans-serif";
    ctx.fillText("Серия выпадов (макс. срывов подряд: " + side.maxMissStreak + ")", side.x0 + 20, yTop + 270);

    for (let i = 0; i < 14; i++) {
      const dx = side.x0 + 29 + i * 27;
      const dy = yTop + 306;
      const entry = side.log[i];
      ctx.fillStyle = entry ? (entry.crit ? "#16a34a" : "#dc2626") : "#e6dfd2";
      ctx.beginPath();
      ctx.arc(dx, dy, 9, 0, Math.PI * 2);
      ctx.fill();
      if (entry) {
        ctx.fillStyle = "#ffffff";
        ctx.font = "600 11px IBM Plex Mono, monospace";
        ctx.textAlign = "center";
        ctx.fillText(entry.crit ? "✓" : "×", dx, dy + 4);
        ctx.textAlign = "left";
      }
    }

    if (side.status !== "running") {
      ctx.fillStyle = "rgba(255, 255, 255, 0.96)";
      ctx.fillRect(side.x0 + 80, yTop + 104, 252, 62);
      ctx.strokeStyle = side.status === "won" ? "#15803d" : "#dc2626";
      ctx.lineWidth = 2;
      ctx.strokeRect(side.x0 + 80, yTop + 104, 252, 62);
      ctx.fillStyle = side.status === "won" ? "#15803d" : "#dc2626";
      ctx.font = "500 14px IBM Plex Sans, sans-serif";
      ctx.textAlign = "center";
      ctx.fillText(side.status === "won" ? "Рыцарь повержен" : "Герой проиграл", side.x0 + 206, yTop + 129);
      ctx.fillStyle = "#585046";
      ctx.font = "12px IBM Plex Sans, sans-serif";
      ctx.fillText("Нажмите R, чтобы начать заново", side.x0 + 206, yTop + 152);
      ctx.textAlign = "left";
    }
  }

  function renderDuel(ctx, w, h, state, params) {
    ctx.clearRect(0, 0, w, h);
    ctx.fillStyle = "#f5f2eb";
    ctx.fillRect(0, 0, w, h);

    const names = {
      prng: "Слева: со страховкой (PRNG)",
      pure: "Слева: чистый кубик",
      xcom: "Слева: помощь +12% после срыва",
      deterministic: "Слева: без удачи (среднее)",
    };

    renderDuelSide(ctx, state.left, names[state.left.mode] || "Ваши правила", "#2563eb", 14);
    renderDuelSide(ctx, state.right, "Справа: эталон со страховкой", "#15803d", 14);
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
        title: "Кнопка 2 сильнее кнопки 1 (" + ev.toFixed(1) + " против 10)",
        text: "Нет смысла выбирать надежный удар — выгоднее просто жать кнопку 2 без остановки.",
      };
    }
    if (params.mode === "pure") {
      return {
        tone: "warn",
        title: "Чистый кубик выдает длинные полосы неудач",
        text: "Даже при честных " + params.chance + "% бывают серии по 8–12 срывов подряд — игрок начинает злиться на игру.",
      };
    }
    if (params.mode === "deterministic") {
      return {
        tone: "warn",
        title: "Из боя пропал азарт",
        text: "Каждый выпад наносит одну и ту же цифру — нечего ждать и нечем рисковать.",
      };
    }
    return {
      tone: "good",
      title: "Выбор между надежностью и риском работает",
      text: "Кнопка 1 дает стабильные 10, а кнопка 2 в среднем " + ev.toFixed(1) + " без проклятых полос из десяти срывов.",
    };
  }

  function verifyDuel(params) {
    const ev = expectedRiskyDmg(params);
    if (ev > 12.2 || ev < 7.8) {
      return {
        pass: false,
        text: "Сломан выбор: средний урон с кнопки 2 (" + ev.toFixed(1) + ") слишком далек от надежного удара (10). Подберите шанс или множитель в коридоре 8–12.",
      };
    }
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
    let msg = "По " + N + " дуэлям: побед " + wr.toFixed(0) + "%, самая длинная серия срывов подряд — " + worstStreak + ". ";
    if (!ok) {
      if (params.mode === "pure") msg += "Обычный кубик выдал серию из " + worstStreak + " срывов — включите страховку или помощь +12%.";
      else if (params.mode === "deterministic") msg += "Без удачи бой стал пресным — верните страховку.";
      else if (wr < 35) msg += "Побед слишком мало (" + wr.toFixed(0) + "%). Включите спасение на 1 HP или поднимите силу выпада.";
      else msg += "Слишком легко побеждать — чуть сбавьте шанс или силу выпада.";
    } else {
      msg += "Хороший баланс: рисковать приятно, а длинных полос невезения нет.";
    }
    return { pass: ok, text: msg };
  }

  window.BalanceLabSims.prng = {
    id: "prng",
    title: "Дуэль удачи: чистый кубик против страховки",
    subtitle: "Бейте рыцаря кнопкой 1 (точно на 10) или кнопкой 2 (риск) и сравнивайте полосы срывов справа",
    controlsHint: [
      { keys: ["1"], label: "Точный удар (10)" },
      { keys: ["2", "Пробел"], label: "Рискованный выпад" },
    ],
    touchButtons: [
      { id: "attackSafe", label: "Точный удар (1)" },
      { id: "attackRisky", label: "Рискованный выпад (2)" },
    ],
    presets: PRESETS,
    controls: CONTROLS,
    mission: "Подберите настройки так, чтобы средний урон выпада был 8–12, без полосы 10+ срывов подряд и с 35–85% побед за 200 дуэлей",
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
          label: "Макс. срывов подряд",
          val: String(state.left.maxMissStreak),
          ref: "справа (эталон): " + state.right.maxMissStreak,
          tone: state.left.maxMissStreak >= 7 ? "is-bad" : "is-good",
        },
        {
          label: "Победы (слева / справа)",
          val: state.left.wins + " / " + state.right.wins,
          ref: "поражения: " + state.left.losses + " / " + state.right.losses,
          tone: "",
        },
      ];
    },
    getChart: function (state, params) {
      const p = params.chance / 100;
      const histLeft = state.left.streakHist.slice();
      const histRight = state.right.streakHist.slice();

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
        title: "Сколько срывов подряд случается до сильного удара",
        sub: "Столбики на 7–10+ означают длинную полосу невезения, из-за которой кажется, что игра обманывает",
        yMax: maxBucket,
        yUnit: "",
        labels: ["0", "1", "2", "3", "4", "5", "6", "7", "8", "9", "10+"],
        series: [
          { label: "Ваши правила (слева)", color: "#dc2626", data: histLeft },
          { label: "Со страховкой (справа)", color: "#15803d", data: histRight },
        ],
      };
    },
  };
})();
