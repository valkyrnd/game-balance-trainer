(function () {
  "use strict";

  window.BalanceLabSims = window.BalanceLabSims || {};

  const W = 880;
  const H = 380;
  const GROUND_Y = 288;
  const PLAYER_X = 128;
  const COMFORT_MAX_SPEED = 620;

  function speedAtTime(t, params) {
    if (params.curve === "linear") {
      return params.startSpeed + t * 14;
    }
    if (params.curve === "exp") {
      return params.startSpeed * Math.pow(1.068, t);
    }
    // Smooth logarithmic ceiling (cap) curve approaching comfort band
    return params.startSpeed + 260 * (1 - Math.exp(-t / 16));
  }

  const PRESETS = [
    {
      id: "norm",
      label: "Эталон",
      params: { curve: "cap", startSpeed: 300, minGap: 265, shieldChance: 16 },
    },
    {
      id: "impossible_gap",
      label: "Непроходимый спавн",
      params: { curve: "linear", startSpeed: 320, minGap: 115, shieldChance: 0 },
    },
    {
      id: "exp_wall",
      label: "Стена экспоненты",
      params: { curve: "exp", startSpeed: 280, minGap: 230, shieldChance: 10 },
    },
    {
      id: "sleep",
      label: "Скучный темп",
      params: { curve: "linear", startSpeed: 210, minGap: 410, shieldChance: 38 },
    },
  ];

  const CONTROLS = [
    {
      key: "curve",
      type: "segmented",
      label: "Кривая разгона",
      options: [
        { value: "cap", label: "Мягкий потолок" },
        { value: "linear", label: "Прямая" },
        { value: "exp", label: "Экспонента" },
      ],
      help: "Экспонента резко уходит за пределы человеческой реакции",
    },
    {
      key: "startSpeed",
      type: "range",
      label: "Стартовая скорость",
      min: 200,
      max: 480,
      step: 10,
      unit: " пикс/с",
      help: "Задает ритм первых секунд забега",
    },
    {
      key: "minGap",
      type: "range",
      label: "Минимальный зазор",
      min: 100,
      max: 420,
      step: 10,
      unit: " пикс",
      help: "Если зазор меньше дуги прыжка (~230 пикс), пары угроз непроходимы",
    },
    {
      key: "shieldChance",
      type: "range",
      label: "Шанс появления щита",
      min: 0,
      max: 40,
      step: 2,
      unit: "%",
      help: "Страховка от случайного столкновения",
    },
  ];

  function createRunnerState(params, isBot) {
    return {
      isBot: !!isBot,
      elapsed: 0,
      distance: 0,
      speed: params.startSpeed,
      py: GROUND_Y,
      vy: 0,
      ducking: false,
      hasShield: false,
      invuln: 0,
      status: "running", // running | crashed
      failReason: "",
      impossiblePairSeen: false,
      obstacles: [],
      pickups: [],
      nextSpawnDist: 380,
      botCooldown: 0,
      botMistakes: 0,
      speedLog: [{ t: 0, speed: params.startSpeed, limit: COMFORT_MAX_SPEED }],
      lastLogT: 0,
      cleared: 0,
    };
  }

  function stepRunner(state, params, input, dt) {
    if (state.status !== "running") return;

    state.elapsed += dt;
    state.speed = Math.min(1250, speedAtTime(state.elapsed, params));
    state.distance += state.speed * dt;
    if (state.invuln > 0) state.invuln -= dt;

    // Bot & Manual input
    let wantJump = false;
    let wantDuck = false;

    if (state.isBot) {
      // Find nearest obstacle ahead
      let nearest = null;
      for (let i = 0; i < state.obstacles.length; i++) {
        const ob = state.obstacles[i];
        if (ob.x + ob.w > PLAYER_X - 8) {
          nearest = ob;
          break;
        }
      }
      if (nearest) {
        const dist = nearest.x - PLAYER_X;
        const tailDist = (nearest.x + nearest.w) - (PLAYER_X - 12);
        const tti = dist / state.speed;
        const speedStress = Math.max(0, (state.speed - 470) / 420);
        const failReact = state.speed > 700 || (speedStress > 0 && Math.random() < speedStress * 0.025);
        if (!failReact) {
          if (nearest.kind === "spike" && tti < 0.28 && tti > 0.01 && state.py >= GROUND_Y - 1) {
            wantJump = true;
          }
          if (nearest.kind === "drone" && ((tti < 0.24 && tailDist > 0) || (dist < 16 && tailDist > 0))) {
            wantDuck = true;
          }
        }
      }
    } else {
      wantJump = input.up || input.space;
      wantDuck = input.down;
    }

    // Player vertical physics (0.72 s air time on standard impulse)
    state.ducking = wantDuck && state.py >= GROUND_Y - 2;
    if (wantJump && state.py >= GROUND_Y - 1) {
      state.vy = -540;
    }
    if (state.py < GROUND_Y || state.vy < 0) {
      state.vy += 1500 * dt;
      state.py += state.vy * dt;
      if (state.py >= GROUND_Y) {
        state.py = GROUND_Y;
        state.vy = 0;
      }
    }

    // Spawn obstacles cleanly
    state.nextSpawnDist -= state.speed * dt;
    if (state.nextSpawnDist <= 0) {
      const kind = Math.random() < 0.56 ? "spike" : "drone";
      const obsW = kind === "spike" ? 26 : 36;
      const obsH = kind === "spike" ? 36 : 26;
      const obsY = kind === "spike" ? GROUND_Y - obsH : GROUND_Y - 56;
      const prevObs = state.obstacles.length > 0 ? state.obstacles[state.obstacles.length - 1] : null;
      const actualGap = prevObs ? (W + 40 - prevObs.x) : 999;
      const jumpArc = state.speed * 0.68;
      const isTooTight = actualGap < jumpArc + 20;
      if (isTooTight) state.impossiblePairSeen = true;

      state.obstacles.push({
        kind,
        x: W + 40,
        y: obsY,
        w: obsW,
        h: obsH,
        counted: false,
        tooTight: isTooTight,
        gapFromPrev: Math.round(actualGap),
        arcNeeded: Math.round(jumpArc),
      });

      if (Math.random() * 100 < params.shieldChance && !state.hasShield) {
        state.pickups.push({
          x: W + 40 + params.minGap * 0.52,
          y: GROUND_Y - 72,
          r: 10,
        });
      }

      const jitter = Math.random() * 95;
      state.nextSpawnDist = params.minGap + jitter;
    }

    // Move pickups & check pickup
    for (let i = state.pickups.length - 1; i >= 0; i--) {
      const p = state.pickups[i];
      p.x -= state.speed * dt;
      const playerCenterY = state.py - (state.ducking ? 12 : 24);
      if (Math.hypot(p.x - PLAYER_X, p.y - playerCenterY) < 28) {
        state.hasShield = true;
        state.pickups.splice(i, 1);
        continue;
      }
      if (p.x < -30) state.pickups.splice(i, 1);
    }

    // Move obstacles & hitbox check
    const pLeft = PLAYER_X - 10;
    const pRight = PLAYER_X + 12;
    const pBottom = state.py;
    const pTop = state.py - (state.ducking ? 20 : 44);

    for (let i = state.obstacles.length - 1; i >= 0; i--) {
      const ob = state.obstacles[i];
      ob.x -= state.speed * dt;

      if (!ob.counted && ob.x + ob.w < pLeft) {
        ob.counted = true;
        state.cleared++;
      }

      // Collision check
      if (state.invuln <= 0 &&
          pRight > ob.x + 3 && pLeft < ob.x + ob.w - 3 &&
          pBottom > ob.y + 3 && pTop < ob.y + ob.h - 2) {
        if (state.hasShield) {
          state.hasShield = false;
          state.invuln = 0.7;
          state.obstacles.splice(i, 1);
          continue;
        } else {
          state.status = "crashed";
          if (ob.tooTight) {
            state.failReason = "Непроходимая пара преград: зазор " + ob.gapFromPrev + " пикс меньше дуги " + ob.arcNeeded + " пикс";
          } else if (state.speed > 700) {
            state.failReason = "Скорость " + Math.round(state.speed) + " пикс/с вышла за порог человеческой реакции";
          } else {
            state.failReason = "Столкновение на " + state.elapsed.toFixed(1) + " с при скорости " + Math.round(state.speed) + " пикс/с";
          }
          return;
        }
      }

      if (ob.x + ob.w < -40) state.obstacles.splice(i, 1);
    }

    if (state.elapsed - state.lastLogT >= 1.5) {
      state.lastLogT = state.elapsed;
      state.speedLog.push({ t: Number(state.elapsed.toFixed(1)), speed: Math.round(state.speed), limit: COMFORT_MAX_SPEED });
    }
  }

  function renderRunner(ctx, w, h, state, params) {
    ctx.clearRect(0, 0, w, h);
    ctx.fillStyle = "#090b12";
    ctx.fillRect(0, 0, w, h);

    // Distance scrolling grid lines on ground
    const offset = state.distance % 60;
    ctx.fillStyle = "#11141c";
    ctx.fillRect(0, GROUND_Y, w, h - GROUND_Y);
    ctx.strokeStyle = "rgba(238, 240, 245, 0.2)";
    ctx.lineWidth = 2;
    ctx.beginPath();
    ctx.moveTo(0, GROUND_Y);
    ctx.lineTo(w, GROUND_Y);
    ctx.stroke();

    ctx.strokeStyle = "rgba(238, 240, 245, 0.06)";
    ctx.lineWidth = 1;
    for (let gx = -offset; gx < w; gx += 60) {
      ctx.beginPath();
      ctx.moveTo(gx, GROUND_Y);
      ctx.lineTo(gx - 24, h);
      ctx.stroke();
    }

    // Pickups (shields)
    for (let i = 0; i < state.pickups.length; i++) {
      const p = state.pickups[i];
      ctx.fillStyle = "#4cc38a";
      ctx.beginPath();
      ctx.arc(p.x, p.y, p.r, 0, Math.PI * 2);
      ctx.fill();
      ctx.fillStyle = "#07080d";
      ctx.font = "500 10px IBM Plex Mono, monospace";
      ctx.textAlign = "center";
      ctx.fillText("Щ", p.x, p.y + 3);
      ctx.textAlign = "left";
    }

    // Obstacles
    for (let i = 0; i < state.obstacles.length; i++) {
      const ob = state.obstacles[i];
      if (ob.kind === "spike") {
        ctx.fillStyle = "#e5484d";
        ctx.beginPath();
        ctx.moveTo(ob.x, ob.y + ob.h);
        ctx.lineTo(ob.x + ob.w / 2, ob.y);
        ctx.lineTo(ob.x + ob.w, ob.y + ob.h);
        ctx.closePath();
        ctx.fill();
      } else {
        ctx.fillStyle = "#e5a93c";
        ctx.fillRect(ob.x, ob.y, ob.w, ob.h);
        ctx.strokeStyle = "#eef0f5";
        ctx.lineWidth = 1.5;
        ctx.strokeRect(ob.x, ob.y, ob.w, ob.h);
      }

      if (ob.tooTight) {
        ctx.fillStyle = "#e5484d";
        ctx.font = "500 10px IBM Plex Mono, monospace";
        ctx.fillText("Зазор " + ob.gapFromPrev + " < " + ob.arcNeeded, ob.x - 16, ob.y - 10);
      }
    }

    // Runner character
    const pHeight = state.ducking ? 20 : 44;
    ctx.fillStyle = state.invuln > 0 ? "#a3a9b8" : "#eef0f5";
    ctx.fillRect(PLAYER_X - 10, state.py - pHeight, 22, pHeight);
    ctx.fillStyle = "#38bdf8";
    ctx.fillRect(PLAYER_X - 6, state.py - pHeight + 5, 14, 7);

    if (state.hasShield) {
      ctx.strokeStyle = "#4cc38a";
      ctx.lineWidth = 2;
      ctx.beginPath();
      ctx.arc(PLAYER_X + 1, state.py - pHeight / 2, 26, 0, Math.PI * 2);
      ctx.stroke();
    }

    // Speed & reaction readout top-left
    const jumpArcPx = Math.round(state.speed * 0.68);
    ctx.fillStyle = "rgba(7, 8, 13, 0.82)";
    ctx.fillRect(14, 14, 380, 44);
    ctx.strokeStyle = "rgba(238, 240, 245, 0.12)";
    ctx.strokeRect(14, 14, 380, 44);
    ctx.fillStyle = state.speed > COMFORT_MAX_SPEED ? "#e5484d" : "#eef0f5";
    ctx.font = "500 12px IBM Plex Mono, monospace";
    ctx.fillText("Скорость: " + Math.round(state.speed) + " пикс/с", 24, 40);
    ctx.fillStyle = params.minGap < jumpArcPx ? "#e5484d" : "#a3a9b8";
    ctx.fillText("Дуга прыжка: " + jumpArcPx + " пикс", 215, 40);

    if (state.status === "crashed") {
      ctx.fillStyle = "rgba(7, 8, 13, 0.86)";
      ctx.fillRect(w / 2 - 220, h / 2 - 52, 440, 104);
      ctx.strokeStyle = "#e5484d";
      ctx.lineWidth = 1.5;
      ctx.strokeRect(w / 2 - 220, h / 2 - 52, 440, 104);

      ctx.fillStyle = "#e5484d";
      ctx.font = "500 17px IBM Plex Sans, sans-serif";
      ctx.textAlign = "center";
      ctx.fillText("Забег прерван на " + state.elapsed.toFixed(1) + " с", w / 2, h / 2 - 16);
      ctx.fillStyle = "#eef0f5";
      ctx.font = "13px IBM Plex Sans, sans-serif";
      ctx.fillText(state.failReason, w / 2, h / 2 + 12);
      ctx.fillStyle = "#7a8296";
      ctx.font = "12px IBM Plex Sans, sans-serif";
      ctx.fillText("Пройдено преград: " + state.cleared + " • Нажмите R для повтора", w / 2, h / 2 + 36);
      ctx.textAlign = "left";
    }
  }

  function diagnoseRunner(state, params) {
    const startArc = Math.round(params.startSpeed * 0.68);
    if (params.minGap < startArc + 10) {
      return {
        tone: "bad",
        title: "Генератор ставит тупиковые пары",
        text: "Минимальный зазор " + params.minGap + " пикс короче самого прыжка (~" + startArc + " пикс). Игрок приземляется прямо в следующую угрозу.",
      };
    }
    if (params.curve === "exp") {
      return {
        tone: "bad",
        title: "Экспонента ломает порог реакции",
        text: "К 15-й секунде скорость улетает выше комфортного предела " + COMFORT_MAX_SPEED + " пикс/с — человек физически не успевает реагировать.",
      };
    }
    if (params.startSpeed <= 230 && params.minGap >= 380) {
      return {
        tone: "warn",
        title: "Слишком разреженный коридор",
        text: "Низкая скорость и широкие паузы усыпляют: между прыжками остается пустой экран дольше 1.5 секунд.",
      };
    }
    return {
      tone: "good",
      title: "Зазор и темп внутри окна реакции",
      text: "Геометрия оставляет место для приземления, а кривая разгона держит напряжение без нечестных тупиков.",
    };
  }

  function verifyRunner(params) {
    const startArc = Math.round(params.startSpeed * 0.68);
    if (params.minGap < startArc + 15) {
      return {
        pass: false,
        text: "Проверка не пройдена: минимальный зазор (" + params.minGap + " пикс) меньше дуги прыжка (" + startArc + " пикс) — спавн порождает непроходимые комбинации.",
      };
    }
    const N = 200;
    let totalT = 0;
    let survived15 = 0;
    let survived60 = 0;
    for (let i = 0; i < N; i++) {
      const sim = createRunnerState(params, true);
      for (let s = 0; s < 3600; s++) {
        stepRunner(sim, params, {}, 1 / 60);
        if (sim.status !== "running") break;
      }
      totalT += sim.elapsed;
      if (sim.elapsed >= 15) survived15++;
      if (sim.elapsed >= 58) survived60++;
    }
    const avgT = totalT / N;
    const rate15 = (survived15 / N) * 100;
    const isTooBoring = params.startSpeed <= 240 && params.minGap >= 360;
    const ok = !isTooBoring && avgT >= 18 && avgT <= 52 && params.curve !== "exp" && rate15 >= 60;
    let msg = "Среднее время до ошибки по " + N + " забегам: " + avgT.toFixed(1) + " с (дожили до 15 с: " + rate15.toFixed(0) + "%). ";
    if (!ok) {
      if (isTooBoring) msg += "Слишком разреженный и медленный темп — поднимите старт скорости выше 240 или уменьшите зазор меньше 360 пикс.";
      else if (params.curve === "exp") msg += "Экспонента резко срывает забег после 12–15 с — переключитесь на мягкий потолок или прямую.";
      else if (avgT < 18) msg += "Слишком жестко: увеличьте зазор между преградами или снизьте старт скорости.";
      else msg += "Слишком просто (" + survived60 + " забегов дошли до 60 с без угрозы): уменьшите зазор или шанс щита.";
    } else {
      msg += "Отличный темп: забеги честные, динамичные и без невозможных ловушек.";
    }
    return { pass: ok, text: msg };
  }

  window.BalanceLabSims.runner = {
    id: "runner",
    title: "Коридор скорости: кривые роста и окно реакции",
    subtitle: "Перепрыгивай шипы и ныряй под дронов, проверяя геометрию зазора и разгон скорости",
    controlsHint: [
      { keys: ["W", "Пробел"], label: "Прыжок" },
      { keys: ["S"], label: "Подкат под дроном" },
    ],
    touchButtons: [
      { id: "up", label: "Прыжок (Пробел)" },
      { id: "down", label: "Подкат (S)" },
    ],
    presets: PRESETS,
    controls: CONTROLS,
    mission: "Сбалансируйте раннер так, чтобы не было тупиковых пар, скорость не шла в экспоненту, а среднее время 200 забегов держалось 18–52 с",
    createState: createRunnerState,
    step: stepRunner,
    render: renderRunner,
    diagnose: diagnoseRunner,
    verify: verifyRunner,
    getMetrics: function (state, params) {
      const arc = Math.round(state.speed * 0.68);
      return [
        {
          label: "Текущая скорость",
          val: Math.round(state.speed) + " пикс/с",
          ref: "комфорт до " + COMFORT_MAX_SPEED + " пикс/с",
          tone: state.speed > COMFORT_MAX_SPEED ? "is-bad" : "is-good",
        },
        {
          label: "Зазор к дуге прыжка",
          val: params.minGap + " / " + arc,
          ref: params.minGap >= arc + 15 ? "хватает места" : "тупик при посадке",
          tone: params.minGap < arc + 15 ? "is-bad" : "is-good",
        },
        {
          label: "Время в забеге",
          val: state.elapsed.toFixed(1) + " с",
          ref: "преград пройдено: " + state.cleared,
          tone: "",
        },
      ];
    },
    getChart: function (state, params) {
      // Build full 30s theoretical preview + actual elapsed markers
      const ptsTheory = [];
      for (let t = 0; t <= 30; t += 2) {
        ptsTheory.push({ x: t, y: Math.min(1100, Math.round(speedAtTime(t, params))) });
      }
      const ptsThreshold = [
        { x: 0, y: COMFORT_MAX_SPEED },
        { x: 30, y: COMFORT_MAX_SPEED },
      ];
      return {
        title: "Скорость забега по секундам и граница человеческой реакции",
        sub: "Пунктир показывает порог ~620 пикс/с, после которого игрок реагирует наугад",
        yMax: 1100,
        yUnit: "",
        xMax: 30,
        xLabels: ["0 с", "10 с", "20 с", "30 с"],
        series: [
          {
            label: "Кривая скорости (пикс/с)",
            color: "#38bdf8",
            data: ptsTheory,
          },
          {
            label: "Порог реакции (620)",
            color: "#e5484d",
            dashed: true,
            data: ptsThreshold,
          },
        ],
      };
    },
  };
})();
