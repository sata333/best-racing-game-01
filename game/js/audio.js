// audio.js — every sound is synthesised live with WebAudio: a
// two-oscillator engine whose pitch follows road speed, filtered
// noise for tyre skid and gravel, countdown beeps and a little
// finish-line arpeggio. No audio files, nothing to load.

const RaceAudio = (() => {
  let ctx = null;
  let engineOscA = null;
  let engineOscB = null;
  let engineGain = null;
  let skidSource = null;
  let skidGain = null;
  let skidFilter = null;
  let muted = false;

  function ensure() {
    if (ctx) {
      if (ctx.state === "suspended") ctx.resume();
      return true;
    }
    const AC = window.AudioContext || window.webkitAudioContext;
    if (!AC) return false;
    ctx = new AC();

    // Engine: a saw plus a detuned square through a low-pass.
    engineGain = ctx.createGain();
    engineGain.gain.value = 0;
    const engineFilter = ctx.createBiquadFilter();
    engineFilter.type = "lowpass";
    engineFilter.frequency.value = 900;
    engineOscA = ctx.createOscillator();
    engineOscA.type = "sawtooth";
    engineOscB = ctx.createOscillator();
    engineOscB.type = "square";
    const oscBGain = ctx.createGain();
    oscBGain.gain.value = 0.4;
    engineOscA.connect(engineFilter);
    engineOscB.connect(oscBGain);
    oscBGain.connect(engineFilter);
    engineFilter.connect(engineGain);
    engineGain.connect(ctx.destination);
    engineOscA.start();
    engineOscB.start();

    // Skid: looped white noise through a band-pass.
    const len = ctx.sampleRate * 1.2;
    const buffer = ctx.createBuffer(1, len, ctx.sampleRate);
    const data = buffer.getChannelData(0);
    for (let i = 0; i < len; i++) data[i] = Math.random() * 2 - 1;
    skidSource = ctx.createBufferSource();
    skidSource.buffer = buffer;
    skidSource.loop = true;
    skidFilter = ctx.createBiquadFilter();
    skidFilter.type = "bandpass";
    skidFilter.frequency.value = 800;
    skidFilter.Q.value = 1.1;
    skidGain = ctx.createGain();
    skidGain.gain.value = 0;
    skidSource.connect(skidFilter);
    skidFilter.connect(skidGain);
    skidGain.connect(ctx.destination);
    skidSource.start();
    return true;
  }

  // Called every frame: speedRatio 0..1, driftAmount 0..1, offTrack.
  function updateEngine(speedRatio, driftAmount, offTrack, running) {
    if (!ctx || muted) return;
    const t = ctx.currentTime;
    const rpm = 55 + speedRatio * 215 + Math.sin(t * 31) * speedRatio * 4;
    engineOscA.frequency.setTargetAtTime(rpm, t, 0.05);
    engineOscB.frequency.setTargetAtTime(rpm * 0.5 + 3, t, 0.05);
    engineGain.gain.setTargetAtTime(running ? 0.05 + speedRatio * 0.075 : 0.0, t, 0.09);
    const skid = Math.min(1, driftAmount) * 0.16 + (offTrack && speedRatio > 0.1 ? 0.05 : 0);
    skidGain.gain.setTargetAtTime(skid, t, 0.06);
    skidFilter.frequency.setTargetAtTime(offTrack ? 420 : 760 + driftAmount * 500, t, 0.08);
  }

  function beep(freq, dur, when = 0, type = "square", vol = 0.12) {
    if (!ctx || muted) return;
    const t0 = ctx.currentTime + when;
    const osc = ctx.createOscillator();
    const gain = ctx.createGain();
    osc.type = type;
    osc.frequency.value = freq;
    gain.gain.setValueAtTime(vol, t0);
    gain.gain.exponentialRampToValueAtTime(0.001, t0 + dur);
    osc.connect(gain);
    gain.connect(ctx.destination);
    osc.start(t0);
    osc.stop(t0 + dur + 0.02);
  }

  function countdownBeep(final) {
    if (final) { beep(880, 0.42, 0, "square", 0.16); beep(1320, 0.42, 0, "triangle", 0.1); }
    else beep(440, 0.16, 0, "square", 0.13);
  }

  function checkpointChime() {
    beep(990, 0.09, 0, "triangle", 0.09);
    beep(1480, 0.12, 0.07, "triangle", 0.08);
  }

  function finishJingle() {
    const notes = [523, 659, 784, 1046, 784, 1046];
    notes.forEach((f, i) => beep(f, 0.22, i * 0.13, "triangle", 0.12));
  }

  function toggleMute() {
    muted = !muted;
    if (ctx && engineGain) engineGain.gain.value = 0;
    if (ctx && skidGain) skidGain.gain.value = 0;
    return muted;
  }

  return { ensure, updateEngine, countdownBeep, checkpointChime, finishJingle, toggleMute };
})();
