(() => {
  "use strict";

  const CONFIG = Object.freeze({
    width: 1280,
    height: 720,
    maxDelta: 0.05,
    particleCount: 30,
    button: { x: 458, y: 584, width: 364, height: 54 },
  });

  const canvas = document.querySelector("#game-canvas");
  const status = document.querySelector("#game-status");
  const context = canvas?.getContext("2d");
  if (!canvas || !context || !status) {
    throw new Error("Bonsai Spectroscope could not initialize its canvas.");
  }

  const reducedMotion = window.matchMedia("(prefers-reduced-motion: reduce)").matches;
  const keysDown = new Set();
  const keysPressed = new Set();
  const input = {
    pointer: { x: -1, y: -1, down: false, justPressed: false },
  };
  const state = {
    scene: "title",
    elapsed: 0,
    particles: [],
  };

  function resizeCanvas() {
    const bounds = canvas.getBoundingClientRect();
    const pixelRatio = Math.min(window.devicePixelRatio || 1, 3);
    const pixelWidth = Math.max(1, Math.round(bounds.width * pixelRatio));
    const pixelHeight = Math.max(1, Math.round(bounds.height * pixelRatio));
    if (canvas.width !== pixelWidth || canvas.height !== pixelHeight) {
      canvas.width = pixelWidth;
      canvas.height = pixelHeight;
    }
    context.setTransform(
      canvas.width / CONFIG.width,
      0,
      0,
      canvas.height / CONFIG.height,
      0,
      0,
    );
  }

  function pointerPosition(event) {
    const bounds = canvas.getBoundingClientRect();
    input.pointer.x = ((event.clientX - bounds.left) / bounds.width) * CONFIG.width;
    input.pointer.y = ((event.clientY - bounds.top) / bounds.height) * CONFIG.height;
  }

  function isInsideButton(x, y) {
    const { button } = CONFIG;
    return (
      x >= button.x &&
      x <= button.x + button.width &&
      y >= button.y &&
      y <= button.y + button.height
    );
  }

  canvas.addEventListener("pointermove", pointerPosition);
  canvas.addEventListener("pointerleave", () => {
    if (!input.pointer.down) {
      input.pointer.x = -1;
      input.pointer.y = -1;
    }
  });
  canvas.addEventListener("pointerdown", (event) => {
    if (event.button !== 0) return;
    pointerPosition(event);
    canvas.focus();
    canvas.setPointerCapture(event.pointerId);
    input.pointer.down = true;
    input.pointer.justPressed = true;
    event.preventDefault();
  });
  canvas.addEventListener("pointerup", (event) => {
    pointerPosition(event);
    input.pointer.down = false;
  });
  canvas.addEventListener("pointercancel", () => {
    input.pointer.down = false;
  });

  window.addEventListener("keydown", (event) => {
    if (["Enter", "Space", "Escape"].includes(event.code)) {
      event.preventDefault();
    }
    if (!event.repeat) keysPressed.add(event.code);
    keysDown.add(event.code);
  });
  window.addEventListener("keyup", (event) => keysDown.delete(event.code));
  window.addEventListener("blur", () => {
    keysDown.clear();
    keysPressed.clear();
    input.pointer.down = false;
  });
  window.addEventListener("resize", resizeCanvas);
  window.visualViewport?.addEventListener("resize", resizeCanvas);
  resizeCanvas();

  function makeParticles() {
    let seed = 74631;
    const random = () => {
      seed = (seed * 16807) % 2147483647;
      return (seed - 1) / 2147483646;
    };
    return Array.from({ length: CONFIG.particleCount }, () => ({
      x: 80 + random() * 1120,
      y: 210 + random() * 340,
      size: 2 + random() * 3,
      speed: 5 + random() * 11,
      sway: random() * Math.PI * 2,
      leaf: random() > 0.56,
      opacity: 0.22 + random() * 0.38,
    }));
  }
  state.particles = makeParticles();

  function enterScene(scene) {
    if (state.scene === scene) return;
    state.scene = scene;
    status.textContent =
      scene === "garden"
        ? "The garden is open. Press Escape to return to the title."
        : "Returned to the Bonsai Spectroscope title.";
  }

  function update(deltaTime) {
    if (keysPressed.has("Escape") && state.scene === "garden") {
      enterScene("title");
    } else if (
      (keysPressed.has("Enter") || keysPressed.has("Space")) &&
      state.scene === "title"
    ) {
      enterScene("garden");
    }

    if (
      input.pointer.justPressed &&
      isInsideButton(input.pointer.x, input.pointer.y)
    ) {
      enterScene(state.scene === "title" ? "garden" : "title");
    }

    if (!reducedMotion) {
      state.elapsed += deltaTime;
      for (const particle of state.particles) {
        particle.y -= particle.speed * deltaTime;
        if (particle.y < 205) {
          particle.y = 545;
          particle.x = 80 + Math.random() * 1120;
        }
      }
    }

    keysPressed.clear();
    input.pointer.justPressed = false;
  }

  function drawBackground() {
    const sky = context.createLinearGradient(0, 0, 0, 530);
    sky.addColorStop(0, "#172a27");
    sky.addColorStop(0.58, "#294438");
    sky.addColorStop(1, "#687554");
    context.fillStyle = sky;
    context.fillRect(0, 0, CONFIG.width, CONFIG.height);

    const glow = context.createRadialGradient(642, 338, 16, 642, 338, 465);
    glow.addColorStop(0, "rgb(202 185 128 / 17%)");
    glow.addColorStop(1, "rgb(202 185 128 / 0%)");
    context.fillStyle = glow;
    context.fillRect(120, 35, 1040, 500);

    context.fillStyle = "rgb(234 218 161 / 13%)";
    context.beginPath();
    context.arc(975, 222, 54, 0, Math.PI * 2);
    context.fill();
    context.fillStyle = "rgb(236 224 179 / 65%)";
    context.beginPath();
    context.arc(975, 222, 29, 0, Math.PI * 2);
    context.fill();

    context.fillStyle = "#324b40";
    context.beginPath();
    context.moveTo(0, 391);
    context.bezierCurveTo(170, 337, 292, 369, 433, 410);
    context.bezierCurveTo(583, 454, 722, 365, 860, 389);
    context.bezierCurveTo(1012, 414, 1114, 346, 1280, 388);
    context.lineTo(1280, 558);
    context.lineTo(0, 558);
    context.closePath();
    context.fill();

    context.fillStyle = "#3e5947";
    context.beginPath();
    context.moveTo(0, 449);
    context.bezierCurveTo(194, 410, 320, 458, 457, 467);
    context.bezierCurveTo(624, 478, 767, 416, 915, 444);
    context.bezierCurveTo(1069, 472, 1167, 432, 1280, 449);
    context.lineTo(1280, 570);
    context.lineTo(0, 570);
    context.closePath();
    context.fill();

    context.fillStyle = "#61704e";
    context.beginPath();
    context.moveTo(0, 489);
    context.bezierCurveTo(232, 464, 335, 501, 505, 500);
    context.bezierCurveTo(702, 501, 878, 468, 1018, 491);
    context.bezierCurveTo(1118, 507, 1214, 483, 1280, 491);
    context.lineTo(1280, 576);
    context.lineTo(0, 576);
    context.closePath();
    context.fill();

    context.fillStyle = "rgb(211 201 152 / 11%)";
    context.fillRect(0, 509, CONFIG.width, 2);
  }

  function drawTerrace() {
    context.fillStyle = "#59483a";
    context.beginPath();
    context.moveTo(175, 518);
    context.lineTo(1105, 518);
    context.lineTo(1192, 566);
    context.lineTo(88, 566);
    context.closePath();
    context.fill();

    context.fillStyle = "#b09162";
    context.beginPath();
    context.moveTo(88, 566);
    context.lineTo(1192, 566);
    context.lineTo(1156, 659);
    context.lineTo(124, 659);
    context.closePath();
    context.fill();

    context.fillStyle = "#d0ad73";
    context.beginPath();
    context.moveTo(175, 518);
    context.lineTo(1105, 518);
    context.lineTo(1192, 566);
    context.lineTo(88, 566);
    context.closePath();
    context.fill();

    context.strokeStyle = "rgb(91 66 44 / 55%)";
    context.lineWidth = 1.5;
    for (const y of [590, 616, 642]) {
      const inset = (y - 566) * 0.38;
      context.beginPath();
      context.moveTo(88 + inset, y);
      context.lineTo(1192 - inset, y);
      context.stroke();
    }

    context.strokeStyle = "rgb(91 66 44 / 45%)";
    context.lineWidth = 1;
    for (let index = 0; index < 8; index += 1) {
      const x = 160 + index * 137;
      context.beginPath();
      context.moveTo(x, 579);
      context.lineTo(x - 9, 653);
      context.stroke();
    }

    context.fillStyle = "rgb(238 211 157 / 48%)";
    context.fillRect(113, 566, 1054, 3);
    drawMossTrim();
  }

  function drawMossTrim() {
    context.fillStyle = "#4e6947";
    context.beginPath();
    context.moveTo(191, 518);
    context.bezierCurveTo(349, 526, 444, 513, 588, 520);
    context.bezierCurveTo(756, 527, 908, 512, 1090, 519);
    context.lineTo(1105, 526);
    context.bezierCurveTo(924, 520, 777, 535, 588, 528);
    context.bezierCurveTo(430, 522, 323, 535, 180, 526);
    context.closePath();
    context.fill();
    for (let index = 0; index < 34; index += 1) {
      const x = 203 + index * 26;
      const y = 523 + Math.sin(index * 2.1) * 3;
      context.fillStyle = index % 3 === 0 ? "#93a56a" : "#6f8a56";
      context.beginPath();
      context.ellipse(x, y, 4, 2.4, -0.3, 0, Math.PI * 2);
      context.fill();
    }
  }

  function drawPot(x, y, scale, color) {
    context.save();
    context.translate(x, y);
    context.scale(scale, scale);
    context.fillStyle = "#413d31";
    context.beginPath();
    context.ellipse(0, 0, 36, 8, 0, 0, Math.PI * 2);
    context.fill();
    context.fillStyle = color;
    context.beginPath();
    context.moveTo(-34, -1);
    context.lineTo(34, -1);
    context.lineTo(25, 28);
    context.quadraticCurveTo(0, 37, -25, 28);
    context.closePath();
    context.fill();
    context.strokeStyle = "rgb(239 199 134 / 45%)";
    context.lineWidth = 2;
    context.beginPath();
    context.moveTo(-30, 5);
    context.quadraticCurveTo(0, 11, 30, 5);
    context.stroke();
    context.restore();
  }

  function drawShrub(x, y, scale) {
    drawPot(x, y, scale, "#815d46");
    context.save();
    context.translate(x, y - 25 * scale);
    context.scale(scale, scale);
    const leaves = [
      [-21, -2, 16, 13, "#526b49"],
      [-5, -12, 19, 16, "#758553"],
      [15, -7, 18, 14, "#637b4a"],
      [2, 6, 19, 12, "#425e45"],
      [-16, 12, 13, 9, "#78905a"],
    ];
    for (const [leafX, leafY, radiusX, radiusY, color] of leaves) {
      context.fillStyle = color;
      context.beginPath();
      context.ellipse(leafX, leafY, radiusX, radiusY, -0.2, 0, Math.PI * 2);
      context.fill();
    }
    context.restore();
  }

  function drawMainTree() {
    context.fillStyle = "rgb(36 57 39 / 38%)";
    context.beginPath();
    context.ellipse(641, 522, 82, 16, 0, 0, Math.PI * 2);
    context.fill();

    drawPot(641, 520, 1.12, "#8c6748");
    context.fillStyle = "#353e2e";
    context.beginPath();
    context.ellipse(641, 493, 38, 9, 0, 0, Math.PI * 2);
    context.fill();

    context.lineCap = "round";
    context.lineJoin = "round";
    context.strokeStyle = "#725638";
    context.lineWidth = 19;
    context.beginPath();
    context.moveTo(641, 496);
    context.bezierCurveTo(623, 445, 675, 413, 644, 361);
    context.bezierCurveTo(626, 331, 633, 304, 658, 276);
    context.stroke();

    context.lineWidth = 12;
    context.beginPath();
    context.moveTo(641, 435);
    context.bezierCurveTo(599, 414, 577, 377, 557, 352);
    context.stroke();
    context.beginPath();
    context.moveTo(649, 416);
    context.bezierCurveTo(698, 394, 720, 361, 740, 330);
    context.stroke();
    context.lineWidth = 8;
    context.beginPath();
    context.moveTo(634, 377);
    context.bezierCurveTo(601, 353, 594, 327, 591, 302);
    context.stroke();
    context.beginPath();
    context.moveTo(661, 354);
    context.bezierCurveTo(685, 333, 687, 304, 683, 283);
    context.stroke();
    context.beginPath();
    context.moveTo(689, 389);
    context.bezierCurveTo(732, 384, 761, 366, 781, 345);
    context.stroke();

    context.fillStyle = "#8b704b";
    context.lineWidth = 3;
    context.beginPath();
    context.moveTo(631, 488);
    context.bezierCurveTo(632, 462, 648, 455, 655, 438);
    context.stroke();

    const canopy = [
      [575, 317, 84, 48, "#56704b"],
      [617, 278, 82, 48, "#6f8552"],
      [682, 289, 83, 49, "#60794b"],
      [725, 331, 70, 43, "#4e6948"],
      [640, 342, 91, 48, "#4d6948"],
      [568, 361, 60, 33, "#6a8050"],
      [704, 366, 62, 33, "#718653"],
      [641, 245, 58, 34, "#7b8e5a"],
    ];
    for (const [x, y, radiusX, radiusY, color] of canopy) {
      context.fillStyle = "rgb(35 54 39 / 24%)";
      context.beginPath();
      context.ellipse(x + 2, y + 8, radiusX + 2, radiusY + 1, 0, 0, Math.PI * 2);
      context.fill();
      context.fillStyle = color;
      context.beginPath();
      context.ellipse(x, y, radiusX, radiusY, -0.05, 0, Math.PI * 2);
      context.fill();
      context.fillStyle = "rgb(187 194 127 / 16%)";
      context.beginPath();
      context.ellipse(x - radiusX * 0.2, y - radiusY * 0.34, radiusX * 0.48, 5, -0.12, 0, Math.PI * 2);
      context.fill();
    }

    for (let index = 0; index < 23; index += 1) {
      const x = 535 + ((index * 47) % 209);
      const y = 268 + ((index * 31) % 111);
      context.fillStyle = index % 3 === 0 ? "rgb(205 199 132 / 54%)" : "rgb(171 190 118 / 38%)";
      context.beginPath();
      context.ellipse(x, y, 3.2, 1.8, -0.45, 0, Math.PI * 2);
      context.fill();
    }
  }

  function drawAmbientParticles() {
    for (const particle of state.particles) {
      const drift = reducedMotion ? 0 : Math.sin(state.elapsed * 0.7 + particle.sway) * 13;
      const x = particle.x + drift;
      context.globalAlpha = particle.opacity;
      if (particle.leaf) {
        context.fillStyle = "#d5d29a";
        context.beginPath();
        context.ellipse(x, particle.y, particle.size * 1.7, particle.size * 0.7, -0.7, 0, Math.PI * 2);
        context.fill();
      } else {
        context.fillStyle = "#f0e2b4";
        context.beginPath();
        context.arc(x, particle.y, particle.size * 0.55, 0, Math.PI * 2);
        context.fill();
      }
    }
    context.globalAlpha = 1;
  }

  function drawButton() {
    const { x, y, width, height } = CONFIG.button;
    const hovered = isInsideButton(input.pointer.x, input.pointer.y);
    context.fillStyle = hovered ? "#34483b" : "#263b32";
    context.strokeStyle = hovered ? "#e5cb8e" : "#b7a16d";
    context.lineWidth = 1.5;
    context.beginPath();
    context.roundRect(x, y, width, height, 4);
    context.fill();
    context.stroke();

    context.fillStyle = "#d8c28c";
    context.beginPath();
    context.arc(x + 28, y + height / 2, 3, 0, Math.PI * 2);
    context.arc(x + width - 28, y + height / 2, 3, 0, Math.PI * 2);
    context.fill();

    context.fillStyle = "#f0e4c5";
    context.font = "600 16px Georgia, serif";
    context.textAlign = "center";
    context.textBaseline = "middle";
    context.fillText(state.scene === "title" ? "ENTER THE GARDEN" : "RETURN TO TITLE", 640, y + height / 2);
  }

  function drawTitle() {
    context.textAlign = "center";
    context.textBaseline = "middle";
    context.fillStyle = "#d8c28c";
    context.font = "12px Georgia, serif";
    context.fillText("A LIVING INSTRUMENT", 640, 78);

    context.fillStyle = "#f2e8cc";
    context.font = "48px Georgia, 'Times New Roman', serif";
    context.fillText("BONSAI SPECTROSCOPE", 640, 124);

    context.fillStyle = "#d7d2b7";
    context.font = "19px Georgia, serif";
    context.fillText("A miniature world of light and rhythm", 640, 165);

    context.strokeStyle = "rgb(220 200 145 / 65%)";
    context.lineWidth = 1;
    context.beginPath();
    context.moveTo(594, 190);
    context.lineTo(726, 190);
    context.stroke();
  }

  function drawGardenMessage() {
    context.textAlign = "center";
    context.textBaseline = "middle";
    context.fillStyle = "#f2e8cc";
    context.font = "32px Georgia, serif";
    context.fillText("THE GARDEN IS YOURS", 640, 128);
    context.fillStyle = "#d7d2b7";
    context.font = "18px Georgia, serif";
    context.fillText("A quiet place for light and rhythm.", 640, 169);
  }

  function drawInstructions() {
    context.textAlign = "center";
    context.textBaseline = "middle";
    context.fillStyle = "rgb(238 229 202 / 82%)";
    context.font = "13px Georgia, serif";
    context.fillText("PRESS ENTER  ·  OR CLICK", 640, 684);
  }

  function render() {
    context.clearRect(0, 0, CONFIG.width, CONFIG.height);
    drawBackground();
    drawTerrace();
    drawShrub(354, 521, 0.72);
    drawShrub(926, 521, 0.75);
    drawMainTree();
    drawAmbientParticles();
    if (state.scene === "title") {
      drawTitle();
      drawInstructions();
    } else {
      drawGardenMessage();
    }
    drawButton();
  }

  let previousTime = 0;
  function gameLoop(timestamp) {
    const deltaTime = Math.min((timestamp - previousTime) / 1000, CONFIG.maxDelta);
    previousTime = timestamp;
    update(Number.isFinite(deltaTime) ? deltaTime : 0);
    render();
    window.requestAnimationFrame(gameLoop);
  }

  window.requestAnimationFrame(gameLoop);
})();