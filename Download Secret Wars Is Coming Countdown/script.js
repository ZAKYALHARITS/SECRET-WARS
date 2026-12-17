// Ubah tanggal target di sini sesuai kebutuhan (Format: YYYY-MM-DDTHH:MM:SS)
const TARGET_DATE = new Date("2027-12-17T00:00:00");

// PENGATURAN POTONG JEDA MP3 (dalam detik):
// Jika di ujung 7 detik masih terasa ada jeda hening, naikkan TRIM_END (misal: 0.3 atau 0.6)
const TRIM_START = 0.04;
const TRIM_END = 0.08;
const VOLUME = 0.75;

const monthsEl = document.getElementById("months");
const daysEl = document.getElementById("days");
const hoursEl = document.getElementById("hours");
const minutesEl = document.getElementById("minutes");
const secondsEl = document.getElementById("seconds");
const secondsBox = document.getElementById("secondsBox");
const countdownEl = document.getElementById("countdown");
const finishedMessageEl = document.getElementById("finishedMessage");

const tickSound = document.getElementById("tickSound");
const soundToggle = document.getElementById("soundToggle");
const soundIcon = document.getElementById("soundIcon");
const soundText = document.getElementById("soundText");

const AUDIO_SRC = tickSound.getAttribute("src");
const UNLOCK_EVENTS = ["pointerdown", "touchstart", "mousedown", "keydown", "click"];

let isPlaying = false;
let isMutedByUser = false;
let countdownFinished = false;

// --- Mode 1: Web Audio API (Gapless 0ms untuk Live Server / Hosting) ---
let audioCtx = null;
let audioBuffer = null;
let bufferSource = null;
let gainNode = null;
let bufferPromise = null;
let useFallbackMode = window.location.protocol === "file:";

// --- Mode 2: Dual Audio Overlap (Fallback tanpa jeda jika dibuka lewat file:///) ---
const deckA = tickSound;
const deckB = new Audio(AUDIO_SRC);
deckA.loop = false;
deckB.loop = false;
deckB.preload = "auto";
let activeDeck = deckA;
let standbyDeck = deckB;
let dualMonitorId = null;
let isSwitchingDeck = false;
const FALLBACK_OVERLAP = 0.08;

function pad(value) {
  return String(value).padStart(2, "0");
}

function addMonthsClamped(baseDate, monthsToAdd) {
  const totalMonths = baseDate.getMonth() + monthsToAdd;
  const targetYear = baseDate.getFullYear() + Math.floor(totalMonths / 12);
  const targetMonth = ((totalMonths % 12) + 12) % 12;
  const lastDayOfMonth = new Date(targetYear, targetMonth + 1, 0).getDate();
  const clampedDay = Math.min(baseDate.getDate(), lastDayOfMonth);

  return new Date(targetYear, targetMonth, clampedDay, baseDate.getHours(), baseDate.getMinutes(), baseDate.getSeconds(), baseDate.getMilliseconds());
}

function getCalendarDiff(now, target) {
  let months = (target.getFullYear() - now.getFullYear()) * 12 + (target.getMonth() - now.getMonth());

  let anchor = addMonthsClamped(now, months);
  if (anchor > target) {
    months -= 1;
    anchor = addMonthsClamped(now, months);
  }

  const remainingMs = Math.max(0, target.getTime() - anchor.getTime());
  const days = Math.floor(remainingMs / (1000 * 60 * 60 * 24));
  const hours = Math.floor((remainingMs % (1000 * 60 * 60 * 24)) / (1000 * 60 * 60));
  const minutes = Math.floor((remainingMs % (1000 * 60 * 60)) / (1000 * 60));
  const seconds = Math.floor((remainingMs % (1000 * 60)) / 1000);

  return { months, days, hours, minutes, seconds };
}

function updateSoundUI() {
  if (isPlaying) {
    soundIcon.textContent = "🔊";
    soundText.textContent = "Suara Aktif";
    soundToggle.classList.add("active");
  } else {
    soundIcon.textContent = "🔇";
    soundText.textContent = "Suara Mati";
    soundToggle.classList.remove("active");
  }
}

