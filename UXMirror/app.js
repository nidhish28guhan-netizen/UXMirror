/* =========================================================================
   UXMirror — App
   No backend. No accounts. Everything below runs in this browser only.
   ========================================================================= */

(() => {
  const HISTORY_KEY = 'uxmirror_history';
  const THEME_KEY = 'uxmirror_theme';
  const AI_ENABLED_KEY = 'uxmirror_ai_enabled';

  const state = {
    inputs: { html: '', css: '', js: '', images: [], filenames: [] },
    lastReport: null,
  };

  /* ---------------- view switching ---------------- */

  function showView(id) {
    document.querySelectorAll('.view').forEach(v => v.classList.remove('active'));
    document.getElementById(id).classList.add('active');
    document.querySelectorAll('.navlinks a').forEach(a => a.classList.toggle('active', a.dataset.view === id));
    window.scrollTo({ top: 0, behavior: 'instant' in window ? 'instant' : 'auto' });
    if (id === 'view-history') renderHistory();
  }

  document.querySelectorAll('[data-view]').forEach(el => {
    el.addEventListener('click', e => { e.preventDefault(); showView(el.dataset.view); });
  });

  /* ---------------- theme ---------------- */

  function applyTheme(t) {
    document.documentElement.setAttribute('data-theme', t);
    localStorage.setItem(THEME_KEY, t);
  }
  applyTheme(localStorage.getItem(THEME_KEY) || 'dark');
  document.getElementById('theme-toggle').addEventListener('click', () => {
    applyTheme(document.documentElement.getAttribute('data-theme') === 'dark' ? 'light' : 'dark');
  });

  /* ---------------- AI key management ---------------- */

  const aiKeyInput = document.getElementById('ai-key-input');
  const aiEnableCheckbox = document.getElementById('ai-enable-checkbox');
  aiKeyInput.value = AIEngine.getKey();
  aiEnableCheckbox.checked = localStorage.getItem(AI_ENABLED_KEY) === '1' && AIEngine.hasKey();

  document.getElementById('ai-key-save').addEventListener('click', () => {
    AIEngine.setKey(aiKeyInput.value.trim());
    localStorage.setItem(AI_ENABLED_KEY, aiKeyInput.value.trim() ? '1' : '0');
    aiEnableCheckbox.checked = !!aiKeyInput.value.trim();
    flash('ai-key-status', AIEngine.hasKey() ? 'Key saved to this browser only.' : 'Key cleared.');
  });
  document.getElementById('ai-key-clear').addEventListener('click', () => {
    AIEngine.setKey('');
    aiKeyInput.value = '';
    aiEnableCheckbox.checked = false;
    localStorage.setItem(AI_ENABLED_KEY, '0');
    flash('ai-key-status', 'Key removed from this browser.');
  });

  function flash(id, msg) {
    const el = document.getElementById(id);
    el.textContent = msg;
    el.classList.add('show');
    setTimeout(() => el.classList.remove('show'), 3200);
  }

  /* ---------------- file intake ---------------- */

  const dropzone = document.getElementById('dropzone');
  const fileInput = document.getElementById('file-input');
  const fileListEl = document.getElementById('file-list');
  const htmlPasteEl = document.getElementById('html-paste');

  ['dragenter', 'dragover'].forEach(evt =>
    dropzone.addEventListener(evt, e => { e.preventDefault(); dropzone.classList.add('drag'); }));
  ['dragleave', 'drop'].forEach(evt =>
    dropzone.addEventListener(evt, e => { e.preventDefault(); dropzone.classList.remove('drag'); }));
  dropzone.addEventListener('drop', e => handleFiles(e.dataTransfer.files));
  dropzone.addEventListener('click', () => fileInput.click());
  fileInput.addEventListener('change', () => handleFiles(fileInput.files));

  function resetInputs() {
    state.inputs = { html: '', css: '', js: '', images: [], filenames: [] };
    fileListEl.innerHTML = '';
  }

  async function handleFiles(fileListRaw) {
    const files = Array.from(fileListRaw);
    for (const file of files) {
      state.inputs.filenames.push(file.name);
      const ext = file.name.split('.').pop().toLowerCase();
      if (['zip'].includes(ext)) {
        await handleZip(file);
      } else if (['png', 'jpg', 'jpeg', 'webp', 'gif', 'svg'].includes(ext)) {
        await handleImage(file);
      } else if (['html', 'htm'].includes(ext)) {
        state.inputs.html += await file.text() + '\n';
      } else if (['css', 'scss', 'less'].includes(ext)) {
        state.inputs.css += await file.text() + '\n';
      } else if (['js', 'jsx', 'ts', 'tsx'].includes(ext)) {
        state.inputs.js += await file.text() + '\n';
      } else if (['heic', 'pdf'].includes(ext)) {
        addFileChip(file.name, `${ext.toUpperCase()} noted — pixel-level analysis needs a browser-renderable image (PNG/JPG/WebP/SVG). File is listed for stack detection only.`);
        continue;
      }
      addFileChip(file.name);
    }
    updateRunButton();
  }

  async function handleImage(file) {
    const url = URL.createObjectURL(file);
    const img = new Image();
    await new Promise((res) => { img.onload = res; img.onerror = res; img.src = url; });
    state.inputs.images.push(img);
  }

  async function handleZip(file) {
    if (!window.JSZip) { addFileChip(file.name, 'ZIP support failed to load.'); return; }
    const zip = await JSZip.loadAsync(file);
    const entries = Object.values(zip.files).filter(f => !f.dir);
    for (const entry of entries) {
      const ext = entry.name.split('.').pop().toLowerCase();
      state.inputs.filenames.push(entry.name);
      if (['html', 'htm'].includes(ext)) state.inputs.html += await entry.async('text') + '\n';
      else if (['css', 'scss', 'less'].includes(ext)) state.inputs.css += await entry.async('text') + '\n';
      else if (['js', 'jsx', 'ts', 'tsx'].includes(ext)) state.inputs.js += await entry.async('text') + '\n';
      else if (['png', 'jpg', 'jpeg', 'webp'].includes(ext) && state.inputs.images.length < 6) {
        const blob = await entry.async('blob');
        const url = URL.createObjectURL(blob);
        const img = new Image();
        await new Promise((res) => { img.onload = res; img.onerror = res; img.src = url; });
        state.inputs.images.push(img);
      }
    }
    addFileChip(`${file.name} (${entries.length} files extracted)`);
  }

  function addFileChip(name, note) {
    const chip = document.createElement('div');
    chip.className = 'file-chip';
    chip.innerHTML = `<span>${escapeHtml(name)}</span>${note ? `<small>${escapeHtml(note)}</small>` : ''}`;
    fileListEl.appendChild(chip);
  }

  document.getElementById('clear-files').addEventListener('click', () => { resetInputs(); updateRunButton(); });

  htmlPasteEl.addEventListener('input', () => {
    state.inputs.html = htmlPasteEl.value;
    updateRunButton();
  });

  function updateRunButton() {
    const has = state.inputs.html || state.inputs.css || state.inputs.js || state.inputs.images.length;
    document.getElementById('run-analysis').disabled = !has;
  }

  /* ---------------- run analysis ---------------- */

  document.getElementById('run-analysis').addEventListener('click', runAnalysis);

  async function runAnalysis() {
    const btn = document.getElementById('run-analysis');
    btn.disabled = true;
    setProgress(true, 'Parsing input…');

    const { html, css, js, images, filenames } = state.inputs;
    const doc = html ? new DOMParser().parseFromString(html, 'text/html') : null;

    setProgress(true, 'Running color & contrast analysis…');
    const colorResult = images.length ? Engine.analyzeColorFromImage(images[0]) : null;

    setProgress(true, 'Checking typography…');
    const typographyResult = Engine.analyzeTypography(css);

    setProgress(true, 'Checking borders & motion…');
    const bordersResult = Engine.analyzeBorders(css);
    const motionResult = Engine.analyzeMotion(css);

    setProgress(true, 'Scanning components…');
    const componentsResult = Engine.analyzeComponents(doc);

    setProgress(true, 'Running accessibility audit…');
    const a11yResult = await Engine.analyzeAccessibility(doc);

    setProgress(true, 'Checking technical quality…');
    const techResult = Engine.analyzeTechnical({ html, css, js });

    setProgress(true, 'Reading business & marketing signals…');
    const bizMkt = Engine.analyzeBusinessMarketing(html);
    const uxResult = Engine.analyzeUX(doc, html);

    const stack = Engine.detectStack({ html, css, js, filenames });

    const domains = {
      'Visual Design': { score: colorResult ? colorResult.score : null, findings: colorResult ? colorResult.findings : [{ sev: 'neutral', text: 'Upload an image/screenshot to score visual design.' }] },
      'Color Intelligence': { score: colorResult ? colorResult.score : null, findings: colorResult ? [...colorResult.findings, { sev: 'neutral', text: `Harmony: ${colorResult.harmony}` }] : [{ sev: 'neutral', text: 'No image provided.' }] },
      'Typography': { score: typographyResult ? typographyResult.score : null, findings: typographyResult ? typographyResult.findings : [{ sev: 'neutral', text: 'No CSS provided.' }] },
      'Components': { score: componentsResult ? componentsResult.score : null, findings: componentsResult ? componentsResult.findings : [{ sev: 'neutral', text: 'No HTML provided.' }] },
      'Borders & Effects': { score: bordersResult ? bordersResult.score : null, findings: bordersResult ? bordersResult.findings : [{ sev: 'neutral', text: 'No CSS provided.' }] },
      'Motion': { score: motionResult ? motionResult.score : null, findings: motionResult ? motionResult.findings : [{ sev: 'neutral', text: 'No CSS provided.' }] },
      'Accessibility': { score: a11yResult ? a11yResult.score : null, findings: a11yResult ? a11yResult.findings : [{ sev: 'neutral', text: 'No HTML provided.' }] },
      'UX': { score: uxResult ? uxResult.score : null, findings: uxResult ? uxResult.findings : [{ sev: 'neutral', text: 'No HTML provided.' }] },
      'Business': { score: bizMkt ? bizMkt.business.score : null, findings: bizMkt ? bizMkt.business.findings : [{ sev: 'neutral', text: 'No HTML provided.' }] },
      'Marketing': { score: bizMkt ? bizMkt.marketing.score : null, findings: bizMkt ? bizMkt.marketing.findings : [{ sev: 'neutral', text: 'No HTML provided.' }] },
      'Technical Quality': { score: techResult.score, findings: techResult.findings },
    };

    let aiResult = null;
    const useAI = aiEnableCheckbox.checked && AIEngine.hasKey();
    if (useAI) {
      setProgress(true, 'Requesting AI-enhanced critique…');
      try {
        const h1 = doc ? (doc.querySelector('h1') ? doc.querySelector('h1').textContent.trim() : '') : '';
        const deterministicSummary = Object.fromEntries(Object.entries(domains).map(([k, v]) => [k, v.score]));
        aiResult = await AIEngine.enrichAnalysis({ stack, h1, deterministicSummary, htmlExcerpt: html });
        blendAI(domains, aiResult);
      } catch (e) {
        aiResult = { error: e.message };
      }
    }

    const overall = Engine.overallScore(Object.fromEntries(Object.entries(domains).map(([k, v]) => [k, v.score])));

    const report = {
      id: 'r_' + Date.now().toString(36),
      timestamp: new Date().toISOString(),
      source: filenames.length ? filenames.join(', ') : 'pasted HTML',
      stack,
      overall,
      domains,
      ai: aiResult,
      aiUsed: !!useAI,
    };

    state.lastReport = report;
    saveToHistory(report);
    setProgress(false);
    renderReport(report);
    showView('view-report');
  }

  function blendAI(domains, ai) {
    if (!ai || ai.error || !ai.domains) return;
    const map = { visual_design: 'Visual Design', ux: 'UX', business: 'Business', marketing: 'Marketing' };
    Object.entries(map).forEach(([aiKey, domainKey]) => {
      const aiD = ai.domains[aiKey];
      if (!aiD) return;
      const existing = domains[domainKey];
      const blendedScore = existing.score != null ? (existing.score + aiD.score) / 2 : aiD.score;
      const aiFindings = [
        ...(aiD.strengths || []).map(t => ({ sev: 'good', text: t, ai: true })),
        ...(aiD.weaknesses || []).map(t => ({ sev: 'warn', text: t, ai: true })),
      ];
      domains[domainKey] = { score: blendedScore, findings: [...existing.findings, ...aiFindings] };
    });
  }

  function setProgress(active, msg) {
    const el = document.getElementById('progress');
    el.classList.toggle('active', active);
    if (msg) el.querySelector('span').textContent = msg;
  }

  /* ---------------- report rendering ---------------- */

  const SEV_LABEL = { good: 'Strength', warn: 'Needs attention', bad: 'Issue', neutral: 'Note' };

  function scoreBand(score) {
    if (score == null) return 'unknown';
    if (score >= 7.5) return 'strong';
    if (score >= 5.5) return 'mid';
    return 'priority';
  }

  function renderReport(report) {
    const root = document.getElementById('report-root');
    const overallBand = scoreBand(report.overall);

    root.innerHTML = `
      <div class="report-head">
        <div>
          <p class="eyebrow">Report · ${escapeHtml(report.source)}</p>
          <h2>Overall readiness <span class="score-big ${overallBand}">${report.overall != null ? report.overall.toFixed(1) : '—'}</span><span class="of10">/10</span></h2>
          <p class="stack-line">${report.stack.length ? 'Detected: ' + report.stack.map(escapeHtml).join(' · ') : 'No specific framework signatures detected.'}</p>
          ${report.aiUsed ? (report.ai && !report.ai.error ? `<p class="ai-summary">${escapeHtml(report.ai.executive_summary || '')}</p>` : `<p class="ai-error">AI enrichment failed: ${escapeHtml(report.ai ? report.ai.error : 'unknown error')}</p>`) : `<p class="ai-off">Deterministic analysis only — enable AI critique in Analyze for qualitative depth.</p>`}
        </div>
        <div class="report-actions">
          <button class="btn-secondary" id="export-md">Export Markdown</button>
          <button class="btn-secondary" id="export-json">Export JSON</button>
          <button class="btn-secondary" id="export-csv">Export CSV</button>
          <button class="btn-primary" id="export-pdf">Export PDF</button>
          <button class="btn-secondary" id="share-link">Copy share link</button>
        </div>
      </div>

      <div class="filter-row">
        <input type="search" id="finding-search" placeholder="Search findings…">
        <div class="sev-filters">
          <label><input type="checkbox" value="good" checked> Strengths</label>
          <label><input type="checkbox" value="warn" checked> Needs attention</label>
          <label><input type="checkbox" value="bad" checked> Issues</label>
          <label><input type="checkbox" value="neutral" checked> Notes</label>
        </div>
      </div>

      <div class="domain-cards" id="domain-cards"></div>

      ${report.ai && !report.ai.error ? `
      <div class="ai-lists">
        <div><h4>Priority improvements</h4><ul>${(report.ai.priority_improvements || []).map(t => `<li>${escapeHtml(t)}</li>`).join('') || '<li class="muted">None returned.</li>'}</ul></div>
        <div><h4>Quick wins</h4><ul>${(report.ai.quick_wins || []).map(t => `<li>${escapeHtml(t)}</li>`).join('') || '<li class="muted">None returned.</li>'}</ul></div>
      </div>` : ''}

      ${report.aiUsed && report.ai && !report.ai.error ? `
      <div class="ai-chat-panel">
        <h4>Ask about this report</h4>
        <div id="chat-log" class="chat-log"></div>
        <div class="chat-input-row">
          <input type="text" id="chat-input" placeholder="e.g. Why is accessibility scoring low?">
          <button class="btn-primary" id="chat-send">Ask</button>
        </div>
      </div>` : ''}
    `;

    const cardsEl = document.getElementById('domain-cards');
    Object.entries(report.domains).forEach(([name, d]) => {
      const band = scoreBand(d.score);
      const card = document.createElement('div');
      card.className = 'domain-card';
      card.dataset.domain = name;
      card.innerHTML = `
        <button class="domain-card-head">
          <span class="dname">${escapeHtml(name)}</span>
          <span class="dscore ${band}">${d.score != null ? d.score.toFixed(1) : '—'}</span>
        </button>
        <div class="bar-track"><div class="bar-fill ${band}" style="width:${d.score != null ? (d.score * 10) + '%' : '0%'}"></div></div>
        <ul class="finding-list">
          ${d.findings.map(f => `<li class="sev-${f.sev}" data-sev="${f.sev}"><span class="sev-tag">${f.ai ? 'AI · ' : ''}${SEV_LABEL[f.sev] || 'Note'}</span>${escapeHtml(f.text)}</li>`).join('')}
        </ul>
      `;
      card.querySelector('.domain-card-head').addEventListener('click', () => card.classList.toggle('open'));
      cardsEl.appendChild(card);
    });

    wireFilters(report);
    wireExports(report);
    if (document.getElementById('chat-send')) wireChat(report);
  }

  function wireFilters(report) {
    const search = document.getElementById('finding-search');
    const checks = document.querySelectorAll('.sev-filters input');
    function apply() {
      const q = search.value.toLowerCase();
      const active = [...checks].filter(c => c.checked).map(c => c.value);
      document.querySelectorAll('.finding-list li').forEach(li => {
        const matchesSev = active.includes(li.dataset.sev);
        const matchesText = li.textContent.toLowerCase().includes(q);
        li.style.display = matchesSev && matchesText ? '' : 'none';
      });
    }
    search.addEventListener('input', apply);
    checks.forEach(c => c.addEventListener('change', apply));
  }

  function wireChat(report) {
    const log = document.getElementById('chat-log');
    document.getElementById('chat-send').addEventListener('click', async () => {
      const input = document.getElementById('chat-input');
      const q = input.value.trim();
      if (!q) return;
      appendChat(log, 'you', q);
      input.value = '';
      appendChat(log, 'ai', '…thinking');
      try {
        const answer = await AIEngine.chat(q, { overall: report.overall, domains: Object.fromEntries(Object.entries(report.domains).map(([k, v]) => [k, v.score])), ai: report.ai });
        log.lastChild.textContent = answer;
      } catch (e) { log.lastChild.textContent = 'Error: ' + e.message; }
    });
  }
  function appendChat(log, who, text) {
    const row = document.createElement('div');
    row.className = 'chat-row ' + who;
    row.textContent = text;
    log.appendChild(row);
    log.scrollTop = log.scrollHeight;
  }

  /* ---------------- exports ---------------- */

  function wireExports(report) {
    document.getElementById('export-json').addEventListener('click', () => download(`uxmirror-${report.id}.json`, JSON.stringify(report, null, 2), 'application/json'));
    document.getElementById('export-md').addEventListener('click', () => download(`uxmirror-${report.id}.md`, toMarkdown(report), 'text/markdown'));
    document.getElementById('export-csv').addEventListener('click', () => download(`uxmirror-${report.id}.csv`, toCSV(report), 'text/csv'));
    document.getElementById('export-pdf').addEventListener('click', () => exportPDF(report));
    document.getElementById('share-link').addEventListener('click', () => makeShareLink(report));
  }

  function toMarkdown(report) {
    let md = `# UXMirror Report\n\n**Source:** ${report.source}\n**Generated:** ${report.timestamp}\n**Overall readiness:** ${report.overall != null ? report.overall.toFixed(1) : '—'}/10\n\n`;
    if (report.ai && report.ai.executive_summary) md += `## Executive Summary\n${report.ai.executive_summary}\n\n`;
    md += `## Category Scores\n\n| Domain | Score |\n|---|---|\n`;
    Object.entries(report.domains).forEach(([k, v]) => { md += `| ${k} | ${v.score != null ? v.score.toFixed(1) : '—'} |\n`; });
    md += `\n## Detailed Findings\n`;
    Object.entries(report.domains).forEach(([k, v]) => {
      md += `\n### ${k}\n`;
      v.findings.forEach(f => { md += `- **${SEV_LABEL[f.sev]}:** ${f.text}\n`; });
    });
    if (report.ai && report.ai.priority_improvements) {
      md += `\n## Priority Improvements\n` + report.ai.priority_improvements.map(t => `- ${t}`).join('\n');
      md += `\n\n## Quick Wins\n` + (report.ai.quick_wins || []).map(t => `- ${t}`).join('\n');
    }
    return md;
  }

  function toCSV(report) {
    let rows = [['Domain', 'Score', 'Severity', 'Finding']];
    Object.entries(report.domains).forEach(([k, v]) => {
      v.findings.forEach(f => rows.push([k, v.score != null ? v.score.toFixed(1) : '', SEV_LABEL[f.sev], f.text]));
    });
    return rows.map(r => r.map(c => `"${String(c).replace(/"/g, '""')}"`).join(',')).join('\n');
  }

  function exportPDF(report) {
    if (!window.jspdf) { alert('PDF library failed to load.'); return; }
    const { jsPDF } = window.jspdf;
    const doc = new jsPDF();
    let y = 18;
    doc.setFontSize(18); doc.text('UXMirror Report', 14, y); y += 8;
    doc.setFontSize(10); doc.text(`Source: ${report.source}`, 14, y); y += 5;
    doc.text(`Generated: ${report.timestamp}`, 14, y); y += 5;
    doc.setFontSize(13); doc.text(`Overall readiness: ${report.overall != null ? report.overall.toFixed(1) : '—'}/10`, 14, y); y += 10;

    Object.entries(report.domains).forEach(([k, v]) => {
      if (y > 270) { doc.addPage(); y = 18; }
      doc.setFontSize(12); doc.text(`${k} — ${v.score != null ? v.score.toFixed(1) : '—'}/10`, 14, y); y += 6;
      doc.setFontSize(9);
      v.findings.slice(0, 6).forEach(f => {
        const lines = doc.splitTextToSize(`• [${SEV_LABEL[f.sev]}] ${f.text}`, 180);
        lines.forEach(line => { if (y > 285) { doc.addPage(); y = 18; } doc.text(line, 18, y); y += 4.5; });
      });
      y += 4;
    });
    doc.save(`uxmirror-${report.id}.pdf`);
  }

  function makeShareLink(report) {
    const compact = {
      source: report.source, timestamp: report.timestamp, overall: report.overall, stack: report.stack,
      domains: Object.fromEntries(Object.entries(report.domains).map(([k, v]) => [k, { score: v.score, findings: v.findings.slice(0, 4) }])),
    };
    const encoded = btoa(encodeURIComponent(JSON.stringify(compact)));
    const url = `${location.origin}${location.pathname}#shared=${encoded}`;
    navigator.clipboard?.writeText(url).catch(() => {});
    prompt('Shareable link (contains a condensed, read-only copy of this report — no server involved):', url);
  }

  function download(filename, content, mime) {
    const blob = new Blob([content], { type: mime });
    const a = document.createElement('a');
    a.href = URL.createObjectURL(blob);
    a.download = filename;
    a.click();
    URL.revokeObjectURL(a.href);
  }

  /* ---------------- history (localStorage only) ---------------- */

  function saveToHistory(report) {
    const list = getHistory();
    list.unshift({
      id: report.id, timestamp: report.timestamp, source: report.source,
      overall: report.overall, domains: report.domains, ai: report.ai, aiUsed: report.aiUsed, stack: report.stack,
    });
    localStorage.setItem(HISTORY_KEY, JSON.stringify(list.slice(0, 20)));
  }
  function getHistory() {
    try { return JSON.parse(localStorage.getItem(HISTORY_KEY) || '[]'); } catch (e) { return []; }
  }
  function renderHistory() {
    const el = document.getElementById('history-list');
    const list = getHistory();
    if (!list.length) { el.innerHTML = `<p class="muted">No analyses yet on this device. Everything here lives only in this browser's local storage.</p>`; return; }
    el.innerHTML = list.map(r => `
      <div class="history-row" data-id="${r.id}">
        <div>
          <strong>${escapeHtml(r.source)}</strong>
          <div class="muted small">${new Date(r.timestamp).toLocaleString()}</div>
        </div>
        <span class="dscore ${scoreBand(r.overall)}">${r.overall != null ? r.overall.toFixed(1) : '—'}</span>
        <button class="btn-secondary view-report-btn">View</button>
      </div>`).join('');
    el.querySelectorAll('.history-row').forEach(row => {
      row.querySelector('.view-report-btn').addEventListener('click', () => {
        const r = list.find(x => x.id === row.dataset.id);
        renderReport({ ...r, id: r.id }); showView('view-report');
      });
    });
  }
  document.getElementById('clear-history').addEventListener('click', () => {
    if (confirm('Delete all locally stored analyses? This cannot be undone.')) {
      localStorage.removeItem(HISTORY_KEY);
      renderHistory();
    }
  });

  /* ---------------- shared link viewer ---------------- */

  function checkForSharedReport() {
    const m = location.hash.match(/shared=([^&]+)/);
    if (!m) return;
    try {
      const compact = JSON.parse(decodeURIComponent(atob(m[1])));
      renderReport({ id: 'shared', aiUsed: false, ai: null, ...compact });
      showView('view-report');
    } catch (e) { /* ignore malformed hash */ }
  }

  /* ---------------- utils ---------------- */

  function escapeHtml(s) {
    return String(s == null ? '' : s).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  }

  /* ---------------- init ---------------- */

  updateRunButton();
  checkForSharedReport();
})();
