/**
 * Age of Empires II-Style Post-Game Influence & Power Timeline + Spatial Heatmap (v2.19.1)
 * Renders:
 *  1) Mini AoE Power Timeline ribbon right inside the Victory/Defeat modal.
 *  2) Full interactive 100%-stacked AoE Influence Ribbon OR Empire×Time Thermal Heatmap Matrix
 *     with hover/touch time-scrubbing, metric switching (Power / Military / Pop / Economy),
 *     elimination & Military School tech markers, and empire spotlighting.
 *  3) Interactive 2D Territorial Influence Heatmap Replay over the actual match map (Play/Pause + Scrubber).
 */
window.AOE_RECAP_HEATMAP = (function () {
  const I18N = () => window.AOE_I18N;
  const t = (k, v) => (I18N() ? I18N().t(k, v) : k);

  let activeCleanup = null;

  function formatTime(sec) {
    const total = Math.max(0, Math.floor(sec || 0));
    const hrs = Math.floor(total / 3600);
    const mins = Math.floor((total % 3600) / 60);
    const secs = total % 60;
    const mm = String(mins).padStart(2, '0');
    const ss = String(secs).padStart(2, '0');
    return hrs > 0 ? `${hrs}:${mm}:${ss}` : `${mm}:${ss}`;
  }

  function hexToRgb(hex) {
    const clean = String(hex || '#c9a24b').replace('#', '');
    const full = clean.length === 3
      ? clean[0] + clean[0] + clean[1] + clean[1] + clean[2] + clean[2]
      : clean.padEnd(6, '8');
    const num = parseInt(full.slice(0, 6), 16) || 0xc9a24b;
    return [(num >> 16) & 255, (num >> 8) & 255, num & 255];
  }

  function rgbaStr(rgb, a) {
    return `rgba(${rgb[0]},${rgb[1]},${rgb[2]},${a})`;
  }

  function blendRgb(a, b, f) {
    const k = Math.max(0, Math.min(1, f));
    return [
      Math.round(a[0] + (b[0] - a[0]) * k),
      Math.round(a[1] + (b[1] - a[1]) * k),
      Math.round(a[2] + (b[2] - a[2]) * k),
    ];
  }

  function escapeHtml(str) {
    return String(str == null ? '' : str)
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;');
  }

  /**
   * Ensures at least 2 timeline samples exist (even if a match ended in <5 seconds)
   * so stacked ribbons & heatmaps always render cleanly across the full width.
   */
  function getNormalizedHistory(sim) {
    const raw = Array.isArray(sim && sim.powerHistory) ? sim.powerHistory : [];
    const players = (sim && sim.players) || [];
    if (raw.length >= 2) return raw;
    const baseSample =
      raw.length === 1
        ? raw[0]
        : {
            t: 0,
            pw: players.map((p) => (p.eliminated ? 0 : 150)),
            mil: players.map(() => 0),
            pop: players.map((p) => (p.eliminated ? 0 : 2)),
            bld: players.map((p) => (p.eliminated ? 0 : 1)),
            eco: players.map(() => 10),
            k: players.map(() => 0),
          };
    const endT = Math.max(1, Math.round((sim && sim.elapsed) || 1));
    const endSample = Object.assign({}, baseSample, { t: Math.max(baseSample.t + 1, endT) });
    return [baseSample, endSample];
  }

  /**
   * Orders empires cleanly for stacking (winners / top power at the bottom or top, grouped by team if teamMode).
   */
  function getOrderedPlayerIndices(sim, history) {
    const players = sim.players || [];
    const last = history[history.length - 1];
    const indices = players.map((_, i) => i);
    indices.sort((a, b) => {
      const pa = players[a];
      const pb = players[b];
      if (sim.teamMode && pa.team !== pb.team) {
        return (pa.team || 99) - (pb.team || 99);
      }
      const winA =
        (sim.matchWinningTeam != null && pa.team === sim.matchWinningTeam) ||
        (sim.matchWinnerSlot != null && pa.slot === sim.matchWinnerSlot);
      const winB =
        (sim.matchWinningTeam != null && pb.team === sim.matchWinningTeam) ||
        (sim.matchWinnerSlot != null && pb.slot === sim.matchWinnerSlot);
      if (winA !== winB) return winA ? -1 : 1;
      const valA = (last && last.pw && last.pw[a]) || 0;
      const valB = (last && last.pw && last.pw[b]) || 0;
      if (valA !== valB) return valB - valA;
      return pa.slot - pb.slot;
    });
    return indices;
  }

  function getMetricArray(sample, metric) {
    if (!sample) return [];
    if (metric === 'mil') return sample.mil || sample.pw || [];
    if (metric === 'pop') return sample.pop || sample.pw || [];
    if (metric === 'eco') return sample.eco || sample.pw || [];
    return sample.pw || [];
  }

  function computeShareMatrix(history, order, metric) {
    const nSamples = history.length;
    const nPlayers = order.length;
    // yTop[s][k], yBot[s][k] in [0, 1] stacked from top (0) to bottom (1)
    const yTop = new Array(nSamples);
    const yBot = new Array(nSamples);
    const rawVals = new Array(nSamples);
    const totals = new Array(nSamples);

    for (let s = 0; s < nSamples; s++) {
      const arr = getMetricArray(history[s], metric);
      let sum = 0;
      const rv = new Array(nPlayers);
      for (let k = 0; k < nPlayers; k++) {
        const v = Math.max(0, Number(arr[order[k]]) || 0);
        rv[k] = v;
        sum += v;
      }
      rawVals[s] = rv;
      totals[s] = sum;
      const yt = new Array(nPlayers);
      const yb = new Array(nPlayers);
      let acc = 0;
      for (let k = 0; k < nPlayers; k++) {
        const share = sum > 0 ? rv[k] / sum : 1 / Math.max(1, nPlayers);
        yt[k] = acc;
        acc += share;
        yb[k] = k === nPlayers - 1 ? 1 : acc;
      }
      yTop[s] = yt;
      yBot[s] = yb;
    }
    return { yTop, yBot, rawVals, totals };
  }

  /**
   * Compact AoE II Power Ribbon preview inside #gameover-modal.
   */
  function renderMiniTimeline(canvas, sim) {
    if (!canvas || !sim) return;
    const history = getNormalizedHistory(sim);
    const order = getOrderedPlayerIndices(sim, history);
    const players = sim.players || [];
    if (players.length === 0) return;

    const dpr = Math.min(2, window.devicePixelRatio || 1);
    const cssW = Math.max(260, canvas.clientWidth || 410);
    const cssH = Math.max(54, canvas.clientHeight || 66);
    canvas.width = Math.round(cssW * dpr);
    canvas.height = Math.round(cssH * dpr);
    const ctx = canvas.getContext('2d');
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);

    const padX = 2;
    const padY = 2;
    const w = cssW - padX * 2;
    const h = cssH - padY * 2;
    const { yTop, yBot } = computeShareMatrix(history, order, 'pw');
    const nS = history.length;

    ctx.fillStyle = '#120f0b';
    ctx.fillRect(0, 0, cssW, cssH);

    for (let k = 0; k < order.length; k++) {
      const p = players[order[k]];
      const rgb = hexToRgb(p && p.color ? p.color.hex : '#c9a24b');
      const grad = ctx.createLinearGradient(0, padY, 0, padY + h);
      grad.addColorStop(0, rgbaStr(blendRgb(rgb, [255, 245, 220], 0.2), 0.94));
      grad.addColorStop(0.5, rgbaStr(rgb, 0.92));
      grad.addColorStop(1, rgbaStr(blendRgb(rgb, [18, 12, 8], 0.28), 0.95));

      ctx.beginPath();
      for (let s = 0; s < nS; s++) {
        const x = padX + (s / Math.max(1, nS - 1)) * w;
        const y = padY + yTop[s][k] * h;
        if (s === 0) ctx.moveTo(x, y);
        else ctx.lineTo(x, y);
      }
      for (let s = nS - 1; s >= 0; s--) {
        const x = padX + (s / Math.max(1, nS - 1)) * w;
        const y = padY + yBot[s][k] * h;
        ctx.lineTo(x, y);
      }
      ctx.closePath();
      ctx.fillStyle = grad;
      ctx.fill();

      // Thin crisp dark separator between empire bands
      ctx.strokeStyle = 'rgba(12, 9, 6, 0.55)';
      ctx.lineWidth = 1;
      ctx.stroke();
    }

    // Subtle vertical time gridlines
    ctx.strokeStyle = 'rgba(242, 213, 134, 0.16)';
    ctx.lineWidth = 1;
    for (let g = 1; g <= 3; g++) {
      const gx = Math.round(padX + (w * g) / 4) + 0.5;
      ctx.beginPath();
      ctx.moveTo(gx, padY);
      ctx.lineTo(gx, padY + h);
      ctx.stroke();
    }

    // Gold border frame
    ctx.strokeStyle = 'rgba(201, 162, 75, 0.6)';
    ctx.lineWidth = 1.2;
    ctx.strokeRect(0.6, 0.6, cssW - 1.2, cssH - 1.2);
  }

  /**
   * Draws the main chart:
   *  - mode === 'ribbon': Iconic Age of Empires II 100%-stacked Influence Ribbon + Battle Heat Sparks + Milestones
   *  - mode === 'matrix': Empire × Time Thermal Intensity Heatmap Grid
   */
  function drawMainTimelineCanvas(canvas, state) {
    const { sim, history, order, metric, viewMode, hoverIdx, spotlightIdx } = state;
    const players = sim.players || [];
    const dpr = Math.min(2, window.devicePixelRatio || 1);
    const cssW = Math.max(320, canvas.clientWidth || 780);
    const cssH = viewMode === 'matrix'
      ? Math.max(185, Math.min(290, 56 + players.length * 25))
      : 205;
    if (canvas.style.height !== `${cssH}px`) canvas.style.height = `${cssH}px`;
    canvas.width = Math.round(cssW * dpr);
    canvas.height = Math.round(cssH * dpr);

    const ctx = canvas.getContext('2d');
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);

    const padL = viewMode === 'matrix' ? 116 : 44;
    const padR = 16;
    const padT = 18;
    const padB = 30;
    const w = Math.max(100, cssW - padL - padR);
    const h = Math.max(80, cssH - padT - padB);
    const nS = history.length;
    const maxT = Math.max(1, history[nS - 1].t || 1);

    // Rich parchment-obsidian canvas background
    const bgGrad = ctx.createLinearGradient(0, 0, 0, cssH);
    bgGrad.addColorStop(0, '#17130e');
    bgGrad.addColorStop(1, '#0e0b08');
    ctx.fillStyle = bgGrad;
    ctx.fillRect(0, 0, cssW, cssH);

    // Inner chart recess
    ctx.fillStyle = '#0c0907';
    ctx.fillRect(padL, padT, w, h);

    const xForSample = (s) => padL + (s / Math.max(1, nS - 1)) * w;
    const xForTime = (tSec) => padL + Math.max(0, Math.min(1, tSec / maxT)) * w;

    if (viewMode === 'ribbon') {
      const { yTop, yBot } = computeShareMatrix(history, order, metric);

      for (let k = 0; k < order.length; k++) {
        const pIdx = order[k];
        const p = players[pIdx];
        const rgb = hexToRgb(p && p.color ? p.color.hex : '#c9a24b');
        const dimmed = spotlightIdx !== null && spotlightIdx !== pIdx;
        const alphaBase = dimmed ? 0.24 : 0.94;

        const grad = ctx.createLinearGradient(0, padT, 0, padT + h);
        grad.addColorStop(0, rgbaStr(blendRgb(rgb, [255, 248, 224], 0.24), alphaBase));
        grad.addColorStop(0.5, rgbaStr(rgb, alphaBase));
        grad.addColorStop(1, rgbaStr(blendRgb(rgb, [16, 11, 7], 0.3), alphaBase));

        ctx.beginPath();
        for (let s = 0; s < nS; s++) {
          const x = xForSample(s);
          const y = padT + yTop[s][k] * h;
          if (s === 0) ctx.moveTo(x, y);
          else ctx.lineTo(x, y);
        }
        for (let s = nS - 1; s >= 0; s--) {
          const x = xForSample(s);
          const y = padT + yBot[s][k] * h;
          ctx.lineTo(x, y);
        }
        ctx.closePath();
        ctx.fillStyle = grad;
        ctx.fill();

        // Subtle battle-heat glow on intervals where this empire scored kills!
        if (!dimmed) {
          for (let s = 1; s < nS; s++) {
            const dk = Math.max(0, ((history[s].k && history[s].k[pIdx]) || 0) - ((history[s - 1].k && history[s - 1].k[pIdx]) || 0));
            if (dk <= 0) continue;
            const heatAlpha = Math.min(0.45, 0.12 + dk * 0.06);
            const x0 = xForSample(s - 1);
            const x1 = xForSample(s);
            ctx.beginPath();
            ctx.moveTo(x0, padT + yTop[s - 1][k] * h);
            ctx.lineTo(x1, padT + yTop[s][k] * h);
            ctx.lineTo(x1, padT + yBot[s][k] * h);
            ctx.lineTo(x0, padT + yBot[s - 1][k] * h);
            ctx.closePath();
            ctx.fillStyle = `rgba(255, 226, 122, ${heatAlpha})`;
            ctx.fill();
          }
        }

        // Crisp band boundary line
        ctx.beginPath();
        for (let s = 0; s < nS; s++) {
          const x = xForSample(s);
          const y = padT + yTop[s][k] * h;
          if (s === 0) ctx.moveTo(x, y);
          else ctx.lineTo(x, y);
        }
        ctx.strokeStyle =
          spotlightIdx === pIdx
            ? 'rgba(255, 240, 175, 0.95)'
            : dimmed
            ? 'rgba(0, 0, 0, 0.2)'
            : 'rgba(14, 10, 6, 0.55)';
        ctx.lineWidth = spotlightIdx === pIdx ? 2.2 : 1;
        ctx.stroke();

        // Inline empire label inside wide-enough bands near their peak!
        if (!dimmed) {
          let bestS = 0;
          let bestSpan = 0;
          for (let s = 0; s < nS; s++) {
            const span = yBot[s][k] - yTop[s][k];
            if (span > bestSpan) {
              bestSpan = span;
              bestS = s;
            }
          }
          if (bestSpan * h >= 18) {
            const lx = Math.max(padL + 42, Math.min(padL + w - 42, xForSample(bestS)));
            const ly = padT + ((yTop[bestS][k] + yBot[bestS][k]) * 0.5) * h;
            ctx.save();
            ctx.font = '700 11px system-ui, -apple-system, sans-serif';
            ctx.textAlign = 'center';
            ctx.textBaseline = 'middle';
            const lbl = p.name.length > 14 ? `${p.name.slice(0, 13)}…` : p.name;
            ctx.fillStyle = 'rgba(10, 8, 6, 0.72)';
            ctx.fillText(lbl, lx + 1, ly + 1);
            ctx.fillStyle = '#fff9ec';
            ctx.fillText(lbl, lx, ly);
            ctx.restore();
          }
        }
      }

      // Y-axis percentage ticks (100%, 75%, 50%, 25%, 0%)
      ctx.font = '600 10px ui-monospace, SFMono-Regular, Menlo, monospace';
      ctx.textAlign = 'right';
      ctx.textBaseline = 'middle';
      for (let pTick = 0; pTick <= 4; pTick++) {
        const frac = pTick / 4;
        const y = padT + frac * h;
        ctx.strokeStyle = 'rgba(242, 213, 134, 0.14)';
        ctx.lineWidth = 1;
        ctx.beginPath();
        ctx.moveTo(padL, Math.round(y) + 0.5);
        ctx.lineTo(padL + w, Math.round(y) + 0.5);
        ctx.stroke();

        ctx.fillStyle = '#a89a82';
        ctx.fillText(`${Math.round((1 - frac) * 100)}%`, padL - 7, y);
      }
    } else {
      // VIEW MODE: Empire × Time Thermal Intensity Heatmap Matrix
      const nP = order.length;
      const rowH = h / Math.max(1, nP);
      const cellW = w / Math.max(1, nS);

      // Global max for thermal intensity scaling
      let globalPeak = 1;
      for (let s = 0; s < nS; s++) {
        const arr = getMetricArray(history[s], metric);
        for (let i = 0; i < arr.length; i++) {
          if (arr[i] > globalPeak) globalPeak = arr[i];
        }
      }

      for (let k = 0; k < nP; k++) {
        const pIdx = order[k];
        const p = players[pIdx];
        const rgb = hexToRgb(p && p.color ? p.color.hex : '#c9a24b');
        const dimmed = spotlightIdx !== null && spotlightIdx !== pIdx;
        const ry = padT + k * rowH;

        // Left empire row label
        ctx.fillStyle = dimmed ? 'rgba(160, 148, 128, 0.4)' : '#f0e6d2';
        ctx.font = '700 11px system-ui, -apple-system, sans-serif';
        ctx.textAlign = 'right';
        ctx.textBaseline = 'middle';
        const shortName = p.name.length > 12 ? `${p.name.slice(0, 11)}…` : p.name;
        ctx.fillText(shortName, padL - 18, ry + rowH * 0.5);

        // Color dot next to label
        ctx.fillStyle = rgbaStr(rgb, dimmed ? 0.35 : 1);
        ctx.beginPath();
        ctx.arc(padL - 10, ry + rowH * 0.5, 4, 0, Math.PI * 2);
        ctx.fill();

        for (let s = 0; s < nS; s++) {
          const arr = getMetricArray(history[s], metric);
          const val = Math.max(0, Number(arr[pIdx]) || 0);
          const ratio = Math.pow(val / globalPeak, 0.72); // Smooth perceptual thermal curve
          const cx = padL + s * cellW;
          let fillRgb;
          let alpha;
          if (val <= 0) {
            fillRgb = [22, 18, 14];
            alpha = dimmed ? 0.3 : 0.85;
          } else if (ratio < 0.72) {
            const f = ratio / 0.72;
            fillRgb = blendRgb([34, 24, 18], rgb, 0.25 + f * 0.75);
            alpha = dimmed ? 0.25 : 0.96;
          } else {
            // Peak dominance glows from faction color toward molten AoE gold!
            const f = (ratio - 0.72) / 0.28;
            fillRgb = blendRgb(rgb, [255, 224, 122], f * 0.68);
            alpha = dimmed ? 0.28 : 1;
          }
          ctx.fillStyle = rgbaStr(fillRgb, alpha);
          ctx.fillRect(cx, ry + 1.5, Math.ceil(cellW) + 0.5, Math.max(4, rowH - 3));
        }

        // Row divider
        ctx.strokeStyle = 'rgba(242, 213, 134, 0.12)';
        ctx.lineWidth = 1;
        ctx.beginPath();
        ctx.moveTo(padL, Math.round(ry + rowH) + 0.5);
        ctx.lineTo(padL + w, Math.round(ry + rowH) + 0.5);
        ctx.stroke();
      }
    }

    // X-axis vertical time ticks (5 evenly spaced timestamps)
    const tickCount = 5;
    ctx.font = '600 10px ui-monospace, SFMono-Regular, Menlo, monospace';
    ctx.textAlign = 'center';
    ctx.textBaseline = 'top';
    for (let i = 0; i <= tickCount; i++) {
      const frac = i / tickCount;
      const x = padL + frac * w;
      const tVal = Math.round(frac * maxT);
      if (i > 0 && i < tickCount) {
        ctx.strokeStyle = 'rgba(242, 213, 134, 0.14)';
        ctx.lineWidth = 1;
        ctx.beginPath();
        ctx.moveTo(Math.round(x) + 0.5, padT);
        ctx.lineTo(Math.round(x) + 0.5, padT + h);
        ctx.stroke();
      }
      ctx.fillStyle = '#bfb096';
      ctx.fillText(formatTime(tVal), Math.max(padL + 14, Math.min(padL + w - 14, x)), padT + h + 8);
    }

    // Plot Milestone Markers along the top rail: Eliminations (☠) & Military School Tech Upgrades (★)
    const elims = Array.isArray(sim.powerEvents) ? sim.powerEvents : [];
    const techs = Array.isArray(sim.techTimeline) ? sim.techTimeline : [];
    elims.forEach((ev) => {
      const ex = xForTime(ev.t || 0);
      ctx.strokeStyle = 'rgba(252, 129, 129, 0.48)';
      ctx.setLineDash([3, 3]);
      ctx.beginPath();
      ctx.moveTo(ex, padT);
      ctx.lineTo(ex, padT + h);
      ctx.stroke();
      ctx.setLineDash([]);

      ctx.fillStyle = '#1b1410';
      ctx.beginPath();
      ctx.arc(ex, padT + 1, 7, 0, Math.PI * 2);
      ctx.fill();
      ctx.strokeStyle = ev.colorHex || '#fc8181';
      ctx.lineWidth = 1.5;
      ctx.stroke();
      ctx.fillStyle = '#feb2b2';
      ctx.font = '700 9px system-ui, sans-serif';
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      ctx.fillText('☠', ex, padT + 1.5);
    });

    techs.forEach((ev) => {
      const tx = xForTime(ev.time || 0);
      ctx.fillStyle = ev.level >= 3 ? '#f6d365' : '#cbd5e1';
      ctx.beginPath();
      ctx.moveTo(tx, padT - 5);
      ctx.lineTo(tx + 4.5, padT + 1);
      ctx.lineTo(tx, padT + 6.5);
      ctx.lineTo(tx - 4.5, padT + 1);
      ctx.closePath();
      ctx.fill();
      ctx.strokeStyle = '#16110c';
      ctx.lineWidth = 1;
      ctx.stroke();
    });

    // Interactive Scrub Crosshair
    if (hoverIdx !== null && hoverIdx >= 0 && hoverIdx < nS) {
      const hx = xForSample(hoverIdx);
      ctx.strokeStyle = 'rgba(255, 232, 152, 0.92)';
      ctx.lineWidth = 1.6;
      ctx.beginPath();
      ctx.moveTo(hx, padT);
      ctx.lineTo(hx, padT + h);
      ctx.stroke();

      // Glowing time pill at top
      const tLbl = formatTime(history[hoverIdx].t);
      const pillW = 44;
      const pillX = Math.max(padL, Math.min(padL + w - pillW, hx - pillW * 0.5));
      ctx.fillStyle = '#f2d586';
      ctx.fillRect(pillX, 1, pillW, 14);
      ctx.fillStyle = '#17120c';
      ctx.font = '800 10px ui-monospace, SFMono-Regular, Menlo, monospace';
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      ctx.fillText(tLbl, pillX + pillW * 0.5, 8);
    }

    // Crisp outer gold chart frame
    ctx.strokeStyle = 'rgba(201, 162, 75, 0.65)';
    ctx.lineWidth = 1.3;
    ctx.strokeRect(padL + 0.5, padT + 0.5, w - 1, h - 1);

    state._layout = { padL, padR, padT, padB, w, h, nS };
  }

  /**
   * Builds a cached dark terrain backdrop for the 2D Spatial Influence Heatmap canvas.
   */
  function buildTerrainBackdrop(sim, sizePx) {
    const off = document.createElement('canvas');
    off.width = sizePx;
    off.height = sizePx;
    const ctx = off.getContext('2d');
    const world = sim && sim.world;
    ctx.fillStyle = '#161b14';
    ctx.fillRect(0, 0, sizePx, sizePx);
    if (!world || !world.terrain) return off;

    const img = ctx.createImageData(sizePx, sizePx);
    const data = img.data;
    const W = world.width;
    const H = world.height;
    const terrain = world.terrain;
    const elev = world.elevation;
    for (let py = 0; py < sizePx; py++) {
      const ty = Math.min(H - 1, Math.floor((py / sizePx) * H));
      for (let px = 0; px < sizePx; px++) {
        const tx = Math.min(W - 1, Math.floor((px / sizePx) * W));
        const idx = ty * W + tx;
        const terr = terrain[idx];
        const el = elev ? elev[idx] : 2;
        let r = 34, g = 42, b = 30;
        if (terr === 2 || terr === 4) {
          // River / Swamp water
          r = 16; g = 34; b = 52;
        } else if (terr === 1) {
          // Mountain
          r = 56; g = 52; b = 46;
        } else if (terr === 3) {
          // Forest
          r = 24; g = 38; b = 24;
        } else {
          const boost = (el - 2) * 4;
          r = 36 + boost;
          g = 44 + boost;
          b = 30 + Math.round(boost * 0.6);
        }
        const o = (py * sizePx + px) * 4;
        data[o] = Math.max(0, Math.min(255, r));
        data[o + 1] = Math.max(0, Math.min(255, g));
        data[o + 2] = Math.max(0, Math.min(255, b));
        data[o + 3] = 255;
      }
    }
    ctx.putImageData(img, 0, 0);
    return off;
  }

  function drawSpatialHeatmap(canvas, state) {
    const { sim, frames, spatialIdx, spotlightIdx, terrainBackdrop } = state;
    if (!canvas || !frames || frames.length === 0) return;
    const frame = frames[Math.max(0, Math.min(frames.length - 1, spatialIdx))];
    const players = sim.players || [];
    const sizePx = 220;
    if (canvas.width !== sizePx || canvas.height !== sizePx) {
      canvas.width = sizePx;
      canvas.height = sizePx;
    }
    const ctx = canvas.getContext('2d');
    ctx.clearRect(0, 0, sizePx, sizePx);
    if (terrainBackdrop) ctx.drawImage(terrainBackdrop, 0, 0, sizePx, sizePx);

    const G = frame.g || 24;
    const own = frame.own;
    const str = frame.str;
    if (!own || !str) return;

    // Paint coarse 24x24 grid into tiny offscreen canvas, then draw with smooth bilinear interpolation!
    if (!state._gridOff) {
      state._gridOff = document.createElement('canvas');
      state._gridOff.width = G;
      state._gridOff.height = G;
    }
    const gOff = state._gridOff;
    const gCtx = gOff.getContext('2d');
    const img = gCtx.createImageData(G, G);
    const d = img.data;
    const rgbs = players.map((p) => hexToRgb(p && p.color ? p.color.hex : '#c9a24b'));

    for (let i = 0; i < G * G; i++) {
      const pIdx = own[i];
      const heat = str[i] || 0;
      if (pIdx < 0 || pIdx >= rgbs.length || heat <= 0) continue;
      const dimmed = spotlightIdx !== null && spotlightIdx !== pIdx;
      const frac = heat / 255;
      // High-heat cores brighten slightly toward gold/white for a true thermal heatmap glow!
      const baseRgb = rgbs[pIdx];
      const col = frac > 0.65 ? blendRgb(baseRgb, [255, 240, 175], (frac - 0.65) * 1.15) : baseRgb;
      const alpha = Math.round((dimmed ? 0.16 : 0.32 + frac * 0.62) * 255);
      const o = i * 4;
      d[o] = col[0];
      d[o + 1] = col[1];
      d[o + 2] = col[2];
      d[o + 3] = alpha;
    }
    gCtx.putImageData(img, 0, 0);

    ctx.save();
    ctx.imageSmoothingEnabled = true;
    ctx.imageSmoothingQuality = 'high';
    ctx.drawImage(gOff, 0, 0, sizePx, sizePx);
    ctx.restore();

    // Subtle grid crosshair + timestamp badge on map
    ctx.strokeStyle = 'rgba(242, 213, 134, 0.28)';
    ctx.lineWidth = 1;
    ctx.strokeRect(0.5, 0.5, sizePx - 1, sizePx - 1);

    ctx.fillStyle = 'rgba(14, 11, 8, 0.78)';
    ctx.fillRect(6, 6, 56, 20);
    ctx.strokeStyle = 'rgba(201, 162, 75, 0.55)';
    ctx.strokeRect(6.5, 6.5, 55, 19);
    ctx.fillStyle = '#f2d586';
    ctx.font = '700 11px ui-monospace, SFMono-Regular, Menlo, monospace';
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillText(formatTime(frame.t), 34, 16.5);
  }

  function unmount() {
    if (typeof activeCleanup === 'function') {
      try {
        activeCleanup();
      } catch (_) {}
      activeCleanup = null;
    }
  }

  /**
   * Mounts the full interactive Timeline & Influence Heatmap view inside `containerEl`.
   */
  function mountRecapHeatmap(containerEl, sim, options) {
    unmount();
    if (!containerEl || !sim) return;

    const history = getNormalizedHistory(sim);
    const order = getOrderedPlayerIndices(sim, history);
    const players = sim.players || [];
    const frames =
      Array.isArray(sim.influenceMapHistory) && sim.influenceMapHistory.length > 0
        ? sim.influenceMapHistory
        : [];
    const mySlot = (options && options.mySlot) || sim.localSlot || 1;

    // Precompute each empire's peak world power share % for legend badges
    const { yTop, yBot } = computeShareMatrix(history, order, 'pw');
    const peakShareByIdx = {};
    for (let k = 0; k < order.length; k++) {
      let maxSh = 0;
      for (let s = 0; s < history.length; s++) {
        const sh = yBot[s][k] - yTop[s][k];
        if (sh > maxSh) maxSh = sh;
      }
      peakShareByIdx[order[k]] = Math.round(maxSh * 100);
    }

    const state = {
      sim,
      history,
      order,
      frames,
      metric: 'pw', // 'pw' | 'mil' | 'pop' | 'eco'
      viewMode: 'ribbon', // 'ribbon' | 'matrix'
      hoverIdx: history.length - 1,
      spatialIdx: Math.max(0, frames.length - 1),
      spotlightIdx: null,
      playing: false,
      playTimer: null,
      terrainBackdrop: frames.length > 0 ? buildTerrainBackdrop(sim, 220) : null,
      _gridOff: null,
      _layout: null,
    };

    const metricLabel = (m) =>
      m === 'mil'
        ? t('recap_metric_mil')
        : m === 'pop'
        ? t('recap_metric_pop')
        : m === 'eco'
        ? t('recap_metric_eco')
        : t('recap_metric_power');

    containerEl.innerHTML = `
      <div class="recap-heatmap-wrap">
        <div class="recap-toolbar">
          <div class="recap-pill-group" role="group" aria-label="View Mode">
            <button type="button" class="recap-pill active" data-rview="ribbon">📊 ${escapeHtml(t('recap_view_ribbon'))}</button>
            <button type="button" class="recap-pill" data-rview="matrix">🔥 ${escapeHtml(t('recap_view_matrix'))}</button>
          </div>
          <div class="recap-pill-group" role="group" aria-label="Metric">
            <button type="button" class="recap-pill active" data-rmetric="pw">${escapeHtml(t('recap_metric_power'))}</button>
            <button type="button" class="recap-pill" data-rmetric="mil">${escapeHtml(t('recap_metric_mil'))}</button>
            <button type="button" class="recap-pill" data-rmetric="pop">${escapeHtml(t('recap_metric_pop'))}</button>
            <button type="button" class="recap-pill" data-rmetric="eco">${escapeHtml(t('recap_metric_eco'))}</button>
          </div>
        </div>

        <div class="recap-chart-card">
          <div class="recap-chart-caption">
            <span id="recap-chart-title">${escapeHtml(t('recap_timeline_heading'))}</span>
            <span class="recap-chart-hint">${escapeHtml(t('recap_scrub_hint'))}</span>
          </div>
          <canvas id="recap-timeline-canvas" class="recap-timeline-canvas"></canvas>
          <div class="recap-inspector-bar" id="recap-inspector-bar"></div>
        </div>

        <div class="recap-legend" id="recap-legend"></div>

        ${
          frames.length > 0
            ? `
          <div class="recap-spatial-card">
            <div class="recap-spatial-left">
              <canvas id="recap-spatial-canvas" class="recap-spatial-canvas" width="220" height="220"></canvas>
            </div>
            <div class="recap-spatial-right">
              <div class="recap-spatial-head">
                <div>
                  <div class="recap-spatial-title">🗺️ ${escapeHtml(t('recap_spatial_title'))}</div>
                  <div class="recap-spatial-sub">${escapeHtml(t('recap_spatial_sub'))}</div>
                </div>
                <button type="button" class="btn-ghost recap-play-btn" id="recap-spatial-play">▶ ${escapeHtml(t('recap_replay'))}</button>
              </div>
              <div class="recap-scrubber-row">
                <span class="recap-scrub-time" id="recap-scrub-cur">${formatTime(frames[state.spatialIdx].t)}</span>
                <input type="range" id="recap-spatial-slider" class="recap-slider" min="0" max="${Math.max(0, frames.length - 1)}" value="${state.spatialIdx}" />
                <span class="recap-scrub-time">${formatTime(frames[frames.length - 1].t)}</span>
              </div>
              <div class="recap-moment-grid" id="recap-moment-grid"></div>
            </div>
          </div>
        `
            : ''
        }
      </div>
    `;

    const elTimelineCanvas = containerEl.querySelector('#recap-timeline-canvas');
    const elInspector = containerEl.querySelector('#recap-inspector-bar');
    const elLegend = containerEl.querySelector('#recap-legend');
    const elSpatialCanvas = containerEl.querySelector('#recap-spatial-canvas');
    const elSpatialSlider = containerEl.querySelector('#recap-spatial-slider');
    const elSpatialPlay = containerEl.querySelector('#recap-spatial-play');
    const elScrubCur = containerEl.querySelector('#recap-scrub-cur');
    const elMomentGrid = containerEl.querySelector('#recap-moment-grid');

    function syncSpatialToTime(tSec) {
      if (frames.length === 0) return;
      let best = 0;
      let bestDist = Infinity;
      for (let i = 0; i < frames.length; i++) {
        const d = Math.abs(frames[i].t - tSec);
        if (d < bestDist) {
          bestDist = d;
          best = i;
        }
      }
      state.spatialIdx = best;
      if (elSpatialSlider) elSpatialSlider.value = String(best);
      if (elScrubCur) elScrubCur.textContent = formatTime(frames[best].t);
    }

    function syncTimelineToTime(tSec) {
      let best = 0;
      let bestDist = Infinity;
      for (let i = 0; i < history.length; i++) {
        const d = Math.abs(history[i].t - tSec);
        if (d < bestDist) {
          bestDist = d;
          best = i;
        }
      }
      state.hoverIdx = best;
    }

    function renderInspector() {
      if (!elInspector) return;
      const sample = history[Math.max(0, Math.min(history.length - 1, state.hoverIdx))];
      const arr = getMetricArray(sample, state.metric);
      let total = 0;
      for (let i = 0; i < arr.length; i++) total += Math.max(0, Number(arr[i]) || 0);

      const items = order.map((pIdx) => {
        const p = players[pIdx];
        const val = Math.max(0, Number(arr[pIdx]) || 0);
        const pct = total > 0 ? Math.round((val / total) * 100) : 0;
        const popVal = (sample.pop && sample.pop[pIdx]) || 0;
        const bldVal = (sample.bld && sample.bld[pIdx]) || 0;
        const col = p && p.color ? p.color.hex : '#c9a24b';
        const isSpot = state.spotlightIdx === pIdx;
        return `<span class="recap-insp-chip${isSpot ? ' active' : ''}" data-pidx="${pIdx}">
          <span class="pop-dot" style="background:${col}"></span>
          <strong>${escapeHtml(p.name)}</strong>
          <span class="recap-insp-pct">${pct}%</span>
          <span class="muted">(${val.toLocaleString()} · 👥${popVal} · 🏛️${bldVal})</span>
        </span>`;
      });

      elInspector.innerHTML = `
        <span class="recap-insp-time">⏱ ${formatTime(sample.t)} · ${escapeHtml(metricLabel(state.metric))}</span>
        <div class="recap-insp-list">${items.join('')}</div>
      `;

      if (elMomentGrid) {
        // Show top power share bars at the scrubbed moment
        const bars = order
          .map((pIdx) => {
            const p = players[pIdx];
            const val = Math.max(0, Number(sample.pw && sample.pw[pIdx]) || 0);
            let pwTot = 0;
            for (let i = 0; i < players.length; i++) pwTot += Math.max(0, Number(sample.pw && sample.pw[i]) || 0);
            const pct = pwTot > 0 ? Math.round((val / pwTot) * 100) : 0;
            const col = p && p.color ? p.color.hex : '#c9a24b';
            return `<div class="recap-bar-row">
              <div class="recap-bar-label">
                <span class="pop-dot" style="background:${col}"></span>
                <span>${escapeHtml(p.name)}</span>
                <strong style="margin-left:auto">${pct}%</strong>
              </div>
              <div class="recap-bar-track"><div class="recap-bar-fill" style="width:${pct}%;background:${col}"></div></div>
            </div>`;
          })
          .join('');
        elMomentGrid.innerHTML = bars;
      }
    }

    function renderLegend() {
      if (!elLegend) return;
      const last = history[history.length - 1];
      elLegend.innerHTML = order
        .map((pIdx) => {
          const p = players[pIdx];
          const col = p && p.color ? p.color.hex : '#c9a24b';
          const soc = p.society && I18N() ? I18N().societyName(p.society.id) : p.society ? p.society.name : '';
          const isWin =
            (sim.matchWinningTeam != null && p.team === sim.matchWinningTeam) ||
            (sim.matchWinnerSlot != null && p.slot === sim.matchWinnerSlot);
          const isMe = p.slot === mySlot;
          const endPw = (last && last.pw && last.pw[pIdx]) || 0;
          const peakPct = peakShareByIdx[pIdx] || 0;
          const isSpot = state.spotlightIdx === pIdx;
          const statusIcon = isWin ? '👑 ' : p.eliminated || endPw === 0 ? '☠ ' : '';
          return `<button type="button" class="recap-legend-pill${isSpot ? ' active' : ''}${isMe ? ' is-me' : ''}" data-pidx="${pIdx}">
            <span class="pop-dot" style="background:${col}"></span>
            <span>${statusIcon}<strong>${escapeHtml(p.name)}</strong> <span class="muted">(${escapeHtml(soc)})</span></span>
            <span class="recap-legend-meta">${escapeHtml(t('recap_peak_share', { pct: peakPct }))}</span>
          </button>`;
        })
        .join('');

      elLegend.querySelectorAll('.recap-legend-pill').forEach((btn) => {
        btn.addEventListener('click', () => {
          const idx = Number(btn.dataset.pidx);
          state.spotlightIdx = state.spotlightIdx === idx ? null : idx;
          renderAll();
        });
      });
    }

    function renderAll() {
      if (elTimelineCanvas) drawMainTimelineCanvas(elTimelineCanvas, state);
      if (elSpatialCanvas && frames.length > 0) drawSpatialHeatmap(elSpatialCanvas, state);
      renderInspector();
      renderLegend();
    }

    function stopReplay() {
      state.playing = false;
      if (state.playTimer) {
        clearInterval(state.playTimer);
        state.playTimer = null;
      }
      if (elSpatialPlay) elSpatialPlay.textContent = `▶ ${t('recap_replay')}`;
    }

    function startReplay() {
      if (frames.length <= 1) return;
      stopReplay();
      state.playing = true;
      if (state.spatialIdx >= frames.length - 1) state.spatialIdx = 0;
      if (elSpatialPlay) elSpatialPlay.textContent = `⏸ ${t('recap_pause')}`;
      const stepMs = Math.max(140, Math.min(480, Math.round(5200 / frames.length)));
      state.playTimer = setInterval(() => {
        if (!state.playing) return;
        state.spatialIdx += 1;
        if (state.spatialIdx >= frames.length) {
          state.spatialIdx = frames.length - 1;
          stopReplay();
        }
        if (elSpatialSlider) elSpatialSlider.value = String(state.spatialIdx);
        if (elScrubCur) elScrubCur.textContent = formatTime(frames[state.spatialIdx].t);
        syncTimelineToTime(frames[state.spatialIdx].t);
        renderAll();
      }, stepMs);
      renderAll();
    }

    // View & Metric toggle bindings
    containerEl.querySelectorAll('[data-rview]').forEach((btn) => {
      btn.addEventListener('click', () => {
        state.viewMode = btn.dataset.rview === 'matrix' ? 'matrix' : 'ribbon';
        containerEl.querySelectorAll('[data-rview]').forEach((b) => b.classList.toggle('active', b === btn));
        renderAll();
      });
    });

    containerEl.querySelectorAll('[data-rmetric]').forEach((btn) => {
      btn.addEventListener('click', () => {
        state.metric = btn.dataset.rmetric || 'pw';
        containerEl.querySelectorAll('[data-rmetric]').forEach((b) => b.classList.toggle('active', b === btn));
        renderAll();
      });
    });

    // Pointer hover & touch drag scrubbing on main timeline canvas
    const handlePointerScrub = (ev) => {
      if (!elTimelineCanvas || !state._layout) return;
      const rect = elTimelineCanvas.getBoundingClientRect();
      const x = ev.clientX - rect.left;
      const { padL, w, nS } = state._layout;
      const frac = Math.max(0, Math.min(1, (x - padL) / Math.max(1, w)));
      const idx = Math.round(frac * (nS - 1));
      if (idx !== state.hoverIdx) {
        stopReplay();
        state.hoverIdx = idx;
        syncSpatialToTime(history[idx].t);
        renderAll();
      }
    };

    if (elTimelineCanvas) {
      elTimelineCanvas.addEventListener('pointermove', handlePointerScrub);
      elTimelineCanvas.addEventListener('pointerdown', handlePointerScrub);
    }

    if (elSpatialSlider) {
      elSpatialSlider.addEventListener('input', () => {
        stopReplay();
        state.spatialIdx = Math.max(0, Math.min(frames.length - 1, Number(elSpatialSlider.value) || 0));
        if (elScrubCur) elScrubCur.textContent = formatTime(frames[state.spatialIdx].t);
        syncTimelineToTime(frames[state.spatialIdx].t);
        renderAll();
      });
    }

    if (elSpatialPlay) {
      elSpatialPlay.addEventListener('click', () => {
        if (state.playing) stopReplay();
        else startReplay();
      });
    }

    const onResize = () => renderAll();
    window.addEventListener('resize', onResize);

    activeCleanup = () => {
      stopReplay();
      window.removeEventListener('resize', onResize);
    };

    renderAll();
  }

  return {
    renderMiniTimeline,
    mountRecapHeatmap,
    unmount,
  };
})();
