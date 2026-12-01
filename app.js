(function () {
  "use strict";

  const SIMS = window.BalanceLabSims || {};
  const CANVAS_W = 880;
  const CANVAS_H = 380;
  const CHART_W = 880;
  const CHART_H = 176;

  let activeSimId = "moto";
  let runMode = "manual"; // manual | bot1 | bot4
  let activePresetId = "norm";
  let params = {};
  let simState = null;

  const inputState = {
    up: false,
    down: false,
    left: false,
    right: false,
    space: false,
    attackSafe: false,
    attackRisky: false,
    buy1: false,
    buy2: false,
    buy3: false,
    skipShop: false,
    mouseX: CANVAS_W / 2,
    mouseY: CANVAS_H / 2,
    mouseDown: false,
    hasMouse: false,
    clickedCanvas: false,
  };

  // DOM refs
  const canvas = document.getElementById("sim-canvas");
  const ctx = canvas.getContext("2d");
  const chartCanvas = document.getElementById("chart-canvas");
  const chartCtx = chartCanvas.getContext("2d");

  const dpr = Math.min(2, window.devicePixelRatio || 1);
  canvas.width = CANVAS_W * dpr;
  canvas.height = CANVAS_H * dpr;
  ctx.setTransform(dpr, 0, 0, dpr, 0, 0);

  chartCanvas.width = CHART_W * dpr;
  chartCanvas.height = CHART_H * dpr;
  chartCtx.setTransform(dpr, 0, 0, dpr, 0, 0);

  const elTitle = document.getElementById("sim-title");
  const elSubtitle = document.getElementById("sim-subtitle");
  const elControlsStrip = document.getElementById("controls-strip");
  const elTouchControls = document.getElementById("touch-controls");
  const elPresetsGrid = document.getElementById("presets-grid");
  const elSlidersList = document.getElementById("sliders-list");
  const elDiagBox = document.getElementById("diagnosis-box");
  const elDiagTitle = document.getElementById("diag-title");
  const elDiagText = document.getElementById("diag-text");
  const elMissionText = document.getElementById("mission-text");
  const elVerifyResult = document.getElementById("verify-result");
  const elChartTitle = document.getElementById("chart-title");
  const elChartSub = document.getElementById("chart-sub");
  const elChartLegend = document.getElementById("chart-legend");

  function currentSim() {
    return SIMS[activeSimId];
  }

  function resetVerification() {
    elVerifyResult.hidden = true;
    elVerifyResult.textContent = "";
    elVerifyResult.className = "verify-result";
  }

  function cloneParams(p) {
    return Object.assign({}, p);
  }

  function selectScenario(simId) {
    if (!SIMS[simId]) return;
    activeSimId = simId;
    const sim = currentSim();
    const firstPreset = sim.presets[0];
    activePresetId = firstPreset.id;
    params = cloneParams(firstPreset.params);

    // Update top tabs
    document.querySelectorAll(".tab-btn").forEach((btn) => {
      const isAct = btn.getAttribute("data-sim") === simId;
      btn.classList.toggle("active", isAct);
      btn.setAttribute("aria-selected", isAct ? "true" : "false");
    });

    buildInspector(sim);
    buildTouchBar(sim);
    restartSimulation();
    resetVerification();
  }

  function restartSimulation() {
    const sim = currentSim();
    simState = sim.createState(params, runMode !== "manual");
    elTitle.textContent = sim.title;
    elSubtitle.textContent = sim.subtitle;
    renderHints(sim);
    updateDiagnosis();
    updateMetricsAndChart(true);
  }

  function renderHints(sim) {
    elControlsStrip.innerHTML = "";
    if (runMode !== "manual") {
      const span = document.createElement("span");
      span.className = "ctrl-hint";
      span.textContent = runMode === "bot4" ? "Автопилот на скорости ×4" : "Автопилот на скорости ×1";
      elControlsStrip.appendChild(span);
      return;
    }
    sim.controlsHint.forEach((h) => {
      const item = document.createElement("span");
      item.className = "ctrl-hint";
      h.keys.forEach((k) => {
        const kbd = document.createElement("kbd");
        kbd.className = "keycap";
        kbd.textContent = k;
        item.appendChild(kbd);
      });
      const lbl = document.createElement("span");
      lbl.textContent = h.label;
      item.appendChild(lbl);
      elControlsStrip.appendChild(item);
    });
  }

  function buildTouchBar(sim) {
    elTouchControls.innerHTML = "";
    if (runMode !== "manual") {
      elTouchControls.style.display = "none";
      return;
    }
    elTouchControls.style.display = "flex";
    sim.touchButtons.forEach((tb) => {
      const btn = document.createElement("button");
      btn.type = "button";
      btn.className = "touch-btn";
      btn.textContent = tb.label;

      const press = function (e) {
        e.preventDefault();
        btn.classList.add("active-touch");
        inputState[tb.id] = true;
      };
      const release = function () {
        btn.classList.remove("active-touch");
        inputState[tb.id] = false;
      };
      btn.addEventListener("mousedown", press);
      btn.addEventListener("touchstart", press, { passive: false });
      window.addEventListener("mouseup", release);
      window.addEventListener("touchend", release);
      elTouchControls.appendChild(btn);
    });
  }

  function formatParamValue(ctrl, val) {
    if (typeof val === "number") {
      const formatted = Number.isInteger(ctrl.step) ? String(Math.round(val)) : val.toFixed(ctrl.step < 0.1 ? 2 : 1);
      return formatted + (ctrl.unit || "");
    }
    return String(val);
  }

  function buildInspector(sim) {
    // Presets
    elPresetsGrid.innerHTML = "";
    sim.presets.forEach((pr) => {
      const btn = document.createElement("button");
      btn.type = "button";
      btn.className = "preset-btn" + (pr.id === activePresetId ? " active" : "");
      btn.textContent = pr.label;
      btn.addEventListener("click", () => {
        activePresetId = pr.id;
        params = cloneParams(pr.params);
        buildInspector(sim);
        restartSimulation();
        resetVerification();
      });
      elPresetsGrid.appendChild(btn);
    });

    // Controls (range sliders & segmented toggles)
    elSlidersList.innerHTML = "";
    sim.controls.forEach((ctrl) => {
      const row = document.createElement("div");
      row.className = "control-row";

      const top = document.createElement("div");
      top.className = "control-top";

      const label = document.createElement("label");
      label.className = "control-label";
      label.textContent = ctrl.label;
      top.appendChild(label);

      const valEl = document.createElement("span");
      valEl.className = "control-val";
      if (ctrl.type === "range") {
        valEl.textContent = formatParamValue(ctrl, params[ctrl.key]);
      }
      top.appendChild(valEl);
      row.appendChild(top);

      if (ctrl.type === "range") {
        const input = document.createElement("input");
        input.type = "range";
        input.min = ctrl.min;
        input.max = ctrl.max;
        input.step = ctrl.step;
        input.value = params[ctrl.key];
        input.addEventListener("input", () => {
          params[ctrl.key] = parseFloat(input.value);
          valEl.textContent = formatParamValue(ctrl, params[ctrl.key]);
          activePresetId = "";
          document.querySelectorAll(".preset-btn").forEach((b) => b.classList.remove("active"));
          updateDiagnosis();
          updateMetricsAndChart(true);
          resetVerification();
        });
        row.appendChild(input);
      } else if (ctrl.type === "segmented") {
        const seg = document.createElement("div");
        seg.className = "segmented-control";
        if (ctrl.options.length === 3) {
          seg.style.gridTemplateColumns = "repeat(3, minmax(0, 1fr))";
        }
        ctrl.options.forEach((opt) => {
          const sb = document.createElement("button");
          sb.type = "button";
          sb.className = "seg-btn" + (params[ctrl.key] === opt.value ? " active" : "");
          sb.textContent = opt.label;
          sb.addEventListener("click", () => {
            params[ctrl.key] = opt.value;
            seg.querySelectorAll(".seg-btn").forEach((b) => b.classList.remove("active"));
            sb.classList.add("active");
            activePresetId = "";
            document.querySelectorAll(".preset-btn").forEach((b) => b.classList.remove("active"));
            updateDiagnosis();
            updateMetricsAndChart(true);
            resetVerification();
          });
          seg.appendChild(sb);
        });
        row.appendChild(seg);
      }

      if (ctrl.help) {
        const help = document.createElement("div");
        help.className = "control-help";
        help.textContent = ctrl.help;
        row.appendChild(help);
      }

      elSlidersList.appendChild(row);
    });

    elMissionText.textContent = sim.mission;
  }

  function updateDiagnosis() {
    const diag = currentSim().diagnose(simState, params);
    elDiagBox.className = "diagnosis-box state-" + diag.tone;
    elDiagTitle.textContent = diag.title;
    elDiagText.textContent = diag.text;
  }

  function renderTelemetryChart(spec) {
    elChartTitle.textContent = spec.title;
    elChartSub.textContent = spec.sub;

    elChartLegend.innerHTML = "";
    spec.series.forEach((s) => {
      const item = document.createElement("span");
      item.className = "legend-item";
      const sw = document.createElement("span");
      sw.className = "legend-swatch";
      sw.style.backgroundColor = s.color;
      item.appendChild(sw);
      const txt = document.createElement("span");
      txt.textContent = s.label;
      item.appendChild(txt);
      elChartLegend.appendChild(item);
    });

    chartCtx.clearRect(0, 0, CHART_W, CHART_H);
    chartCtx.fillStyle = "#0b0d14";
    chartCtx.fillRect(0, 0, CHART_W, CHART_H);

    const padL = 44;
    const padR = 20;
    const padT = 16;
    const padB = 28;
    const plotW = CHART_W - padL - padR;
    const plotH = CHART_H - padT - padB;

    // Quiet horizontal grid lines
    chartCtx.strokeStyle = "rgba(238, 240, 245, 0.06)";
    chartCtx.lineWidth = 1;
    chartCtx.fillStyle = "#9098ad";
    chartCtx.font = "11px IBM Plex Mono, monospace";
    const stepsY = 4;
    for (let i = 0; i <= stepsY; i++) {
      const ratio = i / stepsY;
      const y = padT + plotH - ratio * plotH;
      chartCtx.beginPath();
      chartCtx.moveTo(padL, y);
      chartCtx.lineTo(padL + plotW, y);
      chartCtx.stroke();
      const val = Math.round(spec.yMax * ratio);
      chartCtx.fillText(val + (spec.yUnit || ""), 6, y + 4);
    }

    if (spec.type === "bars") {
      const count = spec.labels.length;
      const groupW = plotW / count;
      const barW = Math.min(18, (groupW - 10) / spec.series.length);

      for (let gi = 0; gi < count; gi++) {
        const gx = padL + gi * groupW + groupW / 2;
        chartCtx.fillStyle = "#9098ad";
        chartCtx.textAlign = "center";
        chartCtx.fillText(spec.labels[gi], gx, CHART_H - 8);
        chartCtx.textAlign = "left";

        for (let si = 0; si < spec.series.length; si++) {
          const val = spec.series[si].data[gi] || 0;
          const bh = (val / spec.yMax) * plotH;
          const bx = gx - (spec.series.length * barW) / 2 + si * (barW + 2);
          chartCtx.fillStyle = spec.series[si].color;
          chartCtx.fillRect(bx, padT + plotH - bh, barW, bh);
        }
      }
      return;
    }

    // Line chart
    const xLabels = spec.xLabels || [];
    for (let xi = 0; xi < xLabels.length; xi++) {
      const rx = xLabels.length > 1 ? xi / (xLabels.length - 1) : 0;
      const lx = padL + rx * plotW;
      chartCtx.fillStyle = "#9098ad";
      chartCtx.textAlign = xi === xLabels.length - 1 ? "right" : (xi === 0 ? "left" : "center");
      chartCtx.fillText(xLabels[xi], lx, CHART_H - 8);
    }
    chartCtx.textAlign = "left";

    spec.series.forEach((s) => {
      if (!s.data || s.data.length === 0) return;
      chartCtx.save();
      chartCtx.strokeStyle = s.color;
      chartCtx.lineWidth = 2;
      if (s.dashed) chartCtx.setLineDash([6, 4]);
      chartCtx.beginPath();
      for (let i = 0; i < s.data.length; i++) {
        const px = padL + Math.min(1, s.data[i].x / spec.xMax) * plotW;
        const py = padT + plotH - Math.min(1, s.data[i].y / spec.yMax) * plotH;
        if (i === 0) chartCtx.moveTo(px, py);
        else chartCtx.lineTo(px, py);
      }
      chartCtx.stroke();
      chartCtx.restore();
    });
  }

  let frameCounter = 0;
  function updateMetricsAndChart(forceChart) {
    const sim = currentSim();
    const metrics = sim.getMetrics(simState, params);
    for (let i = 0; i < 3; i++) {
      const m = metrics[i];
      document.getElementById("stat-" + i + "-label").textContent = m.label;
      document.getElementById("stat-" + i + "-val").textContent = m.val;
      const refEl = document.getElementById("stat-" + i + "-ref");
      refEl.textContent = m.ref;
      refEl.className = "stat-ref" + (m.tone ? " " + m.tone : "");
    }

    if (forceChart || frameCounter % 8 === 0) {
      renderTelemetryChart(sim.getChart(simState, params));
    }
  }

  // Event wiring
  document.querySelectorAll(".tab-btn").forEach((btn) => {
    btn.addEventListener("click", () => selectScenario(btn.getAttribute("data-sim")));
  });

  document.querySelectorAll(".mode-btn").forEach((btn) => {
    btn.addEventListener("click", () => {
      runMode = btn.getAttribute("data-mode");
      document.querySelectorAll(".mode-btn").forEach((b) => b.classList.remove("active"));
      btn.classList.add("active");
      const sim = currentSim();
      simState.isBot = runMode !== "manual";
      renderHints(sim);
      buildTouchBar(sim);
    });
  });

  document.getElementById("btn-reset").addEventListener("click", restartSimulation);

  document.getElementById("btn-norm").addEventListener("click", () => {
    const sim = currentSim();
    const norm = sim.presets[0];
    activePresetId = norm.id;
    params = cloneParams(norm.params);
    buildInspector(sim);
    restartSimulation();
    resetVerification();
  });

  document.getElementById("btn-verify").addEventListener("click", () => {
    const sim = currentSim();
    const res = sim.verify(params);
    elVerifyResult.hidden = false;
    elVerifyResult.className = "verify-result " + (res.pass ? "pass" : "fail");
    elVerifyResult.textContent = res.text;
  });

  // Keyboard handlers
  const keyMap = {
    KeyW: "up",
    ArrowUp: "up",
    KeyS: "down",
    ArrowDown: "down",
    KeyA: "left",
    ArrowLeft: "left",
    KeyD: "right",
    ArrowRight: "right",
    Space: "space",
    Digit1: "key1",
    Digit2: "key2",
    Digit3: "key3",
  };

  window.addEventListener("keydown", (e) => {
    if (e.code === "KeyR") {
      restartSimulation();
      return;
    }
    const mapped = keyMap[e.code];
    if (!mapped) return;
    if (document.activeElement && document.activeElement.tagName === "INPUT") return;

    if (e.code === "Space" || e.code === "ArrowUp" || e.code === "ArrowDown") {
      e.preventDefault();
    }

    if (mapped === "key1") {
      inputState.attackSafe = true;
      inputState.buy1 = true;
    } else if (mapped === "key2") {
      inputState.attackRisky = true;
      inputState.buy2 = true;
    } else if (mapped === "key3") {
      inputState.buy3 = true;
    } else {
      inputState[mapped] = true;
    }
  });

  window.addEventListener("keyup", (e) => {
    const mapped = keyMap[e.code];
    if (!mapped) return;
    if (mapped !== "key1" && mapped !== "key2" && mapped !== "key3") {
      inputState[mapped] = false;
    }
  });

  // Canvas pointer tracking for Arena aiming and Shop clicking
  function updateCanvasCoords(e) {
    const rect = canvas.getBoundingClientRect();
    inputState.mouseX = ((e.clientX - rect.left) / rect.width) * CANVAS_W;
    inputState.mouseY = ((e.clientY - rect.top) / rect.height) * CANVAS_H;
    inputState.hasMouse = true;
  }

  canvas.addEventListener("mousemove", updateCanvasCoords);
  canvas.addEventListener("mouseleave", () => {
    inputState.hasMouse = false;
  });
  canvas.addEventListener("mousedown", (e) => {
    updateCanvasCoords(e);
    inputState.mouseDown = true;
    inputState.clickedCanvas = true;
  });
  window.addEventListener("mouseup", () => {
    inputState.mouseDown = false;
  });

  // Main animation loop
  let lastTs = performance.now();
  function tick(now) {
    const rawDt = Math.min(0.05, (now - lastTs) / 1000);
    lastTs = now;
    const sim = currentSim();

    const subSteps = runMode === "bot4" ? 4 : 1;
    const dt = rawDt;
    for (let s = 0; s < subSteps; s++) {
      sim.step(simState, params, inputState, Math.min(1 / 60, dt));
      // Clear edge-triggered discrete inputs right after step
      inputState.attackSafe = false;
      inputState.attackRisky = false;
      inputState.buy1 = false;
      inputState.buy2 = false;
      inputState.buy3 = false;
      inputState.clickedCanvas = false;
    }

    sim.render(ctx, CANVAS_W, CANVAS_H, simState, params, inputState);
    frameCounter++;
    updateMetricsAndChart(false);

    requestAnimationFrame(tick);
  }

  selectScenario("moto");
  requestAnimationFrame(tick);
})();
