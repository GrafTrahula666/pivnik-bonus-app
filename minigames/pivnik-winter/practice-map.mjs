import { RULES } from './rules.mjs';
import { sections, span, waves } from './street.mjs';
import { roofSections, roofWaves, frostPhases } from './rooftops.mjs';
import { finalSections, finalWaves, finalPhases } from './finale.mjs';

export const chapters = [
  { title: 'I · Снеговик', locations: sections, waves, phases: RULES.phases.map(p => p.name) },
  { title: 'II · Дед Мороз', locations: roofSections, waves: roofWaves, phases: frostPhases },
  { title: 'III · Финал', locations: finalSections, waves: finalWaves, phases: finalPhases }
];

// Move a fresh practice run to a section boundary before capturing its first frame.
export function placeOnRoute(s, zone) {
  const part = chapters[(s.chapter ?? 1) - 1];
  if (!s.road || !Number.isInteger(zone) || !part?.locations[zone]) throw new RangeError('Unknown section');
  const road = s.road;
  road.zone = zone;
  road.camera = zone * span;
  road.dist = road.camera + s.player.x;
  road.next = part.waves.findIndex(w => w.zone === zone);
  // Engelsa starts beyond the pub gate. Leave the balcony encounter intact.
  if (part.locations === sections && zone === sections.length - 1) {
    road.remaining[0] = 0;
    road.fire = 94;
  }
}

// The private completion view is derived from the game catalog, never from wallet grants.
export function mountPracticeMap(poster, listen, activeChapter, play) {
  const map = poster.querySelector('#practice-map');
  const pass = poster.querySelector('#practice-pass');
  const tabs = map.querySelector('.map-tabs');
  const stages = map.querySelector('.map-stages');
  const medals = map.querySelector('.map-medals');
  const total = field => chapters.reduce((n, ch) => n + ch[field].length, 0);
  const completed = field => total(field) + '/' + total(field);
  pass.querySelector('span').textContent = 'Уровни ' + completed('locations') + ' · Достижения ›';
  map.querySelector('.map-score').textContent =
    'Уровни ' + completed('locations') + '  ·  Достижения ' + completed('phases');
  poster.querySelector('#public-prize').hidden = true;
  pass.hidden = false;
  function button(label, action) {
    const b = document.createElement('button');
    b.type = 'button';
    b.textContent = label;
    b.addEventListener('click', action);
    return b;
  }
  function show(chapter) {
    const part = chapters[chapter - 1];
    for (const [i, tab] of Array.from(tabs.children).entries())
      tab.setAttribute('aria-pressed', String(i === chapter - 1));
    function launch(phase, zone = 0) {
      map.close();
      play(chapter, phase, zone);
    }
    stages.replaceChildren(...part.locations.map((name, i) => {
      const entry = button(name, () => launch(-1, i));
      entry.dataset.zone = i;
      return entry;
    }));
    medals.replaceChildren(...part.phases.map((name, i) => {
      const entry = button(name, () => launch(i));
      entry.dataset.phase = i;
      return entry;
    }));
  }
  tabs.replaceChildren(...chapters.map((part, i) => button(part.title, () => show(i + 1))));
  listen(map.querySelector('.map-close'), 'click', () => map.close());
  listen(pass.querySelector('#duel'), 'click', () => play(3, 2, 0));
  listen(pass.querySelector('#all-levels'), 'click', () => {
    show(activeChapter());
    map.showModal();
    map.scrollTop = 0;
  });
}
