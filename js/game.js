// js/game.js – game "… ở đâu?" (#12): a round of 5 questions about the object on screen. Knows no object: the
// parts come from the viewer (what the child can tap in the current view), names and questions from config.
//
// A question is spoken ("Bánh xe ở đâu?" / "Where is the wheel?") and the name shows in the pill with a question
// mark. Right part tapped: it moves, flashes and says its name as usual, plus the "correct" sound. A wrong part:
// nothing happens to it (no buzzer); the right part blinks softly twice and the question is asked again. After
// the second miss the right part is shown (flash + name) and the game moves on. After 5: the object does a few
// of its movements at once, warm motes burst, the "celebrate" sound plays, then explore mode is back.
//
// Config: a part's "game": false leaves it out; "ask": {vi, en} replaces the question; the object's
// "game": {"cheer": ["<part id>", …]} = the parts that move together at the end (default: none, motes only).
export const ROUND = 5;
const NEXT_MS = 2600;      // after a right answer (or a shown one): time for the movement and the name
const CHEER_MS = 3600;     // the celebration, then back to exploring

// English question: "Where is the wheel?", "Where are the horns?" (a name ending in -s is taken as plural)
function askEn(name) {
  const n = name.replace(/^[A-Z](?![A-Z])/, c => c.toLowerCase());
  return `Where ${/[^s]s$/i.test(name) ? 'are' : 'is'} the ${n}?`;
}
export function question(part, lang) {
  const say = part.say && typeof part.say === 'object' ? part.say[lang] : (lang === 'vi' && typeof part.say === 'string' ? part.say : null);
  if (part.ask?.[lang]) return { text: part[lang], say: part.ask[lang] };
  return { text: part[lang], say: lang === 'vi' ? `${say || part.vi} ở đâu?` : askEn(say || part.en) };
}

export function createGame({ viewer, cfg, lang, ask, show, playSound, onEnd }) {
  let n = 0, target = null, misses = 0, asked = [], timer = 0, busy = false, over = false, refit = false, waits = 0;
  const log = []; // for tools/: what happened, in order

  const later = (fn, ms) => { clearTimeout(timer); timer = setTimeout(fn, ms); };

  function next() {
    busy = false;
    if (over) return;
    if (n >= ROUND) return cheer();
    // a long movement of the last answer (a ladder going up and down) ends before the next question (at most ~10 s)
    if (viewer.moving?.() && waits < 25) { waits++; busy = true; later(next, 400); return; }
    waits = 0;
    const all = viewer.gameParts();
    // the last answer left the camera close up or far out (a raised ladder): with few parts in view, glide back to
    // the whole object first and ask from there
    if (all.length < 3 && !refit && viewer.fitAll) { refit = true; busy = true; viewer.fitAll(); later(next, 1500); return; }
    refit = false;
    let pool = all.filter(id => !asked.includes(id) && id !== target);
    if (!pool.length) pool = all.filter(id => id !== target);
    if (!pool.length) pool = all;
    if (!pool.length) { stop(); return; } // nothing to ask in this view
    target = pool[Math.floor(Math.random() * pool.length)];
    asked.push(target);
    misses = 0;
    n++;
    viewer.deselect(); // the last answer is no longer selected
    log.push({ q: n, target });
    repeat();
  }

  function repeat() {
    const p = viewer.part(target);
    if (p) ask(question(p, lang()));
  }

  function cheer() {
    busy = true;
    log.push({ cheer: true });
    show(null);
    viewer.cheer(cfg.game?.cheer || []);
    playSound('celebrate');
    later(() => stop(), CHEER_MS);
  }

  // the viewer asks before it handles a tap: 'skip' = do nothing, 'first' = handle it as a fresh first tap
  function onTap(hit) {
    if (over || !hit || busy || !target) return 'skip'; // empty space, or between questions: nothing
    if (hit.part.id === target) {
      busy = true;
      log.push({ tap: hit.part.id, ok: true });
      playSound('correct');
      later(next, NEXT_MS);
      return 'first';
    }
    misses++;
    log.push({ tap: hit.part.id, ok: false });
    if (misses >= 2) { // shown, then the next question
      busy = true;
      viewer.reveal(target);
      later(next, NEXT_MS);
    } else {
      viewer.hint(target);
      repeat();
    }
    return 'skip';
  }

  function stop() {
    if (over) return;
    over = true;
    clearTimeout(timer);
    viewer.setTapHook(null);
    show(null);
    onEnd?.();
  }

  viewer.setTapHook(onTap);
  // a clear view of the whole object first, then the first question
  viewer.fitAll();
  busy = true;
  later(next, 1400);
  return {
    stop,
    relabel() { if (target && !busy) repeat(); }, // the language changed: ask again in the new one
    get log() { return log; },
    get target() { return target; },
  };
}
