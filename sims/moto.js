(function () {
  "use strict";

  window.BalanceLabSims = window.BalanceLabSims || {};

  const FINISH_M = 1200;
  const PX_PER_M = 10;
  const FINISH_X = FINISH_M * PX_PER_M;

  function makeRng(seed) {
    let s = seed >>> 0;
    return function () {
      s = (1664525 * s + 1013904223) >>> 0;
      return s / 4294967296;
    };
  }

  // Gaps defined in meters [start, end]
  const GAPS = [
    [290, 326],
    [605, 646],
    [930, 976],
  ];

  const BARRELS_M = [180, 385, 550, 745, 895, 1065];

  function gapInfo(xPx) {
    const m = xPx / PX_PER_M;
    for (let i = 0; i < GAPS.length; i++) {
      if (m > GAPS[i][0] && m < GAPS[i][1]) {
        return { inGap: true, start: GAPS[i][0] * PX_PER_M, end: GAPS[i][1] * PX_PER_M };
      }
    }
    return { inGap: false };
  }

  function terrainHeight(xPx) {
    const m = xPx / PX_PER_M;
    // Rolling hills + ramp lift right before each gap
    let h = 248
      - Math.sin(m * 0.017) * 32
      - Math.cos(m * 0.0082) * 24
      - Math.sin(m * 0.043) * 12;

    // Smooth takeoff ramps leading into gaps
    for (let i = 0; i < GAPS.length; i++) {
      const g0 = GAPS[i][0];
      const g1 = GAPS[i][1];
      if (m >= g0 - 38 && m <= g0) {
        const t = (m - (g0 - 38)) / 38;
        h -= Math.pow(t, 1.5) * 34;
      }
      if (m > g0 && m < g1) {
        return 520; // canyon abyss floor
      }
      if (m >= g1 && m <= g1 + 26) {
        const t = 1 - (m - g1) / 26;
        h += t * 14;
      }
    }
    return h;
  }

  function terrainSlope(xPx) {
    const eps = 4;
    const h1 = terrainHeight(xPx - eps);
    const h2 = terrainHeight(xPx + eps);
    if (Math.abs(h2 - h1) > 80) return 0;
    return Math.atan2(h2 - h1, eps * 2);
  }

  const PRESETS = [
    {
      id: "norm",
      label: "Эталон",
      params: { burn: 6.8, barrel: 12, power: 375, maxTilt: 34, tankWeight: 20 },
    },
    {
      id: "dry_tank",
      label: "Сухой бак",
      params: { burn: 10.5, barrel: 8, power: 345, maxTilt: 32, tankWeight: 10 },
    },
    {
      id: "uncontrollable",
      label: "Злой мотор и 10°",
      params: { burn: 4.5, barrel: 24, power: 620, maxTilt: 10, tankWeight: 0 },
    },
    {
      id: "boring",
      label: "Скучная прогулка",
      params: { burn: 1.5, barrel: 40, power: 430, maxTilt: 55, tankWeight: 0 },
    },
  ];

  const CONTROLS = [
    {
      key: "burn",
      type: "range",
      label: "Расход топлива",
      min: 1.5,
      max: 12.5,
      step: 0.2,
      unit: " ед/с",
      help: "Сток экономики: сколько горючего уходит за секунду газа",
    },
    {
      key: "barrel",
      type: "range",
      label: "Запас канистры",
      min: 6,
      max: 40,
      step: 2,
      unit: " ед",
      help: "Источник на трассе: сколько вернет одна красная бочка",
    },
    {
      key: "power",
      type: "range",
      label: "Мощность мотора",
      min: 200,
      max: 650,
      step: 15,
      unit: "",
      help: "Выше тяга — дальше прыжок через каньон, но труднее ловить угол",
    },
    {
      key: "maxTilt",
      type: "range",
      label: "Допуск угла посадки",
      min: 8,
      max: 55,
      step: 1,
      unit: "°",
      help: "Правило Сьютса: при ошибке больше этого угла байк разбивается",
    },
    {
      key: "tankWeight",
      type: "range",
      label: "Штраф веса от бака",
      min: 0,
      max: 80,
      step: 5,
      unit: "%",
      help: "Полный бак утяжеляет байк и режет ускорение в горку",
    },
  ];

  function createMotoState(params, isBot, rng) {
    return {
      x: 120,
      y: terrainHeight(120) - 18,
      vx: 0,
      vy: 0,
      angle: 0,
      angVel: 0,
      grounded: true,
      wasGrounded: true,
      fuel: 100,
      time: 0,
      status: "running", // running | won | crashed | out_of_fuel
      failReason: "",
      barrels: BARRELS_M.map((m) => ({ x: m * PX_PER_M, collected: false })),
      particles: [],
      telemetry: [],
      lastLogM: -20,
      lastLandDeg: 0,
      isBot: !!isBot,
      rng: rng || makeRng(42),
      noisePhase: 0,
    };
  }

  function stepMotoPhysics(state, params, input, dt) {
    if (state.status !== "running") return;

    state.time += dt;
    state.wasGrounded = state.grounded;

    let throttle = 0;
    let tiltDir = 0;

    if (state.isBot) {
      // Bot driver: holds throttle smartly, tries to align bike to terrain slope
      const aheadM = (state.x + 80) / PX_PER_M;
      let nearGap = false;
      for (let i = 0; i < GAPS.length; i++) {
        if (aheadM > GAPS[i][0] - 40 && aheadM < GAPS[i][1] + 5) {
          nearGap = true;
        }
      }
      throttle = state.fuel > 0 ? (nearGap || state.vx < params.power * 0.96 ? 1 : 0.72) : 0;
      const targetAngle = state.grounded
        ? terrainSlope(state.x)
        : (nearGap ? -0.14 : terrainSlope(state.x + 100) * 0.85);
      const err = targetAngle - state.angle;
      const powerNoise = params.power > 460 ? (params.power - 440) / 280 : 0.14;
      const botJitter = (state.rng() - 0.5) * (0.18 + powerNoise);
      if (Math.abs(err + botJitter) > 0.03) {
        tiltDir = Math.max(-1, Math.min(1, (err + botJitter) * 3.5));
      }
    } else {
      if (input.up) throttle = 1;
      if (input.down) throttle = -0.65;
      if (input.left) tiltDir -= 1;
      if (input.right) tiltDir += 1;
    }

    // Weight penalty from current fuel reserve
    const massMult = 1 + (state.fuel / 100) * (params.tankWeight / 100) * 0.65;

    if (state.fuel <= 0 && throttle > 0) {
      throttle = 0;
    }

    if (throttle > 0) {
      state.fuel = Math.max(0, state.fuel - params.burn * throttle * dt);
    }

    // Horizontal motion
    if (state.grounded) {
      const slope = terrainSlope(state.x);
      const driveForce = throttle > 0
        ? (params.power * 1.45 * throttle) / massMult
        : (throttle < 0 ? -360 : 0);
      const slopeGravity = Math.sin(slope) * 280;
      const drag = state.vx * 0.55 + Math.sign(state.vx) * 22;
      state.vx += (driveForce + slopeGravity - drag) * dt;
      if (state.vx < -140) state.vx = -140;
      const maxSpeed = (params.power * 1.15) / Math.sqrt(massMult);
      if (state.vx > maxSpeed && throttle >= 0) {
        state.vx += (maxSpeed - state.vx) * 2.5 * dt;
      }

      // Ramp pitch impulse scales slightly with overpowered motors
      if (tiltDir !== 0 && !state.isBot) {
        state.angle += tiltDir * 1.1 * dt;
      }
    } else {
      // Airborne gravity + rotational inertia (excess power spins nose up slightly on launch)
      state.vy += 470 * dt;
      const spinControl = state.isBot ? 3.2 : 3.7;
      state.angVel += tiltDir * spinControl * 2.4 * dt;
      state.angVel *= Math.pow(0.86, dt * 60);
      state.angle += state.angVel * dt;
    }

    const prevX = state.x;
    const prevY = state.y;
    state.x += state.vx * dt;
    if (state.x < 40) {
      state.x = 40;
      state.vx = 0;
    }

    const gInfo = gapInfo(state.x);
    const groundY = terrainHeight(state.x) - 18;

    if (state.grounded) {
      if (gInfo.inGap) {
        // Launch off ramp into canyon jump
        state.grounded = false;
        const slope = terrainSlope(prevX - 8);
        state.vy = state.vx * Math.sin(slope) - 36;
        // Overpowered engines kick nose sharply on takeoff
        state.angVel = -Math.max(0, (params.power - 355) / 145) * 1.9;
      } else {
        const nextGround = terrainHeight(state.x) - 18;
        const dy = nextGround - prevY;
        const targetSlope = terrainSlope(state.x);
        // Launch gently if riding fast over sharp hill crest
        if (dy > 14 && state.vx > 270) {
          state.grounded = false;
          state.vy = state.vx * Math.tan(targetSlope) * 0.65;
        } else {
          state.y = nextGround;
          state.vy = 0;
          state.angle += (targetSlope - state.angle) * Math.min(1, dt * 14);
          state.angVel = 0;
        }
      }
    } else {
      state.y += state.vy * dt;
      if (!gInfo.inGap && state.y >= groundY && state.vy > 0) {
        state.y = groundY;
        state.grounded = true;
        const slope = terrainSlope(state.x);
        // Normalize angle difference to [-PI, PI]
        let diff = state.angle - slope;
        while (diff > Math.PI) diff -= Math.PI * 2;
        while (diff < -Math.PI) diff += Math.PI * 2;
        const diffDeg = Math.abs((diff * 180) / Math.PI);
        state.lastLandDeg = diffDeg;

        if (diffDeg > params.maxTilt) {
          state.status = "crashed";
          state.failReason = "Удар под углом " + diffDeg.toFixed(0) + "° при допуске " + params.maxTilt + "°";
          return;
        }
        state.angle = slope;
        state.angVel = 0;
        state.vx *= 0.94;
        state.vy = 0;
      }
    }

    // Canyon abyss check
    if (state.y > 362) {
      state.status = "crashed";
      state.failReason = "Не хватило разгона перелететь каньон";
      return;
    }

    // Barrel pickups
    for (let i = 0; i < state.barrels.length; i++) {
      const b = state.barrels[i];
      if (!b.collected && Math.abs(state.x - b.x) < 28 && Math.abs(state.y - (terrainHeight(b.x) - 22)) < 44) {
        b.collected = true;
        state.fuel = Math.min(100, state.fuel + params.barrel);
        if (!state.isBot || state.particles.length < 30) {
          for (let p = 0; p < 8; p++) {
            state.particles.push({
              x: b.x,
              y: state.y - 10,
              vx: (Math.random() - 0.5) * 90,
              vy: -40 - Math.random() * 80,
              life: 0.45,
              color: "#4cc38a",
            });
          }
        }
      }
    }

    // Out of fuel stall check
    if (state.fuel <= 0 && Math.abs(state.vx) < 12 && state.grounded) {
      state.status = "out_of_fuel";
      state.failReason = "Топливо закончилось на " + Math.round(state.x / PX_PER_M) + " м из " + FINISH_M + " м";
      return;
    }

    // Exhaust particles for active display
    if (throttle > 0 && state.particles.length < 40 && Math.random() < 0.35) {
      state.particles.push({
        x: state.x - Math.cos(state.angle) * 20,
        y: state.y - Math.sin(state.angle) * 20,
        vx: -state.vx * 0.25 - 30,
        vy: -15 + (Math.random() - 0.5) * 20,
        life: 0.35,
        color: "#7a8296",
      });
    }
    for (let i = state.particles.length - 1; i >= 0; i--) {
      const p = state.particles[i];
      p.x += p.vx * dt;
      p.y += p.vy * dt;
      p.life -= dt;
      if (p.life <= 0) state.particles.splice(i, 1);
    }

    // Telemetry sampling every 20 meters
    const meters = state.x / PX_PER_M;
    if (meters - state.lastLogM >= 20) {
      state.lastLogM = meters;
      const tension = Math.min(100, Math.round(
        (state.grounded ? 25 : 65) +
        (100 - state.fuel) * 0.4 +
        (Math.abs(state.vx) / 500) * 20
      ));
      state.telemetry.push({ m: Math.round(meters), fuel: state.fuel, tension });
    }

    if (state.x >= FINISH_X) {
      state.status = "won";
      state.failReason = "";
    }
  }

  function renderMoto(ctx, w, h, state, params) {
    ctx.clearRect(0, 0, w, h);

    // Subtle dark sky background from Ink ramp
    ctx.fillStyle = "#090b12";
    ctx.fillRect(0, 0, w, h);

    const camX = Math.max(0, state.x - w * 0.3);

    // Subtle parallax distant ridges
    ctx.fillStyle = "#0e121c";
    ctx.beginPath();
    ctx.moveTo(0, h);
    for (let sx = 0; sx <= w; sx += 40) {
      const ridgeY = 175 - Math.sin((sx + camX * 0.2) * 0.004) * 35;
      ctx.lineTo(sx, ridgeY);
    }
    ctx.lineTo(w, h);
    ctx.closePath();
    ctx.fill();

    // Terrain path
    ctx.fillStyle = "#171c29";
    ctx.strokeStyle = "#38bdf8";
    ctx.lineWidth = 2;
    ctx.beginPath();
    ctx.moveTo(0, h);
    for (let sx = 0; sx <= w; sx += 8) {
      const wx = camX + sx;
      const gy = terrainHeight(wx);
      ctx.lineTo(sx, gy);
    }
    ctx.lineTo(w, h);
    ctx.closePath();
    ctx.fill();

    // Clean top surface stroke (break over gaps)
    ctx.beginPath();
    let penDown = false;
    for (let sx = 0; sx <= w; sx += 8) {
      const wx = camX + sx;
      const g = gapInfo(wx);
      if (g.inGap) {
        penDown = false;
      } else {
        const gy = terrainHeight(wx);
        if (!penDown) {
          ctx.moveTo(sx, gy);
          penDown = true;
        } else {
          ctx.lineTo(sx, gy);
        }
      }
    }
    ctx.strokeStyle = "rgba(238, 240, 245, 0.28)";
    ctx.lineWidth = 2;
    ctx.stroke();

    // Canyon bottom hazard markers
    for (let i = 0; i < GAPS.length; i++) {
      const gx0 = GAPS[i][0] * PX_PER_M - camX;
      const gx1 = GAPS[i][1] * PX_PER_M - camX;
      if (gx1 > -40 && gx0 < w + 40) {
        ctx.fillStyle = "rgba(229, 72, 77, 0.16)";
        ctx.fillRect(gx0, 276, gx1 - gx0, h - 276);
        ctx.fillStyle = "#e5484d";
        ctx.font = "500 11px IBM Plex Mono, monospace";
        ctx.fillText("КАНЬОН " + (GAPS[i][1] - GAPS[i][0]) + " м", gx0 + 12, h - 14);
      }
    }

    // Distance milestones every 200 m
    ctx.fillStyle = "#7a8296";
    ctx.font = "11px IBM Plex Mono, monospace";
    for (let m = 200; m <= FINISH_M; m += 200) {
      const mx = m * PX_PER_M - camX;
      if (mx > 20 && mx < w - 20) {
        const my = terrainHeight(m * PX_PER_M);
        ctx.fillRect(mx, my - 22, 1, 22);
        ctx.fillText(m + " м", mx - 12, my - 28);
      }
    }

    // Finish gate at 1200 m
    const fx = FINISH_X - camX;
    if (fx > -30 && fx < w + 30) {
      const fy = terrainHeight(FINISH_X);
      ctx.fillStyle = "#4cc38a";
      ctx.fillRect(fx - 2, fy - 86, 4, 86);
      ctx.fillStyle = "rgba(76, 195, 138, 0.2)";
      ctx.fillRect(fx, fy - 86, 48, 26);
      ctx.fillStyle = "#4cc38a";
      ctx.font = "500 11px IBM Plex Sans, sans-serif";
      ctx.fillText("ФИНИШ", fx + 6, fy - 69);
    }

    // Fuel barrels
    for (let i = 0; i < state.barrels.length; i++) {
      const b = state.barrels[i];
      if (b.collected) continue;
      const bx = b.x - camX;
      if (bx < -20 || bx > w + 20) continue;
      const by = terrainHeight(b.x) - 22;
      ctx.fillStyle = "#e5484d";
      ctx.fillRect(bx - 8, by, 16, 22);
      ctx.fillStyle = "#eef0f5";
      ctx.fillRect(bx - 8, by + 7, 16, 4);
      ctx.fillStyle = "#a3a9b8";
      ctx.font = "500 10px IBM Plex Mono, monospace";
      ctx.fillText("+" + params.barrel, bx - 10, by - 6);
    }

    // Particles
    for (let i = 0; i < state.particles.length; i++) {
      const p = state.particles[i];
      ctx.globalAlpha = Math.max(0, p.life * 2);
      ctx.fillStyle = p.color;
      ctx.beginPath();
      ctx.arc(p.x - camX, p.y, 3, 0, Math.PI * 2);
      ctx.fill();
    }
    ctx.globalAlpha = 1;

    // Bike & rider
    const screenX = state.x - camX;
    ctx.save();
    ctx.translate(screenX, state.y);
    ctx.rotate(state.angle);

    // Wheels
    const wheelOffsets = [-16, 16];
    for (let wi = 0; wi < 2; wi++) {
      const wx = wheelOffsets[wi];
      ctx.fillStyle = "#0b0d14";
      ctx.strokeStyle = "#eef0f5";
      ctx.lineWidth = 2.5;
      ctx.beginPath();
      ctx.arc(wx, 10, 9, 0, Math.PI * 2);
      ctx.fill();
      ctx.stroke();
    }

    // Frame
    ctx.strokeStyle = "#38bdf8";
    ctx.lineWidth = 3;
    ctx.beginPath();
    ctx.moveTo(-16, 10);
    ctx.lineTo(-4, -2);
    ctx.lineTo(10, -4);
    ctx.lineTo(16, 10);
    ctx.stroke();

    // Tank (changes height hint slightly)
    ctx.fillStyle = state.fuel > 20 ? "#eef0f5" : "#e5484d";
    ctx.fillRect(-3, -6, 12, 6);

    // Rider silhouette
    ctx.strokeStyle = "#eef0f5";
    ctx.lineWidth = 3;
    ctx.beginPath();
    ctx.moveTo(-4, -4);
    ctx.lineTo(-7, -19);
    ctx.lineTo(5, -13);
    ctx.stroke();
    ctx.fillStyle = "#38bdf8";
    ctx.beginPath();
    ctx.arc(-5, -24, 5, 0, Math.PI * 2);
    ctx.fill();
    ctx.restore();

    // Compact canvas HUD (top strip)
    ctx.fillStyle = "rgba(7, 8, 13, 0.78)";
    ctx.fillRect(14, 14, 240, 62);
    ctx.strokeStyle = "rgba(238, 240, 245, 0.12)";
    ctx.lineWidth = 1;
    ctx.strokeRect(14, 14, 240, 62);

    ctx.fillStyle = "#a3a9b8";
    ctx.font = "11px IBM Plex Sans, sans-serif";
    ctx.fillText("Топливо в баке", 24, 32);
    ctx.fillText("Дистанция", 24, 62);

    // Fuel bar
    ctx.fillStyle = "#1a1e28";
    ctx.fillRect(122, 23, 120, 10);
    ctx.fillStyle = state.fuel > 25 ? "#4cc38a" : "#e5484d";
    ctx.fillRect(122, 23, Math.max(0, (state.fuel / 100) * 120), 10);

    ctx.fillStyle = "#eef0f5";
    ctx.font = "500 12px IBM Plex Mono, monospace";
    ctx.fillText(Math.round(state.x / PX_PER_M) + " / " + FINISH_M + " м", 122, 62);

    // Angle gauge top-right
    const deg = Math.round((state.angle * 180) / Math.PI);
    const angleBad = Math.abs(deg) > params.maxTilt;
    ctx.fillStyle = "rgba(7, 8, 13, 0.78)";
    ctx.fillRect(w - 178, 14, 164, 42);
    ctx.strokeStyle = angleBad ? "rgba(229, 72, 77, 0.65)" : "rgba(238, 240, 245, 0.12)";
    ctx.strokeRect(w - 178, 14, 164, 42);
    ctx.fillStyle = angleBad ? "#e5484d" : "#a3a9b8";
    ctx.font = "11px IBM Plex Sans, sans-serif";
    ctx.fillText("Наклон байка", w - 166, 32);
    ctx.fillStyle = angleBad ? "#e5484d" : "#eef0f5";
    ctx.font = "500 13px IBM Plex Mono, monospace";
    ctx.fillText((deg > 0 ? "+" : "") + deg + "° (лимит " + params.maxTilt + "°)", w - 166, 48);

    // Status overlay when stopped
    if (state.status !== "running") {
      ctx.fillStyle = "rgba(7, 8, 13, 0.84)";
      ctx.fillRect(w / 2 - 210, h / 2 - 58, 420, 116);
      ctx.strokeStyle = state.status === "won" ? "#4cc38a" : "#e5484d";
      ctx.lineWidth = 1.5;
      ctx.strokeRect(w / 2 - 210, h / 2 - 58, 420, 116);

      ctx.fillStyle = state.status === "won" ? "#4cc38a" : "#e5484d";
      ctx.font = "500 17px IBM Plex Sans, sans-serif";
      ctx.textAlign = "center";
      ctx.fillText(
        state.status === "won" ? "Финиш достигнут" : "Заезд остановлен",
        w / 2,
        h / 2 - 22
      );
      ctx.fillStyle = "#eef0f5";
      ctx.font = "13px IBM Plex Sans, sans-serif";
      ctx.fillText(
        state.status === "won"
          ? "Время " + state.time.toFixed(1) + " с, остаток в баке " + Math.round(state.fuel) + "%"
          : state.failReason,
        w / 2,
        h / 2 + 8
      );
      ctx.fillStyle = "#7a8296";
      ctx.font = "12px IBM Plex Sans, sans-serif";
      ctx.fillText("Нажмите R или кнопку «Заново» для нового заезда", w / 2, h / 2 + 34);
      ctx.textAlign = "left";
    }
  }

  function diagnoseMoto(state, params) {
    // Compare rough theoretical barrel income against actual route drive time
    const avgTimeEst = 1200 / (params.power * 0.145);
    const totalBurnEst = avgTimeEst * params.burn;
    const totalSupplyEst = 100 + 6 * params.barrel;

    if (params.maxTilt < 15) {
      return {
        tone: "bad",
        title: "Слишком жесткое окно посадки",
        text: "При допуске " + params.maxTilt + "° игрок разбивается почти после каждого прыжка. Поднимите порог хотя бы до 26°.",
      };
    }
    if (totalSupplyEst < totalBurnEst * 0.96) {
      return {
        tone: "bad",
        title: "Дефицит в экономике топлива",
        text: "Бака и шести бочек хватает впритык или не хватает до финиша (~" + Math.round(totalBurnEst) + " ед расхода на " + Math.round(totalSupplyEst) + " ед запаса).",
      };
    }
    if (params.power < 260) {
      return {
        tone: "warn",
        title: "Не хватает тяги перед каньонами",
        text: "На низкой мощности " + params.power + " мотоцикл не набирает скорость для перелета широкого разрыва.",
      };
    }
    if (params.burn < 2.2 && params.maxTilt >= 48) {
      return {
        tone: "warn",
        title: "Отсутствует цена ошибки",
        text: "Горючее почти не тратится, а перевернуться на посадке невозможно. Игрок быстро теряет азарт.",
      };
    }
    return {
      tone: "good",
      title: "Экономика и риск в рабочем коридоре",
      text: "Запас топлива держит напряжение до самого финиша, а приземление наказывает только за явную ошибку.",
    };
  }

  function verifyMoto(params) {
    const N = 200;
    let wins = 0;
    let dryOut = 0;
    let crashes = 0;
    let fuelLeftSum = 0;

    for (let i = 0; i < N; i++) {
      const sim = createMotoState(params, true, makeRng(1000 + i * 17));
      // Slight speed variance simulating real human throttle rhythm
      const pCopy = Object.assign({}, params, {
        power: params.power * (0.9 + (i % 7) * 0.03),
      });
      for (let step = 0; step < 3600; step++) {
        stepMotoPhysics(sim, pCopy, {}, 1 / 60);
        if (sim.status !== "running") break;
      }
      if (sim.status === "won") {
        wins++;
        fuelLeftSum += sim.fuel;
      } else if (sim.status === "out_of_fuel") {
        dryOut++;
      } else {
        crashes++;
      }
    }

    const winRate = (wins / N) * 100;
    const avgFuel = wins > 0 ? fuelLeftSum / wins : 0;
    const ok = winRate >= 45 && winRate <= 88 && avgFuel >= 6 && avgFuel <= 42;
    let msg = "Побед бота: " + winRate.toFixed(0) + "% (падений " + crashes + ", сухой бак " + dryOut + "). ";
    if (wins > 0) msg += "Средний остаток топлива: " + avgFuel.toFixed(0) + "%. ";
    if (!ok) {
      if (winRate < 45) msg += "Слишком жестко: поднимите запас канистр, допуск угла или мощность.";
      else if (winRate > 88 || avgFuel > 42) msg += "Слишком легко: усильте расход топлива или уменьшите емкость бочек.";
      else msg += "Остаток на грани нуля — добавьте немного запаса в бочки.";
    } else {
      msg += "Баланс попал в канал потока: маршрут проходим, а цена ошибки ощущается.";
    }
    return { pass: ok, text: msg };
  }

  window.BalanceLabSims.moto = {
    id: "moto",
    title: "Мототриал: топливо и окно ошибки",
    subtitle: "Удерживай равновесие байка и доберись до 1200 м до того, как опустеет бак",
    controlsHint: [
      { keys: ["W"], label: "Газ" },
      { keys: ["S"], label: "Тормоз" },
      { keys: ["A", "D"], label: "Наклон в прыжке" },
    ],
    touchButtons: [
      { id: "left", label: "Нос вверх (A)" },
      { id: "right", label: "Нос вниз (D)" },
      { id: "up", label: "Газ (W)" },
      { id: "down", label: "Тормоз (S)" },
    ],
    presets: PRESETS,
    controls: CONTROLS,
    mission: "Подберите параметры так, чтобы из 200 пробных заездов до финиша доезжали 45–88%, а в баке оставалось 6–42% топлива",
    createState: function (params, isBot) {
      return createMotoState(params, isBot, makeRng(Date.now() & 0xffff));
    },
    step: stepMotoPhysics,
    render: renderMoto,
    diagnose: diagnoseMoto,
    verify: verifyMoto,
    getMetrics: function (state, params) {
      const m = Math.round(state.x / PX_PER_M);
      return [
        {
          label: "Пройдено трассы",
          val: m + " м",
          ref: "цель " + FINISH_M + " м",
          tone: state.status === "won" ? "is-good" : (state.status === "crashed" ? "is-bad" : ""),
        },
        {
          label: "Остаток топлива",
          val: Math.round(state.fuel) + "%",
          ref: "норма на финише 8–40%",
          tone: state.fuel <= 12 ? "is-bad" : (state.fuel > 75 && m > 700 ? "is-warn" : "is-good"),
        },
        {
          label: "Последняя посадка",
          val: state.lastLandDeg.toFixed(0) + "°",
          ref: "допуск ±" + params.maxTilt + "°",
          tone: state.lastLandDeg > params.maxTilt ? "is-bad" : "",
        },
      ];
    },
    getChart: function (state) {
      const pts = state.telemetry.length > 0 ? state.telemetry : [{ m: 0, fuel: 100, tension: 25 }];
      return {
        title: "Профиль заезда: запас топлива и напряжение по дистанции",
        sub: "Кривая напряжения в реальном времени по каналу потока",
        yMax: 100,
        yUnit: "%",
        xMax: FINISH_M,
        xLabels: ["0 м", "300 м", "600 м", "900 м", "1200 м"],
        series: [
          {
            label: "Топливо (%)",
            color: "#4cc38a",
            data: pts.map((p) => ({ x: p.m, y: p.fuel })),
          },
          {
            label: "Напряжение (%)",
            color: "#38bdf8",
            data: pts.map((p) => ({ x: p.m, y: p.tension })),
          },
        ],
      };
    },
  };
})();
