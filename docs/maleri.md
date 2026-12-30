# Så fungerar måleriet

All mängd färg mäts i µm höjd per ruta. En ruta på duken är 0,31 mm. Inget pigment försvinner när man målar: det som lämnar penseln hamnar på duken och tvärtom (testat i `paint.test.ts`). Undantaget är färgklickarna, som fylls på.

- **Blandning.** Pigment absorberar och sprider ljus (Kubelka–Munk), räknat i tre band. Därför ger blått och gult grönt, och tunn färg låter duken lysa igenom.
- **Penseln.** Varje strå simuleras. Det böjs, släpar efter handen och bär sin egen färg. En tunn film i spetsen byter färg med duken direkt, och ett förråd längre in matar spetsen långsamt. Därför blir spetsen smutsig först och hela penseln först efter ett tag.
- **Duken.** En torr eller lätt pensel når bara trådarnas toppar. Mycket färg fyller även groparna.
- **Vatten.** Tunnar ut färgen och dunstar.

- **Torkning.** Färg som får vara i fred i 50–120 sekunder, beroende på tjocklek, bakas in i underlaget. Riktig akryl torkar långsammare, men så länge vill ingen vänta. Paletten torkar inte.

Förenklingar: färgen rinner inte, och vattnet i glaset är inte en vätskesimulering.

## Källor

- Chu, Baxter, Wei, Govindaraju: *Detail-Preserving Paint Modeling for 3D Brushes*, NPAR 2010. Tvåvägs färgutbyte och strimmor.
- Baxter, Wendt, Lin: *IMPaSTo*, NPAR 2004. Färgvolym, bevarande, Kubelka–Munk.
- Chen m.fl.: *Wetbrush*, SIGGRAPH Asia 2015. Simulering strå för strå.
- twoinchbrush.com, guide till vått-i-vått med akryl. Tjock och tunn färg, när det blir gegga.

Inga bilder, modeller eller texturer utifrån används. Trä, väv och former ritas av koden. Three.js har MIT-licens.
