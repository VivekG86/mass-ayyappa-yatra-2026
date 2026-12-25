// Name search boxes. An editable <div>, not an <input>: iPhones put password, card and address buttons over the page for an <input>.
(function () {
  const Y = window.Yatra;
  Y.findBox = (cls, hint) => `<div class="find ${cls}" contenteditable="plaintext-only" role="searchbox" tabindex="0" aria-label="${hint}" data-hint="${hint}" inputmode="search" enterkeyhint="search" autocapitalize="words" autocorrect="off" spellcheck="false"></div>`;
  Y.findText = (el) => (el ? el.textContent.replace(/\s+/g, ' ').trim().toLowerCase() : '');
  const box = (e) => (e.target.closest ? e.target.closest('div.find') : null);
  // older browsers don't know "plaintext-only"
  const ready = (e) => { const f = box(e); if (f && !f.isContentEditable) f.setAttribute('contenteditable', 'true'); };
  document.addEventListener('pointerdown', ready, true);
  document.addEventListener('focusin', ready, true);
  document.addEventListener('keydown', (e) => { const f = box(e); if (f && e.key === 'Enter' && !e.isComposing) { e.preventDefault(); f.blur(); } }, true);
  document.addEventListener('input', (e) => { const f = box(e); if (f && !f.textContent && f.firstChild) f.replaceChildren(); }, true); // a leftover <br> would hide the hint
})();
