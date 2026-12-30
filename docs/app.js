import { Strip, REQUEST_OPTIONS } from './strip.js';
import { hexToRgb, levelAt, scaleColor } from './fade.js';

const $ = (id) => document.getElementById(id);
const inputs = ['color', 'high', 'low', 'period', 'timer'];

const saved = JSON.parse(localStorage.getItem('settings') ?? '{}');
for (const id of inputs) {
  if (id in saved) $(id).value = saved[id];
  $(id).addEventListener('input', () => { showSettings(); save(); });
}
$('timer').addEventListener('change', startTimer);

let strip = null;      // non-null while the user wants to be connected
let ready = false;     // connected and accepting commands
let running = false;
let sending = false;
let lastSent = '';
let phase = 0;
let lastTick = performance.now();
let offAt = null;

function save() {
  localStorage.setItem('settings', JSON.stringify(Object.fromEntries(inputs.map((id) => [id, $(id).value]))));
}
function showSettings() {
  $('highOut').textContent = `${$('high').value}%`;
  $('lowOut').textContent = +$('low').value ? `${$('low').value}%` : 'off';
  $('periodOut').textContent = `${$('period').value} s`;
}
function startTimer() {
  const minutes = +$('timer').value;
  offAt = running && minutes ? Date.now() + minutes * 60_000 : null;
}
// Phones pause the page, and so the fade, once the screen turns off. Keep it on
// while fading; "Dark screen" blacks it out. Desktops keep fading regardless.
const isPhone = navigator.userAgentData?.mobile ?? /Android/.test(navigator.userAgent);
let wakeLock = null;
async function updateWakeLock() {
  if (!isPhone || !navigator.wakeLock) return;
  const wanted = running && !document.hidden;
  if (wanted && (!wakeLock || wakeLock.released)) {
    try {
      wakeLock = await navigator.wakeLock.request('screen');
      if (!running) updateWakeLock();
    } catch (e) {
      console.warn(e);
      render('Your phone would not keep the screen on. Is battery saver on?');
    }
  } else if (!wanted && wakeLock) {
    wakeLock.release();
    wakeLock = null;
  }
}
document.addEventListener('visibilitychange', updateWakeLock);

$('dark').hidden = !isPhone;
$('dark').onclick = () => {
  $('blackout').hidden = false;
  document.documentElement.requestFullscreen?.().catch(() => {});
};
$('blackout').onclick = () => {
  $('blackout').hidden = true;
  if (document.fullscreenElement) document.exitFullscreen();
};

function render(message) {
  if (message) $('status').textContent = message;
  $('connect').textContent = strip ? 'Disconnect' : 'Connect';
  $('toggle').disabled = !ready;
  $('toggle').textContent = running ? 'Turn off' : 'Start fade';
}
const currentColor = () => scaleColor(hexToRgb($('color').value),
  levelAt(phase, $('low').value / 100, $('high').value / 100));

async function begin() {
  // Dim colour first, so raising the strip's own brightness never flashes.
  // It then stays at 100, leaving the full range of colour steps to fade with.
  await strip.color(currentColor());
  await strip.brightness(100);
  await strip.power(true);
  lastSent = '';
}

async function connect(s) {
  for (let attempt = 0; strip === s; attempt++) {
    render(attempt ? 'Connection lost. Reconnecting…' : 'Connecting…');
    try {
      await s.connect();
      if (strip !== s) return s.disconnect();
      if (running) await begin();
      ready = true;
      return render(`Connected to ${s.device.name ?? 'strip'}`);
    } catch (e) {
      console.warn(e);
      if (attempt === 0 && !running) {
        strip = null;
        return render(`Could not connect: ${e.message}. Is the DayBetter app closed?`);
      }
      await new Promise((r) => setTimeout(r, Math.min(30, 2 + attempt * 2) * 1000));
    }
  }
}

$('connect').onclick = async () => {
  if (strip) {
    const s = strip;
    strip = null; ready = false; running = false; offAt = null;
    s.disconnect();
    updateWakeLock();
    return render('Not connected');
  }
  let device;
  try {
    device = await navigator.bluetooth.requestDevice(REQUEST_OPTIONS);
  } catch (e) {
    return render(e.name === 'NotFoundError' ? 'No strip selected' : e.message);
  }
  const s = strip = new Strip(device);
  device.ongattserverdisconnected = () => {
    if (strip !== s || !ready) return;
    ready = false;
    connect(s);
  };
  connect(s);
};

async function turnOff() {
  running = false; offAt = null;
  updateWakeLock();
  render();
  try { await strip?.power(false); } catch (e) { render(`Could not turn off: ${e.message}`); }
}

$('toggle').onclick = async () => {
  if (running) return turnOff();
  phase = 0;
  try {
    await begin();
    running = true;
    startTimer();
    updateWakeLock();
    render();
  } catch (e) { render(`Could not start: ${e.message}`); }
};

async function tick() {
  const now = performance.now();
  // Accumulating phase means changing the speed never makes the light jump.
  phase = (phase + Math.min(now - lastTick, 1000) / 1000 / $('period').value) % 1;
  lastTick = now;

  const rgb = currentColor();
  if (!document.hidden) {
    const level = levelAt(phase, $('low').value / 100, $('high').value / 100);
    $('glow').style.background = $('color').value;
    $('glow').style.opacity = level;
  }
  if (!running || !ready || sending) return;
  if (offAt && Date.now() >= offAt) return turnOff();

  const key = rgb.join();
  if (key === lastSent) return;
  sending = true;
  try {
    await strip.color(rgb);
    lastSent = key;
  } catch (e) {
    console.warn(e); // a real disconnect fires its own event; otherwise retry next tick
  } finally { sending = false; }
}

// Browsers slow page timers down in background tabs, but not worker timers.
const clock = new Worker(URL.createObjectURL(new Blob(['setInterval(() => postMessage(0), 50)'])));
clock.onmessage = tick;

showSettings();
render(navigator.bluetooth ? 'Not connected' : 'This browser has no Web Bluetooth. Use Edge or Chrome.');
$('connect').disabled = !navigator.bluetooth;
