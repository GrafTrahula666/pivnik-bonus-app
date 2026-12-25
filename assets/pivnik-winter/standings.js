export function mountStandings(section, { fetchPage, countLabel, empty, describeVisits }) {
  const contents = document.createElement('div');
  contents.innerHTML = `
    <p class="winter-board-status" role="status"></p>
    <ul class="winter-board-list"></ul>
    <button class="winter-board-more" type="button" hidden>Показать ещё</button>`;
  section.append(contents);
  const status = contents.querySelector('p');
  const list = contents.querySelector('ul');
  const more = contents.querySelector('button');
  let offset = 0;
  let loading = false;

  async function load(reset = false) {
    if (loading) return;
    if (reset) {
      offset = 0;
      list.replaceChildren();
    }
    loading = true;
    more.disabled = true;
    if (offset === 0) status.textContent = 'Загружаем список…';
    try {
      const { entries, total, nextOffset } = await fetchPage(offset);
      if (!Array.isArray(entries) || !Number.isSafeInteger(total)) throw new Error('Invalid standings response');
      for (const entry of entries) {
        const row = document.createElement('li');
        if (entry.rank) {
          const rank = document.createElement('span');
          rank.className = 'winter-board-rank';
          rank.textContent = entry.rank;
          rank.setAttribute('aria-label', `Место ${entry.rank}`);
          row.append(rank);
        }
        const person = document.createElement('div');
        const name = document.createElement('strong');
        name.textContent = entry.name;
        person.append(name);
        row.append(person);
        if (describeVisits && Number.isInteger(entry.visits)) {
          const { level, count } = describeVisits(entry.visits);
          const milestone = document.createElement('small');
          milestone.textContent = level;
          person.append(milestone);
          const visits = document.createElement('span');
          visits.textContent = count;
          row.append(visits);
        }
        list.append(row);
      }
      status.textContent = total ? `${countLabel}: ${total.toLocaleString('ru-RU')}` : empty;
      offset = nextOffset;
      more.hidden = nextOffset === null;
      more.textContent = 'Показать ещё';
    } catch {
      status.textContent = 'Не удалось загрузить список.';
      more.hidden = false;
      more.textContent = 'Повторить';
    } finally {
      loading = false;
      more.disabled = false;
    }
  }

  more.addEventListener('click', () => void load());
  return () => load(true);
}
