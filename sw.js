/*
 * Service worker (ADR-0004).
 *
 * Две разные стратегии, потому что у оболочки и у аудио разные требования:
 *  - оболочка: network-first. Приложение обновляется часто, показывать вчерашний
 *    интерфейс ради скорости не нужно; кэш — страховка на случай отсутствия сети.
 *  - аудио: cache-first и отдельный кэш, который НЕ чистится при обновлении версии.
 *    Скачанные практики — это обещание пользователю; стирать их при каждом релизе
 *    значит ломать оффлайн ровно тогда, когда он нужен.
 *
 * База вычисляется из собственного адреса: на GitHub Pages приложение живёт
 * в подкаталоге, и абсолютные пути от корня домена там не работают (ADR-0014).
 */

const BASE = self.location.pathname.replace(/sw\.js$/, "");

const SHELL_CACHE = "med-shell-v1";
const AUDIO_CACHE = "med-audio-v1"; // то же имя, что в плеере при скачивании
const MEDIA_CACHE = "med-media-v1"; // фоны экранов и обложек

const SHELL_ASSETS = [
  "",
  "library/",
  "courses/",
  "diary/",
  "profile/",
  "assistant/",
  "manifest.webmanifest",
].map((path) => BASE + path);

self.addEventListener("install", (event) => {
  event.waitUntil(
    caches
      .open(SHELL_CACHE)
      // addAll падает целиком, если хоть один ресурс недоступен — кладём по одному.
      .then((cache) => Promise.allSettled(SHELL_ASSETS.map((url) => cache.add(url))))
      .then(() => self.skipWaiting()),
  );
});

self.addEventListener("activate", (event) => {
  event.waitUntil(
    caches
      .keys()
      .then((keys) =>
        Promise.all(
          keys
            .filter(
              (key) => key !== SHELL_CACHE && key !== AUDIO_CACHE && key !== MEDIA_CACHE,
            )
            .map((key) => caches.delete(key)),
        ),
      )
      .then(() => self.clients.claim()),
  );
});

self.addEventListener("fetch", (event) => {
  const { request } = event;
  if (request.method !== "GET") return;

  const url = new URL(request.url);
  if (url.origin !== self.location.origin) return;

  // Аудио и фоны: сначала кэш. Файлы неизменяемы — имя меняется вместе с
  // содержимым, — поэтому проверять сеть незачем. Именно это делает скачанные
  // практики оффлайновыми, а экраны — не белыми без сети.
  const isAudio = url.pathname.startsWith(`${BASE}audio/`);
  const isMedia = isAudio || url.pathname.startsWith(`${BASE}bg/`);

  if (isMedia) {
    // Раздельные кэши: аудио — это «скачанные» пользователем практики, фоны —
    // ресурс приложения. Чистка одного не должна задевать другое.
    const cacheName = isAudio ? AUDIO_CACHE : MEDIA_CACHE;

    event.respondWith(
      caches.match(request).then(
        (hit) =>
          hit ??
          fetch(request).then((response) => {
            // Range-ответы (206) в Cache Storage класть нельзя.
            if (response.ok && response.status === 200) {
              const copy = response.clone();
              caches.open(cacheName).then((cache) => cache.put(request, copy));
            }
            return response;
          }),
      ),
    );
    return;
  }

  // Всё остальное: сеть, при неудаче — кэш.
  event.respondWith(
    fetch(request)
      .then((response) => {
        if (response.ok) {
          const copy = response.clone();
          caches.open(SHELL_CACHE).then((cache) => cache.put(request, copy));
        }
        return response;
      })
      .catch(() => caches.match(request).then((hit) => hit ?? caches.match(BASE))),
  );
});
