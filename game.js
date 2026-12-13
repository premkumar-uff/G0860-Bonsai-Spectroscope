(() => {
  "use strict";

  const CONFIG = Object.freeze({
    width: 1280,
    height: 720,
    maxDelta: 0.05,
    particleCount: 30,
    rhythm: {
      bpm: 84,
      perfectWindow: 0.075,
      goodWindow: 0.18,
      feedbackDuration: 1.2,
    },
    startButton: { x: 458, y: 584, width: 364, height: 54 },
    titleButton: { x: 1102, y: 31, width: 116, height: 42 },
    audioButton: { x: 963, y: 31, width: 126, height: 42 },
    retryButton: { x: 490, y: 566, width: 300, height: 48 },
    bandButtons: { x: 207, y: 475, width: 112, height: 62, gap: 12 },
    locks: [
      { name: "Fire", color: "#f0a255", targetBands: [0, 2, 6] },
      { name: "Water", color: "#63cbe1", targetBands: [1, 3, 5] },
      { name: "Earth", color: "#91ad6b", targetBands: [0, 3, 6] },
      { name: "Air", color: "#c6d6e8", targetBands: [2, 4, 5] },
    ],
    spectrum: [
      { name: "Violet", wavelength: "410 nm", color: "#a77aff" },
      { name: "Blue", wavelength: "460 nm", color: "#668cff" },
      { name: "Cyan", wavelength: "500 nm", color: "#55d9e8" },
      { name: "Green", wavelength: "540 nm", color: "#76d879" },
      { name: "Yellow", wavelength: "580 nm", color: "#f0d969" },
      { name: "Orange", wavelength: "620 nm", color: "#f39b50" },
      { name: "Red", wavelength: "660 nm", color: "#ed6672" },
    ],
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
  const keyPressedAt = new Map();
  const input = {
    pointer: { x: -1, y: -1, down: false, justPressed: false, timestamp: 0 },
  };
  const state = {
    scene: "title",
    elapsed: 0,
    particles: [],
    lockIndex: 0,
    completedLocks: 0,
    rhythmOrigin: 0,
    rhythmTime: 0,
    rhythmNeedsSync: true,
    lastScheduledAudioBeat: -2,
    selectedBands: new Set(),
    errorBand: -1,
    errorUntil: 0,
    message: "Match the three dark lines in the target spectrum.",
    solved: false,
    successElapsed: 0,
    rhythmStats: { total: 0, perfect: 0, good: 0, early: 0, late: 0 },
    combo: 0,
    bestCombo: 0,
    comboPulse: 0,
    timingFeedback: "",
    timingOffset: 0,
    timingFeedbackUntil: 0,
  };

  function createAudioManager() {
    const masterVolume = 0.14;
    let audioContext = null;
    let masterGain = null;
    const activeVoices = new Set();
    let muted = false;
    let unavailable = false;
    let blocked = false;
    let active = false;
    let resumePending = false;
    let suspendPending = false;
    let suspendRequested = false;

    function setUnavailable(message) {
      unavailable = true;
      blocked = false;
      status.textContent = message;
    }

    function ensureContext() {
      if (audioContext || unavailable) return Boolean(audioContext);
      const AudioContextConstructor = window.AudioContext || window.webkitAudioContext;
      if (!AudioContextConstructor) {
        setUnavailable("Web Audio is unavailable in this browser; the game remains playable.");
        return false;
      }

      try {
        audioContext = new AudioContextConstructor();
        masterGain = audioContext.createGain();
        masterGain.gain.value = muted ? 0 : masterVolume;
        masterGain.connect(audioContext.destination);
      } catch (error) {
        audioContext = null;
        masterGain = null;
        setUnavailable("Audio could not be initialized; the game remains playable.");
        return false;
      }
      return true;
    }

    function suspend() {
      suspendRequested = true;
      if (!audioContext || audioContext.state === "suspended" || suspendPending || resumePending) {
        return;
      }

      suspendPending = true;
      try {
        audioContext.suspend().then(
          () => {
            suspendPending = false;
            if (active && !muted) resume();
          },
          () => {
            suspendPending = false;
            blocked = true;
            status.textContent = "Audio could not pause cleanly; sound controls can retry it.";
          },
        );
      } catch (error) {
        suspendPending = false;
        blocked = true;
        status.textContent = "Audio could not pause cleanly; sound controls can retry it.";
      }
    }

    function stopActiveVoices() {
      for (const voice of activeVoices) {
        voice.oscillator.onended = null;
        try {
          voice.oscillator.stop();
        } catch (error) {
          setUnavailable("Audio could not stop cleanly; the game remains playable.");
        }
        voice.oscillator.disconnect();
        voice.envelope.disconnect();
      }
      activeVoices.clear();
    }

    function resume(force = false) {
      if (
        !audioContext ||
        unavailable ||
        muted ||
        (!active && !force) ||
        audioContext.state === "running" ||
        resumePending
      ) {
        return;
      }

      suspendRequested = false;
      resumePending = true;
      try {
        audioContext.resume().then(
          () => {
            resumePending = false;
            blocked = false;
            if (suspendRequested) suspend();
          },
          () => {
            resumePending = false;
            blocked = true;
            status.textContent = "Audio could not resume; click the sound control to retry.";
          },
        );
      } catch (error) {
        resumePending = false;
        blocked = true;
        status.textContent = "Audio could not resume; click the sound control to retry.";
      }
    }

    function unlock() {
      if (!ensureContext()) return;
      if (!muted && active) resume(true);
    }

    function setActive(nextActive) {
      active = nextActive;
      if (active && !muted) resume();
      else {
        stopActiveVoices();
        suspend();
      }
    }

    function toggle() {
      if (unavailable) {
        status.textContent = "Web Audio is unavailable; the game remains playable.";
        return;
      }
      if (blocked) {
        unlock();
        return;
      }

      muted = !muted;
      if (masterGain && audioContext) {
        const now = audioContext.currentTime;
        masterGain.gain.cancelScheduledValues(now);
        masterGain.gain.setTargetAtTime(muted ? 0 : masterVolume, now, 0.025);
      }
      status.textContent = muted ? "Sound muted." : "Sound on.";
      if (muted) {
        stopActiveVoices();
        suspend();
      } else {
        unlock();
      }
    }

    function note(frequency, duration, waveform, volume, delay = 0, endFrequency = frequency) {
      if (!audioContext || !masterGain || muted || unavailable) return;
      let oscillator;
      let envelope;
      let voice;
      try {
        const start = audioContext.currentTime + Math.max(0, delay);
        oscillator = audioContext.createOscillator();
        envelope = audioContext.createGain();
        voice = { oscillator, envelope };
        activeVoices.add(voice);
        oscillator.type = waveform;
        oscillator.frequency.setValueAtTime(frequency, start);
        if (endFrequency !== frequency) {
          oscillator.frequency.exponentialRampToValueAtTime(Math.max(20, endFrequency), start + duration);
        }
        const attack = Math.min(0.018, duration * 0.2);
        envelope.gain.setValueAtTime(0.0001, start);
        envelope.gain.exponentialRampToValueAtTime(Math.max(0.0002, volume), start + attack);
        envelope.gain.exponentialRampToValueAtTime(0.0001, start + duration);
        oscillator.connect(envelope);
        envelope.connect(masterGain);
        oscillator.onended = () => {
          activeVoices.delete(voice);
          oscillator.disconnect();
          envelope.disconnect();
        };
        oscillator.start(start);
        oscillator.stop(start + duration + 0.025);
      } catch (error) {
        if (voice) activeVoices.delete(voice);
        oscillator?.disconnect();
        envelope?.disconnect();
        setUnavailable("Audio playback failed; the game remains playable.");
      }
    }

    function play(effect, detail = 0, delay = 0) {
      if (!active || muted || unavailable || !audioContext) return;
      switch (effect) {
        case "activate":
          note(392, 0.15, "sine", 0.055, delay);
          note(523, 0.16, "triangle", 0.047, delay + 0.11);
          note(659, 0.22, "sine", 0.042, delay + 0.22);
          break;
        case "band": {
          const notes = [392, 440, 494, 523, 587, 659, 740];
          note(notes[detail] ?? 523, 0.075, "sine", 0.045, delay);
          break;
        }
        case "perfect":
          note(784, 0.13, "triangle", 0.095, delay);
          note(988, 0.14, "sine", 0.078, delay + 0.09);
          note(1175, 0.2, "sine", 0.062, delay + 0.18);
          break;
        case "good":
          note(659, 0.12, "triangle", 0.062, delay);
          note(784, 0.15, "sine", 0.044, delay + 0.09);
          break;
        case "early":
          note(523, 0.17, "sine", 0.052, delay, 392);
          break;
        case "late":
          note(294, 0.17, "triangle", 0.052, delay, 392);
          break;
        case "incorrect":
          note(196, 0.2, "triangle", 0.065, delay, 147);
          break;
        case "unlock": {
          const elementNotes = {
            Fire: [392, 523, 659],
            Water: [349, 440, 587],
            Earth: [262, 330, 392],
            Air: [440, 587, 784],
          };
          const notes = elementNotes[detail] ?? elementNotes.Earth;
          notes.forEach((value, index) => {
            note(
              value,
              index === 2 ? 0.3 : 0.23,
              index === 1 ? "triangle" : "sine",
              [0.062, 0.048, 0.055][index],
              delay + index * 0.14,
            );
          });
          break;
        }
        case "victory": {
          const notes = [523, 659, 784, 1047];
          const volumes = [0.075, 0.066, 0.06, 0.072];
          notes.forEach((value, index) => {
            note(
              value,
              index === 3 ? 0.3 : 0.17,
              "sine",
              volumes[index],
              delay + index * 0.09,
            );
          });
          break;
        }
        case "restart":
          note(392, 0.16, "triangle", 0.055, delay, 262);
          break;
        case "pulse":
          note(
            detail % 4 === 0 ? 784 : 587,
            0.055,
            "sine",
            detail % 4 === 0 ? 0.018 : 0.012,
            delay,
          );
          break;
        default:
          break;
      }
    }

    return {
      unlock,
      setActive,
      toggle,
      play,
      isEnabled: () => Boolean(audioContext && active && !muted && !unavailable),
      label: () => unavailable
        ? "AUDIO N/A"
        : blocked
          ? "SOUND RETRY"
          : muted
            ? "SOUND MUTED"
            : "SOUND ON",
      isMuted: () => muted,
    };
  }

  const audioManager = createAudioManager();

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

  function isInsideRect(x, y, button) {
    return (
      x >= button.x &&
      x <= button.x + button.width &&
      y >= button.y &&
      y <= button.y + button.height
    );
  }

  function toSeconds(timestamp) {
    const seconds = timestamp / 1000;
    const now = performance.now() / 1000;
    return Number.isFinite(seconds) && Math.abs(seconds - now) < 86400
      ? seconds
      : now;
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
    input.pointer.timestamp = toSeconds(event.timeStamp);
    audioManager.unlock();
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
    audioManager.unlock();
    if (!event.repeat) {
      keysPressed.add(event.code);
      keyPressedAt.set(event.code, toSeconds(event.timeStamp));
    }
    keysDown.add(event.code);
  });
  window.addEventListener("keyup", (event) => keysDown.delete(event.code));
  window.addEventListener("blur", () => {
    keysDown.clear();
    keysPressed.clear();
    keyPressedAt.clear();
    input.pointer.down = false;
    audioManager.setActive(false);
  });
  window.addEventListener("focus", () => {
    if (state.scene === "garden" && document.visibilityState === "visible") {
      audioManager.setActive(true);
    }
  });
  document.addEventListener("visibilitychange", () => {
    audioManager.setActive(state.scene === "garden" && document.visibilityState === "visible");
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

  function enterScene(scene, inputTime = performance.now() / 1000) {
    if (state.scene === scene) return;
    state.scene = scene;
    audioManager.setActive(scene === "garden");
    if (scene === "garden") {
      restartProgression(inputTime);
      status.textContent =
        `Spectroscope active. ${currentLock().name} lock 1 of ${CONFIG.locks.length}. Match its three dark absorption lines.`;
      audioManager.play("activate");
    } else {
      status.textContent = "Returned to the Bonsai Spectroscope title.";
    }
  }

  function currentLock() {
    return CONFIG.locks[state.lockIndex];
  }

  function resetPuzzle() {
    state.selectedBands.clear();
    state.errorBand = -1;
    state.errorUntil = 0;
    state.message = "Match the three dark lines in the target spectrum.";
    state.solved = false;
    state.successElapsed = 0;
  }

  function restartProgression(startTime = performance.now() / 1000) {
    state.lockIndex = 0;
    state.completedLocks = 0;
    resetPuzzle();
    state.rhythmOrigin = startTime;
    state.rhythmTime = 0;
    state.rhythmNeedsSync = true;
    state.lastScheduledAudioBeat = -2;
    state.rhythmStats = { total: 0, perfect: 0, good: 0, early: 0, late: 0 };
    state.combo = 0;
    state.bestCombo = 0;
    state.comboPulse = 0;
    state.timingFeedback = "";
    state.timingOffset = 0;
    state.timingFeedbackUntil = 0;
  }

  function replayCurrentLock() {
    state.completedLocks = Math.min(state.completedLocks, state.lockIndex);
    resetPuzzle();
    state.combo = 0;
    state.comboPulse = 0;
    status.textContent = `${currentLock().name} lock reset. Match its dark absorption lines.`;
    audioManager.play("restart");
  }

  function advanceLock() {
    if (!state.solved || state.lockIndex >= CONFIG.locks.length - 1) return;
    state.lockIndex += 1;
    resetPuzzle();
    status.textContent =
      `${currentLock().name} lock unlocked. Match its three dark absorption lines.`;
  }

  function classifyTiming(inputTime) {
    const beatLength = 60 / CONFIG.rhythm.bpm;
    const elapsed = Math.max(0, inputTime - state.rhythmOrigin);
    const phase = ((elapsed % beatLength) + beatLength) % beatLength;
    let offset = phase - beatLength / 2;
    if (offset > beatLength / 2) offset -= beatLength;
    if (offset < -beatLength / 2) offset += beatLength;
    const distance = Math.abs(offset);
    const judgment =
      distance <= CONFIG.rhythm.perfectWindow
        ? "perfect"
        : distance <= CONFIG.rhythm.goodWindow
          ? "good"
          : offset < 0
            ? "early"
            : "late";
    return { judgment, offset, elapsed };
  }

  function recordRhythmInput(judgment) {
    state.rhythmStats.total += 1;
    state.rhythmStats[judgment] += 1;
  }

  function rhythmAccuracy() {
    return state.rhythmStats.total === 0
      ? 0
      : Math.round(
          ((state.rhythmStats.perfect + state.rhythmStats.good) /
            state.rhythmStats.total) *
            100,
        );
  }

  function formatTimingFeedback(judgment, offset) {
    const milliseconds = Math.round(Math.abs(offset) * 1000);
    const direction =
      milliseconds < 8
        ? "ON BEAT"
        : offset < 0
          ? `${milliseconds} MS EARLY`
          : `${milliseconds} MS LATE`;
    return `${judgment.toUpperCase()} · ${direction}`;
  }

  function announceRhythmInput() {
    const accuracy = rhythmAccuracy();
    const counts = state.rhythmStats;
    status.textContent =
      `${state.message} ${formatTimingFeedback(state.timingFeedback, state.timingOffset)}. ` +
      `Combo ${state.combo}, best ${state.bestCombo}; accuracy ${accuracy}%. ` +
      `Inputs ${counts.total}: perfect ${counts.perfect}, good ${counts.good}, early ${counts.early}, late ${counts.late}.`;
  }

  function showTimingFeedback(result) {
    state.timingFeedback = result.judgment;
    state.timingOffset = result.offset;
    state.timingFeedbackUntil = result.elapsed + CONFIG.rhythm.feedbackDuration;
  }

  function chooseBand(index, inputTime) {
    if (state.scene !== "garden" || state.solved) return;
    const timing = classifyTiming(inputTime);
    recordRhythmInput(timing.judgment);
    showTimingFeedback(timing);

    const lock = currentLock();
    if (!lock.targetBands.includes(index)) {
      audioManager.play("incorrect");
      state.selectedBands.clear();
      state.combo = 0;
      state.comboPulse = 0;
      state.errorBand = index;
      state.errorUntil = state.elapsed + 0.8;
      state.message = `${CONFIG.spectrum[index].name} is incorrect. This lock's attempt has reset.`;
      announceRhythmInput();
      return;
    }

    audioManager.play("band", index);
    if (timing.judgment !== "perfect" && timing.judgment !== "good") {
      audioManager.play(timing.judgment);
      state.combo = 0;
      state.comboPulse = 0;
      state.errorBand = -1;
      state.message =
        `${timing.judgment.toUpperCase()} · ${CONFIG.spectrum[index].name} needs another beat.`;
      announceRhythmInput();
      return;
    }

    audioManager.play(timing.judgment);
    const isNewBand = !state.selectedBands.has(index);
    state.selectedBands.add(index);
    state.errorBand = -1;
    if (isNewBand) {
      state.combo += 1;
      state.bestCombo = Math.max(state.bestCombo, state.combo);
      state.comboPulse = 0.65;
    }
    const progress = state.selectedBands.size;
    if (progress === lock.targetBands.length) {
      state.solved = true;
      state.successElapsed = 0;
      state.completedLocks = Math.max(state.completedLocks, state.lockIndex + 1);
      state.message =
        state.lockIndex === CONFIG.locks.length - 1
          ? "All four elemental locks are open. The garden is restored!"
          : `${lock.name} lock open. ${CONFIG.locks[state.lockIndex + 1].name} is unlocked!`;
      audioManager.play(
        state.lockIndex === CONFIG.locks.length - 1 ? "victory" : "unlock",
        lock.name,
        0.12,
      );
    } else {
      state.message = isNewBand
        ? `${CONFIG.spectrum[index].name} line aligned · ${progress} of ${lock.targetBands.length}.`
        : `${CONFIG.spectrum[index].name} line is already aligned.`;
    }
    announceRhythmInput();
  }

  function scheduleRhythmPulse() {
    if (state.scene !== "garden" || !audioManager.isEnabled()) return;
    const beatLength = 60 / CONFIG.rhythm.bpm;
    const nextBeat = Math.floor((state.rhythmTime - beatLength / 2) / beatLength) + 1;
    const beatTime = beatLength / 2 + nextBeat * beatLength;
    const delay = beatTime - state.rhythmTime;
    if (
      nextBeat > state.lastScheduledAudioBeat &&
      delay >= 0 &&
      delay <= 0.11
    ) {
      state.lastScheduledAudioBeat = nextBeat;
      audioManager.play("pulse", nextBeat, delay);
    }
  }

  function update(deltaTime, rhythmDelta, frameTime) {
    if (keysPressed.has("Escape") && state.scene !== "title") {
      enterScene("title");
    } else if (
      (keysPressed.has("Enter") || keysPressed.has("Space")) &&
      state.scene === "title"
    ) {
      const code = keysPressed.has("Enter") ? "Enter" : "Space";
      enterScene("garden", keyPressedAt.get(code) ?? performance.now() / 1000);
    }

    if (keysPressed.has("KeyM")) {
      audioManager.toggle();
      if (state.scene !== "garden") audioManager.setActive(false);
    }

    if (state.scene === "garden") {
      if (state.solved && (keysPressed.has("Enter") || keysPressed.has("Space"))) {
        const code = keysPressed.has("Enter") ? "Enter" : "Space";
        const inputTime = keyPressedAt.get(code) ?? performance.now() / 1000;
        if (state.lockIndex === CONFIG.locks.length - 1) {
          restartProgression(inputTime);
          audioManager.play("restart");
          status.textContent = "New journey. Fire lock 1 of 4 is active.";
        } else {
          advanceLock();
        }
      } else if (state.solved && keysPressed.has("KeyR")) {
        replayCurrentLock();
      } else if (!state.solved) {
        for (const code of keysPressed) {
          const digit = code.startsWith("Digit")
            ? Number(code.slice(5))
            : code.startsWith("Numpad")
              ? Number(code.slice(6))
              : 0;
          if (digit >= 1 && digit <= CONFIG.spectrum.length) {
            chooseBand(digit - 1, keyPressedAt.get(code) ?? performance.now() / 1000);
          }
        }
      }
    }

    if (input.pointer.justPressed) {
      if (isInsideRect(input.pointer.x, input.pointer.y, CONFIG.audioButton)) {
        audioManager.toggle();
        if (state.scene !== "garden") audioManager.setActive(false);
      } else if (state.scene === "title" && isInsideRect(input.pointer.x, input.pointer.y, CONFIG.startButton)) {
        enterScene("garden", input.pointer.timestamp);
      } else if (
        state.scene === "garden" &&
        isInsideRect(input.pointer.x, input.pointer.y, CONFIG.titleButton)
      ) {
        enterScene("title");
      } else if (
        state.scene === "garden" &&
        state.solved &&
        isInsideRect(input.pointer.x, input.pointer.y, CONFIG.retryButton)
      ) {
        if (state.lockIndex === CONFIG.locks.length - 1) {
          restartProgression(input.pointer.timestamp);
          audioManager.play("restart");
          status.textContent = "New journey. Fire lock 1 of 4 is active.";
        } else {
          advanceLock();
        }
      } else if (state.scene === "garden") {
        const { x, y, width, height, gap } = CONFIG.bandButtons;
        for (let index = 0; index < CONFIG.spectrum.length; index += 1) {
          const button = { x: x + index * (width + gap), y, width, height };
          if (isInsideRect(input.pointer.x, input.pointer.y, button)) {
            chooseBand(index, input.pointer.timestamp);
            break;
          }
        }
      }
    }

    state.elapsed += deltaTime;
    if (state.scene === "garden") {
      if (state.rhythmNeedsSync) {
        state.rhythmTime = Math.max(0, frameTime - state.rhythmOrigin);
        state.rhythmNeedsSync = false;
      } else {
        state.rhythmTime += rhythmDelta;
      }
    }
    scheduleRhythmPulse();
    state.comboPulse = Math.max(0, state.comboPulse - deltaTime);
    if (state.timingFeedback && state.rhythmTime >= state.timingFeedbackUntil) {
      state.timingFeedback = "";
    }
    if (!reducedMotion) {
      for (const particle of state.particles) {
        particle.y -= particle.speed * deltaTime;
        if (particle.y < 205) {
          particle.y = 545;
          particle.x = 80 + Math.random() * 1120;
        }
      }
    }
    if (state.errorBand !== -1 && state.elapsed >= state.errorUntil) {
      state.errorBand = -1;
      if (!state.solved) {
        state.message = state.selectedBands.size
          ? `${state.selectedBands.size} of ${currentLock().targetBands.length} lines aligned.`
          : `Attempt reset. Match ${currentLock().name.toLowerCase()}'s dark lines.`;
        status.textContent = state.message;
      }
    }
    if (state.solved && !reducedMotion) {
      state.successElapsed += deltaTime;
    }

    keysPressed.clear();
    keyPressedAt.clear();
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

  function drawElementSigil(element, x, y, size) {
    context.save();
    context.translate(x - size / 2, y - size / 2);
    context.scale(size / 40, size / 40);
    context.lineWidth = 2.4;
    context.lineJoin = "round";
    context.lineCap = "round";
    context.strokeStyle = element.color;
    context.fillStyle = element.color;

    if (element.name === "Fire") {
      context.beginPath();
      context.moveTo(21, 3);
      context.bezierCurveTo(22, 12, 34, 17, 33, 27);
      context.bezierCurveTo(32, 38, 22, 40, 15, 36);
      context.bezierCurveTo(4, 30, 10, 20, 15, 15);
      context.bezierCurveTo(15, 23, 21, 23, 21, 3);
      context.closePath();
      context.fill();
      context.fillStyle = "#fff0ce";
      context.beginPath();
      context.moveTo(22, 23);
      context.bezierCurveTo(29, 30, 23, 36, 19, 35);
      context.bezierCurveTo(14, 34, 16, 29, 22, 23);
      context.fill();
    } else if (element.name === "Water") {
      context.beginPath();
      context.moveTo(20, 3);
      context.bezierCurveTo(16, 11, 7, 21, 7, 27);
      context.bezierCurveTo(7, 36, 13, 39, 20, 39);
      context.bezierCurveTo(27, 39, 33, 36, 33, 27);
      context.bezierCurveTo(33, 21, 24, 11, 20, 3);
      context.closePath();
      context.fill();
      context.strokeStyle = "#e6f7f5";
      context.lineWidth = 1.8;
      context.beginPath();
      context.moveTo(12, 28);
      context.quadraticCurveTo(17, 24, 22, 28);
      context.quadraticCurveTo(27, 32, 30, 28);
      context.stroke();
    } else if (element.name === "Earth") {
      context.beginPath();
      context.moveTo(4, 34);
      context.lineTo(15, 15);
      context.lineTo(21, 24);
      context.lineTo(28, 12);
      context.lineTo(37, 34);
      context.closePath();
      context.fill();
      context.strokeStyle = "#edf2d7";
      context.lineWidth = 1.7;
      context.beginPath();
      context.moveTo(13, 31);
      context.quadraticCurveTo(17, 22, 27, 20);
      context.quadraticCurveTo(26, 30, 17, 32);
      context.stroke();
    } else {
      context.beginPath();
      context.moveTo(4, 13);
      context.bezierCurveTo(12, 6, 20, 6, 27, 13);
      context.bezierCurveTo(33, 19, 26, 24, 20, 20);
      context.stroke();
      context.beginPath();
      context.moveTo(7, 23);
      context.bezierCurveTo(15, 16, 23, 17, 31, 23);
      context.bezierCurveTo(36, 27, 31, 34, 25, 30);
      context.stroke();
      context.beginPath();
      context.moveTo(13, 33);
      context.quadraticCurveTo(19, 27, 25, 33);
      context.stroke();
    }

    context.restore();
  }

  function drawElementEffects(element) {
    const centerX = 578;
    const centerY = 404;
    if (element.name === "Fire") {
      const glow = context.createRadialGradient(centerX, centerY, 2, centerX, centerY, 112);
      glow.addColorStop(0, "rgb(240 162 85 / 18%)");
      glow.addColorStop(1, "rgb(240 162 85 / 0%)");
      context.fillStyle = glow;
      context.fillRect(centerX - 112, centerY - 112, 224, 224);
      if (!reducedMotion) {
        for (let index = 0; index < 5; index += 1) {
          const phase = state.elapsed * 0.8 + index * 1.25;
          const sparkX = centerX + Math.sin(phase * 1.7) * (20 + index * 8);
          const sparkY = centerY - ((phase * 19 + index * 13) % 76);
          context.fillStyle = index % 2 ? "#f8c071" : "#ffe3a3";
          context.globalAlpha = 0.35 + (Math.sin(phase) + 1) * 0.2;
          context.beginPath();
          context.arc(sparkX, sparkY, 2 + (index % 2), 0, Math.PI * 2);
          context.fill();
        }
        context.globalAlpha = 1;
      }
    } else if (element.name === "Water") {
      context.strokeStyle = element.color;
      context.lineWidth = 1.5;
      for (let index = 0; index < 3; index += 1) {
        const phase = reducedMotion ? 0.5 : (state.elapsed * 0.38 + index / 3) % 1;
        const radius = 28 + phase * 90;
        context.globalAlpha = (1 - phase) * 0.34;
        context.beginPath();
        context.ellipse(centerX, centerY, radius, radius * 0.35, 0, 0, Math.PI * 2);
        context.stroke();
      }
      context.globalAlpha = 1;
    } else if (element.name === "Earth") {
      context.fillStyle = "rgb(145 173 107 / 30%)";
      for (let index = 0; index < 5; index += 1) {
        const x = 604 + index * 18;
        const y = 475 + Math.sin(index * 2.4) * 5;
        context.beginPath();
        context.ellipse(x, y, 11, 4, -0.3, 0, Math.PI * 2);
        context.fill();
      }
      context.fillStyle = "rgb(190 205 136 / 58%)";
      context.beginPath();
      context.ellipse(641, 481, 26, 3, 0, 0, Math.PI * 2);
      context.fill();
    } else {
      context.strokeStyle = "rgb(198 214 232 / 34%)";
      context.lineWidth = 2;
      for (let index = 0; index < 3; index += 1) {
        const offset = reducedMotion ? 0 : (state.elapsed * 24 + index * 37) % 80;
        const y = 365 + index * 31;
        context.beginPath();
        context.moveTo(197 - offset, y);
        context.bezierCurveTo(340 - offset, y - 16, 445 - offset, y + 15, 560 - offset, y - 2);
        context.stroke();
      }
    }
  }

  function drawLightSource() {
    const glow = context.createRadialGradient(184, 405, 3, 184, 405, 82);
    glow.addColorStop(0, "rgb(255 235 167 / 38%)");
    glow.addColorStop(1, "rgb(255 235 167 / 0%)");
    context.fillStyle = glow;
    context.fillRect(100, 321, 168, 168);

    context.fillStyle = "#554a34";
    context.beginPath();
    context.ellipse(184, 486, 34, 8, 0, 0, Math.PI * 2);
    context.fill();
    context.fillStyle = "#a18a5c";
    context.fillRect(178, 444, 12, 39);
    context.fillStyle = "#786746";
    context.beginPath();
    context.moveTo(163, 447);
    context.lineTo(170, 418);
    context.quadraticCurveTo(184, 408, 198, 418);
    context.lineTo(205, 447);
    context.closePath();
    context.fill();
    context.strokeStyle = "#d8c28c";
    context.lineWidth = 2;
    context.beginPath();
    context.moveTo(165, 441);
    context.quadraticCurveTo(184, 450, 203, 441);
    context.stroke();
    context.fillStyle = "#fff1bd";
    context.beginPath();
    context.ellipse(184, 428, 7, 13, 0, 0, Math.PI * 2);
    context.fill();

    const beam = context.createLinearGradient(200, 0, 568, 0);
    beam.addColorStop(0, "rgb(255 237 176 / 8%)");
    beam.addColorStop(0.35, "rgb(255 244 204 / 72%)");
    beam.addColorStop(1, "rgb(255 251 227 / 96%)");
    context.fillStyle = beam;
    context.fillRect(200, 400, 368, 8);
    context.fillStyle = "rgb(255 251 227 / 78%)";
    context.fillRect(208, 403, 348, 2);

    const pulseX = reducedMotion ? 378 : 211 + ((state.elapsed * 155) % 335);
    context.fillStyle = "#fff8d8";
    context.beginPath();
    context.arc(pulseX, 404, 4, 0, Math.PI * 2);
    context.fill();
  }

  function drawDispersion() {
    const prismX = 578;
    const prismY = 404;
    const spread = context.createLinearGradient(prismX, prismY, 1128, prismY);
    spread.addColorStop(0, "rgb(255 255 255 / 27%)");
    spread.addColorStop(1, "rgb(255 255 255 / 2%)");
    context.fillStyle = spread;
    context.beginPath();
    context.moveTo(prismX, prismY);
    context.lineTo(1136, 342);
    context.lineTo(1136, 466);
    context.closePath();
    context.fill();

    for (let index = 0; index < CONFIG.spectrum.length; index += 1) {
      const band = CONFIG.spectrum[index];
      const endY = 350 + index * 18;
      context.globalAlpha = state.solved ? 0.9 : 0.62;
      context.strokeStyle = band.color;
      context.lineWidth = state.selectedBands.has(index) ? 5 : 3;
      context.beginPath();
      context.moveTo(prismX + 30, prismY);
      context.lineTo(1126, endY);
      context.stroke();

      if (!reducedMotion && !state.solved) {
        const progress = (state.elapsed * 0.42 + index * 0.12) % 1;
        const pulseX = prismX + 30 + progress * (1126 - prismX - 30);
        const pulseY = prismY + progress * (endY - prismY);
        context.fillStyle = "#fff9e6";
        context.beginPath();
        context.arc(pulseX, pulseY, 2.5, 0, Math.PI * 2);
        context.fill();
      }
    }
    context.globalAlpha = 1;

    context.save();
    context.translate(prismX, prismY);
    context.fillStyle = "rgb(225 232 218 / 24%)";
    context.strokeStyle = "#e8dfc5";
    context.lineWidth = 2;
    context.beginPath();
    context.moveTo(-27, -31);
    context.lineTo(25, 0);
    context.lineTo(-27, 31);
    context.lineTo(-9, 0);
    context.closePath();
    context.fill();
    context.stroke();
    context.strokeStyle = "rgb(255 255 255 / 65%)";
    context.lineWidth = 1;
    context.beginPath();
    context.moveTo(-27, -31);
    context.lineTo(-9, 0);
    context.lineTo(-27, 31);
    context.moveTo(-9, 0);
    context.lineTo(25, 0);
    context.stroke();
    context.restore();

    context.textAlign = "center";
    context.textBaseline = "middle";
    context.fillStyle = "#ede4c9";
    context.font = "12px Georgia, serif";
    context.fillText("PRISM", prismX, 449);
  }

  function drawPanel(x, y, width, height) {
    context.fillStyle = "rgb(18 31 27 / 88%)";
    context.strokeStyle = "rgb(204 187 137 / 52%)";
    context.lineWidth = 1;
    context.beginPath();
    context.roundRect(x, y, width, height, 5);
    context.fill();
    context.stroke();
  }

  function drawTargetPanel(element) {
    drawPanel(76, 170, 430, 119);
    context.textAlign = "left";
    context.textBaseline = "middle";
    context.fillStyle = element.color;
    context.font = "13px Georgia, serif";
    context.fillText(`${element.name.toUpperCase()} · TARGET ABSORPTION LINES`, 96, 192);
    context.fillStyle = "rgb(231 221 194 / 68%)";
    context.font = "11px Georgia, serif";
    context.fillText("Select the colored bands beneath its dark gaps", 96, 210);

    const x = 96;
    const y = 223;
    const width = 386;
    const bandWidth = width / CONFIG.spectrum.length;
    for (let index = 0; index < CONFIG.spectrum.length; index += 1) {
      context.fillStyle = CONFIG.spectrum[index].color;
      context.fillRect(x + index * bandWidth, y, bandWidth - 2, 20);
      if (element.targetBands.includes(index)) {
        context.fillStyle = "#18211d";
        context.fillRect(x + index * bandWidth + bandWidth * 0.43, y - 2, 5, 24);
      }
      context.fillStyle = "#d8cfb4";
      context.textAlign = "center";
      context.font = "10px Georgia, serif";
      context.fillText(String(index + 1), x + index * bandWidth + bandWidth / 2, 258);
    }
  }

  function drawLock(x, y, unlocked, element) {
    const color = unlocked ? element.color : "#c8b880";
    context.strokeStyle = color;
    context.lineWidth = 4;
    context.beginPath();
    context.arc(x, y - 5, 12, Math.PI, 0);
    context.lineTo(x + 12, y + 10);
    context.stroke();

    context.fillStyle = unlocked ? "rgb(38 60 43 / 95%)" : "#70644a";
    context.strokeStyle = color;
    context.lineWidth = 1.5;
    context.beginPath();
    context.roundRect(x - 20, y + 2, 40, 30, 4);
    context.fill();
    context.stroke();
    context.fillStyle = color;
    context.beginPath();
    context.arc(x, y + 13, 3, 0, Math.PI * 2);
    context.fill();
    context.fillRect(x - 1.5, y + 14, 3, 7);
  }

  function drawProgressPanel() {
    const element = currentLock();
    drawPanel(824, 170, 380, 119);
    context.textAlign = "left";
    context.textBaseline = "middle";
    context.fillStyle = element.color;
    context.font = "13px Georgia, serif";
    context.fillText(`${element.name.toUpperCase()} ELEMENTAL LOCK`, 846, 192);
    context.fillStyle = "rgb(231 221 194 / 70%)";
    context.font = "11px Georgia, serif";
    context.fillText(`LOCK ${state.lockIndex + 1} OF ${CONFIG.locks.length} · LINES ALIGNED`, 846, 217);
    context.fillStyle = "#f0e5c9";
    context.font = "21px Georgia, serif";
    context.fillText(`${state.selectedBands.size} / ${element.targetBands.length}`, 846, 245);

    const progressX = 906;
    for (let index = 0; index < element.targetBands.length; index += 1) {
      const complete = index < state.selectedBands.size;
      context.fillStyle = complete ? element.color : "rgb(220 213 188 / 19%)";
      context.beginPath();
      context.roundRect(progressX + index * 48, 235, 38, 13, 3);
      context.fill();
    }

    if (state.comboPulse > 0) {
      context.globalAlpha = state.comboPulse * 0.3;
      context.fillStyle = element.color;
      context.beginPath();
      context.roundRect(842, 256, 270, 17, 3);
      context.fill();
      context.globalAlpha = 1;
    }

    const accuracy = rhythmAccuracy();
    context.fillStyle = "#e8dfc5";
    context.font = "10px Georgia, serif";
    context.fillText(
      `COMBO ${state.combo} · BEST ${state.bestCombo} · ACC ${accuracy}%`,
      846,
      267,
    );
    context.fillStyle = "rgb(231 221 194 / 68%)";
    context.font = "9px Georgia, serif";
    context.fillText(
      `IN ${state.rhythmStats.total}  ·  P ${state.rhythmStats.perfect}  G ${state.rhythmStats.good}  E ${state.rhythmStats.early}  L ${state.rhythmStats.late}`,
      846,
      282,
    );

    if (state.solved && !reducedMotion) {
      const pulse = (Math.sin(state.successElapsed * 5) + 1) / 2;
      context.fillStyle = element.name === "Fire"
        ? `rgba(240, 162, 85, ${0.08 + pulse * 0.22})`
        : element.name === "Water"
          ? `rgba(99, 203, 225, ${0.08 + pulse * 0.22})`
          : element.name === "Earth"
            ? `rgba(145, 173, 107, ${0.08 + pulse * 0.22})`
            : `rgba(198, 214, 232, ${0.08 + pulse * 0.22})`;
      context.beginPath();
      context.arc(1151, 230, 38 + pulse * 8, 0, Math.PI * 2);
      context.fill();
    }
    drawElementSigil(element, 1151, 195, 25);
    drawLock(1151, 226, state.solved, element);
  }

  function drawRhythmIndicator() {
    const track = { x: 420, y: 426, width: 440, height: 18 };
    const beatLength = 60 / CONFIG.rhythm.bpm;
    const phase = ((state.rhythmTime % beatLength) + beatLength) % beatLength / beatLength;
    const idealX = track.x + track.width / 2;
    const goodHalfWidth = (CONFIG.rhythm.goodWindow / beatLength) * track.width;
    const perfectHalfWidth = (CONFIG.rhythm.perfectWindow / beatLength) * track.width;

    context.textBaseline = "middle";
    context.textAlign = "left";
    context.fillStyle = "#e8dfc5";
    context.font = "11px Georgia, serif";
    context.fillText(`BEAT · ${CONFIG.rhythm.bpm} BPM`, track.x, 408);
    context.textAlign = "right";
    context.fillStyle = "rgb(231 221 194 / 70%)";
    context.font = "10px Georgia, serif";
    context.fillText("HIT THE GOLD LINE", track.x + track.width, 408);

    context.fillStyle = "rgb(18 31 27 / 92%)";
    context.beginPath();
    context.roundRect(track.x, track.y, track.width, track.height, 9);
    context.fill();

    context.fillStyle = "rgb(230 198 116 / 20%)";
    context.fillRect(idealX - goodHalfWidth, track.y + 2, goodHalfWidth * 2, track.height - 4);
    context.fillStyle = "rgb(246 222 153 / 27%)";
    context.fillRect(idealX - perfectHalfWidth, track.y + 2, perfectHalfWidth * 2, track.height - 4);

    context.strokeStyle = "#f0d99b";
    context.lineWidth = 2;
    context.beginPath();
    context.moveTo(idealX, track.y - 7);
    context.lineTo(idealX, track.y + track.height + 7);
    context.stroke();

    const pulseX = track.x + phase * track.width;
    context.fillStyle = "rgb(250 236 193 / 23%)";
    context.beginPath();
    context.arc(pulseX, track.y + track.height / 2, 11, 0, Math.PI * 2);
    context.fill();
    context.fillStyle = "#fff4d1";
    context.beginPath();
    context.arc(pulseX, track.y + track.height / 2, 5, 0, Math.PI * 2);
    context.fill();
  }

  function drawTimingFeedback() {
    const feedbackColors = {
      perfect: "#c5e5a5",
      good: "#f0d99b",
      early: "#78d2df",
      late: "#f08c78",
    };
    const label = state.timingFeedback;
    if (!label || state.rhythmTime >= state.timingFeedbackUntil) return;

    context.textAlign = "center";
    context.textBaseline = "middle";
    context.fillStyle = feedbackColors[label];
    context.font = "bold 13px Georgia, serif";
    context.fillText(formatTimingFeedback(label, state.timingOffset), 640, 330);
  }

  function drawLockProgression() {
    const positions = [300, 527, 753, 980];
    const y = 143;
    context.strokeStyle = "rgb(204 187 137 / 40%)";
    context.lineWidth = 2;
    context.beginPath();
    context.moveTo(positions[0], y);
    context.lineTo(positions[positions.length - 1], y);
    context.stroke();

    CONFIG.locks.forEach((element, index) => {
      const completed = index < state.completedLocks;
      const active = index === state.lockIndex && !state.solved;
      const nextUnlocked = state.solved && index === state.completedLocks;
      const x = positions[index];
      context.fillStyle = completed
        ? "#416146"
        : active
          ? "rgb(24 39 33 / 98%)"
          : nextUnlocked
            ? "rgb(35 48 39 / 98%)"
            : "rgb(26 36 32 / 96%)";
      context.strokeStyle = completed
        ? "#a8d58a"
        : active || nextUnlocked
          ? element.color
          : "rgb(200 195 173 / 35%)";
      context.lineWidth = active || nextUnlocked ? 2 : 1;
      context.beginPath();
      context.arc(x, y, 13, 0, Math.PI * 2);
      context.fill();
      context.stroke();

      if (completed) {
        context.fillStyle = "#e4f0cb";
        context.textAlign = "center";
        context.textBaseline = "middle";
        context.font = "bold 13px Georgia, serif";
        context.fillText("✓", x, y);
      } else if (active || nextUnlocked) {
        drawElementSigil(element, x, y, 17);
      } else {
        context.fillStyle = "rgb(200 195 173 / 55%)";
        context.textAlign = "center";
        context.textBaseline = "middle";
        context.font = "11px Georgia, serif";
        context.fillText("·", x, y);
      }

      context.textAlign = "center";
      context.textBaseline = "middle";
      context.fillStyle = completed || active || nextUnlocked
        ? element.color
        : "rgb(218 213 196 / 48%)";
      context.font = "11px Georgia, serif";
      context.fillText(element.name.toUpperCase(), x, y + 22);
    });
  }

  function drawBandButtons() {
    const element = currentLock();
    const { x, y, width, height, gap } = CONFIG.bandButtons;
    for (let index = 0; index < CONFIG.spectrum.length; index += 1) {
      const band = CONFIG.spectrum[index];
      const buttonX = x + index * (width + gap);
      const selected = state.selectedBands.has(index);
      const incorrect = state.errorBand === index;
      const hovered = isInsideRect(input.pointer.x, input.pointer.y, {
        x: buttonX,
        y,
        width,
        height,
      });

      context.fillStyle = selected
        ? "rgb(41 66 48 / 96%)"
        : hovered
          ? "rgb(53 59 44 / 96%)"
          : "rgb(22 37 32 / 96%)";
      context.strokeStyle = incorrect ? "#e77770" : selected ? element.color : band.color;
      context.lineWidth = selected || hovered || incorrect ? 2 : 1;
      context.beginPath();
      context.roundRect(buttonX, y, width, height, 5);
      context.fill();
      context.stroke();

      context.fillStyle = band.color;
      context.fillRect(buttonX + 2, y + 2, width - 4, 7);
      context.textAlign = "left";
      context.textBaseline = "middle";
      context.fillStyle = "#e4dcc5";
      context.font = "11px Georgia, serif";
      context.fillText(String(index + 1), buttonX + 9, y + 20);

      context.textAlign = "center";
      context.fillStyle = "#f2ead5";
      context.font = "14px Georgia, serif";
      context.fillText(band.name, buttonX + width / 2, y + 36);
      context.fillStyle = "rgb(232 222 196 / 75%)";
      context.font = "10px Georgia, serif";
      context.fillText(band.wavelength, buttonX + width / 2, y + 52);

      if (selected) {
        context.fillStyle = "#c8e8a9";
        context.font = "bold 12px Georgia, serif";
        context.textAlign = "right";
        context.fillText("✓", buttonX + width - 8, y + 20);
      } else if (incorrect) {
        context.fillStyle = "#f1a39a";
        context.font = "10px Georgia, serif";
        context.textAlign = "right";
        context.fillText("NO LINE", buttonX + width - 7, y + 20);
      }
    }
  }

  function drawGameplay() {
    const element = currentLock();
    drawElementEffects(element);
    drawLightSource();
    drawDispersion();
    drawPanel(343, 30, 594, 94);
    context.textAlign = "center";
    context.textBaseline = "middle";
    context.fillStyle = "rgb(231 221 194 / 76%)";
    context.font = "11px Georgia, serif";
    context.fillText("PHASE 04  ·  RHYTHM & ELEMENTAL LOCKS", 640, 49);
    drawElementSigil(element, 420, 78, 35);
    context.fillStyle = element.color;
    context.font = "27px Georgia, serif";
    context.fillText(`${element.name.toUpperCase()} LOCK`, 656, 78);
    context.fillStyle = "#ded7bd";
    context.font = "13px Georgia, serif";
    context.fillText("Match the dark lines, then unlock the next element.", 640, 105);

    drawLockProgression();
    drawTargetPanel(element);
    drawProgressPanel();
    drawBandButtons();

    context.textAlign = "center";
    context.textBaseline = "middle";
    context.fillStyle = state.solved
      ? element.color
      : state.errorBand !== -1
        ? "#f0a39a"
        : "#e4ddc6";
    context.font = "15px Georgia, serif";
    context.fillText(state.message, 640, 308);
    drawTimingFeedback();
    drawRhythmIndicator();

    if (state.solved) {
      context.fillStyle = `${element.color}38`;
      context.beginPath();
      context.arc(640, 388, 78 + (reducedMotion ? 0 : (state.successElapsed % 1.5) * 9), 0, Math.PI * 2);
      context.fill();
      context.textAlign = "center";
      context.textBaseline = "middle";
      context.fillStyle = element.color;
      context.font = "17px Georgia, serif";
      context.fillText(
        state.lockIndex === CONFIG.locks.length - 1
          ? "THE GARDEN IS RESTORED"
          : `${element.name.toUpperCase()} LOCK OPEN`,
        640,
        377,
      );
      context.fillStyle = "#f2e8cc";
      context.font = "12px Georgia, serif";
      context.fillText(
        state.lockIndex === CONFIG.locks.length - 1
          ? "Every element shines in balance."
          : `${CONFIG.locks[state.lockIndex + 1].name} lock unlocked.`,
        640,
        399,
      );

      const { x, y, width, height } = CONFIG.retryButton;
      context.fillStyle = "#314a38";
      context.strokeStyle = element.color;
      context.lineWidth = 1.5;
      context.beginPath();
      context.roundRect(x, y, width, height, 4);
      context.fill();
      context.stroke();
      context.fillStyle = "#e2efca";
      context.font = "13px Georgia, serif";
      context.fillText(
        state.lockIndex === CONFIG.locks.length - 1
          ? "PLAY AGAIN  ·  ENTER"
          : `NEXT LOCK  ·  ${CONFIG.locks[state.lockIndex + 1].name.toUpperCase()}  ·  ENTER`,
        x + width / 2,
        y + height / 2,
      );
    } else {
      context.fillStyle = "rgb(238 229 202 / 82%)";
      context.font = "12px Georgia, serif";
      context.fillText("CLICK A COLOR  ·  OR PRESS 1–7", 640, 558);
    }

    const { x, y, width, height } = CONFIG.titleButton;
    context.fillStyle = "rgb(22 37 32 / 92%)";
    context.strokeStyle = "rgb(204 187 137 / 68%)";
    context.lineWidth = 1;
    context.beginPath();
    context.roundRect(x, y, width, height, 4);
    context.fill();
    context.stroke();
    context.fillStyle = "#e8dfc5";
    context.font = "11px Georgia, serif";
    context.fillText("TITLE  ·  ESC", x + width / 2, y + height / 2);
  }

  function drawButton() {
    const { x, y, width, height } = CONFIG.startButton;
    const hovered = isInsideRect(input.pointer.x, input.pointer.y, CONFIG.startButton);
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

  function drawInstructions() {
    context.textAlign = "center";
    context.textBaseline = "middle";
    context.fillStyle = "rgb(238 229 202 / 82%)";
    context.font = "12px Georgia, serif";
    context.fillText("PRESS ENTER  ·  CLICK ENTER THE GARDEN  ·  M TO TOGGLE SOUND", 640, 684);
  }

  function drawAudioButton() {
    const { x, y, width, height } = CONFIG.audioButton;
    const hovered = isInsideRect(input.pointer.x, input.pointer.y, CONFIG.audioButton);
    const label = audioManager.label();
    context.fillStyle = hovered ? "rgb(52 72 59 / 98%)" : "rgb(22 37 32 / 92%)";
    context.strokeStyle = audioManager.isMuted()
      ? "rgb(204 187 137 / 52%)"
      : "rgb(204 187 137 / 78%)";
    context.lineWidth = 1;
    context.beginPath();
    context.roundRect(x, y, width, height, 4);
    context.fill();
    context.stroke();
    context.fillStyle = audioManager.isMuted() ? "#b9ad91" : "#e8dfc5";
    context.font = "11px Georgia, serif";
    context.textAlign = "center";
    context.textBaseline = "middle";
    context.fillText(label, x + width / 2, y + height / 2);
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
      drawButton();
    } else {
      drawGameplay();
    }
    drawAudioButton();
  }

  let previousTime = 0;
  function gameLoop(timestamp) {
    const rhythmDelta = previousTime === 0 ? 0 : Math.max(0, (timestamp - previousTime) / 1000);
    const deltaTime = Math.min(rhythmDelta, CONFIG.maxDelta);
    previousTime = timestamp;
    update(
      Number.isFinite(deltaTime) ? deltaTime : 0,
      Number.isFinite(rhythmDelta) ? rhythmDelta : 0,
      timestamp / 1000,
    );
    render();
    window.requestAnimationFrame(gameLoop);
  }

  window.requestAnimationFrame(gameLoop);
})();