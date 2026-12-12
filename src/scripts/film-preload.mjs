export function shouldPreloadFilm({ saveData = false, effectiveType = '', hidden = false } = {}) {
  return !saveData && !hidden && !['slow-2g','2g'].includes(effectiveType);
}

// The native player owns playback and buffering. Only warm metadata when close
// to the film; never autoplay, replace sources or call load() during playback.
export function initFilmPreload(film, {
  page = globalThis.document, connection = globalThis.navigator?.connection,
  Observer = globalThis.IntersectionObserver,
} = {}) {
  if (!film) return () => {};
  function showPoster() {
    if (film.dataset?.poster && !film.poster && film.paused && film.readyState === 0) {
      film.poster = film.dataset.poster;
    }
  }
  if (!Observer) { showPoster(); return () => {}; }
  let near = false, prepared = false;
  const cleanup = () => {
    prepared = true;
    observer.disconnect();
    page.removeEventListener('visibilitychange',prepare);
    connection?.removeEventListener?.('change',prepare);
    film.removeEventListener('play',cleanup);
  };
  function prepare() {
    if (prepared || !near || page.hidden) return;
    showPoster();
    if (!shouldPreloadFilm({
      saveData:connection?.saveData, effectiveType:connection?.effectiveType, hidden:page.hidden,
    })) return;
    prepared = true;
    cleanup();
    if (film.readyState > 0 || !film.paused) return;
    film.preload = 'metadata';
    film.load();
  }
  const observer = new Observer(entries => {
    near = entries.some(entry => entry.isIntersecting);
    prepare();
  },{rootMargin:'400px 0px',threshold:0});
  page.addEventListener('visibilitychange',prepare);
  connection?.addEventListener?.('change',prepare);
  film.addEventListener('play',cleanup,{once:true});
  observer.observe(film);
  return cleanup;
}
