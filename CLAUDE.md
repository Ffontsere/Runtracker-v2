# RunTracker v2

PWA personal d'en Francesc per analitzar els seus entrenaments de running. Publicada amb GitHub Pages; ffontsere.github.io/runtracker (la v1) hi redirigeix. L'estructura dels fitxers és al `README.md`.

**Idioma:** respon sempre en català, curt i directe. Diagnòstic tècnic i solucions concretes.

## Regles que no es negocien

- **Cap error silenciós.** Cada `catch` mostra un missatge visible o es registra on es pugui veure. Mai un `catch {}` buit.
- **Partir sempre de la versió bona:** la branca `main` actual. Anota la `VERSION` de `sw.js` abans de canviar res. (Una versió construïda sobre una base equivocada va fer perdre la pestanya Clima: no es pot repetir.)
- **El SW no intercepta peticions d'altres orígens** (Strava, OAuth, Open-Meteo...): passen directes, amb protecció de mateix origen al `fetch`.
- **Cada publicació puja `VERSION` a `sw.js`** i afegeix els fitxers nous a la llista de precàrrega.
- Mòduls JS sense compilació. Chart.js i PapaParse locals (sense CDN).
- `js/engine/` són càlculs purs: sense DOM ni emmagatzematge.
- Interfície en català. Només mode clar. Pensada per a Chrome a Android: zones tàctils grans, escoltadors `passive`.
- Paràmetres: FC màxima 176, FC en repòs 45.
- Garmin (VFC, FC en repòs, respiració, estrès de nit, son) surt a la targeta opcional «Salut» d'«Avui» i a la pestanya Salut (`#/salut`). No canvia l'Estat: com a molt hi afegeix una línia. Només «No em trobo bé» (i la tornada posterior) mana sobre l'Estat, la sessió i el pla. Les sabatilles queden fora d'abast.
- Infraestructura personal: Worker `ff-runtracker`, KV `FF_DATA` amb el prefix `runtracker:`. Cap token al codi.
- Fora de Pages: la v1 és a la branca `v1-copia` del repo `runtracker`; no s'hi treballa.

## Com fer un canvi

Ganxos de Claude Code (`.claude/settings.json` + `.claude/hooks/`): aturen commits a `main` i commits amb secrets, passen `node --check` a cada edició, detecten `catch` buits a `js/`, executen `npm test` quan es toca `js/engine/` i recorden pujar `VERSION` a `sw.js`.

1. Branca nova, mai directament a `main`. Mostra el diff abans del commit.
2. Canvis concrets: el text que substitueixes ha d'aparèixer una sola vegada. Res de reescriure fitxers sencers.
3. Valida després de cada canvi: `node --input-type=module --check < fitxer.js` (o `node --check`).
4. Si toques càlculs (càrrega, zones, CTL/ATL/TSB, VO₂max): afegeix o actualitza proves a `tests/`.
5. `npm test` ha d'acabar sense errors (avui: 234 proves, 1 omesa).
   GitHub Actions («Proves») les repeteix a cada push i a cada PR.
6. Puja `VERSION` a `sw.js`. Comprova que cap `catch` nou queda buit.
7. Commit amb missatge en català (què canvia i versió nova del SW) i PR. Al resum: com comprovar-ho al mòbil (tancar i reobrir la PWA).
