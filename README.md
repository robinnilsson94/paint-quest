# Måla i rummet

En målarapp i mixed reality för Meta Quest 3, byggd med WebXR, TypeScript, Three.js och Vite. Den körs direkt i Quests webbläsare.

## Måla

Öppna sidan på din Quest, välj **Måla i mitt rum** och ställ upp duken på bordet.

| Gör så här | Resultat |
| --- | --- |
| Peka på bordet och tryck på avtryckaren | Ställer upp allt. Hittas ingen yta: lägg kontrollen på bordet och tryck |
| Spaken under placering | Vrider, höjer och sänker |
| Rör duken med penseln | Målar. Hårdare tryck ger bredare streck |
| Doppa i en färgklick och dra runt | Tar färg |
| Dra ihop färger mitt på paletten | Blandar |
| Rör om i vattnet | Tvättar penseln |
| Spak i sidled, A/X, eller rör en pensel i burken och tryck | Byter pensel, 3–38 mm |
| Avtryckaren på andra kontrollen | Byter hand |
| Tryck in spaken | Sparar målningen. Det sker också av sig självt |
| B/Y | Flyttar uppställningen |
| Håll in B/Y | Ny duk och rent vatten |

Färg på duken torkar efter en till två minuter. Sedan täcker nästa lager i stället för att blandas. Paletten hålls fuktig.

Målningarna sparas i webbläsaren på enheten (IndexedDB) och finns under **Mina målningar**, där de kan öppnas och laddas ner som PNG.

Utan headset går det att prova med musen.

## Köra lokalt

```sh
npm install
npm run dev
npm test
```

`http://localhost:5173/?emulate` startar ett simulerat headset (IWER). Det går att styra från konsolen med `xrDevice`.

## Koden

| Fil | Innehåll |
| --- | --- |
| `src/paint/pigments.ts` | Pigment och färgblandning (Kubelka–Munk) |
| `src/paint/surface.ts` | Våt färg på duk och palett, ruta för ruta |
| `src/paint/brush.ts` | Penselns strån, färgutbyte och tvätt |
| `src/painter.ts` | Kopplar ihop pensel, duk, palett och vatten |
| `src/gallery/` | Sparade målningar |
| `src/scene/` | Det som syns |
| `src/xr/` | Kontroller och placering i rummet |

Hur simuleringen fungerar och vad den bygger på står i [docs/maleri.md](docs/maleri.md).
