/* =========================================================
   DermaTone AI — client-side skin analysis
   All image analysis happens in-browser via <canvas> pixel
   sampling. No image data ever leaves the device.
   ========================================================= */

(() => {
  "use strict";

  /* ---------------- Tone scale (10 shades, lightest -> deepest) ---------------- */
  const TONE_SCALE = [
    { hex: "#f4ddc4", name: "Porcelain" },
    { hex: "#eccaa3", name: "Fair" },
    { hex: "#dcae82", name: "Light Medium" },
    { hex: "#c8945f", name: "Medium" },
    { hex: "#b17c49", name: "Medium Deep" },
    { hex: "#9a6539", name: "Caramel" },
    { hex: "#7d502f", name: "Deep" },
    { hex: "#623c22", name: "Deep Espresso" },
    { hex: "#452a18", name: "Rich Ebony" },
    { hex: "#2c1a0f", name: "Deepest Ebony" },
  ];

  function classifyTone(avgLuminance) {
    const min = 25, max = 235;
    const clamped = Math.min(max, Math.max(min, avgLuminance));
    let idx = Math.round(((max - clamped) / (max - min)) * (TONE_SCALE.length - 1));
    idx = Math.min(TONE_SCALE.length - 1, Math.max(0, idx));
    return { index: idx, ...TONE_SCALE[idx] };
  }

  /* ---------------- DOM refs ---------------- */
  const uploadZone = document.getElementById("upload-zone");
  const fileInput = document.getElementById("file-input");
  const previewBlock = document.getElementById("preview-block");
  const previewCanvas = document.getElementById("preview-canvas");
  const analyzeBtn = document.getElementById("analyze-btn");
  const retakeBtn = document.getElementById("retake-btn");
  const analyzeProgress = document.getElementById("analyze-progress");
  const progressFill = document.getElementById("progress-fill");
  const progressLabel = document.getElementById("progress-label");

  const resultsEmpty = document.getElementById("results-empty");
  const resultsContent = document.getElementById("results-content");
  const toneChip = document.getElementById("tone-chip");
  const toneLabel = document.getElementById("tone-label");
  const toneDesc = document.getElementById("tone-desc");
  const concernGrid = document.getElementById("concern-grid");
  const upsellBanner = document.getElementById("upsell-banner");
  const routineAm = document.getElementById("routine-am");
  const routinePm = document.getElementById("routine-pm");

  const toneScalePreview = document.getElementById("tone-scale-preview");
  const toast = document.getElementById("toast");
  const demoFlag = document.getElementById("demo-flag");
  const exitPremiumBtn = document.getElementById("exit-premium");

  const premiumModal = document.getElementById("premium-modal");
  const modalClose = document.getElementById("modal-close");
  const confirmUpgradeBtn = document.getElementById("confirm-upgrade-btn");
  const upsellBtn = document.getElementById("upsell-btn");
  const pricingUpgradeBtn = document.getElementById("pricing-upgrade-btn");

  let currentImage = null;
  let lastMetrics = null;

  /* ---------------- Premium state ---------------- */
  function isPremium() {
    return localStorage.getItem("dermatone_premium") === "true";
  }
  function setPremium(on) {
    localStorage.setItem("dermatone_premium", on ? "true" : "false");
    demoFlag.classList.toggle("hidden", !on);
    if (lastMetrics) renderResults(lastMetrics);
  }

  /* ---------------- Toast ---------------- */
  let toastTimer = null;
  function showToast(msg) {
    toast.textContent = msg;
    toast.classList.add("show");
    clearTimeout(toastTimer);
    toastTimer = setTimeout(() => toast.classList.remove("show"), 2600);
  }

  /* ---------------- Tone scale preview swatches ---------------- */
  function renderToneScalePreview() {
    toneScalePreview.innerHTML = "";
    TONE_SCALE.forEach((t) => {
      const el = document.createElement("div");
      el.className = "tone-swatch";
      el.style.background = t.hex;
      el.title = t.name;
      toneScalePreview.appendChild(el);
    });
  }

  /* ---------------- Upload handling ---------------- */
  function openFileDialog() {
    fileInput.click();
  }
  uploadZone.addEventListener("click", openFileDialog);
  uploadZone.addEventListener("dragover", (e) => {
    e.preventDefault();
    uploadZone.classList.add("dragover");
  });
  uploadZone.addEventListener("dragleave", () => uploadZone.classList.remove("dragover"));
  uploadZone.addEventListener("drop", (e) => {
    e.preventDefault();
    uploadZone.classList.remove("dragover");
    const file = e.dataTransfer.files && e.dataTransfer.files[0];
    if (file) handleFile(file);
  });
  fileInput.addEventListener("change", () => {
    const file = fileInput.files && fileInput.files[0];
    if (file) handleFile(file);
  });

  function handleFile(file) {
    if (!file.type.startsWith("image/")) {
      showToast("Please choose an image file.");
      return;
    }
    const reader = new FileReader();
    reader.onload = (e) => {
      const img = new Image();
      img.onload = () => showPreview(img);
      img.onerror = () => showToast("Could not read that image.");
      img.src = e.target.result;
    };
    reader.readAsDataURL(file);
  }

  function drawImageCover(ctx, img, destW, destH) {
    const iw = img.naturalWidth || img.width;
    const ih = img.naturalHeight || img.height;
    const destRatio = destW / destH;
    const srcRatio = iw / ih;
    let sx, sy, sw, sh;
    if (srcRatio > destRatio) {
      sh = ih;
      sw = ih * destRatio;
      sx = (iw - sw) / 2;
      sy = 0;
    } else {
      sw = iw;
      sh = iw / destRatio;
      sx = 0;
      sy = (ih - sh) / 2;
    }
    ctx.clearRect(0, 0, destW, destH);
    ctx.drawImage(img, sx, sy, sw, sh, 0, 0, destW, destH);
  }

  function showPreview(img) {
    currentImage = img;
    uploadZone.classList.add("hidden");
    previewBlock.classList.remove("hidden");
    previewCanvas.width = 480;
    previewCanvas.height = 640;
    const ctx = previewCanvas.getContext("2d");
    drawImageCover(ctx, img, previewCanvas.width, previewCanvas.height);
    analyzeProgress.classList.add("hidden");
    progressFill.style.width = "0%";
  }

  retakeBtn.addEventListener("click", () => {
    currentImage = null;
    lastMetrics = null;
    fileInput.value = "";
    previewBlock.classList.add("hidden");
    uploadZone.classList.remove("hidden");
    resultsContent.classList.add("hidden");
    resultsEmpty.classList.remove("hidden");
  });

  document.getElementById("rescan-btn").addEventListener("click", () => retakeBtn.click());

  /* ---------------- Pixel analysis ---------------- */
  function luminance(r, g, b) {
    return 0.2126 * r + 0.7152 * g + 0.0722 * b;
  }

  function computeMetrics(img) {
    const size = 160;
    const canvas = document.createElement("canvas");
    canvas.width = size;
    canvas.height = size;
    const ctx = canvas.getContext("2d");

    // Cover-crop to a square, then trim margins to approximate the
    // face-guide region (avoid background pixels at the edges).
    const iw = img.naturalWidth || img.width;
    const ih = img.naturalHeight || img.height;
    const srcSize = Math.min(iw, ih);
    let sx = (iw - srcSize) / 2;
    let sy = (ih - srcSize) / 2;
    let sw = srcSize, sh = srcSize;
    sx += sw * 0.12;
    sy += sh * 0.1;
    sw *= 0.76;
    sh *= 0.8;
    ctx.drawImage(img, sx, sy, sw, sh, 0, 0, size, size);

    const data = ctx.getImageData(0, 0, size, size).data;

    const grid = 16;
    const patch = size / grid;
    const patchLum = [];
    const patchR = [];
    const patchStd = [];
    let sumR = 0, sumG = 0, sumB = 0, pixelCount = 0;

    for (let gy = 0; gy < grid; gy++) {
      for (let gx = 0; gx < grid; gx++) {
        let r = 0, g = 0, b = 0, n = 0;
        const lums = [];
        for (let y = gy * patch; y < gy * patch + patch; y++) {
          for (let x = gx * patch; x < gx * patch + patch; x++) {
            const i = (y * size + x) * 4;
            const pr = data[i], pg = data[i + 1], pb = data[i + 2];
            r += pr; g += pg; b += pb; n++;
            lums.push(luminance(pr, pg, pb));
            sumR += pr; sumG += pg; sumB += pb; pixelCount++;
          }
        }
        r /= n; g /= n; b /= n;
        const meanLum = lums.reduce((a, v) => a + v, 0) / lums.length;
        const variance = lums.reduce((a, v) => a + (v - meanLum) * (v - meanLum), 0) / lums.length;
        patchLum.push(meanLum);
        patchR.push(r / (g + 1));
        patchStd.push(Math.sqrt(variance));
      }
    }

    const avgR = sumR / pixelCount, avgG = sumG / pixelCount, avgB = sumB / pixelCount;
    const avgLum = luminance(avgR, avgG, avgB);

    const sortedLum = [...patchLum].sort((a, b) => a - b);
    const medianLum = sortedLum[Math.floor(sortedLum.length / 2)];
    const darkPatches = patchLum.filter((l) => l < medianLum * 0.82).length;
    const hyperpigScore = clamp(Math.round((darkPatches / patchLum.length) * 220), 0, 100);

    const baselineRatio = avgR / (avgG + 1);
    const redPatches = patchR.filter((ratio) => ratio > baselineRatio * 1.05).length;
    const rednessScore = clamp(Math.round((redPatches / patchR.length) * 180), 0, 100);

    const avgStd = patchStd.reduce((a, v) => a + v, 0) / patchStd.length;
    const textureScore = clamp(Math.round(((avgStd - 8) / (34 - 8)) * 100), 0, 100);

    const shinePatches = patchLum.filter((l) => l > 205).length;
    const shineRatio = shinePatches / patchLum.length;
    const oilDrynessScore = clamp(Math.round(shineRatio * 260), 0, 100); // 0=dry leaning, 100=oily leaning

    return {
      avgLum,
      tone: classifyTone(avgLum),
      hyperpigScore,
      rednessScore,
      textureScore,
      oilDrynessScore,
    };
  }

  function clamp(v, min, max) {
    return Math.min(max, Math.max(min, v));
  }

  function levelFor(score) {
    if (score < 34) return "low";
    if (score < 67) return "moderate";
    return "high";
  }

  /* ---------------- Analyze flow ---------------- */
  analyzeBtn.addEventListener("click", () => {
    if (!currentImage) return;
    analyzeProgress.classList.remove("hidden");
    analyzeBtn.disabled = true;

    const labels = ["Reading skin tone…", "Scanning for dark spots & redness…", "Measuring texture…", "Building your routine…"];
    let step = 0;
    progressFill.style.width = "6%";
    progressLabel.textContent = labels[0];

    const metrics = computeMetrics(currentImage);

    const interval = setInterval(() => {
      step++;
      progressFill.style.width = Math.min(100, (step / labels.length) * 100) + "%";
      progressLabel.textContent = labels[Math.min(step, labels.length - 1)];
      if (step >= labels.length) {
        clearInterval(interval);
        setTimeout(() => {
          lastMetrics = metrics;
          renderResults(metrics);
          analyzeBtn.disabled = false;
        }, 250);
      }
    }, 260);
  });

  /* ---------------- Concern + routine content ---------------- */
  const NOTES = {
    hyperpigmentation: {
      low: "Fairly even tone — little dark-mark buildup detected in this photo.",
      moderate: "Some uneven patches detected, likely post-breakout marks or sun-related unevenness.",
      high: "Noticeable dark spots/patches detected. A brightening routine with daily SPF will help most here.",
    },
    redness: {
      low: "Little to no excess redness or irritation detected.",
      moderate: "Some localized redness detected — possibly active breakouts or reactive spots.",
      high: "Significant redness detected. Favor calming actives and go easy on exfoliation for now.",
    },
    texture: {
      low: "Surface reads smooth and even in this photo.",
      moderate: "Some texture or unevenness detected — gentle, regular exfoliation should help.",
      high: "Noticeable roughness or bumpiness detected — a consistent gentle-exfoliation routine is recommended.",
    },
  };

  function oilDryMeta(score) {
    if (score > 62) return { text: "Leans Oily", pill: "moderate", note: "Skin reads shinier/oilier in this photo — look for oil-control, non-comedogenic formulas." };
    if (score < 38) return { text: "Leans Dry", pill: "moderate", note: "Skin reads drier/duller in this photo — prioritize barrier-repair, ceramide-rich moisturizer." };
    return { text: "Balanced", pill: "low", note: "Oil and hydration look fairly balanced in this photo." };
  }

  function buildConcerns(m) {
    const hp = { key: "hyperpigmentation", title: "Hyperpigmentation & Dark Spots", score: m.hyperpigScore, pill: levelFor(m.hyperpigScore), note: NOTES.hyperpigmentation[levelFor(m.hyperpigScore)] };
    const rd = { key: "redness", title: "Redness & Irritation", score: m.rednessScore, pill: levelFor(m.rednessScore), note: NOTES.redness[levelFor(m.rednessScore)] };
    const tx = { key: "texture", title: "Texture & Smoothness", score: m.textureScore, pill: levelFor(m.textureScore), note: NOTES.texture[levelFor(m.textureScore)] };
    const od = oilDryMeta(m.oilDrynessScore);
    const oil = { key: "oilDry", title: "Oiliness / Dryness Balance", score: Math.abs(m.oilDrynessScore - 50) * 2, pill: od.pill, pillText: od.text, note: od.note };
    return [hp, rd, tx, oil];
  }

  function buildRoutine(concerns, tone) {
    const byKey = Object.fromEntries(concerns.map((c) => [c.key, c]));
    const oily = byKey.oilDry.pillText === "Leans Oily";
    const dry = byKey.oilDry.pillText === "Leans Dry";
    const hpHigh = byKey.hyperpigmentation.pill !== "low";
    const rdHigh = byKey.redness.pill !== "low";
    const txHigh = byKey.texture.pill !== "low";

    const moisturizer = oily
      ? { title: "Oil-Free Gel Moisturizer", detail: "Lightweight, non-comedogenic hydration that won't add extra shine.", ing: ["Niacinamide", "Hyaluronic Acid"] }
      : dry
      ? { title: "Ceramide-Rich Cream", detail: "Richer barrier-repair moisturizer to fight tightness and ashiness.", ing: ["Ceramides", "Shea Butter"] }
      : { title: "Lightweight Lotion", detail: "Balanced daily hydration for combination/normal skin.", ing: ["Hyaluronic Acid", "Panthenol"] };

    const amBase = [
      { title: "Gentle Cleanser", detail: "Sulfate-free, pH-balanced — avoids stripping skin or triggering rebound oiliness.", ing: ["Ceramides", "Glycerin"], premium: false },
      { title: moisturizer.title, detail: moisturizer.detail, ing: moisturizer.ing, premium: false },
      { title: "Broad-Spectrum SPF 30+", detail: "Daily, non-negotiable — melanin helps but doesn't fully block UV damage or dark-mark formation.", ing: ["Zinc Oxide", "Iron Oxides"], premium: false },
    ];
    const amExtra = [];
    if (hpHigh) amExtra.push({ title: "Vitamin C Serum", detail: "Antioxidant + brightening step, applied before moisturizer, to help fade dark marks over time.", ing: ["Vitamin C", "Ferulic Acid"], premium: true });

    const pmBase = [
      { title: "Cleanser (double-cleanse if wearing SPF/makeup)", detail: "Balm or oil cleanse first, then your gentle cleanser.", ing: ["Ceramides"], premium: false },
      { title: moisturizer.title, detail: "Same core moisturizer, layered after treatment steps.", ing: moisturizer.ing, premium: false },
    ];
    const pmExtra = [];
    if (hpHigh) pmExtra.push({ title: "Azelaic Acid or Alpha Arbutin", detail: "Alternate nights — targets dark marks with less irritation risk than harsher brighteners.", ing: ["Azelaic Acid", "Alpha Arbutin"], premium: true });
    if (rdHigh) pmExtra.push({ title: "Calming Serum", detail: "Use on nights you skip actives — soothes reactive or irritated-looking areas.", ing: ["Centella Asiatica", "Panthenol"], premium: true });
    if (txHigh) pmExtra.push({ title: "Gentle Chemical Exfoliant", detail: "1–2x/week — smooths texture without the micro-tears that trigger dark marks on deeper skin.", ing: ["Mandelic Acid", "Lactic Acid"], premium: true });
    if (hpHigh || txHigh) pmExtra.push({ title: "Retinoid", detail: "2–3x/week, build up slowly — improves both tone and texture over months.", ing: ["Retinol", "Bakuchiol (gentler alt.)"], premium: true });
    if (dry) pmExtra.push({ title: "Facial Oil", detail: "A few drops pressed in last to seal in moisture overnight.", ing: ["Squalane", "Rosehip Oil"], premium: true });
    if (amExtra.length === 0 && pmExtra.length === 0) {
      pmExtra.push({ title: "Niacinamide Serum", detail: "General maintenance step for tone and pore appearance.", ing: ["Niacinamide"], premium: true });
    }

    return { amBase, amExtra, pmBase, pmExtra };
  }

  /* ---------------- Rendering ---------------- */
  function renderConcernCard(c, isTop, premium) {
    const locked = !premium && !isTop;
    const pillText = c.pillText || c.pill;
    return `
      <div class="concern-card ${locked ? "locked" : ""}">
        <div class="concern-top">
          <h5>${c.title}</h5>
          <span class="pill ${c.pill}">${pillText}</span>
        </div>
        <div class="bar-track"><div class="bar-fill" style="width:${c.score}%"></div></div>
        <p class="note">${c.note}</p>
      </div>
      ${locked ? `<div class="lock-overlay"><div class="lock-icon">🔒</div></div>` : ""}
    `;
  }

  function renderRoutineStep(step, i) {
    return `
      <div class="routine-step">
        <div class="num">${i + 1}</div>
        <div>
          <h6>${step.title}</h6>
          <p>${step.detail}</p>
          <div class="ing-tags">${step.ing.map((t) => `<span class="ing-tag">${t}</span>`).join("")}</div>
        </div>
      </div>
    `;
  }

  function renderResults(m) {
    resultsEmpty.classList.add("hidden");
    resultsContent.classList.remove("hidden");

    toneChip.style.background = m.tone.hex;
    toneLabel.textContent = m.tone.name;
    toneDesc.textContent = `Shade ${m.tone.index + 1} of 10 on our tone scale.`;

    const concerns = buildConcerns(m);
    const topConcern = [...concerns].sort((a, b) => b.score - a.score)[0];
    const premium = isPremium();

    // Wrap each card render with position:relative container so lock overlay positions correctly
    concernGrid.innerHTML = concerns
      .map((c) => `<div class="premium-blur-wrap">${renderConcernCard(c, c.key === topConcern.key, premium)}</div>`)
      .join("");

    upsellBanner.classList.toggle("hidden", premium);

    const routine = buildRoutine(concerns, m.tone);

    let amHtml = routine.amBase.map((s, i) => renderRoutineStep(s, i)).join("");
    let pmHtml = routine.pmBase.map((s, i) => renderRoutineStep(s, i)).join("");

    if (premium) {
      amHtml += routine.amExtra.map((s, i) => renderRoutineStep(s, routine.amBase.length + i)).join("");
      pmHtml += routine.pmExtra.map((s, i) => renderRoutineStep(s, routine.pmBase.length + i)).join("");
    } else {
      const lockedCount = routine.amExtra.length + routine.pmExtra.length;
      if (lockedCount > 0) {
        const lockedRow = `
          <div class="routine-step">
            <div class="num">🔒</div>
            <div>
              <h6>${lockedCount} more targeted step${lockedCount > 1 ? "s" : ""}</h6>
              <p>Included in Premium — matched to your specific concern breakdown.</p>
            </div>
          </div>`;
        if (routine.amExtra.length) amHtml += lockedRow;
        else pmHtml += lockedRow;
      }
    }

    routineAm.innerHTML = amHtml;
    routinePm.innerHTML = pmHtml;

    resultsContent.scrollIntoView({ behavior: "smooth", block: "nearest" });
  }

  /* ---------------- Premium modal ---------------- */
  function openModal() {
    premiumModal.classList.remove("hidden");
  }
  function closeModal() {
    premiumModal.classList.add("hidden");
  }
  upsellBtn.addEventListener("click", openModal);
  pricingUpgradeBtn.addEventListener("click", openModal);
  modalClose.addEventListener("click", closeModal);
  premiumModal.addEventListener("click", (e) => {
    if (e.target === premiumModal) closeModal();
  });
  confirmUpgradeBtn.addEventListener("click", () => {
    setPremium(true);
    closeModal();
    showToast("Premium (demo) unlocked — your full report is ready below.");
  });
  exitPremiumBtn.addEventListener("click", () => {
    setPremium(false);
    showToast("Exited Premium demo mode.");
  });

  /* ---------------- Print / download ---------------- */
  document.getElementById("print-btn").addEventListener("click", () => window.print());

  /* ---------------- FAQ accordion ---------------- */
  document.querySelectorAll(".faq-item").forEach((item) => {
    item.querySelector(".faq-q").addEventListener("click", () => {
      item.classList.toggle("open");
    });
  });

  /* ---------------- Mobile nav toggle (simple show/hide) ---------------- */
  const navToggle = document.querySelector(".nav-toggle");
  const navLinks = document.querySelector(".nav-links");
  if (navToggle) {
    navToggle.addEventListener("click", () => {
      const showing = navLinks.style.display === "flex";
      navLinks.style.display = showing ? "none" : "flex";
      navLinks.style.flexDirection = "column";
      navLinks.style.position = "absolute";
      navLinks.style.top = "62px";
      navLinks.style.right = "20px";
      navLinks.style.background = "#241238";
      navLinks.style.border = "1px solid rgba(255,255,255,0.12)";
      navLinks.style.borderRadius = "14px";
      navLinks.style.padding = "16px 22px";
      navLinks.style.gap = "14px";
    });
  }

  /* ---------------- Init ---------------- */
  renderToneScalePreview();
  if (isPremium()) demoFlag.classList.remove("hidden");
})();
