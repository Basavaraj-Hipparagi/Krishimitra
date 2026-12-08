if (sessionStorage.getItem('krishiAdmin') !== 'yes') {
  location.href = 'index.html';
}

const BUILTIN_CROP_NAMES = [
  'Paddy',
  'Ragi',
  'Maize',
  'Jowar',
  'Red Gram (Pigeon Pea)',
  'Groundnut (Peanut)',
  'Cotton',
  'Sugarcane'
];

const read = k => JSON.parse(localStorage.getItem(k) || '[]');
const write = (k, v) => localStorage.setItem(k, JSON.stringify(v));

function escapeHtml(s) {
  return String(s).replace(/[&<>"']/g, c => ({
    '&': '&amp;',
    '<': '&lt;',
    '>': '&gt;',
    '"': '&quot;',
    "'": '&#39;'
  }[c]));
}

function render(key, id, format) {
  const el = document.getElementById(id);
  el.innerHTML = read(key).map(x => `<li>${format(x)}</li>`).join('') || '<li class="small">No custom records yet.</li>';
}

function add(key, obj) {
  const a = read(key);
  a.push(obj);
  write(key, a);
  location.reload();
}

document.getElementById('logout').onclick = () => {
  sessionStorage.removeItem('krishiAdmin');
  location.href = 'index.html';
};

document.getElementById('addCrop').onclick = () => {
  const n = document.getElementById('cropName').value.trim();
  const i = document.getElementById('cropInfo').value.trim();
  if (n && i) add('krishiCrops', { n, i });
};

document.getElementById('addScheme').onclick = () => {
  const n = document.getElementById('schemeName').value.trim();
  const u = document.getElementById('schemeUrl').value.trim();
  if (n && u) add('krishiSchemes', { n, u });
};

document.getElementById('addDisease').onclick = () => {
  const n = document.getElementById('diseaseName').value.trim();
  const i = document.getElementById('diseaseInfo').value.trim();
  if (n && i) add('krishiDiseases', { n, i });
};

document.getElementById('addNews').onclick = () => {
  const n = document.getElementById('newsTitle').value.trim();
  const u = document.getElementById('newsSource').value.trim();
  if (n) add('krishiNews', { n, u });
};

const customCrops = read('krishiCrops');
document.getElementById('cropCount').textContent = BUILTIN_CROP_NAMES.length + customCrops.length;

const builtInHtml = BUILTIN_CROP_NAMES.map(name => `<li><strong>${escapeHtml(name)}</strong> — <span class="small">Built-in PDF Crop Guide</span></li>`).join('');
const customHtml = customCrops.map(x => `<li><strong>${escapeHtml(x.n)}</strong> — ${escapeHtml(x.i)}</li>`).join('');
document.getElementById('cropList').innerHTML = builtInHtml + customHtml;

render('krishiSchemes', 'schemeList', x => `${escapeHtml(x.n)} — ${escapeHtml(x.u)}`);
render('krishiDiseases', 'diseaseList', x => `${escapeHtml(x.n)} — ${escapeHtml(x.i)}`);
render('krishiNews', 'newsList', x => `${escapeHtml(x.n)} — ${escapeHtml(x.u)}`);

async function renderContactFeedback() {
  const list = document.getElementById("feedbackList");
  try {
    const response = await fetch("/api/admin/contact", { cache: "no-store" });
    const payload = await response.json();
    if (!response.ok) throw new Error(payload.error || "Could not load contact feedback.");
    const saved = payload.submissions;
    const old = read("krishiFeedback");
    document.getElementById("feedbackCount").textContent = saved.length + old.length;
    list.innerHTML = [...saved, ...old].map(entry => `<li><b>${escapeHtml(entry.name)}</b> <time>${escapeHtml(entry.submitted_at ? new Date(entry.submitted_at).toLocaleString() : entry.date)}</time><p>${escapeHtml(entry.message)}</p></li>`).join("")
      || '<li class="small">No feedback received yet.</li>';
  } catch (error) {
    list.textContent = error.message;
  }
}
void renderContactFeedback();
window.addEventListener("focus", renderContactFeedback);
