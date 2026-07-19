/* =========================================================================
   UXMirror — Analysis Engine
   All functions here are real, deterministic, client-side analyzers.
   No network calls. No data leaves the browser.
   ========================================================================= */

const Engine = (() => {

  /* ---------------- color utilities ---------------- */

  function relLuminance(r, g, b) {
    const t = [r, g, b].map(v => {
      v /= 255;
      return v <= 0.03928 ? v / 12.92 : Math.pow((v + 0.055) / 1.055, 2.4);
    });
    return 0.2126 * t[0] + 0.7152 * t[1] + 0.0722 * t[2];
  }

  function contrastRatio(rgb1, rgb2) {
    const L1 = relLuminance(...rgb1);
    const L2 = relLuminance(...rgb2);
    const [hi, lo] = L1 > L2 ? [L1, L2] : [L2, L1];
    return (hi + 0.05) / (lo + 0.05);
  }

  function rgbToHsl(r, g, b) {
    r /= 255; g /= 255; b /= 255;
    const max = Math.max(r, g, b), min = Math.min(r, g, b);
    let h, s, l = (max + min) / 2;
    if (max === min) { h = s = 0; }
    else {
      const d = max - min;
      s = l > 0.5 ? d / (2 - max - min) : d / (max + min);
      switch (max) {
        case r: h = (g - b) / d + (g < b ? 6 : 0); break;
        case g: h = (b - r) / d + 2; break;
        default: h = (r - g) / d + 4;
      }
      h *= 60;
    }
    return [h, s * 100, l * 100];
  }

  function hex(r, g, b) {
    return '#' + [r, g, b].map(v => v.toString(16).padStart(2, '0')).join('');
  }

  // Extract dominant colors from an <img> via canvas pixel sampling + bucket quantization
  function extractPalette(imgEl, maxColors = 6) {
    const canvas = document.createElement('canvas');
    const w = canvas.width = Math.min(imgEl.naturalWidth || 200, 200);
    const h = canvas.height = Math.min(imgEl.naturalHeight || 200, 200);
    const ctx = canvas.getContext('2d');
    ctx.drawImage(imgEl, 0, 0, w, h);
    let data;
    try { data = ctx.getImageData(0, 0, w, h).data; }
    catch (e) { return []; } // tainted canvas (cross-origin) — bail gracefully

    const buckets = {};
    for (let i = 0; i < data.length; i += 4 * 3) { // sample every 3rd pixel
      const r = data[i], g = data[i + 1], b = data[i + 2], a = data[i + 3];
      if (a < 128) continue;
      const key = [Math.round(r / 24) * 24, Math.round(g / 24) * 24, Math.round(b / 24) * 24].join(',');
      buckets[key] = (buckets[key] || 0) + 1;
    }
    const sorted = Object.entries(buckets).sort((a, b) => b[1] - a[1]).slice(0, maxColors);
    const total = sorted.reduce((s, [, c]) => s + c, 0) || 1;
    return sorted.map(([key, count]) => {
      const [r, g, b] = key.split(',').map(Number);
      return { rgb: [r, g, b], hex: hex(r, g, b), hsl: rgbToHsl(r, g, b), share: count / total };
    });
  }

  function classifyHarmony(palette) {
    if (palette.length < 2) return 'insufficient data';
    const hues = palette.map(c => c.hsl[0]);
    const sat = palette.map(c => c.hsl[1]);
    const avgSat = sat.reduce((a, b) => a + b, 0) / sat.length;
    if (avgSat < 12) return 'near-monochrome / neutral';
    let maxDelta = 0;
    for (let i = 0; i < hues.length; i++)
      for (let j = i + 1; j < hues.length; j++) {
        let d = Math.abs(hues[i] - hues[j]);
        d = Math.min(d, 360 - d);
        maxDelta = Math.max(maxDelta, d);
      }
    if (maxDelta < 40) return 'analogous';
    if (maxDelta > 150 && maxDelta < 210) return 'complementary';
    if (maxDelta >= 100 && maxDelta <= 150) return 'triadic-leaning';
    return 'mixed / eclectic';
  }

  function analyzeColorFromImage(imgEl) {
    const palette = extractPalette(imgEl);
    if (!palette.length) {
      return { score: null, note: 'Could not sample pixel data from this image.', findings: [] };
    }
    const sorted = [...palette].sort((a, b) => b.share - a.share);
    const bg = sorted[0].rgb;
    const fg = sorted[sorted.length - 1].rgb;
    const ratio = contrastRatio(bg, fg);
    const harmony = classifyHarmony(palette);

    const findings = [];
    let score = 5;
    if (ratio >= 4.5) { score += 2.5; findings.push({ sev: 'good', text: `Dominant contrast ratio is ${ratio.toFixed(2)}:1 — passes WCAG AA for normal text.` }); }
    else if (ratio >= 3) { score += 1; findings.push({ sev: 'warn', text: `Dominant contrast ratio is ${ratio.toFixed(2)}:1 — passes AA large-text only, fails for body copy.` }); }
    else { score -= 1; findings.push({ sev: 'bad', text: `Dominant contrast ratio is ${ratio.toFixed(2)}:1 — fails WCAG AA.` }); }

    if (['analogous', 'complementary'].includes(harmony)) { score += 1.5; findings.push({ sev: 'good', text: `Palette reads as ${harmony} — a coherent, intentional color relationship.` }); }
    else if (harmony === 'near-monochrome / neutral') { score += 0.5; findings.push({ sev: 'neutral', text: 'Palette is low-saturation / near-monochrome. Safe, but may read as flat.' }); }
    else { findings.push({ sev: 'warn', text: `Palette hue spread is ${harmony} — check whether the variety is intentional.` }); }

    if (palette.length >= 5) { score -= 0.5; findings.push({ sev: 'warn', text: `${palette.length} distinct dominant color clusters detected — more than a typical disciplined UI palette (3–5).` }); }

    return { score: Math.max(0, Math.min(10, score)), palette, harmony, contrastRatio: ratio, findings };
  }

  /* ---------------- typography (CSS/HTML text) ---------------- */

  function analyzeTypography(cssText) {
    if (!cssText) return null;
    const families = [...new Set((cssText.match(/font-family\s*:\s*([^;{}]+)/gi) || [])
      .map(s => s.replace(/font-family\s*:\s*/i, '').split(',')[0].trim().replace(/['"]/g, '')))];
    const sizes = (cssText.match(/font-size\s*:\s*([\d.]+)(px|rem|em)/gi) || [])
      .map(s => {
        const m = s.match(/([\d.]+)(px|rem|em)/);
        const val = parseFloat(m[1]);
        return m[2] === 'rem' || m[2] === 'em' ? val * 16 : val;
      });
    const uniqueSizes = [...new Set(sizes.map(s => Math.round(s)))].sort((a, b) => a - b);
    const lineHeights = (cssText.match(/line-height\s*:\s*([\d.]+)/gi) || [])
      .map(s => parseFloat(s.match(/([\d.]+)/)[1])).filter(v => v > 0 && v < 4);

    const findings = [];
    let score = 6;

    if (families.length === 0) { findings.push({ sev: 'neutral', text: 'No explicit font-family declarations found — likely inherits system defaults.' }); }
    else if (families.length <= 2) { score += 1.5; findings.push({ sev: 'good', text: `${families.length} font ${families.length === 1 ? 'family' : 'families'} in use (${families.join(', ')}) — disciplined pairing.` }); }
    else if (families.length <= 3) { score += 0.5; findings.push({ sev: 'neutral', text: `${families.length} font families detected — on the edge of a clean system.` }); }
    else { score -= 1.5; findings.push({ sev: 'bad', text: `${families.length} font families detected (${families.join(', ')}) — likely to read as inconsistent.` }); }

    if (uniqueSizes.length) {
      const ratios = [];
      for (let i = 1; i < uniqueSizes.length; i++) ratios.push(uniqueSizes[i] / uniqueSizes[i - 1]);
      const ratioVariance = ratios.length ? Math.max(...ratios) - Math.min(...ratios) : 0;
      if (uniqueSizes.length >= 4 && ratioVariance < 0.6) { score += 1.5; findings.push({ sev: 'good', text: `${uniqueSizes.length} distinct sizes form a fairly consistent scale (${uniqueSizes.join('/')}px).` }); }
      else { findings.push({ sev: 'neutral', text: `${uniqueSizes.length} distinct font sizes in use (${uniqueSizes.slice(0, 8).join('/')}${uniqueSizes.length > 8 ? '…' : ''}px).` }); }
    }

    if (lineHeights.length) {
      const tight = lineHeights.filter(v => v < 1.3).length;
      if (tight / lineHeights.length > 0.4) { score -= 1; findings.push({ sev: 'warn', text: `${tight} of ${lineHeights.length} line-height declarations are under 1.3 — likely to crowd body text.` }); }
      else { score += 0.5; findings.push({ sev: 'good', text: 'Line-height values sit in a comfortable readable range.' }); }
    }

    return { score: Math.max(0, Math.min(10, score)), families, uniqueSizes, findings };
  }

  /* ---------------- borders & effects ---------------- */

  function analyzeBorders(cssText) {
    if (!cssText) return null;
    const radii = (cssText.match(/border-radius\s*:\s*([\d.]+)(px|rem|%)/gi) || [])
      .map(s => s.match(/([\d.]+)(px|rem|%)/)[0]);
    const uniqueRadii = [...new Set(radii)];
    const shadows = (cssText.match(/box-shadow\s*:\s*[^;{}]+/gi) || []).length;
    const blur = /backdrop-filter\s*:\s*blur/i.test(cssText);

    const findings = [];
    let score = 6;
    if (uniqueRadii.length && uniqueRadii.length <= 3) { score += 1.5; findings.push({ sev: 'good', text: `${uniqueRadii.length} distinct border-radius value(s) — consistent corner language (${uniqueRadii.join(', ')}).` }); }
    else if (uniqueRadii.length > 3) { score -= 1; findings.push({ sev: 'warn', text: `${uniqueRadii.length} distinct border-radius values found — corner treatment may feel inconsistent.` }); }

    if (shadows > 0) { findings.push({ sev: 'neutral', text: `${shadows} box-shadow declaration(s) found.` }); }
    if (blur) { score += 0.5; findings.push({ sev: 'good', text: 'Backdrop blur (glassmorphism) detected — check it\'s used sparingly and with sufficient contrast underneath.' }); }

    return { score: Math.max(0, Math.min(10, score)), uniqueRadii, shadows, findings };
  }

  /* ---------------- motion ---------------- */

  function analyzeMotion(cssText) {
    if (!cssText) return null;
    const transitions = (cssText.match(/transition\s*:\s*[^;{}]+/gi) || []).length;
    const animations = (cssText.match(/@keyframes|animation\s*:/gi) || []).length;
    const durations = (cssText.match(/(\d+)ms|(\d*\.?\d+)s\b/gi) || []).slice(0, 30);

    const findings = [];
    let score = 5;
    if (transitions + animations === 0) { findings.push({ sev: 'neutral', text: 'No CSS transitions or animations detected.' }); }
    else {
      score += 1;
      findings.push({ sev: 'good', text: `${transitions} transition rule(s) and ${animations} animation/@keyframes rule(s) found.` });
      if (durations.length >= 3) {
        const ms = durations.map(d => d.includes('ms') ? parseFloat(d) : parseFloat(d) * 1000);
        const spread = Math.max(...ms) - Math.min(...ms);
        if (spread > 600) { score -= 1; findings.push({ sev: 'warn', text: `Motion durations range widely (${Math.min(...ms)}ms–${Math.max(...ms)}ms) — may feel unevenly timed.` }); }
        else { score += 0.5; findings.push({ sev: 'good', text: 'Motion durations are fairly consistent.' }); }
      }
    }
    const reducedMotion = /prefers-reduced-motion/i.test(cssText);
    if (reducedMotion) { score += 1; findings.push({ sev: 'good', text: 'prefers-reduced-motion is respected.' }); }
    else if (transitions + animations > 0) { findings.push({ sev: 'warn', text: 'No prefers-reduced-motion handling found alongside active animation.' }); }

    return { score: Math.max(0, Math.min(10, score)), findings };
  }

  /* ---------------- components (from HTML) ---------------- */

  function analyzeComponents(doc) {
    if (!doc) return null;
    const counts = {
      buttons: doc.querySelectorAll('button, [role="button"], .btn, .button').length,
      forms: doc.querySelectorAll('form').length,
      inputs: doc.querySelectorAll('input, textarea, select').length,
      tables: doc.querySelectorAll('table').length,
      nav: doc.querySelectorAll('nav').length,
      modals: doc.querySelectorAll('[role="dialog"], .modal, dialog').length,
      tabs: doc.querySelectorAll('[role="tablist"], .tabs').length,
      cards: doc.querySelectorAll('.card').length,
    };
    const total = Object.values(counts).reduce((a, b) => a + b, 0);
    const findings = [];
    let score = total > 0 ? 6.5 : 4;
    Object.entries(counts).forEach(([k, v]) => { if (v > 0) findings.push({ sev: 'neutral', text: `${v} ${k} detected.` }); });
    if (counts.nav === 0) { score -= 1; findings.push({ sev: 'warn', text: 'No <nav> landmark found.' }); }
    if (counts.forms > 0 && counts.inputs === 0) { score -= 1; findings.push({ sev: 'bad', text: 'Form present with no detectable input fields.' }); }
    return { score: Math.max(0, Math.min(10, score)), counts, findings };
  }

  /* ---------------- accessibility (axe-core if available) ---------------- */

  async function analyzeAccessibility(doc) {
    if (!doc) return null;
    const findings = [];
    let score = 7;

    const imgs = [...doc.querySelectorAll('img')];
    const missingAlt = imgs.filter(i => !i.hasAttribute('alt')).length;
    if (imgs.length) {
      if (missingAlt === 0) { score += 0.5; findings.push({ sev: 'good', text: `All ${imgs.length} image(s) have an alt attribute.` }); }
      else { score -= Math.min(2.5, missingAlt * 0.5); findings.push({ sev: 'bad', text: `${missingAlt} of ${imgs.length} image(s) are missing alt text.` }); }
    }

    const inputs = [...doc.querySelectorAll('input, textarea, select')];
    const unlabeled = inputs.filter(i => {
      const id = i.getAttribute('id');
      const hasLabel = id && doc.querySelector(`label[for="${id}"]`);
      return !hasLabel && !i.getAttribute('aria-label') && !i.getAttribute('aria-labelledby');
    }).length;
    if (inputs.length) {
      if (unlabeled === 0) { score += 0.5; findings.push({ sev: 'good', text: 'All form fields have an associated label.' }); }
      else { score -= Math.min(2, unlabeled * 0.4); findings.push({ sev: 'bad', text: `${unlabeled} of ${inputs.length} form field(s) have no associated label.` }); }
    }

    const heads = ['h1', 'h2', 'h3', 'h4', 'h5', 'h6'].map(t => doc.querySelectorAll(t).length);
    if (heads[0] === 0) { score -= 1; findings.push({ sev: 'warn', text: 'No <h1> found on the page.' }); }
    else if (heads[0] > 1) { findings.push({ sev: 'warn', text: `${heads[0]} <h1> elements found — usually there should be one.` }); }

    if (!doc.querySelector('[lang]') && !doc.documentElement.getAttribute('lang')) {
      findings.push({ sev: 'warn', text: 'No lang attribute set on the document.' });
    }

    // run axe-core for a real automated WCAG audit, if it loaded
    if (window.axe) {
      try {
        const container = document.createElement('div');
        container.style.cssText = 'position:absolute;left:-99999px;top:0;width:1200px;';
        container.innerHTML = doc.body ? doc.body.innerHTML : '';
        document.body.appendChild(container);
        const results = await window.axe.run(container, { resultTypes: ['violations'] });
        document.body.removeChild(container);
        if (results.violations.length) {
          score -= Math.min(3, results.violations.length * 0.4);
          results.violations.slice(0, 12).forEach(v => {
            findings.push({ sev: v.impact === 'critical' || v.impact === 'serious' ? 'bad' : 'warn', text: `axe: ${v.help} (${v.nodes.length} element${v.nodes.length > 1 ? 's' : ''}, impact: ${v.impact || 'n/a'})` });
          });
        } else {
          score += 1;
          findings.push({ sev: 'good', text: 'axe-core automated audit found zero violations.' });
        }
      } catch (e) { /* silently skip if axe fails on this markup */ }
    }

    return { score: Math.max(0, Math.min(10, score)), findings };
  }

  /* ---------------- technical quality (code) ---------------- */

  function analyzeTechnical({ html, css, js }) {
    const findings = [];
    let score = 7;

    if (css) {
      const importantCount = (css.match(/!important/gi) || []).length;
      if (importantCount > 5) { score -= 1; findings.push({ sev: 'warn', text: `${importantCount} uses of !important — often a sign of specificity fights.` }); }
      else if (importantCount > 0) findings.push({ sev: 'neutral', text: `${importantCount} use(s) of !important.` });
    }
    if (html) {
      const inlineStyles = (html.match(/style\s*=\s*"/gi) || []).length;
      if (inlineStyles > 5) { score -= 1; findings.push({ sev: 'warn', text: `${inlineStyles} inline style attributes — consider moving to a stylesheet.` }); }
      const deprecated = (html.match(/<font|<center|<marquee|<blink/gi) || []).length;
      if (deprecated) { score -= 1.5; findings.push({ sev: 'bad', text: `${deprecated} deprecated HTML tag(s) found (<font>/<center>/<marquee>/<blink>).` }); }
      if (!/<meta[^>]+viewport/i.test(html)) { score -= 0.5; findings.push({ sev: 'warn', text: 'No responsive viewport meta tag found.' }); }
      else { findings.push({ sev: 'good', text: 'Responsive viewport meta tag present.' }); }
    }
    if (js) {
      const consoleLogs = (js.match(/console\.log\(/gi) || []).length;
      if (consoleLogs > 3) { score -= 0.5; findings.push({ sev: 'warn', text: `${consoleLogs} console.log statements left in code.` }); }
      const varCount = (js.match(/\bvar\s+/g) || []).length;
      const letConstCount = (js.match(/\b(let|const)\s+/g) || []).length;
      if (varCount > letConstCount && varCount > 3) { findings.push({ sev: 'neutral', text: `Uses var (${varCount}) more than let/const (${letConstCount}) — older declaration style.` }); }
    }
    if (findings.length === 0) findings.push({ sev: 'neutral', text: 'No code-level issues detected by static checks.' });

    return { score: Math.max(0, Math.min(10, score)), findings };
  }

  /* ---------------- business / marketing heuristics ---------------- */

  function analyzeBusinessMarketing(html) {
    if (!html) return null;
    const text = html.replace(/<[^>]+>/g, ' ');
    const ctaWords = /(get started|sign up|buy now|start free|book a|contact us|subscribe|try (it|free)|request a demo|start analysis)/gi;
    const ctaMatches = (text.match(ctaWords) || []).length;
    const testimonialHints = /(testimonial|review|"[^"]{20,140}"|—\s*[A-Z][a-z]+ [A-Z][a-z]+)/g;
    const testimonialCount = (html.match(testimonialHints) || []).length;
    const pricingHints = /(\$\d|\/mo|\/month|pricing|per user|free plan)/gi;
    const hasPricing = pricingHints.test(html);
    const h1 = (html.match(/<h1[^>]*>([\s\S]*?)<\/h1>/i) || [, ''])[1].replace(/<[^>]+>/g, '').trim();

    const findings = [];
    let bScore = 6, mScore = 6;

    if (h1) {
      const words = h1.split(/\s+/).filter(Boolean).length;
      if (words >= 3 && words <= 12) { mScore += 1; findings.push({ sev: 'good', domain: 'marketing', text: `Headline is ${words} words — a scannable length ("${h1.slice(0, 60)}${h1.length > 60 ? '…' : ''}").` }); }
      else findings.push({ sev: 'warn', domain: 'marketing', text: `Headline is ${words} words — consider tightening or expanding for clarity.` });
    } else { mScore -= 1; findings.push({ sev: 'warn', domain: 'marketing', text: 'No <h1> headline detected.' }); }

    if (ctaMatches > 0) { bScore += 1; mScore += 0.5; findings.push({ sev: 'good', domain: 'business', text: `${ctaMatches} call-to-action phrase(s) detected in the copy.` }); }
    else { bScore -= 1; findings.push({ sev: 'warn', domain: 'business', text: 'No clear call-to-action language detected.' }); }

    if (testimonialCount > 0) { mScore += 0.5; findings.push({ sev: 'good', domain: 'marketing', text: 'Quote/testimonial-style content detected — social proof present.' }); }
    else { findings.push({ sev: 'neutral', domain: 'marketing', text: 'No obvious testimonial or social-proof pattern detected.' }); }

    if (hasPricing) { bScore += 0.5; findings.push({ sev: 'good', domain: 'business', text: 'Pricing-related content detected.' }); }

    return {
      business: { score: Math.max(0, Math.min(10, bScore)), findings: findings.filter(f => f.domain === 'business') },
      marketing: { score: Math.max(0, Math.min(10, mScore)), findings: findings.filter(f => f.domain === 'marketing') },
    };
  }

  /* ---------------- UX heuristic ---------------- */

  function analyzeUX(doc, html) {
    if (!doc) return null;
    const findings = [];
    let score = 6;
    const nav = doc.querySelectorAll('nav a, header a').length;
    if (nav > 0 && nav <= 8) { score += 1; findings.push({ sev: 'good', text: `${nav} primary navigation link(s) — a manageable set.` }); }
    else if (nav > 8) { score -= 1; findings.push({ sev: 'warn', text: `${nav} navigation links — may overload the primary nav.` }); }
    const search = doc.querySelector('input[type="search"], [role="search"]');
    if (search) { score += 0.5; findings.push({ sev: 'good', text: 'A search affordance is present.' }); }
    const errorPatterns = /(error|invalid|required field|try again)/gi.test(html || '');
    if (errorPatterns) { score += 0.5; findings.push({ sev: 'good', text: 'Error/validation language found — the UI plans for mistakes.' }); }
    else { findings.push({ sev: 'neutral', text: 'No visible error-state language detected in the static markup.' }); }
    return { score: Math.max(0, Math.min(10, score)), findings };
  }

  /* ---------------- framework / stack detection ---------------- */

  function detectStack({ html = '', css = '', js = '', filenames = [] }) {
    const hay = html + '\n' + js + '\n' + filenames.join('\n');
    const cssHay = css + '\n' + html;
    const hits = [];

    const rules = [
      [/react|_reactRootContainer|data-reactroot/i, 'React'],
      [/next\.js|__NEXT_DATA__|_next\//i, 'Next.js'],
      [/\bvue\b|v-bind|v-if|__vue__/i, 'Vue'],
      [/nuxt/i, 'Nuxt'],
      [/ng-app|ng-controller|angular/i, 'Angular'],
      [/svelte/i, 'Svelte'],
      [/astro-island/i, 'Astro'],
      [/solid-js|SolidJS/i, 'SolidJS'],
      [/qwik/i, 'Qwik'],
      [/remix/i, 'Remix'],
    ];
    rules.forEach(([re, name]) => { if (re.test(hay)) hits.push(name); });

    const styleRules = [
      [/\btailwind|class="[^"]*\b(flex|grid|px-|py-|text-\w+-\d{3})/i, 'Tailwind CSS'],
      [/\bbootstrap|class="[^"]*\b(container|row|col-)/i, 'Bootstrap'],
      [/\bchakra-|@chakra-ui/i, 'Chakra UI'],
      [/\bant-|@ant-design/i, 'Ant Design'],
      [/\bmantine-/i, 'Mantine'],
      [/data-radix-/i, 'Radix UI'],
      [/shadcn/i, 'shadcn/ui'],
      [/daisyui|\bbtn-primary\b/i, 'DaisyUI'],
      [/styled-components|sc-component-id/i, 'Styled Components'],
      [/@emotion|css-\w{6,8}/i, 'Emotion'],
    ];
    styleRules.forEach(([re, name]) => { if (re.test(cssHay)) hits.push(name); });

    const gfxRules = [
      [/three\.js|THREE\./i, 'Three.js'],
      [/react-three-fiber|@react-three/i, 'React Three Fiber'],
      [/babylon/i, 'Babylon.js'],
      [/pixi\.js|PIXI\./i, 'PixiJS'],
      [/gsap|TweenMax|TimelineMax/i, 'GSAP'],
      [/framer-motion/i, 'Framer Motion'],
      [/lottie/i, 'Lottie'],
      [/anime\.js|anime\(/i, 'Anime.js'],
    ];
    gfxRules.forEach(([re, name]) => { if (re.test(hay)) hits.push(name); });

    return [...new Set(hits)];
  }

  /* ---------------- aggregate ---------------- */

  function overallScore(domainScores) {
    const vals = Object.values(domainScores).filter(v => typeof v === 'number');
    if (!vals.length) return null;
    return vals.reduce((a, b) => a + b, 0) / vals.length;
  }

  return {
    contrastRatio, extractPalette, analyzeColorFromImage,
    analyzeTypography, analyzeBorders, analyzeMotion, analyzeComponents,
    analyzeAccessibility, analyzeTechnical, analyzeBusinessMarketing, analyzeUX,
    detectStack, overallScore,
  };
})();
