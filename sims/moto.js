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
    let h = 248
      - Math.sin(m * 0.017) * 32
      - Math.cos(m * 0.0082) * 24
      - Math.sin(m * 0.043) * 12;

    for (let i = 0; i < GAPS.length; i++) {
      const g0 = GAPS[i][0];
      const g1 = GAPS[i][1];
      if (m >= g0 - 38 && m <= g0) {
        const t = (m - (g0 - 38)) / 38;
        h -= Math.pow(t, 1.5) * 34;
      }
      if (m > g0 && m < g1) {
        return 520;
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
      label: "Норма",
      params: { burn: 6.8, barrel: 12, power: 375, maxTilt: 34, tankWeight: 20 },
    },
    {
      id: "dry_tank",
      label: "Пустой бак",
      params: { burn: 10.5, barrel: 8, power: 345, maxTilt: 32, tankWeight: 10 },
    },
    {
      id: "uncontrollable",
      label: "Дикий мотор",
      params: { burn: 4.5, barrel: 24, power: 620, maxTilt: 10, tankWeight: 0 },
    },
    {
      id: "boring",
      label: "Слишком легко",
      params: { burn: 1.5, barrel: 40, power: 430, maxTilt: 55, tankWeight: 0 },
    },
  ];

  const CONTROLS = [
    {
      key: "burn",
      type: "range",
      label: "Расход бензина",
      min: 1.5,
      max: 12.5,
      step: 0.2,
      unit: " л/с",
      help: "Сколько сгорает за секунду газа",
    },
    {
      key: "barrel",
      type: "range",
      label: "Бензин в канистре",
      min: 6,
      max: 40,
      step: 2,
      unit: " л",
      help: "Сколько дает одна красная бочка на пути",
    },
    {
      key: "power",
      type: "range",
      label: "Мощность мотора",
      min: 200,
      max: 650,
      step: 15,
      unit: "",
      help: "Выше — дальше прыжок, сложнее удержать нос",
    },
    {
      key: "maxTilt",
      type: "range",
      label: "Запас угла при посадке",
      min: 8,
      max: 55,
      step: 1,
      unit: "°",
      help: "Если завалиться сильнее, мотоцикл перевернется",
    },
    {
      key: "tankWeight",
      type: "range",
      label: "Тяжесть полного бака",
      min: 0,
      max: 80,
      step: 5,
      unit: "%",
      help: "Полный бак тормозит разгон в горку",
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
      wheelSpin: 0,
      grounded: true,
      wasGrounded: true,
      fuel: 100,
      time: 0,
      status: "running",
      failReason: "",
      barrels: BARRELS_M.map((m) => ({ x: m * PX_PER_M, collected: false })),
      particles: [],
      telemetry: [],
      lastLogM: -20,
      lastLandDeg: 0,
      isBot: !!isBot,
      rng: rng || makeRng(42),
    };
  }

  function stepMotoPhysics(state, params, input, dt) {
    if (state.status !== "running") return;

    state.time += dt;
    state.wasGrounded = state.grounded;

    let throttle = 0;
    let tiltDir = 0;

    if (state.isBot) {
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

    const massMult = 1 + (state.fuel / 100) * (params.tankWeight / 100) * 0.65;
    if (state.fuel <= 0 && throttle > 0) throttle = 0;
    if (throttle > 0) state.fuel = Math.max(0, state.fuel - params.burn * throttle * dt);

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
      if (tiltDir !== 0 && !state.isBot) {
        state.angle += tiltDir * 1.1 * dt;
      }
    } else {
      state.vy += 470 * dt;
      const spinControl = state.isBot ? 3.2 : 3.7;
      state.angVel += tiltDir * spinControl * 2.4 * dt;
      state.angVel *= Math.pow(0.86, dt * 60);
      state.angle += state.angVel * dt;
    }

    const prevX = state.x;
    const prevY = state.y;
    state.x += state.vx * dt;
    state.wheelSpin += (state.vx * dt) / 10;
    if (state.x < 40) {
      state.x = 40;
      state.vx = 0;
    }

    const gInfo = gapInfo(state.x);
    const groundY = terrainHeight(state.x) - 18;

    if (state.grounded) {
      if (gInfo.inGap) {
        state.grounded = false;
        const slope = terrainSlope(prevX - 8);
        state.vy = state.vx * Math.sin(slope) - 36;
        state.angVel = -Math.max(0, (params.power - 355) / 145) * 1.9;
      } else {
        const nextGround = terrainHeight(state.x) - 18;
        const dy = nextGround - prevY;
        const targetSlope = terrainSlope(state.x);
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
        let diff = state.angle - slope;
        while (diff > Math.PI) diff -= Math.PI * 2;
        while (diff < -Math.PI) diff += Math.PI * 2;
        const diffDeg = Math.abs((diff * 180) / Math.PI);
        state.lastLandDeg = diffDeg;

        if (diffDeg > params.maxTilt) {
          state.status = "crashed";
          state.failReason = "Перевернулся при посадке (" + diffDeg.toFixed(0) + "° вместо макс. " + params.maxTilt + "°)";
          return;
        }
        state.angle = slope;
        state.angVel = 0;
        state.vx *= 0.94;
        state.vy = 0;
      }
    }

    if (state.y > 362) {
      state.status = "crashed";
      state.failReason = "Упал в обрыв — не хватило скорости перед прыжком";
      return;
    }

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
              color: "#16a34a",
            });
          }
        }
      }
    }

    if (state.fuel <= 0 && Math.abs(state.vx) < 12 && state.grounded) {
      state.status = "out_of_fuel";
      state.failReason = "Бензин кончился на " + Math.round(state.x / PX_PER_M) + " м из " + FINISH_M + " м";
      return;
    }

    if (throttle > 0 && state.particles.length < 40 && Math.random() < 0.35) {
      state.particles.push({
        x: state.x - Math.cos(state.angle) * 20,
        y: state.y - Math.sin(state.angle) * 20 + 6,
        vx: -state.vx * 0.2 - 24,
        vy: -14 + (Math.random() - 0.5) * 18,
        life: 0.36,
        color: "#d6c4ae",
      });
    }
    for (let i = state.particles.length - 1; i >= 0; i--) {
      const p = state.particles[i];
      p.x += p.vx * dt;
      p.y += p.vy * dt;
      p.life -= dt;
      if (p.life <= 0) state.particles.splice(i, 1);
    }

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

  function drawCloud(ctx, cx, cy, scale) {
    ctx.fillStyle = "rgba(255, 255, 255, 0.85)";
    ctx.beginPath();
    ctx.arc(cx, cy, 18 * scale, 0, Math.PI * 2);
    ctx.arc(cx + 18 * scale, cy - 5 * scale, 22 * scale, 0, Math.PI * 2);
    ctx.arc(cx + 38 * scale, cy, 16 * scale, 0, Math.PI * 2);
    ctx.fill();
  }

  function renderMoto(ctx, w, h, state, params) {
    ctx.clearRect(0, 0, w, h);

    // Bright daylight sky
    ctx.fillStyle = "#dff1fc";
    ctx.fillRect(0, 0, w, h);
    ctx.fillStyle = "#eef7fd";
    ctx.fillRect(0, 120, w, h - 120);

    // Warm sun
    ctx.fillStyle = "#fde047";
    ctx.beginPath();
    ctx.arc(w - 110, 68, 28, 0, Math.PI * 2);
    ctx.fill();

    const camX = Math.max(0, state.x - w * 0.3);

    // Fluffy clouds moving gently with parallax
    for (let c = 0; c < 6; c++) {
      const cx = ((c * 240 - camX * 0.14) % (w + 160) + (w + 160)) % (w + 160) - 80;
      const cy = 54 + (c % 3) * 28;
      drawCloud(ctx, cx, cy, 0.8 + (c % 2) * 0.25);
    }

    // Distant warm sand ridges
    ctx.fillStyle = "#e6d7c3";
    ctx.beginPath();
    ctx.moveTo(0, h);
    for (let sx = 0; sx <= w; sx += 32) {
      const ridgeY = 178 - Math.sin((sx + camX * 0.18) * 0.0055) * 32 - Math.cos((sx + camX * 0.18) * 0.011) * 14;
      ctx.lineTo(sx, ridgeY);
    }
    ctx.lineTo(w, h);
    ctx.closePath();
    ctx.fill();

    // Main canyon hills (warm clay + darker bottom band)
    ctx.fillStyle = "#d98952";
    ctx.beginPath();
    ctx.moveTo(0, h);
    for (let sx = 0; sx <= w; sx += 8) {
      ctx.lineTo(sx, terrainHeight(camX + sx));
    }
    ctx.lineTo(w, h);
    ctx.closePath();
    ctx.fill();

    // Inner darker earth layer
    ctx.fillStyle = "#be6a36";
    ctx.beginPath();
    ctx.moveTo(0, h);
    for (let sx = 0; sx <= w; sx += 12) {
      ctx.lineTo(sx, terrainHeight(camX + sx) + 28);
    }
    ctx.lineTo(w, h);
    ctx.closePath();
    ctx.fill();

    // Fresh green grass ribbon along drivable ground
    ctx.beginPath();
    let penDown = false;
    for (let sx = 0; sx <= w; sx += 8) {
      const wx = camX + sx;
      const g = gapInfo(wx);
      if (g.inGap) {
        penDown = false;
      } else {
        const gy = terrainHeight(wx);
        if (!penDown) { ctx.moveTo(sx, gy); penDown = true; }
        else ctx.lineTo(sx, gy);
      }
    }
    ctx.strokeStyle = "#4d9a52";
    ctx.lineWidth = 7;
    ctx.lineCap = "round";
    ctx.stroke();

    // Canyon abyss warning bands
    for (let i = 0; i < GAPS.length; i++) {
      const gx0 = GAPS[i][0] * PX_PER_M - camX;
      const gx1 = GAPS[i][1] * PX_PER_M - camX;
      if (gx1 > -40 && gx0 < w + 40) {
        ctx.fillStyle = "rgba(220, 38, 38, 0.12)";
        ctx.fillRect(gx0, 260, gx1 - gx0, h - 260);
        ctx.fillStyle = "#b91c1c";
        ctx.font = "500 11px IBM Plex Mono, monospace";
        ctx.fillText("ОБРЫВ " + (GAPS[i][1] - GAPS[i][0]) + " м", gx0 + 12, h - 14);
      }
    }

    // Wooden milestone signs every 200 m
    ctx.font = "500 11px IBM Plex Mono, monospace";
    for (let m = 200; m <= FINISH_M; m += 200) {
      const mx = m * PX_PER_M - camX;
      if (mx > 20 && mx < w - 20) {
        const my = terrainHeight(m * PX_PER_M);
        ctx.fillStyle = "#7c5338";
        ctx.fillRect(mx - 1, my - 26, 3, 26);
        ctx.fillStyle = "#ffffff";
        ctx.fillRect(mx - 20, my - 42, 42, 18);
        ctx.strokeStyle = "#c8b9a6";
        ctx.lineWidth = 1;
        ctx.strokeRect(mx - 20, my - 42, 42, 18);
        ctx.fillStyle = "#585046";
        ctx.fillText(m + "м", mx - 15, my - 29);
      }
    }

    // Checkered finish arch
    const fx = FINISH_X - camX;
    if (fx > -30 && fx < w + 30) {
      const fy = terrainHeight(FINISH_X);
      ctx.fillStyle = "#475569";
      ctx.fillRect(fx - 2, fy - 86, 4, 86);
      for (let r = 0; r < 3; r++) {
        for (let c = 0; c < 5; c++) {
          ctx.fillStyle = (r + c) % 2 === 0 ? "#1f1b16" : "#ffffff";
          ctx.fillRect(fx + 2 + c * 9, fy - 86 + r * 9, 9, 9);
        }
      }
    }

    // Bright red fuel canisters with white stripe and handle
    for (let i = 0; i < state.barrels.length; i++) {
      const b = state.barrels[i];
      if (b.collected) continue;
      const bx = b.x - camX;
      if (bx < -20 || bx > w + 20) continue;
      const by = terrainHeight(b.x) - 24;
      ctx.fillStyle = "#b91c1c";
      ctx.fillRect(bx - 5, by - 4, 10, 4);
      ctx.fillStyle = "#ef4444";
      ctx.fillRect(bx - 9, by, 18, 22);
      ctx.fillStyle = "#ffffff";
      ctx.fillRect(bx - 9, by + 7, 18, 5);
      ctx.fillStyle = "#991b1b";
      ctx.font = "500 10px IBM Plex Mono, monospace";
      ctx.fillText("+" + params.barrel + "л", bx - 12, by - 8);
    }

    // Dust & pickup particles
    for (let i = 0; i < state.particles.length; i++) {
      const p = state.particles[i];
      ctx.globalAlpha = Math.max(0, p.life * 2);
      ctx.fillStyle = p.color;
      ctx.beginPath();
      ctx.arc(p.x - camX, p.y, 4, 0, Math.PI * 2);
      ctx.fill();
    }
    ctx.globalAlpha = 1;

    // Colorful dirtbike & rider
    const screenX = state.x - camX;
    ctx.save();
    ctx.translate(screenX, state.y);
    ctx.rotate(state.angle);

    // Wheels with rotating spokes
    const wheelOffsets = [-17, 17];
    for (let wi = 0; wi < 2; wi++) {
      const wx = wheelOffsets[wi];
      ctx.fillStyle = "#292524";
      ctx.beginPath();
      ctx.arc(wx, 10, 10, 0, Math.PI * 2);
      ctx.fill();
      ctx.fillStyle = "#e7e5e4";
      ctx.beginPath();
      ctx.arc(wx, 10, 5, 0, Math.PI * 2);
      ctx.fill();
      ctx.strokeStyle = "#78716c";
      ctx.lineWidth = 1.4;
      for (let sp = 0; sp < 3; sp++) {
        const a = state.wheelSpin + (sp * Math.PI) / 3;
        ctx.beginPath();
        ctx.moveTo(wx - Math.cos(a) * 5, 10 - Math.sin(a) * 5);
        ctx.lineTo(wx + Math.cos(a) * 5, 10 + Math.sin(a) * 5);
        ctx.stroke();
      }
    }

    // Exhaust & frame
    ctx.strokeStyle = "#475569";
    ctx.lineWidth = 3;
    ctx.beginPath();
    ctx.moveTo(-22, 4);
    ctx.lineTo(-10, 4);
    ctx.stroke();

    ctx.strokeStyle = "#dc2626";
    ctx.lineWidth = 3.5;
    ctx.beginPath();
    ctx.moveTo(-17, 10);
    ctx.lineTo(-4, -2);
    ctx.lineTo(10, -5);
    ctx.lineTo(17, 10);
    ctx.stroke();

    // Tank & fender
    ctx.fillStyle = state.fuel > 20 ? "#ef4444" : "#f59e0b";
    ctx.fillRect(-5, -7, 14, 7);
    ctx.fillStyle = "#1f1b16";
    ctx.fillRect(-13, -5, 9, 4);

    // Rider with blue jacket and bright yellow helmet
    ctx.strokeStyle = "#1d4ed8";
    ctx.lineWidth = 4;
    ctx.lineCap = "round";
    ctx.beginPath();
    ctx.moveTo(-6, -4);
    ctx.lineTo(-8, -19);
    ctx.lineTo(5, -13);
    ctx.stroke();

    ctx.fillStyle = "#facc15";
    ctx.beginPath();
    ctx.arc(-6, -25, 6.5, 0, Math.PI * 2);
    ctx.fill();
    ctx.fillStyle = "#1f1b16";
    ctx.fillRect(-3, -27, 5, 3);
    ctx.restore();

    // Clean light frosted HUD cards
    ctx.fillStyle = "rgba(255, 255, 255, 0.92)";
    ctx.fillRect(14, 14, 246, 60);
    ctx.strokeStyle = "rgba(31, 27, 22, 0.14)";
    ctx.lineWidth = 1;
    ctx.strokeRect(14, 14, 246, 60);

    ctx.fillStyle = "#585046";
    ctx.font = "500 11px IBM Plex Sans, sans-serif";
    ctx.fillText("Бензин", 24, 32);
    ctx.fillText("Путь", 24, 58);

    ctx.fillStyle = "#e6dfd2";
    ctx.fillRect(92, 22, 152, 11);
    ctx.fillStyle = state.fuel > 25 ? "#16a34a" : "#dc2626";
    ctx.fillRect(92, 22, Math.max(0, (state.fuel / 100) * 152), 11);

    ctx.fillStyle = "#1f1b16";
    ctx.font = "500 12px IBM Plex Mono, monospace";
    ctx.fillText(Math.round(state.x / PX_PER_M) + " / " + FINISH_M + " м", 92, 58);

    const deg = Math.round((state.angle * 180) / Math.PI);
    const angleBad = Math.abs(deg) > params.maxTilt;
    ctx.fillStyle = "rgba(255, 255, 255, 0.92)";
    ctx.fillRect(w - 186, 14, 172, 44);
    ctx.strokeStyle = angleBad ? "#dc2626" : "rgba(31, 27, 22, 0.14)";
    ctx.strokeRect(w - 186, 14, 172, 44);
    ctx.fillStyle = angleBad ? "#dc2626" : "#585046";
    ctx.font = "500 11px IBM Plex Sans, sans-serif";
    ctx.fillText("Наклон байка", w - 174, 31);
    ctx.fillStyle = angleBad ? "#dc2626" : "#1f1b16";
    ctx.font = "500 12px IBM Plex Mono, monospace";
    ctx.fillText((deg > 0 ? "+" : "") + deg + "° (до " + params.maxTilt + "°)", w - 174, 48);

    if (state.status !== "running") {
      ctx.fillStyle = "rgba(255, 255, 255, 0.96)";
      ctx.fillRect(w / 2 - 210, h / 2 - 54, 420, 108);
      ctx.strokeStyle = state.status === "won" ? "#15803d" : "#dc2626";
      ctx.lineWidth = 2;
      ctx.strokeRect(w / 2 - 210, h / 2 - 54, 420, 108);

      ctx.fillStyle = state.status === "won" ? "#15803d" : "#dc2626";
      ctx.font = "500 17px IBM Plex Sans, sans-serif";
      ctx.textAlign = "center";
      ctx.fillText(state.status === "won" ? "Финиш" : "Заезд окончен", w / 2, h / 2 - 20);
      ctx.fillStyle = "#1f1b16";
      ctx.font = "13px IBM Plex Sans, sans-serif";
      ctx.fillText(
        state.status === "won"
          ? "Доехали за " + state.time.toFixed(1) + " с, в баке осталось " + Math.round(state.fuel) + "%"
          : state.failReason,
        w / 2,
        h / 2 + 8
      );
      ctx.fillStyle = "#766d61";
      ctx.font = "12px IBM Plex Sans, sans-serif";
      ctx.fillText("Нажмите R, чтобы поехать еще раз", w / 2, h / 2 + 34);
      ctx.textAlign = "left";
    }
  }

  function diagnoseMoto(state, params) {
    const avgTimeEst = 1200 / (params.power * 0.145);
    const totalBurnEst = avgTimeEst * params.burn;
    const totalSupplyEst = 100 + 6 * params.barrel;

    if (params.maxTilt < 15) {
      return {
        tone: "bad",
        title: "Байк разбивается от малейшей кочки",
        text: "Запас угла всего " + params.maxTilt + "° — после каждого трамплина почти гарантированный переворот.",
      };
    }
    if (totalSupplyEst < totalBurnEst * 0.96) {
      return {
        tone: "bad",
        title: "Бензина не хватит до финиша",
        text: "Даже если собрать все 6 канистр, бак опустеет по дороге. Уменьшите расход или добавьте топлива в бочки.",
      };
    }
    if (params.power < 260) {
      return {
        tone: "warn",
        title: "Слабый мотор — не перелетите обрыв",
        text: "На мощности " + params.power + " мотоцикл не успевает разогнаться перед широким каньоном.",
      };
    }
    if (params.burn < 2.2 && params.maxTilt >= 48) {
      return {
        tone: "warn",
        title: "Слишком просто — нечем рисковать",
        text: "Топливо почти не кончается, а перевернуться невозможно. Становится скучно уже на середине.",
      };
    }
    return {
      tone: "good",
      title: "Хороший баланс дороги",
      text: "Бензин держит в тонусе до самого финиша, а прыжки наказывают только за грубую ошибку.",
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
    let msg = "Доехали до финиша: " + winRate.toFixed(0) + "% (падений " + crashes + ", кончился бензин " + dryOut + "). ";
    if (wins > 0) msg += "Оставалось в баке: " + avgFuel.toFixed(0) + "%. ";
    if (!ok) {
      if (winRate < 45) msg += "Слишком жестко: добавьте бензина в бочки, поднимите допуск угла или мощность.";
      else if (winRate > 88 || avgFuel > 42) msg += "Слишком легко: увеличьте расход или уменьшите канистры.";
      else msg += "Доезжают на последних каплях — чуть поднимите запас бочек.";
    } else {
      msg += "Отлично: доехать реально, но расслабиться трасса не дает.";
    }
    return { pass: ok, text: msg };
  }

  window.BalanceLabSims.moto = {
    id: "moto",
    title: "Мототриал по каньону",
    subtitle: "Доберитесь до финиша на 1200 м, ловя канистры и выравнивая байк в воздухе",
    controlsHint: [
      { keys: ["W"], label: "Газ" },
      { keys: ["S"], label: "Тормоз" },
      { keys: ["A", "D"], label: "Наклон" },
    ],
    touchButtons: [
      { id: "left", label: "Нос вверх (A)" },
      { id: "right", label: "Нос вниз (D)" },
      { id: "up", label: "Газ (W)" },
      { id: "down", label: "Тормоз (S)" },
    ],
    presets: PRESETS,
    controls: CONTROLS,
    mission: "Настройте трассу так, чтобы в 200 прогонах до финиша доезжали 45–88%, а в баке оставалось 6–42% бензина",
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
          label: "Проехали",
          val: m + " м",
          ref: "финиш на " + FINISH_M + " м",
          tone: state.status === "won" ? "is-good" : (state.status === "crashed" ? "is-bad" : ""),
        },
        {
          label: "Бензин в баке",
          val: Math.round(state.fuel) + "%",
          ref: "хорошо на финише: 8–40%",
          tone: state.fuel <= 12 ? "is-bad" : (state.fuel > 75 && m > 700 ? "is-warn" : "is-good"),
        },
        {
          label: "Угол посадки",
          val: state.lastLandDeg.toFixed(0) + "°",
          ref: "можно до ±" + params.maxTilt + "°",
          tone: state.lastLandDeg > params.maxTilt ? "is-bad" : "",
        },
      ];
    },
    getChart: function (state) {
      const pts = state.telemetry.length > 0 ? state.telemetry : [{ m: 0, fuel: 100, tension: 25 }];
      return {
        title: "Бензин и накал по пути",
        sub: "Зеленая линия — остаток бака, синяя — насколько горячо на трассе",
        yMax: 100,
        yUnit: "%",
        xMax: FINISH_M,
        xLabels: ["0 м", "300 м", "600 м", "900 м", "1200 м"],
        series: [
          { label: "Бензин (%)", color: "#15803d", data: pts.map((p) => ({ x: p.m, y: p.fuel })) },
          { label: "Напряжение (%)", color: "#2563eb", data: pts.map((p) => ({ x: p.m, y: p.tension })) },
        ],
      };
    },
  };
})();
