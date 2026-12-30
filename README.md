# Måla i rummet

En målarapp i mixed reality för Meta Quest 3, byggd med WebXR, TypeScript, Three.js och Vite. Den körs direkt i Quests webbläsare.

## Måla

Öppna sidan på din Quest, välj **Måla i mitt rum** och ställ upp duken på bordet.

| Gör så här | Resultat |
| --- | --- |
| Peka på bordet och tryck på avtryckaren | Ställer upp allt. Hittas ingen yta: lägg kontrollen på bordet och tryck |
| Spaken under placering | Vrider, höjer och sänker |
| Håll in sidoknappen | Greppar det som är närmast: pensel, tub, duk, palett, lapp, glas eller burk. Släpp knappen och du tappar det |
| Rör duken med penseln | Målar. Hårdare tryck ger bredare streck. Det går att måla på nästan allt annat också |
| Doppa i en färgklick och dra runt | Tar färg. Klicken tar slut |
| Håll en tub över paletten och tryck på avtryckaren | Klämmer ut mer färg |
| Dra ihop färger mitt på paletten | Blandar |
| Rör om i vattnet | Tvättar penseln |
| Svep en blöt pensel snabbt genom luften | Skvätter. Ju blötare och snabbare, desto mer |
| Spak i sidled med en pensel i handen | Byter pensel, 3–38 mm |
| Tryck in spaken | Sparar målningen. Det sker också av sig självt |
| A, B, X eller Y | Öppnar menyn. Peka och tryck på avtryckaren |

I menyn väljer man färgtyp (akryl, akvarell eller vattenfärg) och avstånd mellan sakerna (tätt, normalt eller glest). Där finns också ny duk, byt vatten, ny palett, ställ allt på plats och flytta hela bordet.

Färg på duken torkar efter någon minut. Sedan täcker nästa lager i stället för att blandas. Paletten hålls fuktig.

Målningarna sparas i webbläsaren på enheten (IndexedDB) och finns under **Mina målningar**, där de kan öppnas och laddas ner som PNG. Färg på staffliet, glaset och andra saker sparas inte.

Utan headset går det att prova med musen, men inte att skvätta.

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
| `src/paint/medium.ts` | Akryl, akvarell och vattenfärg |
| `src/grabbing.ts` | Greppa, bära och tappa saker |
| `src/spatter.ts` | Droppar som slungas ur penseln |
| `src/painter.ts` | Kopplar ihop pensel, duk, palett och vatten |
| `src/gallery/` | Sparade målningar |
| `src/scene/` | Det som syns |
| `src/xr/` | Kontroller, meny och placering i rummet |

Hur simuleringen fungerar och vad den bygger på står i [docs/maleri.md](docs/maleri.md).