function removeUnlockListeners() {
  UNLOCK_EVENTS.forEach((evt) => {
    document.removeEventListener(evt, unlockAudio, true);
  });
}

function addUnlockListeners() {
  UNLOCK_EVENTS.forEach((evt) => {
    document.addEventListener(evt, unlockAudio, { capture: true, passive: true });
  });
}

// ==========================================
// MODE 1: WEB AUDIO API (GAPLESS MURNI)
// ==========================================
async function loadWebAudioBuffer() {
  if (useFallbackMode) return null;
  if (audioBuffer) return audioBuffer;

  if (!bufferPromise) {
    bufferPromise = (async () => {
      try {
        const AudioContextClass = window.AudioContext || window.webkitAudioContext;
        if (!AudioContextClass) throw new Error("Web Audio API tidak didukung");

        if (!audioCtx) {
          audioCtx = new AudioContextClass();
          gainNode = audioCtx.createGain();
          gainNode.gain.value = VOLUME;
          gainNode.connect(audioCtx.destination);
        }

        const response = await fetch(AUDIO_SRC);
        if (!response.ok) throw new Error("Gagal memuat file audio");
        const arrayBuffer = await response.arrayBuffer();
        audioBuffer = await audioCtx.decodeAudioData(arrayBuffer);
        return audioBuffer;
      } catch (err) {
        useFallbackMode = true;
        return null;
      }
    })();
  }

  return bufferPromise;
}

function stopWebAudio() {
  if (bufferSource) {
    try {
      bufferSource.stop();
      bufferSource.disconnect();
    } catch (err) {
      // Abaikan jika sudah berhenti
    }
    bufferSource = null;
  }
}

async function startWebAudio(fromUserGesture = false) {
  const buffer = await loadWebAudioBuffer();
  if (!buffer || !audioCtx) return false;

  if (audioCtx.state === "suspended") {
    const resumePromise = audioCtx.resume().catch(() => {});
    if (fromUserGesture) {
      await resumePromise;
    } else {
      await Promise.race([resumePromise, new Promise((resolve) => setTimeout(resolve, 150))]);
    }
  }

  if (audioCtx.state !== "running") {
    return false;
  }

  stopWebAudio();

  const startPos = Math.min(TRIM_START, Math.max(0, buffer.duration - 0.5));
  const endPos = Math.max(startPos + 0.5, buffer.duration - TRIM_END);

  bufferSource = audioCtx.createBufferSource();
  bufferSource.buffer = buffer;
  bufferSource.loop = true;
  bufferSource.loopStart = startPos;
  bufferSource.loopEnd = endPos;
  bufferSource.connect(gainNode);
  bufferSource.start(0, startPos);

  return true;
}

// ==========================================
// MODE 2: DUAL AUDIO OVERLAP (FALLBACK)
// ==========================================
function stopDualAudio() {
  if (dualMonitorId) {
    clearInterval(dualMonitorId);
    dualMonitorId = null;
  }
  isSwitchingDeck = false;

  [deckA, deckB].forEach((deck) => {
    deck.pause();
    try {
      deck.currentTime = TRIM_START;
    } catch (err) {}
  });
}

function switchDualDeck() {
  if (!isPlaying || isMutedByUser || countdownFinished || isSwitchingDeck) return;
  isSwitchingDeck = true;

  const oldDeck = activeDeck;
  const newDeck = standbyDeck;

  try {
    newDeck.currentTime = TRIM_START;
  } catch (err) {}
  newDeck.volume = VOLUME;
  newDeck.play().catch(() => {});

  setTimeout(
    () => {
      oldDeck.pause();
      try {
        oldDeck.currentTime = TRIM_START;
      } catch (err) {}
    },
    Math.max(120, (FALLBACK_OVERLAP + 0.06) * 1000),
  );

  activeDeck = newDeck;
  standbyDeck = oldDeck;

  setTimeout(() => {
    isSwitchingDeck = false;
  }, 250);
}

