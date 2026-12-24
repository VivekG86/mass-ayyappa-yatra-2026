// Finds who on the traveller list a typed name could be. "Raj" fits Rajesh, "Sankar" fits Manoj Sankar,
// and a small spelling slip ("Muruganandam" / "Muruganadham") still counts.
// Returns {sure: pid or null, list: [pid, …] best first}. "sure" is set only when no question is needed.
(function () {
  const words = (s) => String(s || '').toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g, '').replace(/[^a-z\s]/g, ' ').split(/\s+/).filter((w) => w.length >= 2);
  function slips(a, b) { // number of letters to change, add or drop
    let row = Array.from({ length: b.length + 1 }, (_, i) => i);
    for (let i = 1; i <= a.length; i++) {
      const next = [i];
      for (let j = 1; j <= b.length; j++) next[j] = Math.min(row[j] + 1, next[j - 1] + 1, row[j - 1] + (a[i - 1] === b[j - 1] ? 0 : 1));
      row = next;
    }
    return row[b.length];
  }
  function fit(w, t) { // 4 = same word, 3 = start of the word, 2 = inside it or nearly the same, 0 = no
    if (w === t) return 4;
    if (w.length >= 3 && t.startsWith(w)) return 3;
    if (t.length >= 4 && w.startsWith(t)) return 3;
    if (w.length >= 4 && t.includes(w)) return 2;
    const short = Math.min(w.length, t.length);
    if (short >= 5 && slips(w, t) <= (short >= 8 ? 2 : 1)) return 2;
    return 0;
  }
  window.Yatra.matchName = function (typed, people) {
    const mine = [...new Set(words(typed))];
    const found = Object.entries(people || {}).filter(([, p]) => p && p.n).map(([pid, p]) => {
      const theirs = words(p.n);
      const fits = mine.map((w) => Math.max(0, ...theirs.map((t) => fit(w, t))));
      return { pid, score: fits.reduce((a, b) => a + b, 0), low: fits.length ? Math.min(...fits) : 0 };
    }).filter((x) => x.score > 0).sort((a, b) => b.score - a.score);
    const full = found.filter((x) => x.low === 4);
    let sure = null;
    if (found.length === 1 && found[0].low === 4) sure = found[0].pid; // only one person fits, and every word is in the name
    else if (mine.length >= 2 && full.length === 1) sure = full[0].pid; // first and last name both on one person only
    return { sure, list: found.slice(0, 8).map((x) => x.pid) };
  };
})();
