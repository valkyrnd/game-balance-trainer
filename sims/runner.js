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
    return params.startSpeed + 260 * (1 - Math.exp(-t / 16));
  }

  const PRESETS = [
    {
      id: "norm",
      label: "Норма",
      params: { curve: "cap", startSpeed: 300, minGap: 265, shieldChance: 16 },
    },
    {
      id: "impossible_gap",
      label: "Некуда приземлиться",
      params: { curve: "linear", startSpeed: 320, minGap: 115, shieldChance: 0 },
    },
    {
      id: "exp_wall",
      label: "Слишком быстрый разгон",
      params: { curve: "exp", startSpeed: 280, minGap: 230, shieldChance: 10 },
    },
    {
      id: "sleep",
      label: "Пусто и скучно",
      params: { curve: "linear", startSpeed: 210, minGap: 410, shieldChance: 38 },
    },
  ];

  const CONTROLS = [
    {
      key: "curve",
      type: "segmented",
      label: "Как растет скорость",
      options: [
        { value: "cap", label: "С потолком" },
        { value: "linear", label: "Ровно" },
        { value: "exp", label: "Ускоряясь" },
      ],
      help: "При ускорении игра быстро становится слишком быстрой для глаза",
    },
    {
      key: "startSpeed",
      type: "range",
      label: "Скорость на старте",
      min: 200,
      max: 480,
      step: 10,
      unit: "",
      help: "С какого темпа начинается забег",
    },
    {
      key: "minGap",
      type: "range",
      label: "Расстояние между преградами",
      min: 100,
      max: 420,
      step: 10,
      unit: "",
      help: "Если меньше длины прыжка (~230), приземлиться некуда",
    },
    {
      key: "shieldChance",
      type: "range",
      label: "Как часто падает щит",
      min: 0,
      max: 40,
      step: 2,
      unit: "%",
      help: "Щит прощает одно случайное касание",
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
      runPhase: 0,
      ducking: false,
      hasShield: false,
      invuln: 0,
      status: "running",
      failReason: "",
      impossiblePairSeen: false,
      obstacles: [],
      pickups: [],
      nextSpawnDist: 380,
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
    state.runPhase += dt * (state.speed / 28);
    if (state.invuln > 0) state.invuln -= dt;

    let wantJump = false;
    let wantDuck = false;

    if (state.isBot) {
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

    state.nextSpawnDist -= state.speed * dt;
    if (state.nextSpawnDist <= 0) {
      const kind = Math.random() < 0.56 ? "spike" : "drone";
      const obsW = kind === "spike" ? 28 : 38;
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
          r: 11,
        });
      }

      const jitter = Math.random() * 95;
      state.nextSpawnDist = params.minGap + jitter;
    }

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
            state.failReason = "Некуда приземлиться: зазор " + ob.gapFromPrev + " короче прыжка " + ob.arcNeeded;
          } else if (state.speed > 700) {
            state.failReason = "Слишком быстро (" + Math.round(state.speed) + ") — глаз не успевает заметить преграду";
          } else {
            state.failReason = "Врезались на " + state.elapsed.toFixed(1) + " с при скорости " + Math.round(state.speed);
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

    // Warm sunset sky bands
    ctx.fillStyle = "#dbeefe";
    ctx.fillRect(0, 0, w, 120);
    ctx.fillStyle = "#fdebd3";
    ctx.fillRect(0, 120, w, GROUND_Y - 120);

    // Low warm sun
    ctx.fillStyle = "#fb923c";
    ctx.beginPath();
    ctx.arc(w - 140, 150, 34, 0, Math.PI * 2);
    ctx.fill();

    // Soft distant hills scrolling slowly
    const bgOff = (state.distance * 0.14) % 240;
    ctx.fillStyle = "#c7d6e6";
    ctx.beginPath();
    ctx.moveTo(0, GROUND_Y);
    for (let x = -240; x <= w + 240; x += 120) {
      const hx = x - bgOff;
      ctx.quadraticCurveTo(hx + 60, GROUND_Y - 76, hx + 120, GROUND_Y);
    }
    ctx.lineTo(w, GROUND_Y);
    ctx.closePath();
    ctx.fill();

    // Soft clouds
    ctx.fillStyle = "rgba(255, 255, 255, 0.85)";
    const clOff = (state.distance * 0.08) % 320;
    for (let cx = -120; cx < w + 200; cx += 260) {
      const x = cx - clOff;
      ctx.beginPath();
      ctx.arc(x, 64, 16, 0, Math.PI * 2);
      ctx.arc(x + 18, 58, 20, 0, Math.PI * 2);
      ctx.arc(x + 36, 64, 14, 0, Math.PI * 2);
      ctx.fill();
    }

    // Warm running track & grass strip
    ctx.fillStyle = "#e2c6a4";
    ctx.fillRect(0, GROUND_Y, w, h - GROUND_Y);
    ctx.fillStyle = "#5aa45b";
    ctx.fillRect(0, GROUND_Y - 4, w, 8);

    const offset = state.distance % 64;
    ctx.strokeStyle = "rgba(124, 83, 56, 0.22)";
    ctx.lineWidth = 2;
    for (let gx = -offset; gx < w + 64; gx += 64) {
      ctx.beginPath();
      ctx.moveTo(gx, GROUND_Y + 6);
      ctx.lineTo(gx - 22, h);
      ctx.stroke();
    }

    // Shield pickups
    for (let i = 0; i < state.pickups.length; i++) {
      const p = state.pickups[i];
      ctx.fillStyle = "rgba(22, 163, 74, 0.22)";
      ctx.beginPath();
      ctx.arc(p.x, p.y, p.r + 4, 0, Math.PI * 2);
      ctx.fill();
      ctx.fillStyle = "#16a34a";
      ctx.beginPath();
      ctx.arc(p.x, p.y, p.r, 0, Math.PI * 2);
      ctx.fill();
      ctx.fillStyle = "#ffffff";
      ctx.font = "600 11px IBM Plex Sans, sans-serif";
      ctx.textAlign = "center";
      ctx.fillText("Щ", p.x, p.y + 4);
      ctx.textAlign = "left";
    }

    // Obstacles
    for (let i = 0; i < state.obstacles.length; i++) {
      const ob = state.obstacles[i];
      if (ob.kind === "spike") {
        // Two crisp crimson spikes with bright bevel
        ctx.fillStyle = "#dc2626";
        ctx.beginPath();
        ctx.moveTo(ob.x, ob.y + ob.h);
        ctx.lineTo(ob.x + ob.w / 2, ob.y);
        ctx.lineTo(ob.x + ob.w, ob.y + ob.h);
        ctx.closePath();
        ctx.fill();
        ctx.fillStyle = "#fca5a5";
        ctx.beginPath();
        ctx.moveTo(ob.x + ob.w / 2, ob.y + 4);
        ctx.lineTo(ob.x + ob.w / 2 - 4, ob.y + ob.h - 2);
        ctx.lineTo(ob.x + ob.w / 2, ob.y + ob.h - 2);
        ctx.closePath();
        ctx.fill();
      } else {
        // Flying orange drone with spinning propeller
        const propW = 10 + Math.abs(Math.sin(state.elapsed * 26)) * 18;
        ctx.fillStyle = "#475569";
        ctx.fillRect(ob.x + ob.w / 2 - propW / 2, ob.y - 6, propW, 3);
        ctx.fillRect(ob.x + ob.w / 2 - 1, ob.y - 4, 2, 5);

        ctx.fillStyle = "#ea580c";
        ctx.strokeStyle = "#9a3412";
        ctx.lineWidth = 2;
        ctx.fillRect(ob.x, ob.y, ob.w, ob.h);
        ctx.strokeRect(ob.x, ob.y, ob.w, ob.h);
        // Drone eye
        ctx.fillStyle = "#fef08a";
        ctx.fillRect(ob.x + 5, ob.y + 8, 9, 8);
      }

      if (ob.tooTight) {
        ctx.fillStyle = "#b91c1c";
        ctx.font = "500 10px IBM Plex Mono, monospace";
        ctx.fillText("Тесно: " + ob.gapFromPrev + " < " + ob.arcNeeded, ob.x - 18, ob.y - 12);
      }
    }

    // Animated colorful runner with red scarf
    const legSwing = state.py < GROUND_Y - 2 ? 0.5 : Math.sin(state.runPhase) * 9;
    // Ground shadow
    ctx.fillStyle = "rgba(31, 27, 22, 0.16)";
    ctx.beginPath();
    ctx.ellipse(PLAYER_X + 1, GROUND_Y + 3, 14, 4, 0, 0, Math.PI * 2);
    ctx.fill();

    if (state.ducking) {
      // Sliding low posture
      ctx.fillStyle = "#2563eb";
      ctx.fillRect(PLAYER_X - 16, state.py - 17, 30, 14);
      ctx.fillStyle = "#fde68a";
      ctx.beginPath();
      ctx.arc(PLAYER_X + 12, state.py - 15, 7, 0, Math.PI * 2);
      ctx.fill();
      ctx.fillStyle = "#ef4444";
      ctx.fillRect(PLAYER_X - 24, state.py - 16, 12, 4);
    } else {
      // Running legs
      ctx.strokeStyle = "#1e293b";
      ctx.lineWidth = 4;
      ctx.lineCap = "round";
      ctx.beginPath();
      ctx.moveTo(PLAYER_X, state.py - 16);
      ctx.lineTo(PLAYER_X + legSwing, state.py - 2);
      ctx.moveTo(PLAYER_X, state.py - 16);
      ctx.lineTo(PLAYER_X - legSwing, state.py - 2);
      ctx.stroke();

      // Blue jacket torso
      ctx.fillStyle = state.invuln > 0 ? "#93c5fd" : "#2563eb";
      ctx.fillRect(PLAYER_X - 9, state.py - 34, 19, 20);

      // Fluttering red scarf
      ctx.strokeStyle = "#ef4444";
      ctx.lineWidth = 4;
      ctx.beginPath();
      ctx.moveTo(PLAYER_X - 6, state.py - 31);
      ctx.lineTo(PLAYER_X - 20, state.py - 29 + Math.sin(state.runPhase * 1.4) * 4);
      ctx.stroke();

      // Head
      ctx.fillStyle = "#fde68a";
      ctx.beginPath();
      ctx.arc(PLAYER_X + 1, state.py - 41, 8, 0, Math.PI * 2);
      ctx.fill();
      ctx.fillStyle = "#1f1b16";
      ctx.fillRect(PLAYER_X + 4, state.py - 43, 3, 3);
    }

    if (state.hasShield) {
      ctx.strokeStyle = "#16a34a";
      ctx.lineWidth = 2.5;
      ctx.beginPath();
      ctx.arc(PLAYER_X + 1, state.py - (state.ducking ? 12 : 24), 28, 0, Math.PI * 2);
      ctx.stroke();
    }

    // Light frosted HUD
    const jumpArcPx = Math.round(state.speed * 0.68);
    ctx.fillStyle = "rgba(255, 255, 255, 0.92)";
    ctx.fillRect(14, 14, 340, 40);
    ctx.strokeStyle = "rgba(31, 27, 22, 0.14)";
    ctx.lineWidth = 1;
    ctx.strokeRect(14, 14, 340, 40);
    ctx.fillStyle = state.speed > COMFORT_MAX_SPEED ? "#dc2626" : "#1f1b16";
    ctx.font = "500 12px IBM Plex Mono, monospace";
    ctx.fillText("Скорость: " + Math.round(state.speed), 24, 38);
    ctx.fillStyle = params.minGap < jumpArcPx ? "#dc2626" : "#585046";
    ctx.fillText("Длина прыжка: " + jumpArcPx, 178, 38);

    if (state.status === "crashed") {
      ctx.fillStyle = "rgba(255, 255, 255, 0.96)";
      ctx.fillRect(w / 2 - 220, h / 2 - 52, 440, 104);
      ctx.strokeStyle = "#dc2626";
      ctx.lineWidth = 2;
      ctx.strokeRect(w / 2 - 220, h / 2 - 52, 440, 104);

      ctx.fillStyle = "#dc2626";
      ctx.font = "500 17px IBM Plex Sans, sans-serif";
      ctx.textAlign = "center";
      ctx.fillText("Забег прервался на " + state.elapsed.toFixed(1) + " с", w / 2, h / 2 - 16);
      ctx.fillStyle = "#1f1b16";
      ctx.font = "13px IBM Plex Sans, sans-serif";
      ctx.fillText(state.failReason, w / 2, h / 2 + 12);
      ctx.fillStyle = "#766d61";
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
        title: "Преграды стоят слишком тесно",
        text: "Зазор " + params.minGap + " меньше длины прыжка (~" + startArc + "). Герой приземляется прямо на следующий шип или дрон.",
      };
    }
    if (params.curve === "exp") {
      return {
        tone: "bad",
        title: "Скорость улетает в космос",
        text: "После 12–15 секунд игра разгоняется быстрее, чем человек успевает моргнуть и нажать кнопку.",
      };
    }
    if (params.startSpeed <= 230 && params.minGap >= 380) {
      return {
        tone: "warn",
        title: "Слишком пусто и медленно",
        text: "Преграды появляются так редко, что по две секунды на экране вообще ничего не происходит.",
      };
    }
    return {
      tone: "good",
      title: "Честный и живой темп",
      text: "Все преграды реально перепрыгнуть, а скорость держит в тонусе без резкого обрыва.",
    };
  }

  function verifyRunner(params) {
    const startArc = Math.round(params.startSpeed * 0.68);
    if (params.minGap < startArc + 15) {
      return {
        pass: false,
        text: "Не прошло: расстояние между преградами (" + params.minGap + ") меньше длины прыжка (" + startArc + ") — попадаются непроходимые места.",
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
    let msg = "Среднее время забега по " + N + " попыткам: " + avgT.toFixed(1) + " с (дожили до 15 с: " + rate15.toFixed(0) + "%). ";
    if (!ok) {
      if (isTooBoring) msg += "Слишком медленно и пусто — поднимите старт выше 240 или уменьшите зазор меньше 360.";
      else if (params.curve === "exp") msg += "Ускорение срывает забег к 12-й секунде — выберите «С потолком» или «Ровно».";
      else if (avgT < 18) msg += "Слишком жестко: раздвиньте преграды или чуть сбавьте стартовую скорость.";
      else msg += "Слишком легко (" + survived60 + " забегов дошли до минуты): сократите зазор или шанс щита.";
    } else {
      msg += "Отлично: забеги живые, честные и без невозможных ловушек.";
    }
    return { pass: ok, text: msg };
  }

  window.BalanceLabSims.runner = {
    id: "runner",
    title: "Бегун: скорость и место для прыжка",
    subtitle: "Перепрыгивайте шипы и пригибайтесь под дронами, пока дорога набирает темп",
    controlsHint: [
      { keys: ["W", "Пробел"], label: "Прыжок" },
      { keys: ["S"], label: "Подкат" },
    ],
    touchButtons: [
      { id: "up", label: "Прыжок (Пробел)" },
      { id: "down", label: "Подкат (S)" },
    ],
    presets: PRESETS,
    controls: CONTROLS,
    mission: "Подберите темп и зазор так, чтобы не было тупиков, скорость не уходила в резкое ускорение, а забеги длились 18–52 с",
    createState: createRunnerState,
    step: stepRunner,
    render: renderRunner,
    diagnose: diagnoseRunner,
    verify: verifyRunner,
    getMetrics: function (state, params) {
      const arc = Math.round(state.speed * 0.68);
      return [
        {
          label: "Скорость бега",
          val: String(Math.round(state.speed)),
          ref: "комфортно до " + COMFORT_MAX_SPEED,
          tone: state.speed > COMFORT_MAX_SPEED ? "is-bad" : "is-good",
        },
        {
          label: "Зазор и длина прыжка",
          val: params.minGap + " / " + arc,
          ref: params.minGap >= arc + 15 ? "места хватает" : "приземление в шипы",
          tone: params.minGap < arc + 15 ? "is-bad" : "is-good",
        },
        {
          label: "Время забега",
          val: state.elapsed.toFixed(1) + " с",
          ref: "прошли преград: " + state.cleared,
          tone: "",
        },
      ];
    },
    getChart: function (state, params) {
      const ptsTheory = [];
      for (let t = 0; t <= 30; t += 2) {
        ptsTheory.push({ x: t, y: Math.min(1100, Math.round(speedAtTime(t, params))) });
      }
      return {
        title: "Как растет скорость за первые 30 секунд",
        sub: "Красный пунктир (620) — граница, после которой человек уже не успевает реагировать",
        yMax: 1100,
        yUnit: "",
        xMax: 30,
        xLabels: ["0 с", "10 с", "20 с", "30 с"],
        series: [
          { label: "Скорость", color: "#2563eb", data: ptsTheory },
          { label: "Предел реакции (620)", color: "#dc2626", dashed: true, data: [{ x: 0, y: COMFORT_MAX_SPEED }, { x: 30, y: COMFORT_MAX_SPEED }] },
        ],
      };
    },
  };
})();