async function startDualAudio() {
  stopDualAudio();
  activeDeck = deckA;
  standbyDeck = deckB;

  try {
    activeDeck.currentTime = TRIM_START;
  } catch (err) {}
  activeDeck.volume = VOLUME;

  try {
    await activeDeck.play();
  } catch (err) {
    return false;
  }

  // Pantau posisi audio setiap 25ms agar deck kedua langsung menyambung sebelum habis
  dualMonitorId = setInterval(() => {
    if (!isPlaying || isSwitchingDeck) return;
    const dur = activeDeck.duration;
    if (!dur || isNaN(dur)) return;

    const switchPoint = Math.max(TRIM_START + 0.5, dur - TRIM_END - FALLBACK_OVERLAP);
    if (activeDeck.currentTime >= switchPoint) {
      switchDualDeck();
    }
  }, 25);

  return true;
}

// Pengaman jika tab sedang di background lalu audio sempat selesai
[deckA, deckB].forEach((deck) => {
  deck.addEventListener("ended", () => {
    if (useFallbackMode && isPlaying && !isMutedByUser && !countdownFinished && deck === activeDeck) {
      switchDualDeck();
    }
  });
});

// ==========================================
// KONTROL UTAMA AUDIO
// ==========================================
async function startSeamlessAudio(fromUserGesture = false) {
  if (countdownFinished) return;
  if (isPlaying) return;

  let started = false;
  if (!useFallbackMode) {
    started = await startWebAudio(fromUserGesture);
  }
  if (!started && useFallbackMode) {
    started = await startDualAudio();
  }

  if (started) {
    isPlaying = true;
    isMutedByUser = false;
    removeUnlockListeners();
    updateSoundUI();
  } else {
    isPlaying = false;
    updateSoundUI();
    addUnlockListeners();
  }
}

function stopSeamlessAudio(manual = false) {
  stopWebAudio();
  stopDualAudio();
  isPlaying = false;

  if (manual) {
    isMutedByUser = true;
    removeUnlockListeners();
  }
  updateSoundUI();
}

async function unlockAudio(e) {
  if (e.target && e.target.closest && e.target.closest("#soundToggle")) return;
  if (countdownFinished || isMutedByUser || isPlaying) return;
  await startSeamlessAudio(true);
}

// ==========================================
// COUNTDOWN
// ==========================================
function triggerPulse() {
  secondsBox.classList.remove("tick-pulse");
  void secondsBox.offsetWidth;
  secondsBox.classList.add("tick-pulse");
  setTimeout(() => {
    secondsBox.classList.remove("tick-pulse");
  }, 220);
}

function updateCountdown() {
  const now = new Date();

  if (now >= TARGET_DATE) {
    countdownFinished = true;
    clearInterval(timerInterval);

    countdownEl.hidden = true;
    finishedMessageEl.hidden = false;

    stopSeamlessAudio(false);
    removeUnlockListeners();
    return;
  }

  const { months, days, hours, minutes, seconds } = getCalendarDiff(now, TARGET_DATE);

  monthsEl.textContent = pad(months);
  daysEl.textContent = pad(days);
  hoursEl.textContent = pad(hours);
  minutesEl.textContent = pad(minutes);
  secondsEl.textContent = pad(seconds);

  triggerPulse();
}

soundToggle.addEventListener("click", async (e) => {
  e.stopPropagation();
  if (isPlaying) {
    stopSeamlessAudio(true);
  } else {
    isMutedByUser = false;
    await startSeamlessAudio(true);
  }
});

document.addEventListener("visibilitychange", () => {
  if (!document.hidden && !isPlaying && !isMutedByUser && !countdownFinished) {
    startSeamlessAudio(false);
  }
});

updateCountdown();
const timerInterval = setInterval(updateCountdown, 1000);
window.addEventListener("load", () => startSeamlessAudio(false));
startSeamlessAudio(false);
